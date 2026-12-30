'use strict';
const crypto = require('crypto');
const express = require('express');
const { q, transacao } = require('./db');
const auth = require('./auth');
const LIM = require('./limites');
const { sincronizarAgora } = require('./compras');
const { identificacao, EXTRAS } = require('./veiculo');
const imp = require('./importar');
const pneus = require('./pneus');
const oleo = require('./oleo');
const { UNIT, CONTA } = require('./valores');
const { nomeDe } = require('./tcfleet');

const router = express.Router();
const erro = (status, msg) => Object.assign(new Error(msg), { status });
const wrap = (fn) => (req, res) => fn(req, res).catch((e) => {
  const status = e.status || (e.code === '23505' ? 409 : 500);
  if (status === 500) console.error(`[api] ${req.method} ${req.path}:`, e.message);
  res.status(status).json({ erro: e.status ? e.message : status === 409 ? 'Já existe um registro igual' : 'Erro interno ao processar a requisição' });
});
const txt = (v, max = 500) => String(v ?? '').trim().slice(0, max);
const num = (v) => { const t = String(v ?? '').trim(); const n = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t); return t && Number.isFinite(n) ? n : null; };
const positivo = (v, nome) => { const n = num(v); if (!(n > 0) || n > 1e6) throw erro(400, `${nome}: informe um número maior que zero`); return n; };
const naoNeg = (v, nome) => { if (v === undefined || v === null || v === '') return 0; const n = num(v); if (n === null || n < 0 || n > 1e8) throw erro(400, `${nome}: número inválido`); return n; };
const inteiro = (v, nome) => { const n = Number(v); if (!Number.isInteger(n) || n <= 0 || n > 2e9) throw erro(400, `${nome} inválido`); return n; };
const um = (v, lista, padrao) => (lista.includes(v) ? v : padrao);
// quem pode: admin sempre; os demais perfis listados
const so = (...perfis) => (req, _res, next) => (req.user.perfil === 'admin' || perfis.includes(req.user.perfil) ? next() : next(erro(403, 'Seu perfil não permite esta ação')));
const BALCAO = so('encarregado', 'almoxarife'), ESTOQUE = so('almoxarife'), CHEFIA = so('encarregado');

// só aceita alterações vindas do próprio site
router.use((req, _res, next) => {
  if (req.method === 'GET') return next();
  const o = req.headers.origin, sfs = req.headers['sec-fetch-site'];
  let host = null; try { host = o ? new URL(o).host : null; } catch { host = 'invalido'; }
  if ((sfs && !['same-origin', 'none'].includes(sfs)) || (host && host !== req.headers.host && host !== req.headers['x-forwarded-host'])) return next(erro(403, 'Origem não permitida'));
  next();
});

router.post('/login', wrap(async (req, res) => {
  const user = txt(req.body && req.body.username, 60).toLowerCase();
  const chaves = [`u|${user}`, `ip|${req.ip}`];
  if (LIM.quantos(chaves[0], 600000) >= 8 || LIM.quantos(chaves[1], 600000) >= 30) throw erro(429, 'Muitas tentativas. Aguarde alguns minutos.');
  const u = (await q('SELECT * FROM usuarios WHERE username = $1 AND ativo', [user])).rows[0];
  if (!(await auth.confereSenha(String((req.body && req.body.senha) || ''), u ? u.senha_hash : '00$00')) || !u) {
    chaves.forEach((k) => LIM.registrar(k, 600000));
    throw erro(401, 'Usuário ou senha inválidos');
  }
  await auth.entrar(req, res, u);
  res.json({ id: u.id, nome: u.nome, perfil: u.perfil });
}));
router.post('/logout', wrap(async (req, res) => { await auth.sair(req, res); res.json({ ok: true }); }));
router.use((req, _res, next) => (req.user ? next() : next(erro(401, 'Não autenticado'))));
router.get('/me', (req, res) => res.json(req.user));
router.post('/senha', wrap(async (req, res) => {
  const { atual, nova } = req.body || {};
  if (String(nova || '').length < 8) throw erro(400, 'A nova senha precisa de 8 caracteres ou mais');
  const u = (await q('SELECT senha_hash FROM usuarios WHERE id = $1', [req.user.id])).rows[0];
  if (!(await auth.confereSenha(String(atual || ''), u.senha_hash))) throw erro(400, 'Senha atual incorreta');
  await q('UPDATE usuarios SET senha_hash = $2 WHERE id = $1', [req.user.id, await auth.hashSenha(String(nova))]);
  res.json({ ok: true });
}));

// ---------- cadastros ----------
router.get('/base', wrap(async (req, res) => {
  const [veiculos, equipe, almox, categorias] = await Promise.all([
    q('SELECT * FROM veiculos ORDER BY placa'),
    q("SELECT id, nome, perfil FROM usuarios WHERE ativo ORDER BY nome"),
    q('SELECT id, nome FROM almoxarifados ORDER BY id'),
    q("SELECT DISTINCT categoria FROM itens WHERE ativo AND categoria <> '' ORDER BY categoria"),
  ]);
  res.json({ veiculos: veiculos.rows, equipe: equipe.rows, almoxarifados: almox.rows, categorias: categorias.rows.map((x) => x.categoria) });
}));
router.post('/veiculos', CHEFIA, wrap(async (req, res) => {
  const b = req.body || {}, placa = identificacao(b.placa);
  if (!placa) throw erro(400, 'Informe uma placa (ABC1D23) ou um código de máquina (ESC-01)');
  const cols = ['placa', 'modelo', 'tipo', 'km', 'ativo'], v = [placa, txt(b.modelo, 80), txt(b.tipo, 40), Math.round(naoNeg(b.km, 'Km')), b.ativo !== false];
  for (const c of EXTRAS) if (b[c] !== undefined) { cols.push(c); v.push(txt(b[c], 200)); }
  if (b.tcfleet_nome !== undefined) { cols.push('tcfleet_nome'); v.push(nomeDe(b.tcfleet_nome) || null); }
  if (b.pneus_config !== undefined) { cols.push('pneus_config'); v.push([6, 10].includes(+b.pneus_config) ? +b.pneus_config : null); }
  if (b.id) await q(`UPDATE veiculos SET ${cols.map((c, i) => `${c}=$${i + 1}`)} WHERE id=$${cols.length + 1}`, [...v, inteiro(b.id, 'Veículo')]);
  else await q(`INSERT INTO veiculos (${cols}) VALUES (${cols.map((_, i) => '$' + (i + 1))})`, v);
  res.json({ ok: true });
}));

