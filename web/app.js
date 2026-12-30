'use strict';
const app = document.getElementById('app');
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (s, el = document) => el.querySelector(s), $$ = (s, el = document) => [...el.querySelectorAll(s)];
const brl = (v) => 'R$ ' + Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const n = (v) => Number(v || 0).toLocaleString('pt-BR');
const nOS = (id) => '#' + String(id).padStart(4, '0');
const data = (d) => (d ? new Date(d).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');
const TIPO = { oleo: 'Troca de óleo', preventiva: 'Preventiva', corretiva: 'Corretiva', pneu: 'Pneu' };
const PERFIL = { admin: 'Administrador', encarregado: 'Encarregado', almoxarife: 'Almoxarife', mecanico: 'Mecânico / borracheiro' };
const ETAPAS = [['enviando', 'Enviado'], ['assinatura', 'Assinatura'], ['cotacao', 'Cotação'], ['aprovacao', 'Aprovação'], ['entrega', 'Entrega'], ['estoque', 'No estoque']];
let eu = null, base = null;
const ler = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const guardar = (k, v) => { try { localStorage.setItem(k, v); } catch { /* sem armazenamento */ } };
const numero = (t) => { let x = String(t ?? '').replace(/R\$|\s/g, ''); if (x.includes(',')) x = x.replace(/\./g, '').replace(',', '.'); return Number(x) || 0; };
const dec = (v) => Number(v).toFixed(2).replace('.', ',');
const hojeBR = () => new Date().toLocaleDateString('pt-BR');
const diaBR = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');
const semAcento = (t) => String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

async function api(url, opt = {}) {
  const r = await fetch('/api' + url, { method: opt.method || (opt.json || opt.body ? 'POST' : 'GET'),
    headers: opt.json ? { 'content-type': 'application/json' } : opt.tipo ? { 'content-type': opt.tipo } : {},
    body: opt.json ? JSON.stringify(opt.json) : opt.body });
  const d = await r.json().catch(() => ({}));
  if (r.status === 401 && url !== '/login') { eu = null; telaLogin(); throw new Error('Sessão expirada. Entre novamente.'); }
  if (!r.ok) throw new Error(d.erro || 'Erro ' + r.status);
  return d;
}
function aviso(t) { const e = document.createElement('div'); e.className = 'aviso'; e.textContent = t; document.body.appendChild(e); setTimeout(() => e.remove(), 4000); }
// executa uma ação de botão, sem clique duplo, e recarrega a tela
const clique = (el, fn) => el && (el.onclick = async () => { el.disabled = true; try { if ((await fn()) !== false) await tela(); } catch (e) { aviso(e.message); } el.disabled = false; });
const pode = (...p) => eu.perfil === 'admin' || p.includes(eu.perfil);

function modal(titulo, html, salvar) {
  const m = document.createElement('div'); m.className = 'modal';
  m.innerHTML = `<div><h2>${esc(titulo)}</h2><form>${html}<div class="linha"><button class="btn">Salvar</button><button type="button" class="btn sec" data-x>Fechar</button></div></form></div>`;
  document.body.appendChild(m);
  $('[data-x]', m).onclick = () => m.remove();
  $('form', m).onsubmit = async (ev) => {
    ev.preventDefault(); const b = $('form .btn:not([type])', m); b.disabled = true;
    try { await salvar(Object.fromEntries(new FormData(ev.target)), m); m.remove(); await tela(); } catch (e) { aviso(e.message); b.disabled = false; }
  };
  return m;
}
const campo = (nome, rotulo, valor = '', extra = '') => `<label>${rotulo}<input name="${nome}" value="${esc(valor)}" ${extra}></label>`;
const opcoes = (lista, sel) => lista.map(([v, t]) => `<option value="${esc(v)}" ${String(v) === String(sel ?? '') ? 'selected' : ''}>${esc(t)}</option>`).join('');
const selecao = (nome, rotulo, lista, sel) => `<label>${rotulo}<select name="${nome}">${opcoes(lista, sel)}</select></label>`;
const tabela = (cab, linhas, vazio) => (linhas.length ? `<div class="tab"><table><tr>${cab.map((c) => `<th>${c}</th>`).join('')}</tr>${linhas.join('')}</table></div>` : `<p class="sub">${vazio}</p>`);

const statusOS = (o) => {
  if (o.status === 'concluida') return '<span class="tag ok">Concluída</span>';
  if (o.status === 'cancelada') return '<span class="tag">Cancelada</span>';
  if (o.etapa_compra) return `<span class="tag at">Peça: ${esc((ETAPAS.find((e) => e[0] === (o.etapa_compra === 'recebido' ? 'entrega' : o.etapa_compra)) || [0, o.etapa_compra])[1])}</span>`;
  return o.status === 'execucao' ? `<span class="tag ok">${o.rodando ? 'Em execução' : 'Pausada'}</span>` : '<span class="tag">Aberta</span>';
};
const prio = (o) => (o.prioridade === 'normal' ? '' : ` <span class="tag ruim">${o.prioridade}</span>`) + (o.parado ? ' <span class="tag ruim">parado</span>' : '');
const barra = (p) => {
  if (p.etapa === 'cancelado') return '<span class="tag ruim">Recusado / cancelado no Compras</span>';
  const atual = p.entrada_em ? 5 : Math.max(0, ETAPAS.findIndex((e) => e[0] === (p.etapa === 'recebido' ? 'entrega' : p.etapa)));
  return `<div class="etapas">${ETAPAS.map((e, i) => `<span class="${i === atual ? 'a' : i < atual ? 'f' : ''}">${e[1]}</span>`).join('')}</div>${p.erro ? `<div class="sub">Ainda não chegou ao Compras (${esc(p.erro)}). O sistema tenta de novo sozinho.</div>` : ''}`;
};
const linhaOS = (o) => `<tr data-linha data-ir="#/os/${o.id}" data-tipo="${o.tipo}" data-situacao="${o.etapa_compra && !['concluida', 'cancelada'].includes(o.status) ? 'compra' : o.status}"><td><a href="#/os/${o.id}"><b>${nOS(o.id)}</b></a></td><td>${esc(o.placa)}<div class="sub">${esc(o.modelo)}</div></td><td>${TIPO[o.tipo]}<div class="sub">${esc(o.descricao.slice(0, 80))}</div></td><td>${esc(o.responsavel || '—')}</td><td>${statusOS(o)}${prio(o)}</td><td class="sub">${data(o.aberta_em)}</td></tr>`;
const CAB_OS = ['OS', 'Veículo', 'Serviço', 'Responsável', 'Situação', 'Aberta em'];

function telaLogin() {
  app.innerHTML = `<div class="login"><img src="/logo.png" alt="Grupo AA Alternativa"><form class="card"><h2>Oficina AA</h2>${campo('username', 'Usuário', '', 'autocomplete="username" required')}${campo('senha', 'Senha', '', 'type="password" autocomplete="current-password" required')}<button class="btn">Entrar</button></form></div>`;
  $('form').onsubmit = async (e) => {
    e.preventDefault();
    try { eu = await api('/login', { json: Object.fromEntries(new FormData(e.target)) }); location.hash = ''; await tela(); } catch (er) { aviso(er.message); }
  };
}

const ICONES = {
  oleo: 'M12 3c4 5 6 8 6 11a6 6 0 11-12 0c0-3 2-6 6-11z',
  pneus: 'M12 3a9 9 0 100 18 9 9 0 000-18zM12 8a4 4 0 100 8 4 4 0 000-8z',
  painel: 'M4 4h7v7H4zM13 4h7v4h-7zM13 10h7v10h-7zM4 13h7v7H4z', os: 'M7 3h10v3H7zM5 5h14v16H5zM8 11h8M8 15h6', minhas: 'M7 3h10v3H7zM5 5h14v16H5zM8 11h8M8 15h6',
  nova: 'M12 5v14M5 12h14', veiculos: 'M2 7h12v9H2zM14 10h5l3 3v3h-8M6 19a2 2 0 100-4 2 2 0 000 4zM17 19a2 2 0 100-4 2 2 0 000 4z',
  almox: 'M3 8l9-5 9 5v8l-9 5-9-5zM3 8l9 5 9-5M12 13v8', compras: 'M3 4h3l2 11h10l2-8H7M10 20a1 1 0 100-2 1 1 0 000 2zM17 20a1 1 0 100-2 1 1 0 000 2z',
  usuarios: 'M12 12a4 4 0 100-8 4 4 0 000 8zM4 21c0-4 4-6 8-6s8 2 8 6',
};
const icone = (r) => `<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="${ICONES[r]}"/></svg>`;
function menu(rota, cont) {
  const itens = eu.perfil === 'mecanico'
    ? [['minhas', 'Minhas OS'], ['nova', 'Abrir OS']]
    : [['painel', 'Painel'], ['os', 'Ordens de serviço'], ['veiculos', 'Veículos e máquinas'], ['pneus', 'Pneus'], ['oleo', 'Troca de óleo'], ['almox', 'Almoxarifado'], ['compras', 'Pedidos de compra'], ...(eu.perfil === 'admin' ? [['usuarios', 'Usuários']] : [])];
  const atual = rota === 'nova' && eu.perfil !== 'mecanico' ? 'os' : rota;
  return `<nav id="lado" aria-label="Menu"><div class="marca"><img src="/logo.png" alt="Grupo AA Alternativa"><span>Oficina e Almoxarifado</span></div>
    ${itens.map(([r, t]) => `<a href="#/${r}" class="${atual === r ? 'on' : ''}" title="${t}">${icone(r)}<span>${t}</span>${cont[r] ? `<em>${cont[r]}</em>` : ''}</a>`).join('')}
    <div class="fim"><button id="recolher" title="Recolher ou abrir o menu"><b aria-hidden="true">«</b><span>Recolher menu</span></button><button id="senha"><span>${esc(eu.nome)} · senha</span></button><button id="sair"><span>Sair</span></button></div></nav>
    <div class="veu" id="veu"></div>`;
}
const barraTopo = '<div class="barratopo"><button id="abrir" class="btn sec" aria-label="Abrir menu">☰</button><div class="busca"><input type="search" id="geral" placeholder="Buscar placa, OS, peça ou pedido" aria-label="Buscar em todo o sistema" autocomplete="off"><div id="achados" hidden></div></div></div>';
function ligarBusca() {
  const campoB = $('#geral'), caixa = $('#achados'); let espera = null, vez = 0;
  const grupo = (t, lista) => (lista.length ? `<div class="sub">${t}</div>${lista.join('')}` : '');
  const buscar = async () => {
    const termo = campoB.value.trim(), minha = ++vez;
    if (termo.length < 2) { caixa.hidden = true; return; }
    try {
      const d = await api('/busca?q=' + encodeURIComponent(termo));
      if (minha !== vez) return;
      caixa.innerHTML = grupo('Veículos', d.veiculos.map((v) => `<a href="#/veiculos/${v.id}"><b>${esc(v.placa)}</b> ${esc(v.tipo)} · ${esc(v.modelo)}</a>`))
        + grupo('Ordens de serviço', d.os.map((o) => `<a href="#/os/${o.id}"><b>${nOS(o.id)}</b> ${esc(o.placa)} · ${esc(o.descricao.slice(0, 50))}</a>`))
        + grupo('Peças', d.itens.map((i) => `<a href="#/almox/${i.id}"><b>${esc(i.descricao)}</b> · ${n(i.saldo)} ${esc(i.unidade)}</a>`))
        + grupo('Pneus', (d.pneus || []).map((p) => `<a href="#/pneus/${p.id}"><b>Pneu ${esc(p.fogo)}</b> ${esc(p.placa || SITPNEU[p.situacao])}</a>`))
        + grupo('Pedidos', d.pedidos.map((p) => `<a href="${p.os_id ? '#/os/' + p.os_id : '#/compras'}"><b>${esc(p.numero_compras || 'aguardando envio')}</b></a>`)) || '<div class="sub">Nada encontrado.</div>';
      caixa.hidden = false;
    } catch (e) { aviso(e.message); }
  };
  campoB.oninput = () => { clearTimeout(espera); espera = setTimeout(buscar, 250); };
  campoB.onkeydown = (e) => { if (e.key === 'Escape') caixa.hidden = true; };
  campoB.onblur = () => setTimeout(() => { caixa.hidden = true; }, 200);
}

function editarVeiculo(v, tipos) {
  const extras = [['empresa', 'Empresa'], ['setor', 'Setor'], ['ano', 'Ano'], ['cor', 'Cor'], ['chassi', 'Chassi'], ['renavam', 'Renavam'], ['motor', 'Motor'], ['obs', 'Observação']];
  modal(v.id ? 'Editar veículo' : 'Novo veículo', `<div class="grade">${campo('placa', 'Placa ou código (ex.: ESC-01)', v.placa, 'required')}${campo('tipo', 'Tipo', v.tipo, 'list="tipos"')}<datalist id="tipos">${tipos.map(([t]) => `<option value="${esc(t)}"></option>`).join('')}</datalist>${campo('modelo', 'Modelo', v.modelo)}${campo('km', 'Km', v.km || 0, 'inputmode="numeric"')}${extras.map(([c, t]) => campo(c, t, v[c] || '')).join('')}${selecao('pneus_config', 'Pneus (sem o estepe)', [['', 'Não informado'], ['6', '6 (toco)'], ['10', '10 (truck)']], v.pneus_config)}${campo('tcfleet_nome', 'Nome no TC Fleet (só máquinas)', v.tcfleet_nome || '')}${v.id ? selecao('ativo', 'Situação', [['1', 'Ativo'], ['', 'Inativo']], v.ativo ? '1' : '') : ''}</div>`,
    (d) => api('/veiculos', { json: { ...d, id: v.id, ativo: v.id ? !!d.ativo : true } }));
}

const TELAS = {
  async os() {
    const lista = await api('/os');
    return { html: `<div class="topo"><h1>Ordens de serviço</h1><a class="btn" href="#/nova">+ Abrir OS</a></div>
      <div class="card">${filtrosHtml('os', 'Buscar por placa, número ou descrição', [['situacao', 'Todas as situações', [['aberta', 'Aberta'], ['execucao', 'Em execução'], ['compra', 'Esperando peça'], ['concluida', 'Concluída'], ['cancelada', 'Cancelada']]], ['tipo', 'Todos os tipos', Object.entries(TIPO)]])}
      <div data-lista="os">${tabela(CAB_OS, lista.map(linhaOS), 'Nenhuma OS ainda.')}</div></div>`,
    ligar: () => { ligarFiltros('os'); ligarLinhas(); } };
  },

  async minhas() {
    const lista = await api('/os?minhas=1');
    return { html: `<div class="topo"><h1>Minhas OS</h1><a class="btn" href="#/nova">+ Abrir OS</a></div>
      ${lista.map((o) => `<a href="#/os/${o.id}"><div class="card"><div class="linha"><b>${nOS(o.id)} · ${esc(o.placa)}</b>${statusOS(o)}${prio(o)}</div><div>${TIPO[o.tipo]} — ${esc(o.descricao.slice(0, 120))}</div></div></a>`).join('') || '<div class="card sub">Nenhuma OS na sua fila.</div>'}`, auto: true };
  },

  async nova(idVeiculo) {
    base = await api('/base');
    const equipe = base.equipe.filter((u) => u.perfil === 'mecanico').map((u) => [u.id, u.nome]);
    const ativos = base.veiculos.filter((v) => v.ativo);
    const rotulo = (v) => [v.placa, v.tipo, v.modelo].filter(Boolean).join(' · ');
    const inicial = ativos.find((v) => v.id === +idVeiculo);
    return { html: `<div class="topo"><h1>Abrir ordem de serviço</h1></div><div class="duas"><form class="card" id="nova"><div class="grade">
      <label class="largo">Placa ou código (digite para buscar)<input id="placa" list="frota" autocomplete="off" required value="${inicial ? esc(rotulo(inicial)) : ''}"><datalist id="frota">${ativos.map((v) => `<option value="${esc(rotulo(v))}"></option>`).join('')}</datalist></label>
      <div class="largo auto" id="auto" hidden></div>
      ${selecao('tipo', 'Tipo de OS', Object.entries(TIPO), 'corretiva')}
      ${campo('km', 'Km atual', '', 'inputmode="numeric"')}
      <div class="largo auto" id="retro" hidden><label><input type="checkbox" name="ja_feita"> Esta troca já foi feita (salvar como concluída)</label><label id="datatroca" hidden>Data da troca<input name="data_troca" placeholder="dd/mm/aaaa" value="${hojeBR()}"></label><p class="sub">Informe no campo de km o km (ou as horas) de quando a troca foi feita. O que houver no estoque é baixado; nada é enviado ao Compras.</p></div>
      ${eu.perfil === 'mecanico' ? '' : selecao('responsavel_id', 'Responsável', [['', 'Qualquer um'], ...equipe])}
      ${selecao('prioridade', 'Prioridade', [['normal', 'Normal'], ['alta', 'Alta'], ['urgente', 'Urgente']])}
      <label class="largo"><input type="checkbox" name="parado"> Veículo parado</label>
      <label class="largo">Serviço ou defeito<textarea name="descricao" rows="3" required></textarea></label></div>
      <div id="pneubox" hidden></div>
      ${blocoPecas()}<button class="btn" id="salvar">Salvar OS</button></form><aside class="card" id="historico"><h2>Histórico do veículo</h2><p class="sub">Escolha o veículo.</p></aside></div>`,
    ligar: () => {
      const f = $('#nova'), lerPecas = ligarPecas(f), placa = $('#placa');
      const escolhido = () => { const t = semAcento(placa.value.trim()).replace(/[\s-]/g, ''); return ativos.find((v) => rotulo(v) === placa.value) || ativos.find((v) => semAcento(v.placa).replace(/-/g, '') === t); };
      const contar = () => { const q = f.classList.contains('feita') ? 0 : $$('[data-para]', f).filter((e) => e.textContent.includes('Compras')).length;
        $('#salvar').textContent = q ? `Salvar OS e enviar ${q} item(ns) ao Compras` : 'Salvar OS'; };
      let vez = 0, kmPosto = '';
      const servicos = [];
      let donoPneus = null;
      const montarPneus = async () => {
        const v = escolhido(), ehPneu = f.elements.tipo.value === 'pneu', caixa = $('#pneubox');
        f.elements.descricao.required = !ehPneu;
        caixa.hidden = !(ehPneu && v);
        if (!ehPneu || !v) { if (donoPneus) { servicos.length = 0; donoPneus = null; caixa.innerHTML = ''; } return; }
        if (donoPneus === v.id) return;
        donoPneus = v.id; servicos.length = 0; caixa.innerHTML = '<p class="sub">Carregando pneus…</p>';
        const pneus = await api('/pneus');
        if (donoPneus !== v.id) return;
        editorPneus(caixa, { veiculo: v, pneus, servicos, adicionar: (s) => {
          const ocupada = servicos.some((x) => [x.posicao, x.destino].includes(s.posicao) || (s.destino && [x.posicao, x.destino].includes(s.destino)));
          if (ocupada) throw new Error('Essa posição já tem serviço nesta OS');
          if (!s.sai) s.sai = (emUso(pneus, v.id)[s.posicao] || {}).fogo || '';
          servicos.push(s);
        }, retirar: (i) => { servicos.splice(i, 1); } });
      };
      const preencher = async () => {
        const v = escolhido(), minha = ++vez;
        $$('.peca[data-auto]', f).forEach((e) => e.remove()); contar();
        const km = f.elements.km; if (km.value === kmPosto) km.value = '';
        kmPosto = '';
        if (!v) { $('#auto').hidden = true; $('#historico').innerHTML = '<h2>Histórico do veículo</h2><p class="sub">Escolha o veículo.</p>'; return; }
        const d = await api(`/veiculos/${v.id}/resumo?tipo=${f.elements.tipo.value}`);
        if (minha !== vez) return;
        if (d.veiculo.km && !km.value) { km.value = d.veiculo.km; kmPosto = km.value; }
        $('#auto').hidden = false;
        $('#auto').innerHTML = `<b>${esc(d.veiculo.placa)}</b> · ${[d.veiculo.tipo, d.veiculo.modelo, d.veiculo.setor, d.veiculo.empresa].filter(Boolean).map(esc).join(' · ')}${d.sugeridas.length ? `<br>Peças sugeridas a partir da OS ${nOS(d.sugeridas[0].os_id)}. Confira antes de salvar.` : ''}`;
        const tocou = $$('.peca:not([data-auto])', f).length;
        if (!tocou) await Promise.all(d.sugeridas.map((p) => lerPecas.adicionar(p)));
        contar();
        $('#historico').innerHTML = `<h2>Histórico do veículo</h2>
          <p><b>Última troca de óleo</b><br>${d.oleo ? `${data(d.oleo.concluida_em)}${d.oleo.km ? ' · ' + n(d.oleo.km) + ' km' : ''}` : 'Sem registro'}</p>
          <p><b>Últimas OS</b><br>${d.ordens.slice(0, 4).map((o) => `<a href="#/os/${o.id}">${nOS(o.id)}</a> ${esc(o.descricao.slice(0, 40))}`).join('<br>') || 'Nenhuma'}</p>
          <p><b>Peças em 90 dias</b><br>${brl(d.gasto90)}</p>
          ${d.emCompra.length ? `<p class="tag at">Já há compra aberta</p><p>${d.emCompra.map((x) => `${esc(x.descricao)} (${esc(x.numero_compras || 'enviando')})`).join('<br>')}</p>` : ''}`;
      };
      const retro = () => {
        const ehOleo = f.elements.tipo.value === 'oleo', feita = ehOleo && f.elements.ja_feita.checked, km = f.elements.km;
        $('#retro').hidden = !ehOleo; $('#datatroca').hidden = !feita; km.required = feita; f.classList.toggle('feita', feita);
        km.closest('label').firstChild.textContent = feita ? 'Km (ou horas) da troca' : 'Km atual';
        if (feita && km.value === kmPosto) { km.value = ''; kmPosto = ''; }
      };
      f.elements.ja_feita.onchange = () => { retro(); contar(); };
      const tentar = () => { retro(); montarPneus().catch((e) => aviso(e.message)); return preencher().then(retro).catch((e) => aviso(e.message)); };
      retro();
      placa.onchange = tentar; f.elements.tipo.onchange = tentar;
      f.addEventListener('input', (e) => { const linha = e.target.closest('.peca'); if (linha) delete linha.dataset.auto; contar(); });
      f.addEventListener('click', () => setTimeout(contar));
      if (inicial) tentar();
      f.onsubmit = async (e) => {
        e.preventDefault(); const v = escolhido(); if (!v) return aviso('Escolha um veículo da lista');
        const b = $('#salvar'); b.disabled = true;
        try {
          const corpo = Object.fromEntries(new FormData(f));
          corpo.veiculo_id = v.id; corpo.parado = !!corpo.parado; corpo.pecas = lerPecas();
          corpo.pneus = corpo.tipo === 'pneu' ? servicos : [];
          if (corpo.tipo === 'pneu' && !corpo.descricao.trim() && !servicos.length) throw new Error('Lance um serviço de pneu ou descreva o defeito');
          const r = await api('/os', { json: corpo });
          aviso('OS ' + nOS(r.id) + ' aberta'); location.hash = '#/os/' + r.id;
        } catch (er) { aviso(er.message); b.disabled = false; }
      };
    } };
  },

  async osDetalhe(id) {
    const [o, b] = await Promise.all([api('/os/' + id), api('/base')]);
    base = b;
    const viva = !['concluida', 'cancelada'].includes(o.status);
    const meuTempo = o.tempos.some((t) => !t.fim && t.usuario_id === eu.id);
    const soma = o.tempos.reduce((s, t) => s + (new Date(t.fim || Date.now()) - new Date(t.inicio)), 0);
    const horas = `${Math.floor(soma / 3600000)}h ${String(Math.floor(soma / 60000) % 60).padStart(2, '0')}min`;
    const situacao = (x) => {
      if (x.baixado_em) return x.destino === 'compra' ? '<span class="tag ok">Registrada</span> <span class="sub">sem baixa de estoque</span>' : '<span class="tag ok">Baixada</span>';
      if (x.destino === 'estoque') return `<span class="tag">No estoque</span>${viva && pode('almoxarife') ? ` <button class="btn sm" data-baixa="${x.id}">Baixar</button>` : ''}${viva && pode('almoxarife', 'encarregado') ? ` <button class="btn sec sm" data-tira="${x.id}">Retirar</button>` : ''}`;
      const p = o.pedidos.find((y) => y.id === x.pedido_id);
      if (!p || p.etapa === 'cancelado') return '<span class="tag ruim">Pendente, sem pedido</span>';
      return `<span class="tag at">Em compra ${esc(p.numero_compras || '')}</span>`;
    };
    const solta = o.itens.some((x) => x.destino === 'compra' && !o.pedidos.some((p) => p.id === x.pedido_id && p.etapa !== 'cancelado'));
    return { html: `<div class="topo"><div><h1>OS ${nOS(o.id)} · ${esc(o.placa)}</h1><div class="sub">${TIPO[o.tipo]} · ${esc(o.modelo)} · ${o.km ? n(o.km) + ' km · ' : ''}aberta por ${esc(o.aberta_por)} em ${data(o.aberta_em)}</div></div><div class="linha">${statusOS(o)}${prio(o)}${pode('encarregado') || (viva && (eu.perfil !== 'mecanico' || !o.responsavel_id || o.responsavel_id === eu.id)) ? `<a class="btn sec" href="#/editar/${o.id}">✎ Editar</a>` : ''}</div></div>
      ${viva ? `<div class="card linha">${meuTempo ? '<button class="btn sec" data-acao="pausar">⏸ Pausar</button>' : '<button class="btn" data-acao="iniciar">▶ Iniciar</button>'}
        <button class="btn" data-acao="concluir">✔ Concluir</button><button class="btn sec" id="pedir">+ Peça</button>
        <label class="btn sec" style="margin:0">📷 Foto<input type="file" id="foto" accept="image/*" capture="environment" hidden></label>
        ${pode('encarregado') ? '<button class="btn perigo" data-acao="cancelar">Cancelar OS</button>' : ''}</div>` : ''}
      <div class="card"><h2>Serviço / defeito</h2><p>${esc(o.descricao)}</p>${o.solucao ? `<h2>O que foi feito</h2><p>${esc(o.solucao)}</p>` : ''}</div>
      ${o.pedidos.map((p) => `<div class="card"><h2>Compra desta OS · ${esc(p.numero_compras || 'enviando')}</h2>${barra(p)}<div class="sub">${p.fornecedor ? 'Fornecedor: ' + esc(p.fornecedor) : ''}${p.entrada_parcial ? ' · entrega parcial' : ''}</div></div>`).join('')}
      ${o.tipo === 'pneu' ? `<div class="card"><h2>Pneus</h2>${viva ? '<div id="pneubox"><p class="sub">Carregando pneus…</p></div>' : tabela(['Posição', 'Serviço', 'Sai', 'Entra ou vai para'], o.pneus.map((s) => `<tr><td>${POS[s.posicao]}</td><td>${SERV[s.servico]}</td><td>${esc(s.sai_fogo || '—')}</td><td>${esc(s.destino ? POS[s.destino] : s.entra_fogo || '—')}</td></tr>`), 'Nenhum serviço de pneu.')}${viva ? '<p class="sub">Os pneus mudam de lugar quando a OS é concluída.</p>' : ''}</div>` : ''}
      <div class="card"><h2>Peças</h2>${tabela(['Peça', 'Qtd', 'Situação', 'Custo'], o.itens.map((x) => `<tr><td>${esc(x.descricao)}${x.almox ? `<div class="sub">${esc(x.almox)}</div>` : ''}</td><td>${n(x.qtd)} ${esc(x.unidade)}</td><td>${situacao(x)}</td><td>${(x.custo_unit ?? x.valor) == null ? '—' : brl(x.qtd * (x.custo_unit ?? x.valor))}${x.custo_unit == null && x.valor != null ? '<div class="sub">previsto</div>' : ''}</td></tr>`), 'Nenhuma peça.')}
        ${solta && viva && pode('almoxarife', 'encarregado') ? '<p><button class="btn sec" id="repedir">Pedir de novo o que está pendente</button></p>' : ''}<p><b>Total em peças: ${brl(o.custo)}</b></p></div>
      <div class="card"><h2>Tempo de serviço · ${horas}</h2>${tabela(['Quem', 'Início', 'Fim'], o.tempos.map((t) => `<tr><td>${esc(t.nome)}</td><td>${data(t.inicio)}</td><td>${t.fim ? data(t.fim) : 'em andamento'}</td></tr>`), 'Ainda não iniciada.')}</div>
      ${o.log.length ? `<div class="card"><h2>Histórico de alterações</h2>${tabela(['Quando', 'Quem', 'O que mudou'], o.log.map((l) => `<tr><td>${data(l.quando)}</td><td>${esc(l.quem)}</td><td>${esc(l.texto)}</td></tr>`), '')}</div>` : ''}
      ${o.fotos.length ? `<div class="card fotos"><h2>Fotos</h2>${o.fotos.map((f) => `<a href="/api/fotos/${f.id}" target="_blank"><img src="/api/fotos/${f.id}" alt="Foto enviada por ${esc(f.enviado_por)}"></a>`).join('')}</div>` : ''}`,
    ligar: () => {
      $$('[data-acao]').forEach((bt) => clique(bt, async () => {
        const acao = bt.dataset.acao; let solucao = '';
        if (acao === 'concluir' && o.tipo === 'oleo') {
          const h = o.medida === 'h';
          modal('Concluir troca de óleo', campo('km', h ? 'Horas da troca' : 'Km da troca', Math.round(o.leitura || o.km || 0) || '', 'inputmode="numeric" required') + campo('data_troca', 'Data da troca', hojeBR(), 'required') + campo('solucao', 'O que foi feito (opcional)'),
            (v) => api(`/os/${o.id}/acao`, { json: { ...v, acao } }));
          return false;
        }
        if (acao === 'concluir') { solucao = prompt('O que foi feito? (opcional)'); if (solucao === null) return false; }
        if (acao === 'cancelar' && !confirm(o.pedidos.length ? 'Cancelar a OS? O pedido já enviado continua no Compras: recuse-o lá também.' : 'Cancelar a OS?')) return false;
        await api(`/os/${o.id}/acao`, { json: { acao, solucao } });
      }));
      $$('[data-baixa]').forEach((bt) => clique(bt, () => api(`/os/${o.id}/pecas/${bt.dataset.baixa}/baixa`, { method: 'POST' })));
      $$('[data-tira]').forEach((bt) => clique(bt, () => api(`/os/${o.id}/pecas/${bt.dataset.tira}`, { method: 'DELETE' })));
      if ($('#pneubox')) Promise.all([api('/pneus')]).then(([pneus]) => {
        const veiculo = base.veiculos.find((v) => v.id === o.veiculo_id), servicos = o.pneus;
        const recarregar = async () => { const nova = await api('/os/' + o.id); servicos.splice(0, servicos.length, ...nova.pneus); o.pneus = servicos; };
        editorPneus($('#pneubox'), { veiculo, pneus, servicos,
          adicionar: async (s) => { await api(`/os/${o.id}/pneus`, { json: { pneus: [s] } }); await recarregar(); },
          retirar: async (i) => { await api(`/os/${o.id}/pneus/${servicos[i].id}`, { method: 'DELETE' }); await recarregar(); } });
      }).catch((e) => aviso(e.message));
      clique($('#repedir'), () => api(`/os/${o.id}/repedir`, { method: 'POST' }));
      if ($('#pedir')) $('#pedir').onclick = () => { let ler; const m = modal('Adicionar peças', blocoPecas(), () => api(`/os/${o.id}/pecas`, { json: { pecas: ler() } })); ler = ligarPecas(m); };
      if ($('#foto')) $('#foto').onchange = async (e) => {
        try { const foto = await reduzir(e.target.files[0]); await api(`/os/${o.id}/fotos`, { body: foto, tipo: 'image/jpeg' }); await tela(); } catch (er) { aviso(er.message); }
      };
    } };
  },

  async editar(id) {
    const [o, b] = await Promise.all([api('/os/' + id), api('/base')]);
    base = b;
    const viva = !['concluida', 'cancelada'].includes(o.status), chefe = pode('encarregado');
    const equipe = base.equipe.filter((u) => u.perfil === 'mecanico' || u.id === o.responsavel_id).map((u) => [u.id, u.nome]);
    const veiculos = base.veiculos.filter((v) => v.ativo || v.id === o.veiculo_id).map((v) => [v.id, [v.placa, v.tipo, v.modelo].filter(Boolean).join(' · ')]);
    const noCompras = (x) => x.destino === 'compra' && !x.baixado_em && o.pedidos.some((p) => p.id === x.pedido_id && p.etapa !== 'cancelado' && !p.entrada_em);
    const travada = (x) => !viva || !!x.baixado_em || noCompras(x);
    const oleoFeito = o.tipo === 'oleo' && o.status === 'concluida';
    return { html: `<div class="topo"><h1>Editar OS ${nOS(o.id)}</h1><div class="linha"><a class="btn sec" href="#/os/${o.id}">Cancelar</a><button class="btn" form="editar">Salvar alterações</button></div></div>
      <form id="editar"><div class="card"><h2>Informações da OS</h2><div class="grade">
        ${chefe && viva ? selecao('veiculo_id', 'Veículo', veiculos, o.veiculo_id) + selecao('tipo', 'Tipo de OS', Object.entries(TIPO), o.tipo) : ''}
        ${campo('km', oleoFeito ? (o.medida === 'h' ? 'Horas da troca' : 'Km da troca') : 'Km atual', o.km ?? '', 'inputmode="numeric"')}
        ${chefe && oleoFeito ? campo('data_troca', 'Data da troca', diaBR(o.feita_em || o.concluida_em), 'placeholder="dd/mm/aaaa"') : ''}
        ${chefe ? selecao('responsavel_id', 'Responsável', [['', 'Qualquer um'], ...equipe], o.responsavel_id ?? '') + selecao('prioridade', 'Prioridade', [['normal', 'Normal'], ['alta', 'Alta'], ['urgente', 'Urgente']], o.prioridade) : ''}
        ${chefe && viva ? `<label class="largo"><input type="checkbox" name="parado" ${o.parado ? 'checked' : ''}> Veículo parado</label>` : ''}
        <label class="largo">Serviço ou defeito<textarea name="descricao" rows="3" required>${esc(o.descricao)}</textarea></label>
        ${chefe ? `<label class="largo">O que foi feito<textarea name="solucao" rows="2">${esc(o.solucao || '')}</textarea></label>` : ''}</div></div>
      ${chefe ? `<div class="card"><h2>Peças</h2><p class="sub">Peça já baixada ou no Compras: dá para corrigir o valor, a quantidade não muda.</p>${tabela(['Peça', 'Qtd', 'Valor unitário (R$)', 'Total', ''], o.itens.map((x) => `<tr data-item-os="${x.id}"><td><b>${esc(x.descricao)}</b><div class="sub">${x.baixado_em ? 'baixada' : noCompras(x) ? 'no Compras' : x.destino === 'estoque' ? 'no estoque' : 'pendente'}</div></td>
          <td><input data-qtd value="${String(x.qtd).replace('.', ',')}" inputmode="decimal" style="width:80px" aria-label="Quantidade" ${travada(x) ? 'disabled' : ''}></td>
          <td><input data-valor value="${(x.custo_unit ?? x.valor) == null ? '' : dec(x.custo_unit ?? x.valor)}" inputmode="decimal" style="width:120px" aria-label="Valor unitário"></td>
          <td data-tot></td><td>${travada(x) ? '' : '<button type="button" class="btn sec sm" data-retirar>Retirar</button>'}</td></tr>`), 'Nenhuma peça.')}
        <div class="linha entre">${viva ? '<button type="button" class="btn sec" id="maispeca">+ Peça</button>' : '<span></span>'}<p>Total em peças: <b data-total></b></p></div></div>` : ''}</form>`,
    ligar: () => {
      const f = $('#editar'), retiradas = new Set();
      const somar = () => {
        let total = 0;
        $$('[data-item-os]').forEach((tr) => { const fora = retiradas.has(tr.dataset.itemOs), v = numero($('[data-qtd]', tr).value) * numero($('[data-valor]', tr).value); $('[data-tot]', tr).textContent = fora ? 'retirada' : brl(v); if (!fora) total += v; });
        if ($('[data-total]')) $('[data-total]').textContent = brl(total);
      };
      somar(); f.addEventListener('input', somar);
      $$('[data-retirar]').forEach((bt) => bt.onclick = () => { const k = bt.closest('tr').dataset.itemOs; if (retiradas.has(k)) retiradas.delete(k); else retiradas.add(k); bt.textContent = retiradas.has(k) ? 'Desfazer' : 'Retirar'; somar(); });
      if ($('#maispeca')) $('#maispeca').onclick = () => { let ler; const m = modal('Adicionar peças', blocoPecas(), () => api(`/os/${o.id}/pecas`, { json: { pecas: ler() } })); ler = ligarPecas(m); };
      f.onsubmit = async (e) => {
        e.preventDefault();
        const corpo = Object.fromEntries(new FormData(f));
        if (chefe && viva) corpo.parado = !!corpo.parado;
        if (chefe) corpo.pecas = $$('[data-item-os]').map((tr) => (retiradas.has(tr.dataset.itemOs) ? { id: +tr.dataset.itemOs, retirar: true } : { id: +tr.dataset.itemOs, qtd: $('[data-qtd]', tr).disabled ? undefined : $('[data-qtd]', tr).value, valor: $('[data-valor]', tr).value }));
        try { await api(`/os/${o.id}`, { method: 'PUT', json: corpo }); aviso('Alterações salvas'); location.hash = '#/os/' + o.id; } catch (er) { aviso(er.message); }
      };
    } };
  },

  async almox(foco) {
    const [b, mov, lugaresQtd, alvo] = await Promise.all([api('/base'), api('/movimentos'), api('/almoxarifados'), foco ? api('/itens?id=' + encodeURIComponent(foco)) : null]);
    base = b;
    const item = alvo && alvo.itens[0];
    if (item) Object.assign(estoque, { almox: '', q: item.codigo || item.descricao, categoria: '', situacao: '', pagina: 1 });
    if (estoque.almox === null) estoque.almox = String(b.almoxarifados[0].id);
    const aba = (id, nome, qtd) => `<button class="btn ${estoque.almox === id ? '' : 'sec'}" data-aba="${id}">${esc(nome)}${qtd === null ? '' : ` <small>· ${n(qtd)} com saldo</small>`}</button>`;
    return { html: `<div class="topo"><h1>Almoxarifado</h1>${pode('almoxarife') ? '<div class="linha"><button class="btn sec" id="novo">+ Novo item</button><a class="btn sec" href="#/importar/itens">Importar planilha</a><button class="btn sec" id="transf">Transferir</button><button class="btn" id="mov">Entrada / saída</button></div>' : ''}</div>
      <div class="linha abas">${lugaresQtd.map((a) => aba(String(a.id), a.nome, a.com_saldo)).join('')}${aba('', 'Todos', null)}</div>
      <div class="card"><div class="filtros"><input type="search" id="fq" placeholder="Buscar por nome, código ou local" aria-label="Buscar item" value="${esc(estoque.q)}">
        <select id="fcat" aria-label="Categoria">${opcoes([['', 'Todas as categorias'], ...b.categorias.map((c) => [c, c])], estoque.categoria)}</select>
        <select id="fsit" aria-label="Situação">${opcoes([['', 'Todas as situações'], ['saldo', 'Com saldo'], ['zerado', 'Zerados'], ['baixo', 'Abaixo do mínimo']], estoque.situacao)}</select></div><div id="itens"><p class="sub">Carregando…</p></div></div>
      <div class="card"><h2>Últimas movimentações</h2>${tabela(['Quando', 'Item', 'Almoxarifado', 'Qtd', 'Saldo', 'Motivo', 'Quem'], mov.map((m) => `<tr><td>${data(m.criado_em)}</td><td>${esc(m.descricao)}</td><td>${esc(m.almox || '')}</td><td>${m.qtd > 0 ? '+' : ''}${n(m.qtd)} ${esc(m.unidade)}</td><td>${n(m.saldo_depois)}</td><td>${esc(m.motivo || '')}</td><td>${esc(m.usuario)}</td></tr>`), 'Sem movimentações.')}</div>`,
    ligar: () => {
      const editar = (i = {}) => modal(i.id ? 'Editar item' : 'Novo item', `<div class="grade">${campo('codigo', 'Código', i.codigo || '')}${campo('descricao', 'Descrição', i.descricao, 'required')}${campo('categoria', 'Categoria', i.categoria || '', 'list="cats"')}<datalist id="cats">${base.categorias.map((c) => `<option value="${esc(c)}"></option>`).join('')}</datalist>${campo('unidade', 'Unidade', i.unidade || 'un')}${campo('local', 'Local na prateleira', i.local || '')}${campo('minimo', 'Estoque mínimo', i.minimo || 0, 'inputmode="decimal"')}${i.id ? '' : selecao('almox_id', 'Almoxarifado', lugares(), estoque.almox) + campo('saldo', 'Saldo que já tem hoje', 0, 'inputmode="decimal"') + campo('custo', 'Custo unitário (R$)', '', 'inputmode="decimal"')}</div>`, (v) => api('/itens', { json: { ...v, id: i.id } }));
      const movimento = (i) => formItem('Entrada / saída avulsa', `${selecao('almox_id', 'Almoxarifado', lugares(), estoque.almox)}${selecao('tipo', 'Tipo', [['saida', 'Saída'], ['entrada', 'Entrada'], ['ajuste', 'Ajuste de inventário (diferença, pode ser negativa)']])}${campo('qtd', 'Quantidade', '', 'required inputmode="decimal"')}${campo('custo', 'Custo unitário (só entrada)', '', 'inputmode="decimal"')}${campo('motivo', 'Motivo', '', 'required')}`, i, (v) => api('/movimentos', { json: v }));
      const transferencia = (i) => formItem('Transferir entre almoxarifados', `${selecao('de', 'De', lugares(), estoque.almox)}${selecao('para', 'Para', lugares(), (base.almoxarifados.find((a) => String(a.id) !== estoque.almox) || {}).id)}${campo('qtd', 'Quantidade', '', 'required inputmode="decimal"')}`, i, (v) => api('/transferencias', { json: v }));
      if ($('#novo')) $('#novo').onclick = () => editar();
      if ($('#mov')) $('#mov').onclick = () => movimento();
      if ($('#transf')) $('#transf').onclick = () => transferencia();
      let vez = 0, espera = null;
      const listar = async () => {
        const minha = ++vez;
        const d = await api('/itens?' + new URLSearchParams(estoque));
        if (minha !== vez || !$('#itens')) return;
        const aqui = estoque.almox, nomeAqui = (base.almoxarifados.find((a) => String(a.id) === aqui) || {}).nome;
        const baixo = (i) => i.minimo > 0 && i.saldo < i.minimo;
        const st = (i) => (baixo(i) ? `<span class="tag ruim">Abaixo do mínimo</span>${i.em_compra ? ' <span class="tag at">em compra</span>' : pode('almoxarife') ? ` <button class="btn sec sm" data-repor="${i.id}">Pedir reposição</button>` : ''}` : i.em_compra ? '<span class="tag at">em compra</span>' : '');
        const saldo = (i) => (aqui ? i.saldos[aqui] || 0 : i.saldo);
        const reservado = (i) => (aqui ? i.reservados[aqui] || 0 : Object.values(i.reservados).reduce((s, x) => s + x, 0));
        const paginas = Math.max(1, Math.ceil(d.total / 50));
        $('#itens').innerHTML = tabela(['Código', 'Item', 'Categoria', aqui ? 'Saldo em ' + esc(nomeAqui) : 'Saldo', aqui ? 'Total' : 'Onde está', 'Custo médio', '', ''], d.itens.map((i) => `<tr><td>${esc(i.codigo || '—')}</td><td>${esc(i.descricao)}${i.local ? `<div class="sub">${esc(i.local)}</div>` : ''}</td><td>${esc(i.categoria || '—')}</td><td><b>${n(saldo(i))}</b> ${esc(i.unidade)}${reservado(i) ? `<div class="sub">${n(reservado(i))} reservado</div>` : ''}</td><td class="sub">${aqui ? n(i.saldo) : base.almoxarifados.filter((a) => i.saldos[a.id] > 0).map((a) => `${esc(a.nome)}: ${n(i.saldos[a.id])}`).join('<br>') || '—'}</td><td class="nq">${brl(i.custo_medio)}</td><td>${st(i)}</td><td>${pode('almoxarife') ? `<button class="btn sec sm" data-t="${i.id}">Transferir</button> <button class="btn sec sm" data-edit="${i.id}">Editar</button>` : ''}</td></tr>`), 'Nenhum item encontrado.')
          + `<div class="linha entre"><span class="sub">${n(d.total)} item(ns) · página ${d.pagina} de ${paginas}</span><span class="linha"><button class="btn sec sm" data-pg="-1" ${d.pagina <= 1 ? 'disabled' : ''}>Anterior</button><button class="btn sec sm" data-pg="1" ${d.pagina >= paginas ? 'disabled' : ''}>Próxima</button></span></div>`;
        const achar = (x) => d.itens.find((i) => i.id === +x);
        $$('[data-edit]').forEach((bt) => bt.onclick = () => editar(achar(bt.dataset.edit)));
        $$('[data-t]').forEach((bt) => bt.onclick = () => transferencia(achar(bt.dataset.t)));
        $$('[data-repor]').forEach((bt) => bt.onclick = () => reporItem(achar(bt.dataset.repor)));
        $$('[data-pg]').forEach((bt) => bt.onclick = () => { estoque.pagina += +bt.dataset.pg; tentar(); });
      };
      const tentar = () => listar().catch((e) => aviso(e.message));
      const filtrar = (k, v) => { estoque[k] = v; estoque.pagina = 1; clearTimeout(espera); espera = setTimeout(tentar, 250); };
      $('#fq').oninput = (e) => filtrar('q', e.target.value);
      $('#fcat').onchange = (e) => filtrar('categoria', e.target.value);
      $('#fsit').onchange = (e) => filtrar('situacao', e.target.value);
      $$('[data-aba]').forEach((bt) => bt.onclick = () => { estoque.almox = bt.dataset.aba; estoque.pagina = 1; $$('[data-aba]').forEach((x) => x.classList.toggle('sec', x !== bt)); tentar(); });
      tentar();
    } };
  },

  async compras() {
    const lista = await api('/pedidos');
    return { html: `<div class="topo"><h1>Pedidos de compra</h1>${pode('almoxarife') ? '<button class="btn" id="novo">+ Novo pedido para estoque</button>' : ''}</div>
      ${lista.length ? filtrosHtml('pedidos', 'Buscar por número, placa, peça ou solicitante', [['etapa', 'Todas as etapas', [...ETAPAS, ['cancelado', 'Recusado']]]]) : ''}<div data-lista="pedidos">
      ${lista.map((p) => `<div class="card" data-linha data-etapa="${p.entrada_em ? 'estoque' : p.etapa === 'recebido' ? 'entrega' : p.etapa}"><div class="linha"><b>${esc(p.numero_compras || 'Aguardando envio')}</b>${p.os_id ? `<a href="#/os/${p.os_id}">OS ${nOS(p.os_id)}</a> ${esc(p.placa)}` : '<span class="tag">Reposição de estoque</span>'}<span class="sub">${esc(p.solicitante)} · ${data(p.criado_em)}</span></div>
        <p>${p.itens.map((i) => `${n(i.qtd)} ${esc(i.unidade)} ${esc(i.descricao)}${p.entrada_em ? ` (chegou ${n(i.qtd_recebida)})` : ''}`).join('<br>')}</p>${barra(p)}
        ${!p.entrada_em && ['entrega', 'recebido'].includes(p.etapa) && pode('almoxarife') ? `<button class="btn" data-entrada="${p.id}">Conferir e dar entrada</button>` : ''}</div>`).join('') || '<div class="card sub">Nenhum pedido ainda.</div>'}</div>`, auto: true,
    ligar: () => {
      ligarFiltros('pedidos');
      $$('[data-entrada]').forEach((bt) => bt.onclick = async () => {
        const p = lista.find((x) => x.id === +bt.dataset.entrada);
        base = await api('/base');
        modal('Conferir material · ' + p.numero_compras, selecao('almox_id', 'Entra em qual almoxarifado', lugares()) + p.itens.map((i) => `<div class="grade"><b class="largo">${esc(i.descricao)} (pedido: ${n(i.qtd)} ${esc(i.unidade)})</b>${campo('q' + i.id, 'Quantidade que chegou', i.qtd, 'inputmode="decimal"')}${campo('c' + i.id, 'Custo unitário (R$, da nota)', '', 'inputmode="decimal"')}</div>`).join(''),
          (v) => api(`/pedidos/${p.id}/entrada`, { json: { almox_id: v.almox_id, itens: p.itens.map((i) => ({ id: i.id, qtd: v['q' + i.id], custo: v['c' + i.id] })) } }));
      });
      if ($('#novo')) $('#novo').onclick = async () => { base = await api('/base'); let ler; const m = modal('Pedido para estoque', blocoPecas(true), () => api('/pedidos', { json: { itens: ler() } })); ler = ligarPecas(m, true); };
    } };
  },

  async veiculos(id) {
    if (id) return TELAS.ficha(id);
    base = await api('/base');
    const vs = base.veiculos;
    return { html: `<div class="topo"><div><h1>Veículos e máquinas</h1><div class="sub">${vs.filter((v) => v.ativo).length} ativos</div></div>${pode('encarregado') ? '<div class="linha"><button class="btn sec" id="novo">+ Cadastrar um</button><a class="btn" href="#/importar/veiculos">Importar planilha</a></div>' : ''}</div>
      <div class="card">${filtrosHtml('veiculos', 'Buscar por placa, código, modelo ou chassi', [['tipo', 'Todos os tipos', distintos(vs, 'tipo')], ['empresa', 'Todas as empresas', distintos(vs, 'empresa')], ['setor', 'Todos os setores', distintos(vs, 'setor')]])}
      <div data-lista="veiculos">${tabela(['Placa ou código', 'Tipo', 'Modelo', 'Empresa', 'Setor', 'Ano', 'Km'], vs.map((v) => `<tr data-linha data-ir="#/veiculos/${v.id}" data-busca="${esc(`${v.placa} ${v.modelo} ${v.tipo} ${v.chassi || ''} ${v.renavam || ''}`)}" data-tipo="${esc(v.tipo)}" data-empresa="${esc(v.empresa)}" data-setor="${esc(v.setor)}"><td><a href="#/veiculos/${v.id}"><b>${esc(v.placa)}</b></a>${v.ativo ? '' : ' <span class="tag">inativo</span>'}</td><td>${esc(v.tipo)}</td><td>${esc(v.modelo)}</td><td>${esc(v.empresa)}</td><td>${esc(v.setor)}</td><td>${esc(v.ano)}</td><td>${n(v.km)}</td></tr>`), 'Nenhum veículo cadastrado.')}</div></div>`,
    ligar: () => {
      ligarFiltros('veiculos'); ligarLinhas();
      if ($('#novo')) $('#novo').onclick = () => editarVeiculo({}, distintos(vs, 'tipo'));
    } };
  },

  async ficha(id) {
    const [d, b] = await Promise.all([api(`/veiculos/${id}/resumo`), api('/base')]);
    base = b; const v = d.veiculo;
    const dado = (t, x) => `<div><span class="sub">${t}</span><br>${esc(x || '—')}</div>`;
    return { html: `<div class="topo"><div><h1>${esc(v.placa)}</h1><div class="sub">${[v.tipo, v.modelo].filter(Boolean).map(esc).join(' · ')}</div></div><div class="linha">${pode('encarregado') ? '<button class="btn sec" id="editar">Editar cadastro</button>' : ''}<a class="btn" href="#/nova/${v.id}">Abrir OS</a></div></div>
      <div class="card"><div class="grade dados">${dado('Empresa', v.empresa)}${dado('Setor', v.setor)}${dado('Ano', v.ano)}${dado('Cor', v.cor)}${dado('Chassi', v.chassi)}${dado('Renavam', v.renavam)}${dado('Motor', v.motor)}${dado('Km atual', v.km ? n(v.km) : 'Não informado')}${dado('Última troca de óleo', v.oleo_ultima != null ? `${n(Math.round(v.oleo_ultima))}${v.oleo_ultima_em ? ' em ' + String(v.oleo_ultima_em).slice(0, 10).split('-').reverse().join('/') : ''}` : d.oleo ? data(d.oleo.concluida_em) : 'Sem registro')}${dado('Peças em 90 dias', brl(d.gasto90))}${dado('Observação', v.obs)}</div></div>
      <div class="card"><h2>Ordens de serviço</h2>${tabela(['OS', 'Tipo', 'Serviço', 'Aberta em'], d.ordens.map((o) => `<tr data-ir="#/os/${o.id}"><td><a href="#/os/${o.id}">${nOS(o.id)}</a></td><td>${TIPO[o.tipo]}</td><td>${esc(o.descricao.slice(0, 80))}</td><td>${data(o.aberta_em)}</td></tr>`), 'Nenhuma OS para este veículo.')}</div>`,
    ligar: () => { ligarLinhas(); if ($('#editar')) $('#editar').onclick = () => editarVeiculo(v, distintos(base.veiculos, 'tipo')); } };
  },

  async importar(tipo) {
    if (!['veiculos', 'itens', 'pneus'].includes(tipo)) { location.hash = ''; return { html: '' }; }
    const nome = { veiculos: 'veículos', itens: 'peças', pneus: 'pneus' }[tipo], volta = { veiculos: '#/veiculos', itens: '#/almox', pneus: '#/pneus' }[tipo];
    return { html: `<div class="topo"><h1>Importar ${nome}</h1><a class="btn sec" href="${volta}">Voltar</a></div>
      <div class="card"><h2>1. Envie a planilha</h2><label class="btn" style="margin:0 0 10px">Escolher arquivo .xlsx<input type="file" id="arq" accept=".xlsx" hidden></label>
      <label>Ou copie as linhas no Excel e cole aqui<textarea id="texto" rows="5"></textarea></label><button class="btn sec" id="ver">Ver prévia do texto colado</button></div><div id="previa"></div>`,
    ligar: () => {
      let linhas = null, mapa = null;
      const previa = async () => {
        const d = await api('/importar/' + tipo, { json: { linhas, mapa } });
        linhas = d.linhas; mapa = d.mapa;
        const rs = d.registros, conta = (s) => d.contagem[s], lidas = d.contagem.novo + d.contagem.repetido + d.contagem.erro, rz = d.resumo;
        const obrig = { veiculos: 'placa', itens: 'descricao', pneus: 'fogo' }[tipo];
        const cols = tipo === 'pneus' ? [['fogo', 'Nº de fogo'], ['marca', 'Marca'], ['medida', 'Medida'], ['situacao_pneu', 'Situação do pneu'], ['placa', 'Veículo'], ['posicao', 'Posição'], ['sulco', 'Sulco'], ['recapagens', 'Recap.']] : tipo === 'veiculos' ? [['placa', 'Placa ou código'], ['tipo', 'Tipo'], ['modelo', 'Modelo'], ['empresa', 'Empresa'], ['setor', 'Setor'], ['km', 'Km']] : [['codigo', 'Código'], ['descricao', 'Descrição'], ['categoria', 'Categoria'], ['unidade', 'Un'], ['saldo', 'Saldo total']];
        $('#previa').innerHTML = `<div class="card"><h2>2. Confira as colunas</h2><div class="grade">${d.campos.map(([c, t]) => `<label>${t}${c === obrig ? ' (obrigatório)' : ''}<select data-mapa="${c}">${opcoes([['', 'Não importar'], ...d.colunas.map((k) => [k.i, `${k.nome}${k.exemplo ? ' — ex.: ' + k.exemplo.slice(0, 30) : ''}`])], mapa[c])}</select></label>`).join('')}</div></div>
          ${rz ? `<div class="kpis">${[['Linhas lidas', rz.linhas], ['Produtos', rz.produtos], ['Almoxarifados', rz.almox.length], ['Categorias', rz.categorias], ['Produtos com saldo', rz.comSaldo]].map(([t, v]) => `<div class="card"><span class="sub">${t}</span><b>${n(v)}</b></div>`).join('')}</div>
          ${rz.almox.length ? `<div class="card"><h2>Saldo por almoxarifado</h2>${tabela(['Almoxarifado', 'Produtos com saldo', 'Quantidade somada'], rz.almox.map((a) => `<tr><td>${esc(a.nome)}</td><td>${n(a.produtos)}</td><td>${n(a.quantidade)}</td></tr>`), '')}${rz.nomesRepetidos ? `<p class="sub">${n(rz.nomesRepetidos)} nomes aparecem com códigos diferentes: os dois códigos são mantidos.</p>` : ''}</div>` : ''}` : ''}
          <div class="card"><h2>3. Prévia</h2>${rs.length ? `<p><span class="tag ok">${conta('novo')} novos</span> <span class="tag">${conta('repetido')} já cadastrados</span> <span class="tag ruim">${conta('erro')} com erro</span></p><p class="sub">Nada é gravado antes de confirmar. Repetidos e linhas com erro ficam de fora.</p>
          ${tabela([...cols.map((c) => c[1]), 'Situação'], rs.map((r) => `<tr>${cols.map(([c]) => `<td>${esc(r[c])}</td>`).join('')}<td><span class="tag ${r.situacao === 'novo' ? 'ok' : r.situacao === 'erro' ? 'ruim' : ''}">${r.situacao === 'erro' ? `Linha ${r.linha}: ${esc(r.motivo)}` : r.situacao === 'novo' ? 'Novo' : 'Já cadastrado'}</span></td></tr>`), '')}${lidas > rs.length ? `<p class="sub">Mostrando ${rs.length} de ${n(lidas)}.</p>` : ''}` : `<p class="sub">Escolha acima a coluna de ${{ placa: 'placa ou código', descricao: 'descrição', fogo: 'nº de fogo' }[obrig]}.</p>`}
          <p><button class="btn" id="gravar" ${conta('novo') ? '' : 'disabled'}>Confirmar importação de ${conta('novo')}</button></p></div>`;
        $$('[data-mapa]').forEach((s) => s.onchange = () => { mapa[s.dataset.mapa] = s.value === '' ? '' : +s.value; previa().catch((e) => aviso(e.message)); });
        $('#gravar').onclick = async (e) => {
          e.target.disabled = true;
          try { const r = await api('/importar/' + tipo, { json: { linhas, mapa, gravar: true } }); aviso(`${r.total} ${nome} importados`); location.hash = volta; } catch (er) { aviso(er.message); e.target.disabled = false; }
        };
      };
      $('#arq').onchange = async (e) => {
        const arq = e.target.files[0]; if (!arq) return;
        try {
          if (arq.size > 6 * 1024 * 1024) throw new Error('Arquivo maior que 6 MB');
          linhas = (await api(`/importar/${tipo}/arquivo`, { body: arq, tipo: 'application/octet-stream' })).linhas; mapa = null; await previa();
        } catch (er) { aviso(er.message); }
        e.target.value = '';
      };
      $('#ver').onclick = () => { linhas = $('#texto').value.split(/\r?\n/).filter((l) => l.trim()).map((l) => l.split('\t')); mapa = null;
        if (!linhas.length) return aviso('Cole as linhas primeiro'); previa().catch((er) => aviso(er.message)); };
    } };
  },

  async usuarios() {
    const lista = await api('/usuarios');
    return { html: `<div class="topo"><h1>Usuários</h1><button class="btn" id="novo">+ Novo usuário</button></div><div class="card">${tabela(['Nome', 'Usuário', 'Perfil', ''], lista.map((u) => `<tr><td>${esc(u.nome)}${u.ativo ? '' : ' <span class="tag">inativo</span>'}</td><td>${esc(u.username)}</td><td>${PERFIL[u.perfil]}</td><td><button class="btn sec sm" data-edit="${u.id}">Editar</button></td></tr>`), '')}</div>`,
    ligar: () => {
      const editar = (u = {}) => modal(u.id ? 'Editar usuário' : 'Novo usuário', `<div class="grade">${campo('nome', 'Nome', u.nome, 'required')}${u.id ? '' : campo('username', 'Usuário', '', 'required autocomplete="off"')}${selecao('perfil', 'Perfil', Object.entries(PERFIL), u.perfil || 'mecanico')}${campo('senha', u.id ? 'Nova senha (deixe vazio para manter)' : 'Senha (mínimo 8)', '', 'type="password" autocomplete="new-password"')}${u.id ? selecao('ativo', 'Situação', [['1', 'Ativo'], ['', 'Inativo']], u.ativo ? '1' : '') : ''}</div>`, (d) => api('/usuarios', { json: { ...d, id: u.id, ativo: u.id ? !!d.ativo : true } }));
      $('#novo').onclick = () => editar();
      $$('[data-edit]').forEach((bt) => bt.onclick = () => editar(lista.find((u) => u.id === +bt.dataset.edit)));
    } };
  },
};

Object.assign(TELAS, TELAS_PNEUS, TELAS_OLEO, TELAS_PAINEL);

const filtrosHtml = (id, texto, seletores = []) => `<div class="filtros" data-filtros="${id}"><input type="search" data-q placeholder="${texto}" aria-label="${texto}">${seletores.map(([k, todos, lista]) => `<select data-f="${k}" aria-label="${todos}">${opcoes([['', todos], ...lista])}</select>`).join('')}<span class="sub" data-n></span></div>`;
const distintos = (lista, campo) => [...new Set(lista.map((x) => x[campo]).filter(Boolean))].sort().map((x) => [x, x]);
function ligarFiltros(id) {
  const caixa = $(`[data-filtros="${id}"]`); if (!caixa) return () => {};
  const linhas = $$(`[data-lista="${id}"] [data-linha]`);
  const aplicar = () => {
    const t = semAcento($('[data-q]', caixa).value.trim()), fs = $$('[data-f]', caixa);
    let vis = 0;
    linhas.forEach((el) => {
      const ok = (!t || semAcento(el.dataset.busca || el.textContent).includes(t)) && fs.every((f) => !f.value || el.dataset[f.dataset.f] === f.value);
      el.hidden = !ok; if (ok) vis++;
    });
    $('[data-n]', caixa).textContent = `${vis} de ${linhas.length}`;
  };
  caixa.oninput = aplicar; aplicar();
  return aplicar;
}
// clicar em qualquer ponto da linha abre a ficha
const ligarLinhas = () => $$('[data-ir]').forEach((tr) => tr.addEventListener('click', (e) => { if (!e.target.closest('a,button')) location.hash = tr.dataset.ir; }));
const grafico = (titulo, lista, fmt, vazio) => {
  const max = Math.max(1e-9, ...lista.map((x) => x.v));
  return `<div class="card graf"><h2>${titulo}</h2>${lista.map((x) => `<div class="linha entre"><span>${x.id ? `<a href="#/veiculos/${x.id}" data-veiculo="${x.id}">${esc(x.t)}</a>` : x.link ? `<a href="${x.link}">${esc(x.t)}</a>` : esc(x.t)}</span><b>${fmt(x.v, x)}</b></div><div class="barra"><i style="width:${Math.max(3, (x.v / max) * 100)}%"></i></div>`).join('') || `<p class="sub">${vazio}</p>`}</div>`;
};
function reporItem(i) {
  modal('Pedir reposição', `<p>${esc(i.descricao)} — há ${n(i.saldo)}, mínimo ${n(i.minimo)}</p>${campo('qtd', 'Quantidade a comprar', Math.max(1, Math.round((i.minimo - i.saldo) * 1000) / 1000), 'required inputmode="decimal"')}`, (v) => api('/pedidos', { json: { itens: [{ item_id: i.id, qtd: v.qtd }] } }));
}

// ---------- escolher um item: digita e busca no estoque ----------
const lugares = () => base.almoxarifados.map((a) => [a.id, a.nome]);
const rotuloItem = (i) => [i.codigo, i.descricao].filter(Boolean).join(' · ');
let listas = 0;
function seletorItem(input, aoMudar) {
  const dl = document.createElement('datalist'); dl.id = 'itens' + (++listas); input.after(dl); input.setAttribute('list', dl.id); input.autocomplete = 'off';
  let achados = [], escolhido = null, espera = null, vez = 0;
  const marcar = (i) => { if (i !== escolhido) { escolhido = i; aoMudar(i); } };
  const conferir = () => marcar(achados.find((i) => rotuloItem(i) === input.value) || null);
  input.addEventListener('input', () => {
    conferir(); clearTimeout(espera);
    const termo = input.value.trim(), minha = ++vez;
    if (escolhido || termo.length < 2) return;
    espera = setTimeout(async () => {
      try {
        const d = await api('/itens?q=' + encodeURIComponent(termo));
        if (minha !== vez) return;
        achados = d.itens;
        dl.innerHTML = achados.map((i) => `<option value="${esc(rotuloItem(i))}">${n(i.saldo)} ${esc(i.unidade)} no total</option>`).join('');
        conferir();
      } catch (e) { aviso(e.message); }
    }, 250);
  });
  return { get item() { return escolhido; }, por(i) { achados = [i]; input.value = rotuloItem(i); marcar(i); } };
}
// formulário de estoque: item com busca + os campos da operação
function formItem(titulo, html, item, salvar) {
  let sel;
  const m = modal(titulo, `<label>Item<input data-item required placeholder="Digite o nome ou código"></label>${html}`, (v) => {
    if (!sel.item) throw new Error('Escolha um item da lista');
    return salvar({ ...v, item_id: sel.item.id });
  });
  sel = seletorItem($('[data-item]', m), () => {});
  if (item) sel.por(item);
}

// ---------- linhas de peça (nova OS, peça extra, pedido para estoque) ----------
const blocoPecas = (soCompra) => `<div class="largo"><h2>Peças</h2>${soCompra ? '' : '<p class="sub">O que tem no almoxarifado escolhido fica reservado; o que falta vai para o Compras.</p>'}<div data-pecas></div><div class="linha entre"><p><button type="button" class="btn sec sm" data-mais>+ Peça</button></p>${soCompra ? '' : '<p>Total em peças: <b data-total>R$ 0,00</b></p>'}</div></div>`;
function ligarPecas(el, soCompra) {
  const caixa = $('[data-pecas]', el), linhas = new Map();
  const livre = (i, a) => Math.max(0, (i.saldos[a] || 0) - (i.reservados[a] || 0));
  const somar = () => {
    if (soCompra) return;
    let total = 0;
    $$('.peca', caixa).forEach((d) => { const v = numero($('[data-qtd]', d).value) * numero($('[data-valor]', d).value); $('[data-tot]', d).textContent = v > 0 ? brl(v) : '—'; total += v || 0; });
    $('[data-total]', el).textContent = brl(total);
  };
  const nova = () => {
    const d = document.createElement('div'); d.className = 'peca';
    d.innerHTML = `<label class="grande">Item do estoque<input data-item placeholder="Digite o nome ou código"></label><label class="grande">Ou descreva o que não está na lista<input data-desc></label>
      ${soCompra ? '' : `<label>Almoxarifado<select data-almox>${opcoes(lugares())}</select></label>`}<label>Qtd<input data-qtd inputmode="decimal" value="1"></label>${soCompra ? '' : '<label>Valor unitário (R$)<input data-valor inputmode="decimal" placeholder="0,00"></label><label class="tot">Total<b data-tot>—</b></label>'}<span class="sub" data-para></span><button type="button" class="btn sec sm" data-x aria-label="Remover">✕</button>`;
    caixa.appendChild(d);
    const ver = () => {
      const i = sel.item;
      $('[data-desc]', d).disabled = !!i;
      if (soCompra) return;
      // item escolhido traz o custo que o estoque já tem
      const campoValor = $('[data-valor]', d), dono = i ? String(i.id) : '';
      if (d.dataset.dono !== dono) { d.dataset.dono = dono; campoValor.value = i && i.custo_medio > 0 ? dec(i.custo_medio) : ''; }
      somar();
      const a = $('[data-almox]', d).value, tem = i ? livre(i, a) : 0;
      const falta = +String($('[data-qtd]', d).value).replace(',', '.') - tem;
      const outro = i && falta > 0 && base.almoxarifados.find((x) => String(x.id) !== a && livre(i, x.id) > 0);
      $('[data-para]', d).textContent = (falta > 0 ? (tem > 0 ? `Falta ${n(falta)}: vai para Compras` : 'Vai para Compras') : `Baixa no estoque (${n(tem)} livres)`) + (outro ? ` · há ${n(livre(i, outro.id))} em ${outro.nome}` : '');
    };
    const sel = seletorItem($('[data-item]', d), () => ver());
    d.addEventListener('input', ver);
    $('[data-x]', d).onclick = () => { linhas.delete(d); d.remove(); somar(); };
    linhas.set(d, sel); ver();
    return { d, sel, ver };
  };
  $('[data-mais]', el).onclick = nova;
  const lerLinhas = () => $$('.peca', caixa).map((d) => ({ item_id: linhas.get(d).item?.id || null, almox_id: $('[data-almox]', d)?.value, descricao: $('[data-desc]', d).value || (linhas.get(d).item ? '' : $('[data-item]', d).value), qtd: $('[data-qtd]', d).value, valor: $('[data-valor]', d)?.value })).filter((p) => p.item_id || p.descricao.trim());
  lerLinhas.adicionar = async (p) => {
    const { d, sel, ver } = nova();
    d.dataset.auto = '1';
    $('[data-qtd]', d).value = String(p.qtd).replace('.', ',');
    $('[data-desc]', d).value = p.descricao;
    if (p.item_id) {
      const i = (await api('/itens?id=' + p.item_id)).itens[0];
      if (i) { $('[data-desc]', d).value = ''; sel.por(i); }
    }
    ver();
  };
  return lerLinhas;
}
// foto do celular reduzida antes de enviar
async function reduzir(arquivo) {
  if (!arquivo) throw new Error('Nenhuma foto');
  const img = await createImageBitmap(arquivo);
  const e = Math.min(1, 1600 / Math.max(img.width, img.height));
  const c = document.createElement('canvas'); c.width = img.width * e; c.height = img.height * e;
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.8));
}

