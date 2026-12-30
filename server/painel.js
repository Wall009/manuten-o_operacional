'use strict';
// Centro de operação: indicadores, mapa da frota e detalhe de um veículo.
const { q } = require('./db');
const { situacao } = require('./oleo');
const { UNIT, CONTA, DATA } = require('./valores');

const TZ = "'America/Sao_Paulo'";
const HOJE = `date_trunc('day', now() AT TIME ZONE ${TZ}) AT TIME ZONE ${TZ}`;
const INICIO = { hoje: HOJE, 7: `(${HOJE}) - interval '6 days'`, mes: `date_trunc('month', now() AT TIME ZONE ${TZ}) AT TIME ZONE ${TZ}` };
const ABERTA = "status IN ('aberta','execucao')";
// fim de cada um dos últimos 7 dias, para os mini gráficos
const DIAS = `(SELECT g, (${HOJE}) - (g || ' days')::interval + interval '1 day' AS fim FROM generate_series(0,6) g) d`;

module.exports = (router, { wrap, erro, inteiro, BALCAO, LISTA_OS, ORDEM }) => {
  router.get('/painel', BALCAO, wrap(async (req, res) => {
    const periodo = INICIO[req.query.periodo] ? String(req.query.periodo) : 'mes', ini = INICIO[periodo];
    const veiculo = req.query.veiculo ? inteiro(req.query.veiculo, 'Veículo') : null;
    const p = [veiculo], so = (col) => `($1::int IS NULL OR ${col} = $1)`;
    const [ind, agora, custo, parado, pecas, baixo, compras, frota, tipos, suspeitas, serie, serieCusto] = await Promise.all([
      q(`SELECT (SELECT COUNT(DISTINCT veiculo_id)::int FROM ordens WHERE parado AND ${ABERTA} AND ${so('veiculo_id')}) AS parados,
                (SELECT COUNT(*)::int FROM ordens WHERE ${ABERTA} AND ${so('veiculo_id')}) AS abertas,
                (SELECT COUNT(*)::int FROM ordens WHERE aberta_em >= ${HOJE} AND ${so('veiculo_id')}) AS novas_hoje,
                (SELECT COUNT(*)::int FROM itens WHERE ativo AND minimo > 0 AND saldo < minimo) AS abaixo,
                (SELECT COUNT(*)::int FROM pedidos WHERE entrada_em IS NULL AND etapa <> 'cancelado') AS em_compra,
                (SELECT COALESCE(SUM(x.qtd * ${UNIT}),0)::float FROM os_itens x JOIN ordens o ON o.id = x.os_id WHERE ${CONTA('o')} AND ${DATA('o')} >= ${ini} AND ${so('o.veiculo_id')}) AS custo_total`, p),
      q(`${LISTA_OS} WHERE o.status IN ('aberta','execucao') AND ${so('o.veiculo_id')} ${ORDEM} LIMIT 100`, p),
      q(`SELECT v.id, v.placa, SUM(x.qtd * ${UNIT})::float AS total FROM os_itens x JOIN ordens o ON o.id = x.os_id JOIN veiculos v ON v.id = o.veiculo_id
          WHERE ${CONTA('o')} AND ${DATA('o')} >= ${ini} AND ${so('v.id')} GROUP BY v.id ORDER BY total DESC LIMIT 5`, p),
      q(`SELECT v.id, v.placa, (SUM(EXTRACT(EPOCH FROM (COALESCE(o.concluida_em, now()) - GREATEST(o.aberta_em, ${ini})))) / 86400)::float AS dias
          FROM ordens o JOIN veiculos v ON v.id = o.veiculo_id
          WHERE o.foi_parado AND o.status <> 'cancelada' AND COALESCE(o.concluida_em, now()) >= ${ini} AND ${so('v.id')} GROUP BY v.id ORDER BY dias DESC LIMIT 5`, p),
      q(`SELECT i.descricao, i.unidade, SUM(-m.qtd)::float AS qtd FROM movimentos m JOIN itens i ON i.id = m.item_id JOIN ordens o ON o.id = m.os_id
          WHERE m.tipo = 'saida' AND m.criado_em >= ${ini} AND ${so('o.veiculo_id')} GROUP BY i.id ORDER BY qtd DESC LIMIT 5`, p),
      q(`SELECT i.id, i.descricao, i.saldo, i.minimo, i.unidade FROM itens i WHERE i.ativo AND i.minimo > 0 AND i.saldo < i.minimo
          AND NOT EXISTS (SELECT 1 FROM pedido_itens pi JOIN pedidos p ON p.id = pi.pedido_id WHERE pi.item_id = i.id AND p.entrada_em IS NULL AND p.etapa <> 'cancelado')
          ORDER BY i.saldo / i.minimo LIMIT 6`),
      q(`SELECT p.id, p.os_id, p.numero_compras, p.etapa, p.erro, EXTRACT(DAY FROM now() - p.criado_em)::int AS dias FROM pedidos p
          WHERE p.entrada_em IS NULL AND (p.etapa <> 'cancelado' OR p.criado_em > now() - interval '15 days') ORDER BY p.id LIMIT 12`),
      q(`SELECT v.*, EXISTS (SELECT 1 FROM ordens o WHERE o.veiculo_id = v.id AND o.${ABERTA} AND o.parado) AS parado,
            EXISTS (SELECT 1 FROM ordens o WHERE o.veiculo_id = v.id AND o.${ABERTA}) AS com_os,
            EXISTS (SELECT 1 FROM leituras l WHERE l.veiculo_id = v.id AND l.status = 'conferir') AS conferir
          FROM veiculos v WHERE v.ativo ORDER BY v.placa`),
      q(`SELECT tipo, COUNT(*)::int AS total FROM ordens WHERE ${ABERTA} AND ${so('veiculo_id')} GROUP BY tipo ORDER BY total DESC`, p),
      q(`SELECT DISTINCT v.id, v.placa FROM leituras l JOIN veiculos v ON v.id = l.veiculo_id WHERE l.status = 'conferir' AND ${so('v.id')} ORDER BY v.placa`, p),
      q(`SELECT (SELECT COUNT(DISTINCT veiculo_id)::int FROM ordens WHERE foi_parado AND status <> 'cancelada' AND aberta_em < d.fim AND (concluida_em IS NULL OR concluida_em >= d.fim) AND ${so('veiculo_id')}) AS parados,
                (SELECT COUNT(*)::int FROM ordens WHERE status <> 'cancelada' AND aberta_em < d.fim AND (concluida_em IS NULL OR concluida_em >= d.fim) AND ${so('veiculo_id')}) AS abertas
          FROM ${DIAS} ORDER BY d.g DESC`, p),
      q(`SELECT (SELECT COALESCE(SUM(x.qtd * ${UNIT}),0)::float FROM os_itens x JOIN ordens o ON o.id = x.os_id
                  WHERE ${CONTA('o')} AND ${DATA('o')} >= ${ini} AND ${DATA('o')} < d.fim AND ${so('o.veiculo_id')}) AS v FROM ${DIAS} ORDER BY d.g DESC`, p),
    ]);
    const vivos = frota.rows.map((v) => ({ v, s: situacao(v) }));
    const oleo = vivos.filter(({ v, s }) => ['vencendo', 'atrasada'].includes(s.estado) && (!veiculo || v.id === veiculo))
      .map(({ v, s }) => ({ id: v.id, placa: v.placa, ...s })).sort((a, b) => a.falta - b.falta);
    res.json({
      ...ind.rows[0], periodo, agora: agora.rows, custo: custo.rows, parado: parado.rows, pecas: pecas.rows, baixo: baixo.rows, compras: compras.rows, oleo,
      tipos: tipos.rows, suspeitas: suspeitas.rows,
      frota: vivos.map(({ v, s }) => ({ id: v.id, placa: v.placa, tipo: v.tipo,
        estado: v.parado ? 'parado' : v.com_os || ['vencendo', 'atrasada'].includes(s.estado) ? 'atencao' : v.conferir ? 'conferir' : 'ok' })),
      series: { parados: serie.rows.map((r) => r.parados), abertas: serie.rows.map((r) => r.abertas), custo: serieCusto.rows.map((r) => r.v) },
    });
  }));

  router.get('/painel/veiculo/:id', BALCAO, wrap(async (req, res) => {
    const id = inteiro(req.params.id, 'Veículo'), ini = INICIO[req.query.periodo] || INICIO.mes;
    const v = (await q('SELECT * FROM veiculos WHERE id = $1', [id])).rows[0];
    if (!v) throw erro(404, 'Veículo não encontrado');
    const [os, num, leituras] = await Promise.all([
      q(`SELECT id, tipo, status, parado FROM ordens WHERE veiculo_id = $1 AND ${ABERTA} ORDER BY id`, [id]),
      q(`SELECT (SELECT COALESCE(SUM(x.qtd * ${UNIT}),0)::float FROM os_itens x JOIN ordens o ON o.id = x.os_id WHERE o.veiculo_id = $1 AND ${CONTA('o')} AND ${DATA('o')} >= ${ini}) AS custo,
                (SELECT COALESCE(SUM(EXTRACT(EPOCH FROM (COALESCE(concluida_em, now()) - GREATEST(aberta_em, ${ini})))) / 86400, 0)::float FROM ordens
                  WHERE veiculo_id = $1 AND foi_parado AND status <> 'cancelada' AND COALESCE(concluida_em, now()) >= ${ini}) AS dias_parado`, [id]),
      q("SELECT valor FROM leituras WHERE veiculo_id = $1 AND status = 'ok' ORDER BY data DESC LIMIT 8", [id]),
    ]);
    const l = leituras.rows.map((r) => r.valor).reverse();
    res.json({ id: v.id, placa: v.placa, tipo: v.tipo, modelo: v.modelo, leitura: v.leitura, ultima: v.oleo_ultima, ...situacao(v),
      os: os.rows, ...num.rows[0], rodado: l.slice(1).map((x, i) => Math.round((x - l[i]) * 10) / 10) });
  }));
};