// ---------- importação (prévia e confirmação) ----------
const corpoArquivo = express.raw({ type: 'application/octet-stream', limit: '6mb' });
const corpoLinhas = express.json({ limit: '8mb' });
const permissao = (req, res, next) => {
  const regra = req.params.tipo === 'veiculos' ? CHEFIA : req.params.tipo === 'itens' ? ESTOQUE : req.params.tipo === 'pneus' ? BALCAO : req.params.tipo === 'oleo' ? CHEFIA : null;
  if (!regra) return next(erro(404, 'Rota não encontrada'));
  return regra(req, res, next);
};
const existentes = async (c, tipo) => (tipo === 'pneus' ? {
  pneus: (await c.query('SELECT fogo, veiculo_id, posicao FROM pneus')).rows,
  veiculos: (await c.query('SELECT id, placa, pneus_config FROM veiculos')).rows } : (await c.query(tipo === 'veiculos' ? 'SELECT placa, chassi FROM veiculos' : 'SELECT codigo, descricao FROM itens')).rows);

router.post('/importar/:tipo/arquivo', permissao, corpoArquivo, wrap(async (req, res) => {
  if (!Buffer.isBuffer(req.body) || !req.body.length) throw erro(400, 'Envie um arquivo .xlsx');
  res.json({ linhas: await imp.lerXlsx(req.body) });
}));
router.post('/importar/:tipo', permissao, corpoLinhas, wrap(async (req, res) => {
  const { tipo } = req.params, b = req.body || {};
  if (!imp.CAMPOS[tipo]) throw erro(404, 'Rota não encontrada');
  const linhas = Array.isArray(b.linhas) ? b.linhas.slice(0, 20100).map((l) => (Array.isArray(l) ? l.slice(0, 40).map((x) => txt(x, 200)) : [])) : imp.lerTexto(b.texto);
  if (!linhas.length) throw erro(400, 'Nada para importar');
  const s = imp.sugerir(tipo, linhas);
  const mapa = b.mapa && typeof b.mapa === 'object' ? b.mapa : s.mapa;
  const campos = imp.CAMPOS[tipo].map(([n, t]) => [n, t]);
  if (!b.gravar) {
    const regs = imp.analisar(tipo, s.dados, mapa, await existentes({ query: q }, tipo));
    const contagem = { novo: 0, repetido: 0, erro: 0 }, ordem = { erro: 0, repetido: 1, novo: 2 };
    regs.forEach((r) => contagem[r.situacao]++);
    const comSaldo = (r) => (r.saldo > 0 ? 0 : 1);
    return res.json({ linhas, campos, colunas: s.colunas, mapa, contagem, resumo: tipo === 'itens' ? imp.resumir(regs, s.dados.length) : null,
      registros: [...regs].sort((a, b) => ordem[a.situacao] - ordem[b.situacao] || comSaldo(a) - comSaldo(b)).slice(0, 200) });
  }
  const total = await transacao(async (c) => {
    await c.query(`LOCK TABLE ${tipo} IN SHARE ROW EXCLUSIVE MODE`);
    const novos = imp.analisar(tipo, s.dados, mapa, await existentes(c, tipo)).filter((r) => r.situacao === 'novo');
    const lugares = tipo === 'itens' ? (await c.query('SELECT id, nome FROM almoxarifados ORDER BY id')).rows : [];
    const acharAlmox = async (nome) => {
      if (!nome) return lugares[0].id;
      let a = lugares.find((x) => imp.chaveAlmox(x.nome) === imp.chaveAlmox(nome));
      if (!a) { a = (await c.query('INSERT INTO almoxarifados (nome) VALUES ($1) RETURNING id, nome', [nome])).rows[0]; lugares.push(a); }
      return a.id;
    };
    for (const r of novos) {
      if (tipo === 'pneus') {
        const uso = r.situacao_pneu === 'uso';
        const id = (await c.query('INSERT INTO pneus (fogo, marca, medida, situacao, veiculo_id, posicao, sulco, recapagens, custo, km_instalado) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,(SELECT NULLIF(km,0) FROM veiculos WHERE id = $5)) RETURNING id',
          [r.fogo, r.marca, r.medida, r.situacao_pneu, uso ? r.veiculo_id : null, uso ? r.posicao : null, r.sulco, r.recapagens, r.custo])).rows[0].id;
        // veículo com pneu no eixo 3 é de 10; sem isso, fica para escolher na primeira OS
        if (uso && r.posicao.startsWith('3')) await c.query('UPDATE veiculos SET pneus_config = 10 WHERE id = $1', [r.veiculo_id]);
        await pneus.evento(c, id, 'cadastro', { usuario: req.user.nome, sulco: r.sulco, veiculo: uso ? r.veiculo_id : null, posicao: uso ? r.posicao : null });
      } else if (tipo === 'veiculos') {
        const cols = ['placa', 'modelo', 'tipo', 'km', ...EXTRAS];
        await c.query(`INSERT INTO veiculos (${cols}) VALUES (${cols.map((_, i) => '$' + (i + 1))})`, cols.map((k) => r[k]));
      } else {
        const id = (await c.query('INSERT INTO itens (codigo, descricao, unidade, local, minimo, categoria) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id', [r.codigo || null, r.descricao, r.unidade, r.local, r.minimo, r.categoria || null])).rows[0].id;
        for (const [nome, qtd] of Object.entries(r.saldos)) {
          const almox = await acharAlmox(nome);
          if (qtd > 0) await movimentar(c, { item: id, almox, tipo: 'entrada', qtd, custo: r.custo, motivo: 'Saldo inicial (importação)', usuario: req.user.nome });
        }
        if (!(r.saldo > 0) && r.custo > 0) await c.query('UPDATE itens SET custo_medio = $2 WHERE id = $1', [id, r.custo]);
      }
    }
    return novos.length;
  });
  res.json({ ok: true, total });
}));
router.post('/itens', ESTOQUE, wrap(async (req, res) => {
  const b = req.body || {};
  if (!txt(b.descricao)) throw erro(400, 'Informe a descrição do item');
  const v = [txt(b.codigo, 40) || null, txt(b.descricao, 200), txt(b.unidade, 10) || 'un', txt(b.local, 40), naoNeg(b.minimo, 'Mínimo'), b.ativo !== false, txt(b.categoria, 60) || null];
  if (b.id) { await q('UPDATE itens SET codigo=$1, descricao=$2, unidade=$3, local=$4, minimo=$5, ativo=$6, categoria=$7 WHERE id=$8', [...v, inteiro(b.id, 'Item')]); return res.json({ ok: true }); }
  // item novo pode nascer com o saldo que já está na prateleira
  const saldo = naoNeg(b.saldo, 'Saldo inicial'), custo = naoNeg(b.custo, 'Custo');
  await transacao(async (c) => {
    const id = (await c.query('INSERT INTO itens (codigo, descricao, unidade, local, minimo, ativo, categoria) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id', v)).rows[0].id;
    if (saldo > 0) await movimentar(c, { item: id, almox: await almoxValido(c, b.almox_id), tipo: 'entrada', qtd: saldo, custo, motivo: 'Saldo inicial', usuario: req.user.nome });
  });
  res.json({ ok: true });
}));
router.get('/usuarios', so(), wrap(async (_req, res) => res.json((await q('SELECT id, username, nome, perfil, ativo FROM usuarios ORDER BY nome')).rows)));
router.post('/usuarios', so(), wrap(async (req, res) => {
  const b = req.body || {}, perfil = um(b.perfil, ['admin', 'encarregado', 'almoxarife', 'mecanico'], null);
  if (!txt(b.nome) || !perfil) throw erro(400, 'Informe nome e perfil');
  if (b.senha && String(b.senha).length < 8) throw erro(400, 'A senha precisa de 8 caracteres ou mais');
  if (b.id) {
    const id = inteiro(b.id, 'Usuário');
    if (id === req.user.id && (perfil !== 'admin' || b.ativo === false)) throw erro(400, 'Você não pode tirar o próprio acesso de administrador');
    await q('UPDATE usuarios SET nome=$2, perfil=$3, ativo=$4 WHERE id=$1', [id, txt(b.nome, 80), perfil, b.ativo !== false]);
    if (b.senha) await q('UPDATE usuarios SET senha_hash=$2 WHERE id=$1', [id, await auth.hashSenha(String(b.senha))]);
    if (b.senha || b.ativo === false) await q('DELETE FROM sessoes WHERE usuario_id=$1', [id]);
  } else {
    if (!txt(b.username) || !b.senha) throw erro(400, 'Informe usuário e senha');
    await q('INSERT INTO usuarios (username, nome, perfil, senha_hash) VALUES ($1,$2,$3,$4)', [txt(b.username, 60).toLowerCase(), txt(b.nome, 80), perfil, await auth.hashSenha(String(b.senha))]);
  }
  res.json({ ok: true });
}));

