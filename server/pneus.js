'use strict';
// Pneus pelo número de fogo: posições, serviços da OS e o que acontece quando ela é concluída.
const { q, transacao } = require('./db');

const POSICOES = {
  '1E': 'Eixo 1 esquerdo', '1D': 'Eixo 1 direito',
  '2EE': 'Eixo 2 esquerdo externo', '2EI': 'Eixo 2 esquerdo interno', '2DI': 'Eixo 2 direito interno', '2DE': 'Eixo 2 direito externo',
  '3EE': 'Eixo 3 esquerdo externo', '3EI': 'Eixo 3 esquerdo interno', '3DI': 'Eixo 3 direito interno', '3DE': 'Eixo 3 direito externo',
  EST: 'Estepe',
};
const SERVICOS = { trocar: 'Trocar', rodizio: 'Rodízio', conserto: 'Conserto', recapagem: 'Recapagem', descarte: 'Descarte' };
const erro = (status, msg) => Object.assign(new Error(msg), { status });
const txt = (v, max = 200) => String(v ?? '').trim().slice(0, max);
const fogoDe = (v) => txt(v, 20).toUpperCase().replace(/\s+/g, '');
const decimal = (v, nome) => {
  const t = txt(v, 20).replace(',', '.'); if (!t) return null;
  const n = Number(t); if (!Number.isFinite(n) || n < 0 || n > 9999999) throw erro(400, `${nome}: número inválido`); return n;
};
const cabe = (posicao, config) => posicao in POSICOES && !(config === 6 && posicao.startsWith('3'));

const porFogo = async (c, fogo) => (await c.query('SELECT * FROM pneus WHERE fogo = $1 FOR UPDATE', [fogo])).rows[0];
const naPosicao = async (c, veiculo, posicao) => (await c.query("SELECT * FROM pneus WHERE veiculo_id = $1 AND posicao = $2 AND situacao = 'uso' FOR UPDATE", [veiculo, posicao])).rows[0];
const evento = (c, pneu, tipo, x) => c.query('INSERT INTO pneu_eventos (pneu_id, os_id, tipo, veiculo_id, posicao, km, sulco, detalhe, usuario) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
  [pneu, x.os || null, tipo, x.veiculo || null, x.posicao || null, x.km || null, x.sulco ?? null, x.detalhe || null, x.usuario]);
// tira do veículo somando o que rodou desde a instalação
async function retirar(c, p, situacao, km) {
  const rodou = km && p.km_instalado ? Math.max(0, km - p.km_instalado) : 0;
  await c.query('UPDATE pneus SET situacao = $2, veiculo_id = NULL, posicao = NULL, km_instalado = NULL, km_rodado = km_rodado + $3 WHERE id = $1', [p.id, situacao, rodou]);
}
const instalar = (c, id, veiculo, posicao, km) => c.query("UPDATE pneus SET situacao = 'uso', veiculo_id = $2, posicao = $3, km_instalado = $4 WHERE id = $1", [id, veiculo, posicao, km]);

// confere e grava os serviços de pneu pedidos numa OS
async function incluir(c, os, lista) {
  if (!Array.isArray(lista) || lista.length > 22) throw erro(400, 'Lista de serviços de pneu inválida');
  const config = (await c.query('SELECT pneus_config FROM veiculos WHERE id = $1', [os.veiculo_id])).rows[0].pneus_config;
  const ja = (await c.query('SELECT posicao, destino, sai_fogo, entra_fogo FROM os_pneus WHERE os_id = $1 AND NOT removido', [os.id])).rows;
  const posicoes = new Set(ja.flatMap((x) => [x.posicao, x.destino]).filter(Boolean)), fogos = new Set(ja.flatMap((x) => [x.sai_fogo, x.entra_fogo]).filter(Boolean));
  for (const s of lista) {
    const posicao = txt(s && s.posicao, 4), servico = txt(s && s.servico, 20);
    if (!cabe(posicao, config)) throw erro(400, 'Posição de pneu inválida para este veículo');
    if (!(servico in SERVICOS)) throw erro(400, 'Serviço de pneu inválido');
    const nome = POSICOES[posicao];
    const atual = await naPosicao(c, os.veiculo_id, posicao);
    let sai = fogoDe(s.sai), entra = servico === 'rodizio' ? '' : fogoDe(s.entra), destino = null;
    if (atual) {
      if (sai && sai !== atual.fogo) throw erro(409, `${nome}: o pneu registrado aí é o ${atual.fogo}`);
      sai = atual.fogo;
    } else if (sai) {
      const p = await porFogo(c, sai);
      if (p && p.situacao === 'uso') throw erro(409, `O pneu ${sai} está registrado em outra posição`);
      if (p && p.situacao !== 'estoque') throw erro(409, `O pneu ${sai} está como ${p.situacao}`);
    }
    if (!sai && (servico !== 'trocar' || !entra)) throw erro(400, `${nome}: informe o número de fogo`);
    if (servico === 'trocar' && !entra) throw erro(400, `${nome}: escolha o pneu que entra`);
    if (entra) {
      const p = await porFogo(c, entra);
      if (!p) throw erro(400, `Pneu ${entra} não cadastrado. Cadastre em Pneus.`);
      if (p.situacao !== 'estoque' || entra === sai) throw erro(409, `O pneu ${entra} não está no estoque`);
    }
    if (servico === 'rodizio') {
      destino = txt(s.destino, 4);
      if (!cabe(destino, config) || destino === posicao) throw erro(400, `${nome}: escolha para onde o pneu vai`);
    }
    for (const p of [posicao, destino].filter(Boolean)) { if (posicoes.has(p)) throw erro(409, `${POSICOES[p]} já tem serviço nesta OS`); posicoes.add(p); }
    for (const f of [sai, entra].filter(Boolean)) { if (fogos.has(f)) throw erro(409, `O pneu ${f} aparece duas vezes nesta OS`); fogos.add(f); }
    await c.query('INSERT INTO os_pneus (os_id, posicao, servico, sai_fogo, entra_fogo, destino, sulco, motivo) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
      [os.id, posicao, servico, sai || null, entra || null, destino, decimal(s.sulco, 'Sulco'), txt(s.motivo, 100) || null]);
  }
}
const resumo = (lista) => lista.map((s) => `${SERVICOS[s.servico] || 'Pneu'} ${(POSICOES[s.posicao] || '').toLowerCase()}`).join('; ').slice(0, 2000);

