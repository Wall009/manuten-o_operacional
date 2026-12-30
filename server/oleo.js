'use strict';
// Troca de óleo: caminhão por km, máquina por horas. Avisa antes de vencer e abre a OS sozinho.
const { q, transacao } = require('./db');
const tc = require('./tcfleet');

const REGRA = { km: { intervalo: 15000, aviso: 1500, porDia: 1500, folga: 3000, un: 'km' }, h: { intervalo: 250, aviso: 25, porDia: 24, folga: 50, un: 'h' } };
const erro = (status, msg) => Object.assign(new Error(msg), { status });
const num = (v) => Math.round(v * 10) / 10;
const fmt = (v) => Math.round(v).toLocaleString('pt-BR');
const placaLimpa = (v) => String(v || '').replace(/[-\s]/g, '').toUpperCase();
const medidaDe = (v) => (v.tcfleet_nome || !/^[A-Z]{3}\d[A-Z0-9]\d\d$/.test(placaLimpa(v.placa)) ? 'h' : 'km');

function situacao(v) {
  const medida = medidaDe(v), regra = REGRA[medida], intervalo = v.oleo_intervalo || regra.intervalo;
  const leitura = v.leitura, ultima = v.oleo_ultima;
  const proxima = ultima == null ? null : num(ultima + intervalo);
  const falta = proxima == null || leitura == null ? null : num(proxima - leitura);
  const estado = ultima == null ? 'sem_troca' : leitura == null ? 'sem_leitura' : falta <= 0 ? 'atrasada' : falta <= regra.aviso ? 'vencendo' : 'em_dia';
  return { medida, intervalo, proxima, falta, estado };
}

// ---------- leituras ----------
async function casar(c) {
  const veiculos = (await c.query('SELECT id, placa, tcfleet_nome FROM veiculos WHERE ativo')).rows;
  const porNome = new Map(veiculos.filter((v) => v.tcfleet_nome).map((v) => [v.tcfleet_nome, v.id]));
  const porPlaca = new Map(veiculos.map((v) => [placaLimpa(v.placa), v.id]));
  const soltas = (await c.query("SELECT DISTINCT nome FROM leituras WHERE status IN ('nova','sem_veiculo')")).rows;
  for (const { nome } of soltas) {
    const id = porNome.get(nome) || porPlaca.get(placaLimpa(nome)) || null;
    await c.query("UPDATE leituras SET veiculo_id = $2, status = $3 WHERE nome = $1 AND status IN ('nova','sem_veiculo')", [nome, id, id ? 'nova' : 'sem_veiculo']);
  }
}
async function aceitar(c, veiculo, medida, valor, data) {
  await c.query(`UPDATE veiculos SET leitura = $2, leitura_em = GREATEST(COALESCE(leitura_em, $3), $3)${medida === 'km' ? ', km = ROUND($2::numeric)' : ''} WHERE id = $1`, [veiculo, valor, data]);
}
// confere em ordem de data: km ou hora que volta para trás ou salta demais espera alguém decidir
async function processar(c) {
  await casar(c);
  const novas = (await c.query("SELECT * FROM leituras WHERE status = 'nova' ORDER BY veiculo_id, data, id")).rows;
  const grupos = new Map();
  novas.forEach((l) => grupos.set(l.veiculo_id, [...(grupos.get(l.veiculo_id) || []), l]));
  for (const [id, lista] of grupos) {
    const v = (await c.query('SELECT placa, tcfleet_nome, leitura, leitura_em FROM veiculos WHERE id = $1 FOR UPDATE', [id])).rows[0];
    const medida = medidaDe(v), regra = REGRA[medida];
    // a base inicial vem das primeiras leituras: o veículo roda muito entre a primeira e a última
    const ordem = lista.slice(0, 5).map((l) => l.valor).sort((a, b) => a - b), meio = lista.length >= 3 ? ordem[ordem.length >> 1] : null;
    // sem data, o número veio de uma OS digitada: não serve de base para conferir
    let antes = v.leitura_em ? v.leitura : null, quando = v.leitura_em;
    for (const l of lista) {
      let status = 'ok', motivo = null;
      if (l.medida !== medida) { status = 'conferir'; motivo = 'Tipo de leitura diferente do cadastro'; }
      else if (antes == null) {
        const base = meio ?? l.anterior;
        if (base != null && Math.abs(l.valor - base) > regra.folga * 5) { status = 'conferir'; motivo = meio != null ? 'Muito diferente das outras leituras' : 'Muito diferente da anterior no TC Fleet'; }
      }
      else if (quando && l.data < quando) status = 'ignorada';
      else if (l.valor < antes) { status = 'conferir'; motivo = 'Voltou para trás'; }
      else if (l.valor - antes > regra.folga + regra.porDia * Math.max(0, (l.data - (quando || l.data)) / 86400000)) { status = 'conferir'; motivo = 'Salto grande demais'; }
      await c.query('UPDATE leituras SET status = $2, motivo = $3 WHERE id = $1', [l.id, status, motivo]);
      if (status === 'ok') { antes = l.valor; quando = l.data; await aceitar(c, id, medida, l.valor, l.data); }
    }
  }
}