const estoque = { almox: null, q: '', categoria: '', situacao: 'saldo', pagina: 1 };
let relogio = null, pedido = 0;
async function tela() {
  clearTimeout(relogio);
  const vez = ++pedido;
  if (!eu) { try { eu = await api('/me'); } catch { return; } }
  const [, r, id] = location.hash.split('/');
  const rota = r || (eu.perfil === 'mecanico' ? 'minhas' : 'painel');
  const nome = rota === 'os' && id ? 'osDetalhe' : rota;
  if (!TELAS[nome]) { location.hash = ''; return; }
  try {
    const [t, cont] = await Promise.all([TELAS[nome](id), eu.perfil === 'mecanico' ? {} : api('/contadores').catch(() => ({}))]);
    if (vez !== pedido) return; // o usuário já mudou de tela
    const rotaMenu = rota === 'importar' ? (id === 'itens' ? 'almox' : id) : rota === 'leituras' ? 'oleo' : rota === 'editar' ? 'os' : rota;
    app.innerHTML = `<div class="shell${ler('menu') === 'recolhido' ? ' recolhido' : ''}${nome === 'painel' ? ' tec' : ''}">${menu(rotaMenu, cont)}<main>${barraTopo}${t.html}</main></div>`;
    const shell = $('.shell');
    $('#recolher').onclick = () => { guardar('menu', shell.classList.toggle('recolhido') ? 'recolhido' : ''); };
    $('#abrir').onclick = () => shell.classList.add('aberto');
    $('#veu').onclick = () => shell.classList.remove('aberto');
    $$('#lado a').forEach((a) => a.addEventListener('click', () => shell.classList.remove('aberto')));
    ligarBusca();
    $('#sair').onclick = async () => { await api('/logout', { method: 'POST' }); eu = null; telaLogin(); };
    $('#senha').onclick = () => modal('Trocar minha senha', campo('atual', 'Senha atual', '', 'type="password" required') + campo('nova', 'Nova senha (mínimo 8)', '', 'type="password" required'), (v) => api('/senha', { json: v }));
    if (t.ligar) t.ligar();
    // atualização sozinha, sem atrapalhar quem está digitando ou com o menu aberto
    if (t.auto) { const atualizar = () => ($('.modal, .shell.aberto, .gaveta') || document.activeElement.matches('input,select,textarea') || $$('[data-filtros] input, [data-filtros] select').some((e) => e.value) ? (relogio = setTimeout(atualizar, 30000)) : tela()); relogio = setTimeout(atualizar, 30000); }
  } catch (e) { if (eu) aviso(e.message); }
}
window.addEventListener('hashchange', () => { $$('.modal').forEach((m) => m.remove()); if (eu) tela(); });
tela();