// ao concluir a OS, os pneus mudam de lugar
async function aplicar(c, os, usuario) {
  const lista = (await c.query('SELECT * FROM os_pneus WHERE os_id = $1 AND NOT removido ORDER BY id', [os.id])).rows;
  const km = os.km || null;
  for (const s of lista) {
    const nome = POSICOES[s.posicao], base = { os: os.id, veiculo: os.veiculo_id, km, usuario, detalhe: s.motivo };
    let sai = await naPosicao(c, os.veiculo_id, s.posicao);
    if (sai && sai.fogo !== s.sai_fogo) throw erro(409, `${nome}: o pneu mudou desde que a OS foi aberta. Retire este serviço e lance de novo.`);
    if (!sai && s.sai_fogo) {
      // primeira vez que este pneu aparece: passa a existir no cadastro, já nesta posição
      sai = await porFogo(c, s.sai_fogo);
      if (sai && sai.situacao !== 'estoque') throw erro(409, `O pneu ${s.sai_fogo} não está mais disponível`);
      if (!sai) sai = (await c.query('INSERT INTO pneus (fogo) VALUES ($1) RETURNING *', [s.sai_fogo])).rows[0];
      await instalar(c, sai.id, os.veiculo_id, s.posicao, km);
      sai = await porFogo(c, s.sai_fogo);
    }
    if (sai && s.sulco != null) await c.query('UPDATE pneus SET sulco = $2 WHERE id = $1', [sai.id, s.sulco]);
    if (s.servico === 'rodizio') {
      const outro = await naPosicao(c, os.veiculo_id, s.destino);
      await retirar(c, sai, 'estoque', km);
      if (outro) { await retirar(c, outro, 'estoque', km); await instalar(c, outro.id, os.veiculo_id, s.posicao, km); await evento(c, outro.id, 'rodízio', { ...base, posicao: s.posicao }); }
      await instalar(c, sai.id, os.veiculo_id, s.destino, km);
      await evento(c, sai.id, 'rodízio', { ...base, posicao: s.destino, sulco: s.sulco });
      continue;
    }
    if (sai) {
      const vai = { trocar: ['estoque', 'retirado'], conserto: ['conserto', 'enviado para conserto'], recapagem: ['recapagem', 'enviado para recapagem'], descarte: ['descartado', 'descartado'] }[s.servico];
      // conserto feito na hora, sem pneu substituto, não tira o pneu do veículo
      if (s.servico === 'conserto' && !s.entra_fogo) await evento(c, sai.id, 'conserto no veículo', { ...base, posicao: s.posicao, sulco: s.sulco });
      else { await retirar(c, sai, vai[0], km); await evento(c, sai.id, vai[1], { ...base, posicao: s.posicao, sulco: s.sulco }); }
    }
    if (s.entra_fogo) {
      const p = await porFogo(c, s.entra_fogo);
      if (!p || p.situacao !== 'estoque') throw erro(409, `O pneu ${s.entra_fogo} não está mais no estoque`);
      await instalar(c, p.id, os.veiculo_id, s.posicao, km);
      await evento(c, p.id, 'instalado', { ...base, posicao: s.posicao, sulco: p.sulco, detalhe: null });
    }
  }
}