// ---------- OS automática ----------
async function abrirOS(c) {
  const veiculos = (await c.query('SELECT * FROM veiculos WHERE ativo AND oleo_ultima IS NOT NULL AND leitura IS NOT NULL FOR UPDATE')).rows;
  let abertas = 0;
  for (const v of veiculos) {
    const s = situacao(v);
    if (!['vencendo', 'atrasada'].includes(s.estado)) continue;
    // uma OS por ciclo: se cancelarem, não reabre; se já há uma de óleo aberta, não duplica
    const ja = await c.query("SELECT 1 FROM ordens WHERE veiculo_id = $1 AND tipo = 'oleo' AND (status IN ('aberta','execucao') OR oleo_ciclo = $2)", [v.id, v.oleo_ultima]);
    if (ja.rows[0]) continue;
    const un = REGRA[s.medida].un;
    await c.query("INSERT INTO ordens (tipo, veiculo_id, km, prioridade, descricao, aberta_por, oleo_ciclo) VALUES ('oleo',$1,$2,$3,$4,'Sistema (automático)',$5)",
      [v.id, s.medida === 'km' ? Math.round(v.leitura) : null, s.estado === 'atrasada' ? 'alta' : 'normal',
        `Troca de óleo ${s.estado === 'atrasada' ? 'atrasada' : 'vencendo'}: leitura ${fmt(v.leitura)} ${un}, próxima em ${fmt(s.proxima)} ${un}`, v.oleo_ultima]);
    abertas++;
  }
  return abertas;
}
const recalcular = () => transacao(async (c) => { await processar(c); return abrirOS(c); });

// chamado ao concluir (ou corrigir) uma OS de óleo: a troca mais nova manda
async function concluiu(c, os) {
  const v = (await c.query('SELECT * FROM veiculos WHERE id = $1 FOR UPDATE', [os.veiculo_id])).rows[0];
  const feita = os.km > 0 ? os.km : v.leitura || 0;
  if (!(feita > 0) || (v.oleo_ultima != null && feita < v.oleo_ultima && v.oleo_os !== os.id)) return false;
  await c.query("UPDATE veiculos SET oleo_ultima = $2, oleo_ultima_em = COALESCE($3::date, (now() AT TIME ZONE 'America/Sao_Paulo')::date), oleo_os = $4, leitura = COALESCE(leitura, $2) WHERE id = $1", [v.id, feita, os.feita_em || null, os.id]);
  return true;
}
// o TC Fleet só sabe o km do último abastecimento: aceita até um dia de rodagem acima dele
async function conferirKm(c, veiculoId, km) {
  const v = (await c.query('SELECT placa, tcfleet_nome, leitura, leitura_em FROM veiculos WHERE id = $1', [veiculoId])).rows[0];
  const medida = medidaDe(v), regra = REGRA[medida];
  if (v.leitura_em && km > v.leitura + regra.porDia) throw erro(400, `${fmt(km)} ${regra.un} é maior que a leitura atual do veículo (${fmt(v.leitura)} ${regra.un})`);
}