// ---------- estoque ----------
const arred = (v) => Math.round(v * 1000) / 1000;
// sem escolha, vale o almoxarifado padrão (o primeiro)
async function almoxValido(c, v) {
  const r = v ? await c.query('SELECT id FROM almoxarifados WHERE id = $1', [inteiro(v, 'Almoxarifado')]) : await c.query('SELECT id FROM almoxarifados ORDER BY id LIMIT 1');
  if (!r.rows[0]) throw erro(400, 'Almoxarifado não encontrado');
  return r.rows[0].id;
}
const saldoEm = async (c, item, almox) => (await c.query('SELECT saldo FROM saldos WHERE item_id = $1 AND almox_id = $2', [item, almox])).rows[0]?.saldo || 0;
const reservadoEm = async (c, item, almox) => (await c.query(`SELECT COALESCE(SUM(x.qtd),0) AS r FROM os_itens x JOIN ordens o ON o.id = x.os_id
  WHERE x.item_id = $1 AND x.almox_id = $2 AND x.destino = 'estoque' AND x.baixado_em IS NULL AND NOT x.removido AND o.status <> 'cancelada'`, [item, almox])).rows[0].r;
const gravarSaldo = (c, item, almox, saldo) => c.query('INSERT INTO saldos (item_id, almox_id, saldo) VALUES ($1,$2,$3) ON CONFLICT (item_id, almox_id) DO UPDATE SET saldo = $3', [item, almox, saldo]);

async function movimentar(c, { item, almox, tipo, qtd, custo, os, pedido, motivo, usuario }) {
  const i = (await c.query('SELECT saldo, custo_medio, descricao FROM itens WHERE id = $1 FOR UPDATE', [item])).rows[0];
  if (!i) throw erro(404, 'Item não encontrado');
  const lugar = almox || await almoxValido(c);
  const delta = tipo === 'saida' ? -qtd : qtd;
  const antes = await saldoEm(c, item, lugar), saldo = arred(antes + delta), total = arred(i.saldo + delta);
  if (saldo < 0) throw erro(409, `Sem estoque de ${i.descricao} neste almoxarifado: há ${antes}`);
  let medio = i.custo_medio;
  if (tipo === 'entrada' && custo > 0) medio = total > 0 ? (i.saldo * i.custo_medio + qtd * custo) / total : custo;
  const unit = tipo === 'entrada' ? (custo || i.custo_medio) : i.custo_medio;
  await gravarSaldo(c, item, lugar, saldo);
  await c.query('UPDATE itens SET saldo = $2, custo_medio = $3 WHERE id = $1', [item, total, medio]);
  await c.query('INSERT INTO movimentos (item_id, almox_id, tipo, qtd, custo_unit, saldo_depois, os_id, pedido_id, motivo, usuario) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
    [item, lugar, tipo, delta, unit, saldo, os || null, pedido || null, motivo || null, usuario]);
  return unit;
}
// transferência não muda o total nem o custo; o que está reservado para OS não sai do lugar
async function transferir(c, { item, de, para, qtd, usuario }) {
  if (de === para) throw erro(400, 'Escolha almoxarifados diferentes');
  const i = (await c.query('SELECT custo_medio, descricao FROM itens WHERE id = $1 FOR UPDATE', [item])).rows[0];
  if (!i) throw erro(404, 'Item não encontrado');
  const origem = await saldoEm(c, item, de), livre = arred(origem - await reservadoEm(c, item, de));
  if (qtd > livre) throw erro(409, `Só há ${Math.max(0, livre)} livre(s) de ${i.descricao} na origem`);
  const nomes = Object.fromEntries((await c.query('SELECT id, nome FROM almoxarifados')).rows.map((a) => [a.id, a.nome]));
  const motivo = `Transferência: ${nomes[de]} → ${nomes[para]}`;
  for (const [lugar, delta] of [[de, -qtd], [para, qtd]]) {
    const saldo = arred(await saldoEm(c, item, lugar) + delta);
    await gravarSaldo(c, item, lugar, saldo);
    await c.query("INSERT INTO movimentos (item_id, almox_id, tipo, qtd, custo_unit, saldo_depois, motivo, usuario) VALUES ($1,$2,'transferencia',$3,$4,$5,$6,$7)", [item, lugar, delta, i.custo_medio, saldo, motivo, usuario]);
  }
}
router.post('/transferencias', ESTOQUE, wrap(async (req, res) => {
  const b = req.body || {}, item = inteiro(b.item_id, 'Item'), qtd = positivo(b.qtd, 'Quantidade');
  await transacao(async (c) => transferir(c, { item, de: await almoxValido(c, inteiro(b.de, 'Origem')), para: await almoxValido(c, inteiro(b.para, 'Destino')), qtd, usuario: req.user.nome }));
  res.json({ ok: true });
}));