const LISTA = 'SELECT p.*, v.placa FROM pneus p LEFT JOIN veiculos v ON v.id = p.veiculo_id';
function rotas(router, { wrap, inteiro, so }) {
  const GESTAO = so('encarregado', 'almoxarife');
  router.get('/pneus', wrap(async (_req, res) => res.json((await q(`${LISTA} ORDER BY p.fogo`)).rows)));
  router.get('/pneus/:id', wrap(async (req, res) => {
    const id = inteiro(req.params.id, 'Pneu');
    const p = (await q(`${LISTA} WHERE p.id = $1`, [id])).rows[0];
    if (!p) throw erro(404, 'Pneu não encontrado');
    res.json({ ...p, eventos: (await q('SELECT e.*, v.placa FROM pneu_eventos e LEFT JOIN veiculos v ON v.id = e.veiculo_id WHERE e.pneu_id = $1 ORDER BY e.id DESC LIMIT 50', [id])).rows });
  }));
  router.post('/veiculos/:id/eixos', wrap(async (req, res) => {
    const id = inteiro(req.params.id, 'Veículo'), config = Number((req.body || {}).config);
    if (![6, 10].includes(config)) throw erro(400, 'Escolha 6 ou 10 pneus');
    if (config === 6 && (await q("SELECT 1 FROM pneus WHERE veiculo_id = $1 AND posicao LIKE '3%'", [id])).rows[0]) throw erro(409, 'Há pneus registrados no eixo 3');
    await q('UPDATE veiculos SET pneus_config = $2 WHERE id = $1', [id, config]);
    res.json({ ok: true });
  }));
  router.post('/pneus', GESTAO, wrap(async (req, res) => {
    const b = req.body || {}, fogo = fogoDe(b.fogo);
    if (!fogo) throw erro(400, 'Informe o número de fogo');
    const v = [fogo, txt(b.marca, 60), txt(b.medida, 40), decimal(b.sulco, 'Sulco'), Math.round(decimal(b.recapagens, 'Recapagens') || 0), decimal(b.custo, 'Custo') || 0];
    await transacao(async (c) => {
      if (b.id) return c.query('UPDATE pneus SET fogo=$1, marca=$2, medida=$3, sulco=$4, recapagens=$5, custo=$6 WHERE id=$7', [...v, inteiro(b.id, 'Pneu')]);
      const id = (await c.query('INSERT INTO pneus (fogo, marca, medida, sulco, recapagens, custo) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id', v)).rows[0].id;
      return evento(c, id, 'cadastro', { usuario: req.user.nome, sulco: v[3] });
    });
    res.json({ ok: true });
  }));
  // voltou do conserto/recapagem, descarte no estoque ou medição de sulco
  router.post('/pneus/:id/acao', GESTAO, wrap(async (req, res) => {
    const id = inteiro(req.params.id, 'Pneu'), b = req.body || {};
    await transacao(async (c) => {
      const p = (await c.query('SELECT * FROM pneus WHERE id = $1 FOR UPDATE', [id])).rows[0];
      if (!p) throw erro(404, 'Pneu não encontrado');
      const sulco = decimal(b.sulco, 'Sulco'), custo = decimal(b.custo, 'Custo') || 0, usuario = req.user.nome;
      if (b.acao === 'voltou') {
        if (!['conserto', 'recapagem'].includes(p.situacao)) throw erro(409, 'Este pneu não está fora');
        await c.query("UPDATE pneus SET situacao = 'estoque', sulco = COALESCE($2, sulco), custo = custo + $3, recapagens = recapagens + $4 WHERE id = $1", [id, sulco, custo, p.situacao === 'recapagem' ? 1 : 0]);
        await evento(c, id, `voltou de ${p.situacao}`, { usuario, sulco, detalhe: custo ? `custo R$ ${custo.toFixed(2)}` : null });
      } else if (b.acao === 'medir') {
        if (sulco === null) throw erro(400, 'Informe o sulco');
        await c.query('UPDATE pneus SET sulco = $2 WHERE id = $1', [id, sulco]);
        await evento(c, id, 'medição de sulco', { usuario, sulco, veiculo: p.veiculo_id, posicao: p.posicao });
      } else if (b.acao === 'descartar') {
        if (p.situacao === 'uso') throw erro(409, 'Pneu em uso: descarte por uma OS');
        await c.query("UPDATE pneus SET situacao = 'descartado' WHERE id = $1", [id]);
        await evento(c, id, 'descartado', { usuario, detalhe: txt(b.motivo, 100) });
      } else throw erro(400, 'Ação desconhecida');
    });
    res.json({ ok: true });
  }));
}
module.exports = { POSICOES, SERVICOS, cabe, fogoDe, incluir, aplicar, resumo, rotas, evento };