let emCurso = null;
function sincronizar() {
  if (!tc.configurado()) return Promise.resolve({ configurado: false });
  emCurso = emCurso || (async () => {
    const anota = (valor) => q("INSERT INTO estado (chave, valor) VALUES ('tcfleet',$1) ON CONFLICT (chave) DO UPDATE SET valor = $1, quando = now()", [valor]);
    try {
      const novas = await tc.buscar(async (ids) => new Set((await q('SELECT tc_id FROM leituras WHERE tc_id = ANY($1)', [ids])).rows.map((r) => r.tc_id)));
      await transacao(async (c) => {
        for (const l of novas) await c.query('INSERT INTO leituras (tc_id, nome, medida, valor, data, anterior) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (tc_id) DO NOTHING', [l.tc_id, l.nome, l.medida, l.valor, l.data, l.anterior]);
      });
      const os = await recalcular();
      await anota('');
      return { configurado: true, novas: novas.length, os };
    } catch (e) {
      console.error('[tcfleet]', e.message);
      await anota(e.message).catch(() => {});
      return { configurado: true, erro: e.message };
    } finally { emCurso = null; }
  })();
  return emCurso;
}

async function quadro() {
  const [veiculos, abertas, suspeitas, soltas, estado] = await Promise.all([
    q('SELECT * FROM veiculos WHERE ativo ORDER BY placa'),
    q("SELECT id, veiculo_id FROM ordens WHERE tipo = 'oleo' AND status IN ('aberta','execucao')"),
    q("SELECT l.id, l.valor, l.medida, l.motivo, l.data, v.placa, v.leitura AS anterior FROM leituras l JOIN veiculos v ON v.id = l.veiculo_id WHERE l.status = 'conferir' ORDER BY l.data DESC LIMIT 100"),
    q("SELECT nome, medida, MAX(valor) AS valor, MAX(data) AS data FROM leituras WHERE status = 'sem_veiculo' GROUP BY nome, medida ORDER BY medida, nome LIMIT 100"),
    q("SELECT valor, quando FROM estado WHERE chave = 'tcfleet'"),
  ]);
  const os = new Map(abertas.rows.map((o) => [o.veiculo_id, o.id]));
  const peso = { atrasada: 0, vencendo: 1, em_dia: 2, sem_leitura: 3, sem_troca: 4 };
  const lista = veiculos.rows.map((v) => ({ id: v.id, placa: v.placa, tipo: v.tipo, modelo: v.modelo, leitura: v.leitura, leitura_em: v.leitura_em,
    ultima: v.oleo_ultima, ultima_em: v.oleo_ultima_em, os_id: os.get(v.id) || null, conferir: suspeitas.rows.some((l) => l.placa === v.placa), ...situacao(v) }))
    .sort((a, b) => peso[a.estado] - peso[b.estado] || (a.falta ?? 0) - (b.falta ?? 0) || a.placa.localeCompare(b.placa));
  const e = estado.rows[0];
  return { configurado: tc.configurado(), atualizado: e && e.quando, erro: (e && e.valor) || null, veiculos: lista, suspeitas: suspeitas.rows, soltas: soltas.rows };
}