// lista paginada: a base tem milhares de produtos
const ITEM = `SELECT i.*,
    COALESCE((SELECT json_object_agg(s.almox_id, s.saldo) FROM saldos s WHERE s.item_id = i.id), '{}') AS saldos,
    COALESCE((SELECT json_object_agg(t.almox_id, t.q) FROM (SELECT x.almox_id, SUM(x.qtd) AS q FROM os_itens x JOIN ordens o ON o.id = x.os_id
      WHERE x.item_id = i.id AND x.destino = 'estoque' AND x.baixado_em IS NULL AND NOT x.removido AND o.status <> 'cancelada' GROUP BY x.almox_id) t), '{}') AS reservados,
    EXISTS (SELECT 1 FROM pedido_itens pi JOIN pedidos p ON p.id = pi.pedido_id WHERE pi.item_id = i.id AND p.entrada_em IS NULL AND p.etapa <> 'cancelado') AS em_compra
  FROM itens i`;
router.get('/itens', wrap(async (req, res) => {
  const f = req.query, where = ['i.ativo'], v = [];
  const p = (x) => '$' + v.push(x);
  if (f.id) where.push(`i.id = ${p(inteiro(f.id, 'Item'))}`);
  for (const t of txt(f.q, 80).split(/\s+/).filter(Boolean)) {
    const n = p(`%${t.replace(/[\\%_]/g, '\\$&')}%`);
    where.push(`(i.descricao ILIKE ${n} OR i.codigo ILIKE ${n} OR i.local ILIKE ${n})`);
  }
  if (f.categoria) where.push(`i.categoria = ${p(txt(f.categoria, 60))}`);
  // o saldo considerado é o do almoxarifado escolhido, ou o total
  const saldo = f.almox ? `COALESCE((SELECT s.saldo FROM saldos s WHERE s.item_id = i.id AND s.almox_id = ${p(inteiro(f.almox, 'Almoxarifado'))}), 0)` : 'i.saldo';
  if (f.situacao === 'saldo') where.push(`${saldo} > 0`);
  else if (f.situacao === 'zerado') where.push(`${saldo} = 0`);
  else if (f.situacao === 'baixo') where.push('i.minimo > 0 AND i.saldo < i.minimo');
  else if (f.almox) where.push(`${saldo} >= 0`);
  const filtro = where.join(' AND '), pagina = Math.max(1, Math.min(1000, parseInt(f.pagina, 10) || 1));
  const [total, lista] = await Promise.all([
    q(`SELECT COUNT(*)::int AS n FROM itens i WHERE ${filtro}`, v),
    q(`${ITEM} WHERE ${filtro} ORDER BY i.descricao, i.id LIMIT 50 OFFSET ${(pagina - 1) * 50}`, v),
  ]);
  res.json({ total: total.rows[0].n, pagina, itens: lista.rows });
}));
router.get('/almoxarifados', wrap(async (_req, res) => res.json((await q(`SELECT a.id, a.nome,
    COUNT(i.id)::int AS com_saldo
  FROM almoxarifados a LEFT JOIN saldos s ON s.almox_id = a.id AND s.saldo > 0 LEFT JOIN itens i ON i.id = s.item_id AND i.ativo GROUP BY a.id ORDER BY a.id`)).rows)));

router.get('/movimentos', BALCAO, wrap(async (_req, res) => res.json((await q(`SELECT m.*, i.descricao, i.unidade, a.nome AS almox FROM movimentos m JOIN itens i ON i.id = m.item_id LEFT JOIN almoxarifados a ON a.id = m.almox_id ORDER BY m.id DESC LIMIT 100`)).rows)));
router.post('/movimentos', ESTOQUE, wrap(async (req, res) => {
  const b = req.body || {}, tipo = um(b.tipo, ['entrada', 'saida', 'ajuste'], null), motivo = txt(b.motivo, 200);
  if (!tipo) throw erro(400, 'Informe o tipo');
  if (!motivo) throw erro(400, 'Informe o motivo');
  const item = inteiro(b.item_id, 'Item');
  let qtd;
  if (tipo === 'ajuste') { qtd = num(b.qtd); if (!qtd) throw erro(400, 'Ajuste: informe a diferença (ex.: -2 ou 3)'); } else qtd = positivo(b.qtd, 'Quantidade');
  await transacao(async (c) => movimentar(c, { item, almox: await almoxValido(c, b.almox_id), tipo, qtd, custo: naoNeg(b.custo, 'Custo'), motivo, usuario: req.user.nome }));
  res.json({ ok: true });
}));

