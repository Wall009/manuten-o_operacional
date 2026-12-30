'use strict';
// Correção de uma OS, com registro de quem mudou o quê.
const { transacao } = require('./db');
const oleo = require('./oleo');

const NOMES = { oleo: 'Troca de óleo', preventiva: 'Preventiva', corretiva: 'Corretiva', pneu: 'Pneu', normal: 'Normal', alta: 'Alta', urgente: 'Urgente' };

module.exports = (router, f) => {
  const { wrap, erro, inteiro, txt, um, positivo, naoNeg, dinheiro, saldoEm, reservadoEm, sincronizarAgora } = f;
  router.put('/os/:id', wrap(async (req, res) => {
    const id = inteiro(req.params.id, 'OS'), b = req.body || {}, u = req.user;
    const chefia = ['admin', 'encarregado'].includes(u.perfil);
    await transacao(async (c) => {
      const o = (await c.query('SELECT * FROM ordens WHERE id = $1 FOR UPDATE', [id])).rows[0];
      if (!o) throw erro(404, 'OS não encontrada');
      const fechada = ['concluida', 'cancelada'].includes(o.status);
      if (!chefia) {
        if (fechada) throw erro(403, 'Só o encarregado corrige OS encerrada');
        if (u.perfil === 'mecanico' && o.responsavel_id && o.responsavel_id !== u.id) throw erro(403, 'Esta OS é de outra pessoa');
        if (['veiculo_id', 'tipo', 'responsavel_id', 'prioridade', 'parado', 'solucao', 'pecas', 'data_troca'].some((k) => b[k] !== undefined)) throw erro(403, 'Você pode corrigir a descrição e o km');
      }
      const mudou = [], campos = {};
      const troca = (col, novo, rotulo, ver = (x) => (x == null || x === '' ? '—' : String(x))) => {
        if (novo === o[col]) return;
        campos[col] = novo; mudou.push(`${rotulo}: ${ver(o[col])} → ${ver(novo)}`);
      };
      const temPneu = async () => (await c.query('SELECT 1 FROM os_pneus WHERE os_id = $1 AND NOT removido', [id])).rows[0];
      if (b.veiculo_id !== undefined && Number(b.veiculo_id) !== o.veiculo_id) {
        if (fechada) throw erro(409, 'Não dá para trocar o veículo de uma OS encerrada');
        if (await temPneu()) throw erro(409, 'Retire os serviços de pneu antes de trocar o veículo');
        const v = (await c.query('SELECT id, placa FROM veiculos WHERE id = $1 AND ativo', [inteiro(b.veiculo_id, 'Veículo')])).rows[0];
        if (!v) throw erro(400, 'Veículo não encontrado');
        const antes = (await c.query('SELECT placa FROM veiculos WHERE id = $1', [o.veiculo_id])).rows[0].placa;
        campos.veiculo_id = v.id; mudou.push(`Veículo: ${antes} → ${v.placa}`);
      }
      if (b.tipo !== undefined && b.tipo !== o.tipo) {
        if (fechada) throw erro(409, 'Não dá para trocar o tipo de uma OS encerrada');
        if (await temPneu()) throw erro(409, 'Retire os serviços de pneu antes de trocar o tipo');
        const t = um(b.tipo, ['oleo', 'preventiva', 'corretiva', 'pneu'], null);
        if (!t) throw erro(400, 'Tipo inválido');
        troca('tipo', t, 'Tipo', (x) => NOMES[x]);
      }
      if (b.km !== undefined) troca('km', b.km === '' || b.km == null ? null : Math.round(dinheiro(b.km, 'Km')), 'Km');
      if (b.data_troca !== undefined && o.tipo === 'oleo' && o.status === 'concluida' && b.data_troca) {
        const d = oleo.dataDe(b.data_troca), antes = o.feita_em || o.concluida_em.toISOString().slice(0, 10);
        if (d !== antes) { campos.feita_em = d; mudou.push(`Data da troca: ${antes.split('-').reverse().join('/')} → ${d.split('-').reverse().join('/')}`); }
      }
      if (b.descricao !== undefined) {
        const d = txt(b.descricao, 2000);
        if (!d) throw erro(400, 'Descreva o serviço ou o defeito');
        troca('descricao', d, 'Serviço ou defeito');
      }
      if (b.solucao !== undefined) troca('solucao', txt(b.solucao, 2000) || null, 'O que foi feito');
      if (b.prioridade !== undefined) troca('prioridade', um(b.prioridade, ['normal', 'alta', 'urgente'], o.prioridade), 'Prioridade', (x) => NOMES[x]);
      if (b.parado !== undefined && !fechada) {
        troca('parado', !!b.parado, 'Veículo parado', (x) => (x ? 'sim' : 'não'));
        if (b.parado) campos.foi_parado = true;
      }
      if (b.responsavel_id !== undefined) {
        const novo = b.responsavel_id ? inteiro(b.responsavel_id, 'Responsável') : null;
        if (novo !== o.responsavel_id) {
          const nome = async (x) => (x ? (await c.query('SELECT nome FROM usuarios WHERE id = $1', [x])).rows[0]?.nome : null) || 'Qualquer um';
          if (novo && !(await c.query('SELECT 1 FROM usuarios WHERE id = $1', [novo])).rows[0]) throw erro(400, 'Responsável não encontrado');
          campos.responsavel_id = novo; mudou.push(`Responsável: ${await nome(o.responsavel_id)} → ${await nome(novo)}`);
        }
      }

      for (const p of Array.isArray(b.pecas) ? b.pecas.slice(0, 200) : []) {
        const x = (await c.query('SELECT x.*, p.etapa, p.entrada_em FROM os_itens x LEFT JOIN pedidos p ON p.id = x.pedido_id WHERE x.id = $1 AND x.os_id = $2 AND NOT x.removido FOR UPDATE OF x', [inteiro(p && p.id, 'Peça'), id])).rows[0];
        if (!x) throw erro(404, 'Peça não encontrada nesta OS');
        const noCompras = x.destino === 'compra' && !x.baixado_em && x.pedido_id && x.etapa !== 'cancelado' && !x.entrada_em;
        const travada = fechada || !!x.baixado_em || noCompras;
        if (p.retirar) {
          if (travada) throw erro(409, `${x.descricao}: não dá para retirar (${noCompras ? 'já está no Compras' : 'já baixada ou OS encerrada'})`);
          await c.query('UPDATE os_itens SET removido = TRUE WHERE id = $1', [x.id]); mudou.push(`Peça retirada: ${x.descricao}`); continue;
        }
        if (p.qtd !== undefined && p.qtd !== '') {
          const qtd = positivo(p.qtd, 'Quantidade');
          if (qtd !== x.qtd) {
            if (travada) throw erro(409, `${x.descricao}: a quantidade não pode mudar`);
            if (x.destino === 'estoque') {
              const livre = await saldoEm(c, x.item_id, x.almox_id) - await reservadoEm(c, x.item_id, x.almox_id) + x.qtd;
              if (qtd > livre) throw erro(409, `${x.descricao}: só há ${livre} livres. Para pedir mais, use "+ Peça"`);
            }
            await c.query('UPDATE os_itens SET qtd = $2 WHERE id = $1', [x.id, qtd]); mudou.push(`${x.descricao}, quantidade: ${x.qtd} → ${qtd}`);
          }
        }
        if (p.valor !== undefined && p.valor !== '') {
          const valor = Math.round(dinheiro(p.valor, x.descricao) * 100) / 100, antes = x.custo_unit ?? x.valor;
          if (valor !== antes) {
            await c.query('UPDATE os_itens SET valor = $2, custo_unit = CASE WHEN baixado_em IS NULL THEN NULL ELSE $2::numeric END WHERE id = $1', [x.id, valor]);
            if (x.item_id && valor > 0) await c.query('UPDATE itens SET custo_medio = $2 WHERE id = $1 AND custo_medio = 0', [x.item_id, valor]);
            mudou.push(`${x.descricao}, valor: ${antes == null ? '—' : antes.toFixed(2).replace('.', ',')} → ${valor.toFixed(2).replace('.', ',')}`);
          }
        }
      }

      const cols = Object.keys(campos);
      if (cols.length) await c.query(`UPDATE ordens SET ${cols.map((k, i) => `${k} = $${i + 2}`).join(', ')} WHERE id = $1`, [id, ...cols.map((k) => campos[k])]);
      const novo = { ...o, ...campos };
      // km digitado errado também não pode ficar no cadastro, quando veio desta OS
      if (campos.km !== undefined && o.km) await c.query('UPDATE veiculos SET km = $3 WHERE id = $1 AND km = $2 AND leitura_em IS NULL AND $3::int IS NOT NULL', [o.veiculo_id, o.km, campos.km]);
      if (novo.status === 'concluida' && novo.tipo === 'oleo' && (campos.km !== undefined || campos.feita_em !== undefined)) {
        if (!novo.km) throw erro(400, 'Informe o km ou as horas da troca');
        await oleo.conferirKm(c, novo.veiculo_id, novo.km);
        await oleo.concluiu(c, novo);
        await oleo.abrirOS(c);
      }
      for (const texto of mudou) await c.query('INSERT INTO os_log (os_id, quem, texto) VALUES ($1,$2,$3)', [id, u.nome, texto.slice(0, 600)]);
    });
    await sincronizarAgora();
    res.json({ ok: true });
  }));
};