// ---------- o que as pessoas informam ----------
const valorDe = (v, nome) => {
  let t = String(v ?? '').trim().replace(/\s|km|h$/gi, '');
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(t)) t = t.replace(/\./g, '');
  const n = Number(t.replace(',', '.'));
  if (!t || !(n >= 0) || n > 99999999) throw erro(400, `${nome}: número inválido`);
  return num(n);
};
function dataDe(v) {
  const t = String(v ?? '').trim();
  if (!t) return null;
  const br = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(t);
  const d = br ? new Date(Date.UTC(br[3].length === 2 ? 2000 + +br[3] : +br[3], br[2] - 1, +br[1])) : new Date(t);
  if (Number.isNaN(d.getTime()) || (br && d.getUTCDate() !== +br[1]) || d.getUTCFullYear() < 2000 || d > Date.now() + 86400000) throw erro(400, `Data inválida: ${t}`);
  return d.toISOString().slice(0, 10);
}
async function informar(c, item) {
  const v = (await c.query('SELECT * FROM veiculos WHERE id = $1 FOR UPDATE', [Number(item.veiculo_id) || 0])).rows[0];
  if (!v) throw erro(404, 'Veículo não encontrado');
  const medida = medidaDe(v);
  if (item.leitura != null && item.leitura !== '') {
    const l = valorDe(item.leitura, `${v.placa}, leitura atual`);
    await aceitar(c, v.id, medida, l, new Date());
    v.leitura = l;
    await c.query("UPDATE leituras SET status = 'ignorada' WHERE veiculo_id = $1 AND status = 'conferir'", [v.id]);
  }
  let ultima = null;
  if (item.agora) {
    if (v.leitura == null) throw erro(400, `${v.placa}: ainda não há leitura para contar de agora`);
    ultima = v.leitura;
  } else if (item.ultima != null && item.ultima !== '') {
    ultima = valorDe(item.ultima, `${v.placa}, última troca`);
    if (v.leitura != null && ultima > v.leitura) throw erro(400, `${v.placa}: a última troca (${fmt(ultima)}) é maior que a leitura atual (${fmt(v.leitura)}). Corrija a leitura primeiro.`);
  }
  if (ultima != null) await c.query('UPDATE veiculos SET oleo_ultima = $2, oleo_ultima_em = $3, oleo_os = NULL WHERE id = $1', [v.id, ultima, item.agora ? new Date().toISOString().slice(0, 10) : dataDe(item.data)]);
  if (item.intervalo != null && item.intervalo !== '') {
    const i = Math.round(valorDe(item.intervalo, `${v.placa}, intervalo`));
    if (i < 10 || i > 200000) throw erro(400, `${v.placa}: intervalo fora do esperado`);
    await c.query('UPDATE veiculos SET oleo_intervalo = $2 WHERE id = $1', [v.id, i]);
  }
}
// planilha: placa ou máquina | km ou horas da última troca | data (opcional)
async function lerTrocas(linhas) {
  const veiculos = (await q('SELECT id, placa, tcfleet_nome, leitura FROM veiculos WHERE ativo')).rows;
  const mapa = new Map();
  veiculos.forEach((v) => { mapa.set(placaLimpa(v.placa), v); if (v.tcfleet_nome) mapa.set(placaLimpa(v.tcfleet_nome), v); });
  const vistos = new Set(), saida = [];
  linhas.forEach((l, i) => {
    const celulas = l.map((x) => String(x ?? '').trim());
    const onde = celulas.findIndex((x) => mapa.has(placaLimpa(x)));
    if (onde < 0) { if (i > 0 && celulas.some(Boolean)) saida.push({ linha: i + 1, nome: celulas[0], motivo: 'veículo não encontrado' }); return; }
    const v = mapa.get(placaLimpa(celulas[onde]));
    const r = { linha: i + 1, veiculo_id: v.id, nome: v.placa };
    try {
      const resto = celulas.filter((x, j) => j !== onde && x);
      const data = resto.find((x) => /^\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}$|^\d{4}-\d\d-\d\d|GMT/.test(x));
      const valor = resto.find((x) => x !== data && /\d/.test(x));
      if (!valor) throw erro(400, 'sem km ou horas');
      r.ultima = valorDe(valor, 'km ou horas'); r.data = dataDe(data);
      if (v.leitura != null && r.ultima > v.leitura) throw erro(400, 'maior que a leitura atual');
      if (vistos.has(v.id)) throw erro(400, 'veículo repetido na planilha');
      vistos.add(v.id);
    } catch (e) { r.motivo = e.message; }
    saida.push(r);
  });
  return saida;
}