// ---------- ordens de serviço ----------
async function criarPedido(c, { os, solicitante, itens }) {
  const id = (await c.query('INSERT INTO pedidos (ref, os_id, solicitante) VALUES ($1,$2,$3) RETURNING id', [crypto.randomUUID(), os || null, solicitante])).rows[0].id;
  for (const i of itens) await c.query('INSERT INTO pedido_itens (pedido_id, item_id, os_item_id, descricao, unidade, qtd) VALUES ($1,$2,$3,$4,$5,$6)', [id, i.item_id || null, i.os_item_id || null, i.descricao, i.unidade, i.qtd]);
  return id;
}
// Cada peça: o que há no estoque fica reservado para baixa; o que falta vai para Compras
// aceita 48,50 · 1.234,56 · 48.5
const dinheiro = (v, nome) => {
  let t = String(v ?? '').replace(/R\$|\s/g, '');
  if (t.includes(',') || /^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '').replace(',', '.');
  const n = Number(t);
  if (!t || !(n >= 0) || n > 99999999) throw erro(400, `${nome}: número inválido`);
  return n;
};
// feita: data de um serviço que já aconteceu (baixa o que houver no estoque e não pede compra)
async function incluirPecas(c, osId, pecas, solicitante, feita) {
  if (!Array.isArray(pecas) || pecas.length > 50) throw erro(400, 'Lista de peças inválida');
  const comprar = [];
  for (const p of pecas) {
    const qtd = positivo(p && p.qtd, 'Quantidade');
    let item = null;
    if (p.item_id) {
      item = (await c.query('SELECT id, descricao, unidade, custo_medio FROM itens WHERE id = $1 AND ativo FOR UPDATE', [inteiro(p.item_id, 'Item')])).rows[0];
      if (!item) throw erro(400, 'Item não encontrado');
    }
    const descricao = item ? item.descricao : txt(p.descricao, 200), unidade = item ? item.unidade : txt(p.unidade, 10) || 'un';
    if (!descricao) throw erro(400, 'Informe a peça');
    const valor = p.valor == null || p.valor === '' ? null : Math.round(dinheiro(p.valor, `${descricao}, valor`) * 100) / 100;
    if (item && valor > 0 && !item.custo_medio) await c.query('UPDATE itens SET custo_medio = $2 WHERE id = $1', [item.id, valor]);
    let doEstoque = 0, almox = null;
    if (item) {
      almox = await almoxValido(c, p.almox_id);
      doEstoque = Math.max(0, Math.min(qtd, arred(await saldoEm(c, item.id, almox) - await reservadoEm(c, item.id, almox))));
    }
    const inserir = async (destino, quantidade) => (await c.query('INSERT INTO os_itens (os_id, item_id, descricao, unidade, qtd, destino, almox_id, valor) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id',
      [osId, item ? item.id : null, descricao, unidade, quantidade, destino, destino === 'estoque' ? almox : null, valor])).rows[0].id;
    const linha = doEstoque > 0 ? await inserir('estoque', doEstoque) : null;
    const falta = Math.round((qtd - doEstoque) * 1000) / 1000;
    if (feita) {
      if (linha) {
        const custo = await movimentar(c, { item: item.id, almox, tipo: 'saida', qtd: doEstoque, os: osId, motivo: `OS ${osId}`, usuario: solicitante });
        await c.query('UPDATE os_itens SET baixado_em = now(), custo_unit = COALESCE(valor, $2) WHERE id = $1', [linha, custo]);
      }
      if (falta > 0) await c.query('UPDATE os_itens SET baixado_em = now(), custo_unit = COALESCE(valor, $2) WHERE id = $1', [await inserir('compra', falta), (item && item.custo_medio) || null]);
    } else if (falta > 0) comprar.push({ item_id: item && item.id, os_item_id: await inserir('compra', falta), descricao, unidade, qtd: falta });
  }
  if (comprar.length) {
    const pid = await criarPedido(c, { os: osId, solicitante, itens: comprar });
    await c.query('UPDATE os_itens SET pedido_id = $1 WHERE id = ANY($2)', [pid, comprar.map((x) => x.os_item_id)]);
  }
  return comprar.length;
}
const osAberta = async (c, id) => {
  const o = (await c.query('SELECT * FROM ordens WHERE id = $1 FOR UPDATE', [id])).rows[0];
  if (!o) throw erro(404, 'OS não encontrada');
  if (['concluida', 'cancelada'].includes(o.status)) throw erro(409, 'Esta OS já foi encerrada');
  return o;
};

const LISTA_OS = `SELECT o.*, v.placa, v.modelo, u.nome AS responsavel,
    (SELECT p.etapa FROM pedidos p WHERE p.os_id = o.id AND p.entrada_em IS NULL AND p.etapa <> 'cancelado' ORDER BY p.id DESC LIMIT 1) AS etapa_compra,
    EXISTS (SELECT 1 FROM os_tempos t WHERE t.os_id = o.id AND t.fim IS NULL) AS rodando,
    COALESCE((SELECT SUM(x.qtd * ${UNIT}) FROM os_itens x WHERE x.os_id = o.id AND ${CONTA('o')}), 0)::float AS custo
  FROM ordens o JOIN veiculos v ON v.id = o.veiculo_id LEFT JOIN usuarios u ON u.id = o.responsavel_id`;
const ORDEM = `ORDER BY (o.status IN ('concluida','cancelada')), CASE o.prioridade WHEN 'urgente' THEN 0 WHEN 'alta' THEN 1 ELSE 2 END, o.id DESC`;

