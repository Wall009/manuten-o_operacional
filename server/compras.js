'use strict';
// Ligação com o Controle de Compras: entrega pedidos, busca o andamento e avisa o recebimento.
// Se o Compras estiver fora do ar, nada se perde: fica guardado e é reenviado.
const { q } = require('./db');
const base = () => String(process.env.COMPRAS_URL || '').replace(/\/$/, '');

async function chamar(metodo, caminho, corpo) {
  if (!base() || !process.env.OFICINA_API_KEY) throw new Error('Ligação com o Compras não configurada');
  const r = await fetch(`${base()}/api/oficina${caminho}`, { method: metodo, signal: AbortSignal.timeout(8000),
    headers: { 'content-type': 'application/json', 'x-api-key': process.env.OFICINA_API_KEY }, body: corpo ? JSON.stringify(corpo) : undefined });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.erro || `Compras respondeu ${r.status}`);
  return d;
}

async function enviarPendentes() {
  const pend = (await q(`SELECT p.*, o.prioridade, o.descricao AS os_descricao, v.placa FROM pedidos p
      LEFT JOIN ordens o ON o.id = p.os_id LEFT JOIN veiculos v ON v.id = o.veiculo_id WHERE p.numero_compras IS NULL ORDER BY p.id`)).rows;
  for (const p of pend) {
    try {
      const itens = (await q('SELECT descricao, unidade, qtd AS quantidade FROM pedido_itens WHERE pedido_id = $1 ORDER BY id', [p.id])).rows;
      const d = await chamar('POST', '/pedidos', { ref: p.ref, os_numero: p.os_id ? String(p.os_id).padStart(4, '0') : null, placa: p.placa, solicitante: p.solicitante,
        prioridade: p.prioridade, observacao: p.os_descricao, itens });
      await q("UPDATE pedidos SET numero_compras = $2, etapa = 'assinatura', erro = NULL WHERE id = $1", [p.id, d.numero]);
    } catch (e) { await q('UPDATE pedidos SET erro = $2 WHERE id = $1', [p.id, String(e.message).slice(0, 200)]); }
  }
}

async function atualizarStatus() {
  const abertos = (await q("SELECT id, numero_compras FROM pedidos WHERE numero_compras IS NOT NULL AND entrada_em IS NULL AND etapa <> 'cancelado'")).rows;
  for (let i = 0; i < abertos.length; i += 100) {
    const lote = abertos.slice(i, i + 100);
    const d = await chamar('GET', `/pedidos?numeros=${encodeURIComponent(lote.map((x) => x.numero_compras).join(','))}`);
    for (const s of d.itens) await q('UPDATE pedidos SET etapa = $2, fornecedor = $3 WHERE numero_compras = $1', [s.numero, s.etapa, s.fornecedor]);
  }
}

async function avisarRecebimentos() {
  const pend = (await q('SELECT * FROM pedidos WHERE entrada_em IS NOT NULL AND NOT recebimento_avisado AND numero_compras IS NOT NULL')).rows;
  for (const p of pend) {
    const it = (await q('SELECT descricao, unidade, qtd_recebida FROM pedido_itens WHERE pedido_id = $1 ORDER BY id', [p.id])).rows;
    await chamar('POST', `/pedidos/${encodeURIComponent(p.numero_compras)}/recebimento`, { ref: p.ref, parcial: p.entrada_parcial, responsavel: p.entrada_por,
      quantidade: it.map((x) => `${x.qtd_recebida} ${x.unidade} ${x.descricao}`).join('; ') });
    await q('UPDATE pedidos SET recebimento_avisado = TRUE WHERE id = $1', [p.id]);
  }
}

let rodando = null;
function sincronizar() {
  if (!rodando) {
    rodando = (async () => {
      for (const passo of [enviarPendentes, atualizarStatus, avisarRecebimentos]) await passo().catch((e) => console.error('[compras]', e.message));
    })().finally(() => { rodando = null; });
  }
  return rodando;
}
// garante uma rodada que comece depois da chamada (o pedido recém-criado não fica para a próxima)
const sincronizarAgora = async () => { if (rodando) await rodando; await sincronizar(); };
module.exports = { sincronizar, sincronizarAgora };