function rotas(router, { wrap, inteiro, so }) {
  const BALCAO = so('encarregado', 'almoxarife'), CHEFIA = so('encarregado');
  router.get('/oleo', BALCAO, wrap(async (_req, res) => res.json(await quadro())));
  router.post('/oleo/atualizar', CHEFIA, wrap(async (_req, res) => {
    const r = await sincronizar();
    if (!r.configurado) await recalcular();
    res.json(r);
  }));
  router.post('/oleo/informar', CHEFIA, wrap(async (req, res) => {
    const itens = (req.body || {}).itens;
    if (!Array.isArray(itens) || !itens.length || itens.length > 300) throw erro(400, 'Nada para salvar');
    await transacao(async (c) => { for (const i of itens) await informar(c, i || {}); await abrirOS(c); });
    res.json({ ok: true });
  }));
  router.post('/oleo/importar', CHEFIA, wrap(async (req, res) => {
    const b = req.body || {};
    const linhas = Array.isArray(b.linhas) ? b.linhas.slice(0, 500).filter(Array.isArray) : String(b.texto || '').split(/\r?\n/).filter((l) => l.trim()).slice(0, 500).map((l) => l.split(/\t|;/));
    const itens = await lerTrocas(linhas), bons = itens.filter((i) => !i.motivo);
    if (b.gravar) await transacao(async (c) => { for (const i of bons) await informar(c, i); await abrirOS(c); });
    res.json({ itens, bons: bons.length });
  }));
  router.post('/oleo/leituras/:id', CHEFIA, wrap(async (req, res) => {
    const id = inteiro(req.params.id, 'Leitura'), b = req.body || {};
    await transacao(async (c) => {
      const l = (await c.query("SELECT * FROM leituras WHERE id = $1 AND status = 'conferir' FOR UPDATE", [id])).rows[0];
      if (!l) throw erro(409, 'Esta leitura já foi resolvida');
      if (b.acao === 'ignorar') return c.query("UPDATE leituras SET status = 'ignorada', decidido_por = $2 WHERE id = $1", [id, req.user.nome]);
      if (!['certo', 'corrigir'].includes(b.acao)) throw erro(400, 'Ação desconhecida');
      const v = (await c.query('SELECT placa, tcfleet_nome FROM veiculos WHERE id = $1 FOR UPDATE', [l.veiculo_id])).rows[0];
      const valor = b.acao === 'corrigir' ? valorDe(b.valor, 'Valor') : l.valor;
      await aceitar(c, l.veiculo_id, medidaDe(v), valor, l.data);
      await c.query("UPDATE leituras SET status = 'ok', valor = $2, decidido_por = $3 WHERE id = $1", [id, valor, req.user.nome]);
      await c.query("UPDATE leituras SET status = 'ignorada' WHERE veiculo_id = $1 AND status = 'conferir' AND data <= $2", [l.veiculo_id, l.data]);
      // as posteriores são conferidas de novo contra o número aceito
      await c.query("UPDATE leituras SET status = 'nova', motivo = NULL WHERE veiculo_id = $1 AND status = 'conferir'", [l.veiculo_id]);
      await processar(c);
      return abrirOS(c);
    });
    res.json({ ok: true });
  }));
  router.post('/oleo/ligar', CHEFIA, wrap(async (req, res) => {
    const b = req.body || {}, nome = tc.nomeDe(b.nome), veiculo = inteiro(b.veiculo_id, 'Veículo');
    if (!nome) throw erro(400, 'Nome inválido');
    await transacao(async (c) => {
      const v = (await c.query('SELECT tcfleet_nome FROM veiculos WHERE id = $1 AND ativo FOR UPDATE', [veiculo])).rows[0];
      if (!v) throw erro(404, 'Veículo não encontrado');
      if (v.tcfleet_nome) throw erro(409, `Este cadastro já está ligado a ${v.tcfleet_nome}`);
      await c.query('UPDATE veiculos SET tcfleet_nome = $2 WHERE id = $1', [veiculo, nome]);
      await processar(c); await abrirOS(c);
    });
    res.json({ ok: true });
  }));
}
module.exports = { conferirKm, dataDe, situacao, medidaDe, processar, abrirOS, recalcular, sincronizar, concluiu, rotas, REGRA };