router.get('/os', wrap(async (req, res) => {
  const minhas = req.user.perfil === 'mecanico' || req.query.minhas === '1';
  const r = minhas
    ? await q(`${LISTA_OS} WHERE o.status IN ('aberta','execucao') AND (o.responsavel_id = $1 OR o.responsavel_id IS NULL) ${ORDEM}`, [req.user.id])
    : await q(`${LISTA_OS} ${ORDEM} LIMIT 500`);
  res.json(r.rows);
}));
router.get('/os/:id', wrap(async (req, res) => {
  const id = inteiro(req.params.id, 'OS');
  const o = (await q(`${LISTA_OS} WHERE o.id = $1`, [id])).rows[0];
  if (!o) throw erro(404, 'OS não encontrada');
  const [itens, tempos, pedidos, fotos, servicosPneu, log, veiculo] = await Promise.all([
    q('SELECT x.*, a.nome AS almox FROM os_itens x LEFT JOIN almoxarifados a ON a.id = x.almox_id WHERE x.os_id = $1 AND NOT x.removido ORDER BY x.id', [id]),
    q('SELECT t.inicio, t.fim, t.usuario_id, u.nome FROM os_tempos t JOIN usuarios u ON u.id = t.usuario_id WHERE t.os_id = $1 ORDER BY t.id', [id]),
    q('SELECT id, numero_compras, etapa, fornecedor, erro, entrada_em, entrada_parcial, criado_em FROM pedidos WHERE os_id = $1 ORDER BY id', [id]),
    q('SELECT id, enviado_por FROM os_fotos WHERE os_id = $1 ORDER BY id', [id]),
    q('SELECT * FROM os_pneus WHERE os_id = $1 AND NOT removido ORDER BY id', [id]),
    q('SELECT quem, quando, texto FROM os_log WHERE os_id = $1 ORDER BY id DESC LIMIT 100', [id]),
    q('SELECT placa, tcfleet_nome, leitura FROM veiculos WHERE id = $1', [o.veiculo_id]),
  ]);
  res.json({ ...o, itens: itens.rows, tempos: tempos.rows, pedidos: pedidos.rows, fotos: fotos.rows, pneus: servicosPneu.rows, log: log.rows,
    leitura: veiculo.rows[0].leitura, medida: oleo.medidaDe(veiculo.rows[0]) });
}));
router.post('/os', wrap(async (req, res) => {
  const b = req.body || {};
  const tipo = um(b.tipo, ['oleo', 'preventiva', 'corretiva', 'pneu'], null);
  const servicos = tipo === 'pneu' && Array.isArray(b.pneus) ? b.pneus.slice(0, 22) : [];
  const descricao = txt(b.descricao, 2000) || pneus.resumo(servicos);
  if (!tipo) throw erro(400, 'Escolha o tipo da OS');
  if (!descricao) throw erro(400, 'Descreva o serviço ou o defeito');
  const veiculo = inteiro(b.veiculo_id, 'Veículo');
  const km = b.km === '' || b.km == null ? null : Math.round(dinheiro(b.km, 'Km'));
  const jaFeita = tipo === 'oleo' && !!b.ja_feita;
  if (jaFeita && !(km > 0)) throw erro(400, 'Informe o km (ou as horas) em que a troca foi feita');
  const feitaEm = jaFeita ? oleo.dataDe(b.data_troca) || new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }) : null;
  // mecânico abre para si; a chefia escolhe o responsável
  const resp = req.user.perfil === 'mecanico' ? req.user.id : b.responsavel_id ? inteiro(b.responsavel_id, 'Responsável') : null;
  const id = await transacao(async (c) => {
    if (!(await c.query('SELECT 1 FROM veiculos WHERE id = $1 AND ativo FOR UPDATE', [veiculo])).rows[0]) throw erro(400, 'Veículo não encontrado');
    if (jaFeita) {
      const aberta = (await c.query("SELECT id FROM ordens WHERE veiculo_id = $1 AND tipo = 'oleo' AND status IN ('aberta','execucao')", [veiculo])).rows[0];
      if (aberta) throw erro(409, `Este veículo já tem a OS #${String(aberta.id).padStart(4, '0')} de óleo aberta. Conclua ela informando o km`);
      await oleo.conferirKm(c, veiculo, km);
    }
    const os = (await c.query(`INSERT INTO ordens (tipo, veiculo_id, km, responsavel_id, prioridade, parado, foi_parado, descricao, aberta_por) VALUES ($1,$2,$3,$4,$5,$6,$6,$7,$8) RETURNING id`,
      [tipo, veiculo, km, resp, um(b.prioridade, ['normal', 'alta', 'urgente'], 'normal'), !!b.parado, descricao, req.user.nome])).rows[0].id;
    if (km) await c.query("UPDATE veiculos SET km = GREATEST(km, $2) WHERE id = $1 AND placa ~ '^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$'", [veiculo, km]);
    await incluirPecas(c, os, b.pecas || [], req.user.nome, feitaEm);
    if (jaFeita) {
      await c.query("UPDATE ordens SET status = 'concluida', parado = FALSE, foi_parado = FALSE, feita_em = $2, concluida_em = now() WHERE id = $1", [os, feitaEm]);
      await oleo.concluiu(c, { id: os, veiculo_id: veiculo, km, feita_em: feitaEm });
      await oleo.abrirOS(c);
    }
    if (servicos.length) await pneus.incluir(c, { id: os, veiculo_id: veiculo }, servicos);
    return os;
  });
  await sincronizarAgora();
  res.json({ ok: true, id });
}));
router.post('/os/:id/pecas', wrap(async (req, res) => {
  const id = inteiro(req.params.id, 'OS');
  await transacao(async (c) => { await osAberta(c, id); await incluirPecas(c, id, (req.body || {}).pecas, req.user.nome); });
  await sincronizarAgora();
  res.json({ ok: true });
}));
router.delete('/os/:id/pecas/:item', BALCAO, wrap(async (req, res) => {
  const id = inteiro(req.params.id, 'OS');
  await transacao(async (c) => {
    await osAberta(c, id);
    const r = await c.query("UPDATE os_itens SET removido = TRUE WHERE id = $1 AND os_id = $2 AND destino = 'estoque' AND baixado_em IS NULL", [inteiro(req.params.item, 'Peça'), id]);
    if (!r.rowCount) throw erro(409, 'Só dá para retirar peça do estoque que ainda não foi baixada');
  });
  res.json({ ok: true });
}));
// Baixa: a peça sai do estoque e entra no custo da OS
router.post('/os/:id/pecas/:item/baixa', ESTOQUE, wrap(async (req, res) => {
  const id = inteiro(req.params.id, 'OS'), linha = inteiro(req.params.item, 'Peça');
  await transacao(async (c) => {
    await osAberta(c, id);
    const x = (await c.query("SELECT * FROM os_itens WHERE id = $1 AND os_id = $2 AND destino = 'estoque' AND baixado_em IS NULL AND NOT removido FOR UPDATE", [linha, id])).rows[0];
    if (!x) throw erro(409, 'Esta peça já foi baixada ou não está no estoque');
    const custo = await movimentar(c, { item: x.item_id, almox: x.almox_id, tipo: 'saida', qtd: x.qtd, os: id, motivo: `OS ${id}`, usuario: req.user.nome });
    await c.query('UPDATE os_itens SET baixado_em = now(), custo_unit = COALESCE(valor, $2) WHERE id = $1', [linha, custo]);
  });
  res.json({ ok: true });
}));
const fecharTempos = (c, where, v) => c.query(`UPDATE os_tempos SET fim = now() WHERE fim IS NULL AND ${where}`, [v]);
router.post('/os/:id/acao', wrap(async (req, res) => {
  const id = inteiro(req.params.id, 'OS'), acao = (req.body || {}).acao, u = req.user;
  await transacao(async (c) => {
    const o = await osAberta(c, id);
    const meu = u.perfil !== 'mecanico' || !o.responsavel_id || o.responsavel_id === u.id;
    if (!meu) throw erro(403, 'Esta OS é de outra pessoa');
    if (acao === 'iniciar') {
      await fecharTempos(c, 'usuario_id = $1', u.id); // uma OS por vez
      await c.query('INSERT INTO os_tempos (os_id, usuario_id) VALUES ($1,$2)', [id, u.id]);
      await c.query("UPDATE ordens SET status = 'execucao', responsavel_id = COALESCE(responsavel_id, $2) WHERE id = $1", [id, u.id]);
    } else if (acao === 'pausar') {
      await c.query('UPDATE os_tempos SET fim = now() WHERE fim IS NULL AND os_id = $1 AND usuario_id = $2', [id, u.id]);
    } else if (acao === 'concluir') {
      const falta = (await c.query(`SELECT COUNT(*)::int AS n FROM os_itens x LEFT JOIN pedidos p ON p.id = x.pedido_id
        WHERE x.os_id = $1 AND NOT x.removido AND x.baixado_em IS NULL AND (x.destino = 'estoque' OR x.pedido_id IS NULL OR (p.entrada_em IS NULL AND p.etapa <> 'cancelado'))`, [id])).rows[0].n;
      if (falta) throw erro(409, `Há ${falta} peça(s) sem baixa ou ainda em compra`);
      await pneus.aplicar(c, o, u.nome);
      if (o.tipo === 'oleo') {
        const b = req.body || {}, v = (await c.query('SELECT leitura FROM veiculos WHERE id = $1', [o.veiculo_id])).rows[0];
        const informado = b.km != null && b.km !== '';
        const km = Math.round(informado ? dinheiro(b.km, 'Km da troca') : Math.max(v.leitura || 0, o.km || 0));
        if (informado) await oleo.conferirKm(c, o.veiculo_id, km);
        const feita = oleo.dataDe(b.data_troca);
        await c.query('UPDATE ordens SET km = $2, feita_em = $3 WHERE id = $1', [id, km || null, feita]);
        await oleo.concluiu(c, { ...o, km, feita_em: feita });
      }
      await fecharTempos(c, 'os_id = $1', id);
      await c.query("UPDATE ordens SET status = 'concluida', parado = FALSE, concluida_em = now(), solucao = $2 WHERE id = $1", [id, txt((req.body || {}).solucao, 2000)]);
    } else if (acao === 'cancelar') {
      if (!['admin', 'encarregado'].includes(u.perfil)) throw erro(403, 'Só o encarregado cancela OS');
      if ((await c.query('SELECT 1 FROM os_itens WHERE os_id = $1 AND baixado_em IS NOT NULL', [id])).rows[0]) throw erro(409, 'Há peça já baixada nesta OS');
      await fecharTempos(c, 'os_id = $1', id);
      await c.query("UPDATE ordens SET status = 'cancelada', parado = FALSE, concluida_em = now() WHERE id = $1", [id]);
    } else throw erro(400, 'Ação desconhecida');
  });
  if (acao === 'concluir') await oleo.recalcular();
  res.json({ ok: true });
}));
require('./editar')(router, { wrap, erro, inteiro, txt, um, positivo, naoNeg, dinheiro, saldoEm, reservadoEm, sincronizarAgora });
router.post('/os/:id/pneus', wrap(async (req, res) => {
  const id = inteiro(req.params.id, 'OS');
  await transacao(async (c) => {
    const o = await osAberta(c, id);
    if (o.tipo !== 'pneu') throw erro(409, 'Serviço de pneu só em OS do tipo Pneu');
    await pneus.incluir(c, o, (req.body || {}).pneus);
  });
  res.json({ ok: true });
}));
router.delete('/os/:id/pneus/:linha', wrap(async (req, res) => {
  const id = inteiro(req.params.id, 'OS');
  await transacao(async (c) => {
    await osAberta(c, id);
    await c.query('UPDATE os_pneus SET removido = TRUE WHERE id = $1 AND os_id = $2', [inteiro(req.params.linha, 'Serviço'), id]);
  });
  res.json({ ok: true });
}));
router.post('/os/:id/fotos', express.raw({ type: ['image/jpeg', 'image/png'], limit: '6mb' }), wrap(async (req, res) => {
  const id = inteiro(req.params.id, 'OS'), b = req.body;
  const tipo = Buffer.isBuffer(b) && b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg' : Buffer.isBuffer(b) && b.slice(1, 4).toString() === 'PNG' ? 'image/png' : null;
  if (!tipo) throw erro(400, 'Envie uma foto JPG ou PNG');
  await transacao(async (c) => {
    await osAberta(c, id);
    if ((await c.query('SELECT COUNT(*)::int AS n FROM os_fotos WHERE os_id = $1', [id])).rows[0].n >= 10) throw erro(400, 'Máximo de 10 fotos por OS');
    await c.query('INSERT INTO os_fotos (os_id, mimetype, conteudo, enviado_por) VALUES ($1,$2,$3,$4)', [id, tipo, b, req.user.nome]);
  });
  res.json({ ok: true });
}));
router.get('/fotos/:id', wrap(async (req, res) => {
  const f = (await q('SELECT mimetype, conteudo FROM os_fotos WHERE id = $1', [inteiro(req.params.id, 'Foto')])).rows[0];
  if (!f) throw erro(404, 'Foto não encontrada');
  res.type(f.mimetype).send(f.conteudo);
}));

