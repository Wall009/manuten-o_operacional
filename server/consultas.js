'use strict';
const { q } = require('./db');
const { situacao } = require('./oleo');
const { UNIT, CONTA, DATA } = require('./valores');
const oleoVencendo = async () => (await q('SELECT * FROM veiculos WHERE ativo AND oleo_ultima IS NOT NULL AND leitura IS NOT NULL')).rows
  .map((v) => ({ id: v.id, placa: v.placa, ...situacao(v) })).filter((s) => ['vencendo', 'atrasada'].includes(s.estado)).sort((a, b) => a.falta - b.falta);

module.exports = (router, { wrap, erro, inteiro, txt, BALCAO, LISTA_OS, ORDEM }) => {
  require('./painel')(router, { wrap, erro, inteiro, BALCAO, LISTA_OS, ORDEM });
  router.get('/contadores', BALCAO, wrap(async (_req, res) => res.json({ oleo: (await oleoVencendo()).length, ...(await q(`SELECT
      (SELECT COUNT(*)::int FROM ordens WHERE status IN ('aberta','execucao')) AS os,
      (SELECT COUNT(*)::int FROM itens WHERE ativo AND minimo > 0 AND saldo < minimo) AS almox,
      (SELECT COUNT(*)::int FROM pedidos WHERE entrada_em IS NULL AND etapa <> 'cancelado') AS compras`)).rows[0] })));

  // busca geral: veículo, OS, peça e pedido
  router.get('/busca', wrap(async (req, res) => {
    const termo = txt(req.query.q, 60);
    if (termo.length < 2) return res.json({ veiculos: [], os: [], itens: [], pedidos: [], pneus: [] });
    const like = `%${termo.replace(/[\\%_]/g, '\\$&')}%`, num = /^#?0*(\d{1,9})$/.exec(termo);
    const mec = req.user.perfil === 'mecanico';
    const [veiculos, os, itens, pedidos, pneus] = await Promise.all([
      mec ? { rows: [] } : q('SELECT id, placa, modelo, tipo FROM veiculos WHERE placa ILIKE $1 OR modelo ILIKE $1 OR tipo ILIKE $1 OR chassi ILIKE $1 ORDER BY placa LIMIT 10', [like]),
      q(`${LISTA_OS} WHERE (v.placa ILIKE $1 OR o.descricao ILIKE $1 OR o.id = $2)${mec ? ' AND (o.responsavel_id = $3 OR o.responsavel_id IS NULL)' : ''} ORDER BY o.id DESC LIMIT 10`, mec ? [like, num ? +num[1] : 0, req.user.id] : [like, num ? +num[1] : 0]),
      mec ? { rows: [] } : q('SELECT id, codigo, descricao, saldo, unidade FROM itens WHERE ativo AND (descricao ILIKE $1 OR codigo ILIKE $1) ORDER BY descricao LIMIT 10', [like]),
      mec ? { rows: [] } : q('SELECT id, os_id, numero_compras, etapa FROM pedidos p WHERE numero_compras ILIKE $1 OR EXISTS (SELECT 1 FROM pedido_itens i WHERE i.pedido_id = p.id AND i.descricao ILIKE $1) ORDER BY id DESC LIMIT 10', [like]),
      mec ? { rows: [] } : q('SELECT p.id, p.fogo, p.situacao, v.placa FROM pneus p LEFT JOIN veiculos v ON v.id = p.veiculo_id WHERE p.fogo ILIKE $1 ORDER BY p.fogo LIMIT 10', [like]),
    ]);
    return res.json({ veiculos: veiculos.rows, os: os.rows, itens: itens.rows, pedidos: pedidos.rows, pneus: pneus.rows });
  }));

  // ficha do veículo e o que preencher sozinho ao abrir uma OS
  router.get('/veiculos/:id/resumo', wrap(async (req, res) => {
    const id = inteiro(req.params.id, 'Veículo');
    const veiculo = (await q('SELECT * FROM veiculos WHERE id = $1', [id])).rows[0];
    if (!veiculo) throw erro(404, 'Veículo não encontrado');
    const tipo = ['oleo', 'preventiva', 'corretiva', 'pneu'].includes(req.query.tipo) ? req.query.tipo : null;
    const [oleo, ordens, gasto, abertas, sugeridas] = await Promise.all([
      q("SELECT km, COALESCE(feita_em + time '12:00', concluida_em) AS concluida_em FROM ordens WHERE veiculo_id = $1 AND tipo = 'oleo' AND status = 'concluida' ORDER BY 2 DESC LIMIT 1", [id]),
      q('SELECT id, tipo, descricao, status, km, aberta_em FROM ordens WHERE veiculo_id = $1 ORDER BY id DESC LIMIT 10', [id]),
      q(`SELECT COALESCE(SUM(x.qtd * ${UNIT}), 0)::float AS total FROM os_itens x JOIN ordens o ON o.id = x.os_id WHERE o.veiculo_id = $1 AND ${CONTA('o')} AND ${DATA('o')} > now() - interval '90 days'`, [id]),
      q(`SELECT x.descricao, p.numero_compras FROM os_itens x JOIN ordens o ON o.id = x.os_id JOIN pedidos p ON p.id = x.pedido_id
          WHERE o.veiculo_id = $1 AND p.entrada_em IS NULL AND p.etapa <> 'cancelado' AND NOT x.removido`, [id]),
      // peças da última OS concluída do mesmo tipo: primeiro deste veículo, depois de outro do mesmo modelo.
      // Pneu e corretiva variam demais de um caso para outro, então só sugerimos para óleo e preventiva.
      ['oleo', 'preventiva'].includes(tipo) ? q(`WITH ref AS (
          SELECT o.id FROM ordens o JOIN veiculos v ON v.id = o.veiculo_id
           WHERE o.tipo = $2 AND o.status = 'concluida' AND (v.id = $1 OR (v.modelo <> '' AND v.modelo = $3))
             AND EXISTS (SELECT 1 FROM os_itens x WHERE x.os_id = o.id AND NOT x.removido)
           ORDER BY (v.id = $1) DESC, o.concluida_em DESC LIMIT 1)
        SELECT x.item_id, x.descricao, SUM(x.qtd)::float AS qtd, x.os_id FROM os_itens x JOIN ref ON ref.id = x.os_id
         WHERE NOT x.removido GROUP BY x.item_id, x.descricao, x.os_id ORDER BY MIN(x.id)`, [id, tipo, veiculo.modelo]) : { rows: [] },
    ]);
    res.json({ veiculo, oleo: oleo.rows[0] || null, ordens: ordens.rows, gasto90: gasto.rows[0].total, emCompra: abertas.rows, sugeridas: sugeridas.rows });
  }));
};