// ---------- pedidos de compra ----------
router.get('/pedidos', BALCAO, wrap(async (_req, res) => {
  await sincronizarAgora();
  res.json((await q(`SELECT p.*, v.placa,
      (SELECT json_agg(json_build_object('id', i.id, 'descricao', i.descricao, 'unidade', i.unidade, 'qtd', i.qtd, 'qtd_recebida', i.qtd_recebida) ORDER BY i.id) FROM pedido_itens i WHERE i.pedido_id = p.id) AS itens
    FROM pedidos p LEFT JOIN ordens o ON o.id = p.os_id LEFT JOIN veiculos v ON v.id = o.veiculo_id ORDER BY (p.entrada_em IS NOT NULL OR p.etapa = 'cancelado'), p.id DESC LIMIT 200`)).rows);
}));
router.post('/pedidos', ESTOQUE, wrap(async (req, res) => {
  const lista = (req.body || {}).itens;
  if (!Array.isArray(lista) || !lista.length || lista.length > 50) throw erro(400, 'Informe os itens');
  await transacao(async (c) => {
    const itens = [];
    for (const p of lista) {
      const qtd = positivo(p && p.qtd, 'Quantidade');
      const i = p.item_id ? (await c.query('SELECT id, descricao, unidade FROM itens WHERE id = $1', [inteiro(p.item_id, 'Item')])).rows[0] : null;
      if (p.item_id && !i) throw erro(400, 'Item não encontrado');
      const descricao = i ? i.descricao : txt(p.descricao, 200);
      if (!descricao) throw erro(400, 'Informe o item');
      itens.push({ item_id: i && i.id, descricao, unidade: i ? i.unidade : txt(p.unidade, 10) || 'un', qtd });
    }
    await criarPedido(c, { solicitante: req.user.nome, itens });
  });
  await sincronizarAgora();
  res.json({ ok: true });
}));
// Conferência: o que chegou entra no estoque; a peça de uma OS fica pronta para baixa
router.post('/pedidos/:id/entrada', ESTOQUE, wrap(async (req, res) => {
  const id = inteiro(req.params.id, 'Pedido'), lista = (req.body || {}).itens;
  if (!Array.isArray(lista)) throw erro(400, 'Informe o que chegou');
  await transacao(async (c) => {
    const p = (await c.query('SELECT * FROM pedidos WHERE id = $1 FOR UPDATE', [id])).rows[0];
    if (!p) throw erro(404, 'Pedido não encontrado');
    if (p.entrada_em) throw erro(409, 'A entrada deste pedido já foi feita');
    if (!['entrega', 'recebido'].includes(p.etapa)) throw erro(409, 'O pedido ainda não foi aprovado no Compras');
    const linhas = (await c.query('SELECT * FROM pedido_itens WHERE pedido_id = $1 ORDER BY id', [id])).rows;
    const almox = await almoxValido(c, (req.body || {}).almox_id);
    let parcial = false, total = 0;
    for (const l of linhas) {
      const chegou = lista.find((x) => Number(x.id) === l.id) || {};
      const qtd = naoNeg(chegou.qtd, l.descricao), custo = naoNeg(chegou.custo, 'Custo');
      if (qtd < l.qtd) parcial = true;
      total += qtd;
      let item = l.item_id;
      // peça que ainda não existia no estoque é cadastrada agora
      if (!item && qtd > 0) item = (await c.query('INSERT INTO itens (descricao, unidade) VALUES ($1,$2) RETURNING id', [l.descricao, l.unidade])).rows[0].id;
      if (qtd > 0 && custo > 0 && l.os_item_id) await c.query('UPDATE os_itens SET valor = $2 WHERE id = $1', [l.os_item_id, custo]);
      if (qtd > 0) await movimentar(c, { item, almox, tipo: 'entrada', qtd, custo, pedido: id, os: p.os_id, motivo: `Pedido ${p.numero_compras}`, usuario: req.user.nome });
      await c.query('UPDATE pedido_itens SET qtd_recebida = $2, item_id = $3 WHERE id = $1', [l.id, qtd, item]);
      if (l.os_item_id) {
        if (!qtd) await c.query('UPDATE os_itens SET pedido_id = NULL WHERE id = $1', [l.os_item_id]); // não veio: fica pendente na OS
        const os = (await c.query('SELECT o.status FROM ordens o JOIN os_itens x ON x.os_id = o.id WHERE x.id = $1', [l.os_item_id])).rows[0];
        const usa = Math.min(qtd, l.qtd), resta = Math.round((l.qtd - usa) * 1000) / 1000;
        if (usa > 0 && os.status !== 'cancelada') {
          await c.query("UPDATE os_itens SET destino = 'estoque', qtd = $2, item_id = $3, almox_id = $4 WHERE id = $1", [l.os_item_id, usa, item, almox]);
          // o que não veio continua aparecendo na OS como pendência de compra
          if (resta > 0) await c.query(`INSERT INTO os_itens (os_id, item_id, descricao, unidade, qtd, destino, valor)
                                        SELECT os_id, $2, descricao, unidade, $3, 'compra', valor FROM os_itens WHERE id = $1`, [l.os_item_id, item, resta]);
        }
      }
    }
    if (!total) throw erro(400, 'Informe a quantidade que chegou');
    await c.query('UPDATE pedidos SET entrada_em = now(), entrada_por = $2, entrada_parcial = $3 WHERE id = $1', [id, req.user.nome, parcial]);
  });
  await sincronizarAgora();
  res.json({ ok: true });
}));
// Pedir de novo uma peça que ficou pendente (entrega parcial ou pedido recusado)
router.post('/os/:id/repedir', BALCAO, wrap(async (req, res) => {
  const id = inteiro(req.params.id, 'OS');
  await transacao(async (c) => {
    await osAberta(c, id);
    const soltas = (await c.query(`SELECT x.* FROM os_itens x LEFT JOIN pedidos p ON p.id = x.pedido_id
      WHERE x.os_id = $1 AND x.destino = 'compra' AND NOT x.removido AND (x.pedido_id IS NULL OR p.etapa = 'cancelado')`, [id])).rows;
    if (!soltas.length) throw erro(409, 'Não há peça pendente para pedir de novo');
    const pid = await criarPedido(c, { os: id, solicitante: req.user.nome, itens: soltas.map((x) => ({ item_id: x.item_id, os_item_id: x.id, descricao: x.descricao, unidade: x.unidade, qtd: x.qtd })) });
    await c.query('UPDATE os_itens SET pedido_id = $1 WHERE id = ANY($2)', [pid, soltas.map((x) => x.id)]);
  });
  await sincronizarAgora();
  res.json({ ok: true });
}));

// ---------- pneus ----------
pneus.rotas(router, { wrap, inteiro, so });
oleo.rotas(router, { wrap, inteiro, so });

// ---------- painel, busca e preenchimento automático ----------
require('./consultas')(router, { wrap, erro, inteiro, txt, BALCAO, LISTA_OS, ORDEM });

module.exports = router;
