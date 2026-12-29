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
  painel: 'M4 4h7v7H4zM13 4h7v4h-7zM13 10h7v10h-7zM4 13h7v7H4z', os: 'M7 3h10v3H7zM5 5h14v16H5zM8 11h8M8 15h6', minhas: 'M7 3h10v3H7zM5 5h14v16H5zM8 11h8M8 15h6',
  nova: 'M12 5v14M5 12h14', veiculos: 'M2 7h12v9H2zM14 10h5l3 3v3h-8M6 19a2 2 0 100-4 2 2 0 000 4zM17 19a2 2 0 100-4 2 2 0 000 4z',
  almox: 'M3 8l9-5 9 5v8l-9 5-9-5zM3 8l9 5 9-5M12 13v8', compras: 'M3 4h3l2 11h10l2-8H7M10 20a1 1 0 100-2 1 1 0 000 2zM17 20a1 1 0 100-2 1 1 0 000 2z',
  usuarios: 'M12 12a4 4 0 100-8 4 4 0 000 8zM4 21c0-4 4-6 8-6s8 2 8 6',
};
const icone = (r) => `<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="${ICONES[r]}"/></svg>`;
function menu(rota, cont) {
  const itens = eu.perfil === 'mecanico'
    ? [['minhas', 'Minhas OS'], ['nova', 'Abrir OS']]
    : [['painel', 'Painel'], ['os', 'Ordens de serviço'], ['veiculos', 'Veículos e máquinas'], ['almox', 'Almoxarifado'], ['compras', 'Pedidos de compra'], ...(eu.perfil === 'admin' ? [['usuarios', 'Usuários']] : [])];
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
  modal(v.id ? 'Editar veículo' : 'Novo veículo', `<div class="grade">${campo('placa', 'Placa ou código (ex.: ESC-01)', v.placa, 'required')}${campo('tipo', 'Tipo', v.tipo, 'list="tipos"')}<datalist id="tipos">${tipos.map(([t]) => `<option value="${esc(t)}"></option>`).join('')}</datalist>${campo('modelo', 'Modelo', v.modelo)}${campo('km', 'Km', v.km || 0, 'inputmode="numeric"')}${extras.map(([c, t]) => campo(c, t, v[c] || '')).join('')}${v.id ? selecao('ativo', 'Situação', [['1', 'Ativo'], ['', 'Inativo']], v.ativo ? '1' : '') : ''}</div>`,
    (d) => api('/veiculos', { json: { ...d, id: v.id, ativo: v.id ? !!d.ativo : true } }));
}

const TELAS = {
  async painel() {
    const d = await api('/painel');
    const alerta = (cor, texto, acao) => `<div class="alerta"><i class="${cor}" aria-hidden="true"></i><div>${texto}</div>${acao}</div>`;
    const ir = (href, t) => `<a class="btn sec sm" href="${href}">${t}</a>`;
    const alertas = [];
    d.agora.forEach((o) => { const dias = Math.floor((Date.now() - new Date(o.aberta_em)) / 86400000);
      if (o.parado && (dias >= 1 || o.prioridade === 'urgente')) alertas.push(alerta('ruim', `<b>OS ${nOS(o.id)} · ${esc(o.placa)}</b> parado há ${dias || 'menos de 1'} dia(s)${o.etapa_compra ? ', esperando peça' : ''}`, ir('#/os/' + o.id, 'Abrir OS'))); });
    d.compras.forEach((p) => {
      const nome = `<b>${esc(p.numero_compras ? 'Pedido ' + p.numero_compras : 'Pedido aguardando envio')}</b>`, link = ir(p.os_id ? '#/os/' + p.os_id : '#/compras', 'Ver pedido');
      if (p.etapa === 'cancelado') alertas.push(alerta('ruim', `${nome} recusado no Compras`, link));
      else if (p.erro) alertas.push(alerta('ruim', `${nome} não chegou ao Compras`, link));
      else if (p.etapa === 'assinatura') alertas.push(alerta('at', `${nome} aguardando assinatura há ${p.dias} dia(s)`, link));
      else if (['entrega', 'recebido'].includes(p.etapa)) alertas.push(alerta('at', `${nome} aprovado: conferir quando o material chegar`, ir('#/compras', 'Dar entrada')));
    });
    d.baixo.forEach((i) => alertas.push(alerta('at', `<b>${esc(i.descricao)}</b> · saldo ${n(i.saldo)}, mínimo ${n(i.minimo)}`, pode('almoxarife') ? `<button class="btn sec sm" data-repor="${i.id}">Pedir compra</button>` : ir('#/almox/' + i.id, 'Ver estoque'))));
    return { html: `<div class="topo"><h1>Painel operacional</h1><a class="btn" href="#/nova">+ Abrir OS</a></div>
      <div class="kpis">${[['Veículos parados', d.parados, 'os'], ['OS abertas', d.abertas, 'os'], ['Itens abaixo do mínimo', d.abaixo, 'almox'], ['Pedidos em compra', d.em_compra, 'compras']].map(([t, v, r]) => `<a class="card" href="#/${r}"><span class="sub">${t}</span><b>${v}</b></a>`).join('')}</div>
      <div class="card"><h2>Precisa de ação hoje</h2>${alertas.join('') || '<p class="sub">Nada pendente.</p>'}</div>
      <div class="graficos">${grafico('Custo de peças por veículo no mês', d.custo.map((x) => ({ t: x.placa, v: x.total, link: '#/veiculos/' + x.id })), brl, 'Nenhuma baixa este mês.')}
        ${grafico('Tempo parado no mês', d.parado.map((x) => ({ t: x.placa, v: x.dias, link: '#/veiculos/' + x.id })), (v) => `${v.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} dia(s)`, 'Nenhum veículo parado este mês.')}
        ${grafico('Peças mais usadas no mês', d.pecas.map((x) => ({ t: x.descricao, v: x.qtd, u: x.unidade })), (v, x) => `${n(v)} ${esc(x.u)}`, 'Nenhuma baixa este mês.')}</div>
      <div class="card"><h2>Na oficina agora</h2>${tabela(CAB_OS, d.agora.map(linhaOS), 'Nenhuma OS aberta.')}</div>`,
    ligar: () => { ligarLinhas(); $$('[data-repor]').forEach((bt) => bt.onclick = () => reporItem(d.baixo.find((i) => i.id === +bt.dataset.repor))); }, auto: true };
  },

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
      ${eu.perfil === 'mecanico' ? '' : selecao('responsavel_id', 'Responsável', [['', 'Qualquer um'], ...equipe])}
      ${selecao('prioridade', 'Prioridade', [['normal', 'Normal'], ['alta', 'Alta'], ['urgente', 'Urgente']])}
      <label class="largo"><input type="checkbox" name="parado"> Veículo parado</label>
      <label class="largo">Serviço ou defeito<textarea name="descricao" rows="3" required></textarea></label></div>
      ${blocoPecas()}<button class="btn" id="salvar">Salvar OS</button></form><aside class="card" id="historico"><h2>Histórico do veículo</h2><p class="sub">Escolha o veículo.</p></aside></div>`,
    ligar: () => {
      const f = $('#nova'), lerPecas = ligarPecas(f), placa = $('#placa');
      const escolhido = () => { const t = semAcento(placa.value.trim()).replace(/[\s-]/g, ''); return ativos.find((v) => rotulo(v) === placa.value) || ativos.find((v) => semAcento(v.placa).replace(/-/g, '') === t); };
      const contar = () => { const q = $$('[data-para]', f).filter((e) => e.textContent.includes('Compras')).length;
        $('#salvar').textContent = q ? `Salvar OS e enviar ${q} item(ns) ao Compras` : 'Salvar OS'; };
      let vez = 0, kmPosto = '';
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
        if (!tocou) d.sugeridas.forEach((p) => lerPecas.adicionar(p));
        contar();
        $('#historico').innerHTML = `<h2>Histórico do veículo</h2>
          <p><b>Última troca de óleo</b><br>${d.oleo ? `${data(d.oleo.concluida_em)}${d.oleo.km ? ' · ' + n(d.oleo.km) + ' km' : ''}` : 'Sem registro'}</p>
          <p><b>Últimas OS</b><br>${d.ordens.slice(0, 4).map((o) => `<a href="#/os/${o.id}">${nOS(o.id)}</a> ${esc(o.descricao.slice(0, 40))}`).join('<br>') || 'Nenhuma'}</p>
          <p><b>Peças em 90 dias</b><br>${brl(d.gasto90)}</p>
          ${d.emCompra.length ? `<p class="tag at">Já há compra aberta</p><p>${d.emCompra.map((x) => `${esc(x.descricao)} (${esc(x.numero_compras || 'enviando')})`).join('<br>')}</p>` : ''}`;
      };
      const tentar = () => preencher().catch((e) => aviso(e.message));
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
      if (x.baixado_em) return '<span class="tag ok">Baixada</span>';
      if (x.destino === 'estoque') return `<span class="tag">No estoque</span>${viva && pode('almoxarife') ? ` <button class="btn sm" data-baixa="${x.id}">Baixar</button>` : ''}${viva && pode('almoxarife', 'encarregado') ? ` <button class="btn sec sm" data-tira="${x.id}">Retirar</button>` : ''}`;
      const p = o.pedidos.find((y) => y.id === x.pedido_id);
      if (!p || p.etapa === 'cancelado') return '<span class="tag ruim">Pendente, sem pedido</span>';
      return `<span class="tag at">Em compra ${esc(p.numero_compras || '')}</span>`;
    };
    const solta = o.itens.some((x) => x.destino === 'compra' && !o.pedidos.some((p) => p.id === x.pedido_id && p.etapa !== 'cancelado'));
    return { html: `<div class="topo"><div><h1>OS ${nOS(o.id)} · ${esc(o.placa)}</h1><div class="sub">${TIPO[o.tipo]} · ${esc(o.modelo)} · ${o.km ? n(o.km) + ' km · ' : ''}aberta por ${esc(o.aberta_por)} em ${data(o.aberta_em)}</div></div><div class="linha">${statusOS(o)}${prio(o)}</div></div>
      ${viva ? `<div class="card linha">${meuTempo ? '<button class="btn sec" data-acao="pausar">⏸ Pausar</button>' : '<button class="btn" data-acao="iniciar">▶ Iniciar</button>'}
        <button class="btn" data-acao="concluir">✔ Concluir</button><button class="btn sec" id="pedir">+ Peça</button>
        <label class="btn sec" style="margin:0">📷 Foto<input type="file" id="foto" accept="image/*" capture="environment" hidden></label>
        ${pode('encarregado') ? '<button class="btn perigo" data-acao="cancelar">Cancelar OS</button>' : ''}</div>` : ''}
      <div class="card"><h2>Serviço / defeito</h2><p>${esc(o.descricao)}</p>${o.solucao ? `<h2>O que foi feito</h2><p>${esc(o.solucao)}</p>` : ''}</div>
      ${o.pedidos.map((p) => `<div class="card"><h2>Compra desta OS · ${esc(p.numero_compras || 'enviando')}</h2>${barra(p)}<div class="sub">${p.fornecedor ? 'Fornecedor: ' + esc(p.fornecedor) : ''}${p.entrada_parcial ? ' · entrega parcial' : ''}</div></div>`).join('')}
      <div class="card"><h2>Peças</h2>${tabela(['Peça', 'Qtd', 'Situação', 'Custo'], o.itens.map((x) => `<tr><td>${esc(x.descricao)}</td><td>${n(x.qtd)} ${esc(x.unidade)}</td><td>${situacao(x)}</td><td>${x.custo_unit == null ? '—' : brl(x.qtd * x.custo_unit)}</td></tr>`), 'Nenhuma peça.')}
        ${solta && viva && pode('almoxarife', 'encarregado') ? '<p><button class="btn sec" id="repedir">Pedir de novo o que está pendente</button></p>' : ''}<p><b>Total em peças: ${brl(o.custo)}</b></p></div>
      <div class="card"><h2>Tempo de serviço · ${horas}</h2>${tabela(['Quem', 'Início', 'Fim'], o.tempos.map((t) => `<tr><td>${esc(t.nome)}</td><td>${data(t.inicio)}</td><td>${t.fim ? data(t.fim) : 'em andamento'}</td></tr>`), 'Ainda não iniciada.')}</div>
      ${o.fotos.length ? `<div class="card fotos"><h2>Fotos</h2>${o.fotos.map((f) => `<a href="/api/fotos/${f.id}" target="_blank"><img src="/api/fotos/${f.id}" alt="Foto enviada por ${esc(f.enviado_por)}"></a>`).join('')}</div>` : ''}`,
    ligar: () => {
      $$('[data-acao]').forEach((bt) => clique(bt, async () => {
        const acao = bt.dataset.acao; let solucao = '';
        if (acao === 'concluir') { solucao = prompt('O que foi feito? (opcional)'); if (solucao === null) return false; }
        if (acao === 'cancelar' && !confirm(o.pedidos.length ? 'Cancelar a OS? O pedido já enviado continua no Compras: recuse-o lá também.' : 'Cancelar a OS?')) return false;
        await api(`/os/${o.id}/acao`, { json: { acao, solucao } });
      }));
      $$('[data-baixa]').forEach((bt) => clique(bt, () => api(`/os/${o.id}/pecas/${bt.dataset.baixa}/baixa`, { method: 'POST' })));
      $$('[data-tira]').forEach((bt) => clique(bt, () => api(`/os/${o.id}/pecas/${bt.dataset.tira}`, { method: 'DELETE' })));
      clique($('#repedir'), () => api(`/os/${o.id}/repedir`, { method: 'POST' }));
      if ($('#pedir')) $('#pedir').onclick = () => { let ler; const m = modal('Adicionar peças', blocoPecas(), () => api(`/os/${o.id}/pecas`, { json: { pecas: ler() } })); ler = ligarPecas(m); };
      if ($('#foto')) $('#foto').onchange = async (e) => {
        try { const foto = await reduzir(e.target.files[0]); await api(`/os/${o.id}/fotos`, { body: foto, tipo: 'image/jpeg' }); await tela(); } catch (er) { aviso(er.message); }
      };
    } };
  },

  async almox(foco) {
    const [b, mov] = await Promise.all([api('/base'), api('/movimentos')]);
    base = b;
    const baixo = (i) => i.minimo > 0 && i.saldo < i.minimo;
    const st = (i) => (baixo(i) ? `<span class="tag ruim">Abaixo do mínimo</span>${i.em_compra ? ' <span class="tag at">em compra</span>' : pode('almoxarife') ? ` <button class="btn sec sm" data-repor="${i.id}">Pedir reposição</button>` : ''}` : '<span class="tag ok">OK</span>');
    const ativos = base.itens.filter((i) => i.ativo), alvo = ativos.find((i) => i.id === +foco);
    return { html: `<div class="topo"><h1>Almoxarifado</h1>${pode('almoxarife') ? '<div class="linha"><a class="btn sec" href="#/importar/itens">Importar planilha</a><button class="btn sec" id="mov">Entrada / saída</button><button class="btn" id="novo">+ Novo item</button></div>' : ''}</div>
      <div class="card"><h2>Itens</h2>${filtrosHtml('itens', 'Buscar por nome, código ou local', [['situacao', 'Todas as situações', [['baixo', 'Abaixo do mínimo'], ['ok', 'OK']]], ['local', 'Todos os locais', distintos(ativos, 'local')]])}
      <div data-lista="itens">${tabela(['Código', 'Item', 'Local', 'Saldo', 'Mínimo', 'Custo médio', 'Situação', ''], ativos.map((i) => `<tr data-linha data-busca="${esc(`${i.codigo || ''} ${i.descricao} ${i.local || ''}`)}" data-situacao="${baixo(i) ? 'baixo' : 'ok'}" data-local="${esc(i.local)}"${alvo === i ? ' class="alvo"' : ''}><td>${esc(i.codigo || '—')}</td><td>${esc(i.descricao)}</td><td>${esc(i.local || '—')}</td><td><b>${n(i.saldo)}</b> ${esc(i.unidade)}${i.reservado ? `<div class="sub">${n(i.reservado)} reservado</div>` : ''}</td><td>${n(i.minimo)}</td><td>${brl(i.custo_medio)}</td><td>${st(i)}</td><td>${pode('almoxarife') ? `<button class="btn sec sm" data-edit="${i.id}">Editar</button>` : ''}</td></tr>`), 'Nenhum item cadastrado.')}</div></div>
      <div class="card"><h2>Últimas movimentações</h2>${tabela(['Quando', 'Item', 'Qtd', 'Saldo', 'Motivo', 'Quem'], mov.map((m) => `<tr><td>${data(m.criado_em)}</td><td>${esc(m.descricao)}</td><td>${m.qtd > 0 ? '+' : ''}${n(m.qtd)} ${esc(m.unidade)}</td><td>${n(m.saldo_depois)}</td><td>${esc(m.motivo || '')}</td><td>${esc(m.usuario)}</td></tr>`), 'Sem movimentações.')}</div>`,
    ligar: () => {
      if (alvo) $('[data-filtros="itens"] [data-q]').value = alvo.descricao;
      ligarFiltros('itens');
      const editar = (i = {}) => modal(i.id ? 'Editar item' : 'Novo item', `<div class="grade">${campo('codigo', 'Código', i.codigo)}${campo('descricao', 'Descrição', i.descricao, 'required')}${campo('unidade', 'Unidade', i.unidade || 'un')}${campo('local', 'Local na prateleira', i.local)}${campo('minimo', 'Estoque mínimo', i.minimo || 0, 'inputmode="decimal"')}${i.id ? '' : campo('saldo', 'Saldo que já tem hoje', 0, 'inputmode="decimal"') + campo('custo', 'Custo unitário (R$)', '', 'inputmode="decimal"')}</div>`, (v) => api('/itens', { json: { ...v, id: i.id } }));
      if ($('#novo')) $('#novo').onclick = () => editar();
      $$('[data-edit]').forEach((bt) => bt.onclick = () => editar(base.itens.find((i) => i.id === +bt.dataset.edit)));
      if ($('#mov')) $('#mov').onclick = () => modal('Entrada / saída avulsa', `${selecao('item_id', 'Item', ativos.map((i) => [i.id, `${i.descricao} (${n(i.saldo)} ${i.unidade})`]))}${selecao('tipo', 'Tipo', [['saida', 'Saída'], ['entrada', 'Entrada'], ['ajuste', 'Ajuste de inventário (diferença, pode ser negativa)']])}${campo('qtd', 'Quantidade', '', 'required inputmode="decimal"')}${campo('custo', 'Custo unitário (só entrada)', '', 'inputmode="decimal"')}${campo('motivo', 'Motivo', '', 'required')}`, (v) => api('/movimentos', { json: v }));
      $$('[data-repor]').forEach((bt) => bt.onclick = () => reporItem(base.itens.find((x) => x.id === +bt.dataset.repor)));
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
      $$('[data-entrada]').forEach((bt) => bt.onclick = () => {
        const p = lista.find((x) => x.id === +bt.dataset.entrada);
        modal('Conferir material · ' + p.numero_compras, p.itens.map((i) => `<div class="grade"><b class="largo">${esc(i.descricao)} (pedido: ${n(i.qtd)} ${esc(i.unidade)})</b>${campo('q' + i.id, 'Quantidade que chegou', i.qtd, 'inputmode="decimal"')}${campo('c' + i.id, 'Custo unitário (R$, da nota)', '', 'inputmode="decimal"')}</div>`).join(''),
          (v) => api(`/pedidos/${p.id}/entrada`, { json: { itens: p.itens.map((i) => ({ id: i.id, qtd: v['q' + i.id], custo: v['c' + i.id] })) } }));
      });
      if ($('#novo')) $('#novo').onclick = async () => { base = await api('/base'); let ler; const m = modal('Pedido para estoque', blocoPecas(), () => api('/pedidos', { json: { itens: ler() } })); ler = ligarPecas(m); };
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
      <div class="card"><div class="grade dados">${dado('Empresa', v.empresa)}${dado('Setor', v.setor)}${dado('Ano', v.ano)}${dado('Cor', v.cor)}${dado('Chassi', v.chassi)}${dado('Renavam', v.renavam)}${dado('Motor', v.motor)}${dado('Km atual', v.km ? n(v.km) : 'Não informado')}${dado('Última troca de óleo', d.oleo ? data(d.oleo.concluida_em) : 'Sem registro')}${dado('Peças em 90 dias', brl(d.gasto90))}${dado('Observação', v.obs)}</div></div>
      <div class="card"><h2>Ordens de serviço</h2>${tabela(['OS', 'Tipo', 'Serviço', 'Aberta em'], d.ordens.map((o) => `<tr data-ir="#/os/${o.id}"><td><a href="#/os/${o.id}">${nOS(o.id)}</a></td><td>${TIPO[o.tipo]}</td><td>${esc(o.descricao.slice(0, 80))}</td><td>${data(o.aberta_em)}</td></tr>`), 'Nenhuma OS para este veículo.')}</div>`,
    ligar: () => { ligarLinhas(); if ($('#editar')) $('#editar').onclick = () => editarVeiculo(v, distintos(base.veiculos, 'tipo')); } };
  },

  async importar(tipo) {
    if (!['veiculos', 'itens'].includes(tipo)) { location.hash = ''; return { html: '' }; }
    const nome = tipo === 'veiculos' ? 'veículos' : 'peças', volta = tipo === 'veiculos' ? '#/veiculos' : '#/almox';
    return { html: `<div class="topo"><h1>Importar ${nome}</h1><a class="btn sec" href="${volta}">Voltar</a></div>
      <div class="card"><h2>1. Envie a planilha</h2><label class="btn" style="margin:0 0 10px">Escolher arquivo .xlsx<input type="file" id="arq" accept=".xlsx" hidden></label>
      <label>Ou copie as linhas no Excel e cole aqui<textarea id="texto" rows="5"></textarea></label><button class="btn sec" id="ver">Ver prévia do texto colado</button></div><div id="previa"></div>`,
    ligar: () => {
      let linhas = null, mapa = null;
      const previa = async () => {
        const d = await api('/importar/' + tipo, { json: { linhas, mapa } });
        linhas = d.linhas; mapa = d.mapa;
        const rs = d.registros, conta = (s) => rs.filter((r) => r.situacao === s).length;
        const obrig = tipo === 'veiculos' ? 'placa' : 'descricao';
        const cols = tipo === 'veiculos' ? [['placa', 'Placa ou código'], ['tipo', 'Tipo'], ['modelo', 'Modelo'], ['empresa', 'Empresa'], ['setor', 'Setor'], ['km', 'Km']] : [['codigo', 'Código'], ['descricao', 'Descrição'], ['unidade', 'Un'], ['local', 'Local'], ['saldo', 'Saldo'], ['minimo', 'Mínimo'], ['custo', 'Custo']];
        const ordem = { erro: 0, repetido: 1, novo: 2 };
        $('#previa').innerHTML = `<div class="card"><h2>2. Confira as colunas</h2><div class="grade">${d.campos.map(([c, t]) => `<label>${t}${c === obrig ? ' (obrigatório)' : ''}<select data-mapa="${c}">${opcoes([['', 'Não importar'], ...d.colunas.map((k) => [k.i, `${k.nome}${k.exemplo ? ' — ex.: ' + k.exemplo.slice(0, 30) : ''}`])], mapa[c])}</select></label>`).join('')}</div></div>
          <div class="card"><h2>3. Prévia</h2>${rs.length ? `<p><span class="tag ok">${conta('novo')} novos</span> <span class="tag">${conta('repetido')} já cadastrados</span> <span class="tag ruim">${conta('erro')} com erro</span></p><p class="sub">Nada é gravado antes de confirmar. Repetidos e linhas com erro ficam de fora.</p>
          ${tabela([...cols.map((c) => c[1]), 'Situação'], [...rs].sort((a, b) => ordem[a.situacao] - ordem[b.situacao]).slice(0, 200).map((r) => `<tr>${cols.map(([c]) => `<td>${esc(r[c])}</td>`).join('')}<td><span class="tag ${r.situacao === 'novo' ? 'ok' : r.situacao === 'erro' ? 'ruim' : ''}">${r.situacao === 'erro' ? `Linha ${r.linha}: ${esc(r.motivo)}` : r.situacao === 'novo' ? 'Novo' : 'Já cadastrado'}</span></td></tr>`), '')}${rs.length > 200 ? `<p class="sub">Mostrando 200 de ${rs.length} linhas.</p>` : ''}` : `<p class="sub">Escolha acima a coluna de ${obrig === 'placa' ? 'placa ou código' : 'descrição'}.</p>`}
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
          if (arq.size > 4 * 1024 * 1024) throw new Error('Arquivo maior que 4 MB');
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
  return `<div class="card graf"><h2>${titulo}</h2>${lista.map((x) => `<div class="linha entre"><span>${x.link ? `<a href="${x.link}">${esc(x.t)}</a>` : esc(x.t)}</span><b>${fmt(x.v, x)}</b></div><div class="barra"><i style="width:${Math.max(3, (x.v / max) * 100)}%"></i></div>`).join('') || `<p class="sub">${vazio}</p>`}</div>`;
};
function reporItem(i) {
  modal('Pedir reposição', `<p>${esc(i.descricao)} — há ${n(i.saldo)}, mínimo ${n(i.minimo)}</p>${campo('qtd', 'Quantidade a comprar', Math.max(1, Math.round((i.minimo - i.saldo) * 1000) / 1000), 'required inputmode="decimal"')}`, (v) => api('/pedidos', { json: { itens: [{ item_id: i.id, qtd: v.qtd }] } }));
}

// ---------- linhas de peça (nova OS, peça extra, pedido para estoque) ----------
const blocoPecas = () => '<div class="largo"><h2>Peças</h2><p class="sub">O que tem no estoque fica reservado; o que falta vai para o Compras.</p><div data-pecas></div><p><button type="button" class="btn sec sm" data-mais>+ Peça</button></p></div>';
function ligarPecas(el) {
  const caixa = $('[data-pecas]', el);
  const nova = () => {
    const d = document.createElement('div'); d.className = 'peca';
    d.innerHTML = `<label>Item do estoque<select data-item>${opcoes([['', 'Não está na lista'], ...base.itens.filter((i) => i.ativo).map((i) => [i.id, `${i.descricao} (${n(Math.max(0, i.saldo - i.reservado))} ${i.unidade} livres)`])])}</select></label>
      <label>Ou descreva<input data-desc></label><label>Qtd<input data-qtd inputmode="decimal" value="1"></label><span class="sub" data-para>Vai para Compras</span><button type="button" class="btn sec sm" data-x aria-label="Remover">✕</button>`;
    const ver = () => {
      const i = base.itens.find((x) => x.id === +$('[data-item]', d).value);
      $('[data-desc]', d).disabled = !!i;
      const falta = +String($('[data-qtd]', d).value).replace(',', '.') - (i ? Math.max(0, i.saldo - i.reservado) : 0);
      $('[data-para]', d).textContent = falta > 0 ? (i && i.saldo - i.reservado > 0 ? `Falta ${n(falta)}: vai para Compras` : 'Vai para Compras') : 'Baixa no estoque';
    };
    d.oninput = ver; $('[data-x]', d).onclick = () => d.remove(); caixa.appendChild(d);
    return { d, ver };
  };
  $('[data-mais]', el).onclick = nova;
  const lerLinhas = () => $$('.peca', caixa).map((d) => ({ item_id: +$('[data-item]', d).value || null, descricao: $('[data-desc]', d).value, qtd: $('[data-qtd]', d).value })).filter((p) => p.item_id || p.descricao.trim());
  lerLinhas.adicionar = (p) => {
    const { d, ver } = nova(), ativo = base.itens.some((i) => i.id === p.item_id && i.ativo);
    d.dataset.auto = '1';
    if (ativo) $('[data-item]', d).value = p.item_id; else $('[data-desc]', d).value = p.descricao;
    $('[data-qtd]', d).value = String(p.qtd).replace('.', ',');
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
    const rotaMenu = rota === 'importar' ? (id === 'itens' ? 'almox' : 'veiculos') : rota;
    app.innerHTML = `<div class="shell${ler('menu') === 'recolhido' ? ' recolhido' : ''}">${menu(rotaMenu, cont)}<main>${barraTopo}${t.html}</main></div>`;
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
    if (t.auto) { const atualizar = () => ($('.modal, .shell.aberto') || document.activeElement.matches('input,select,textarea') || $$('[data-filtros] input, [data-filtros] select').some((e) => e.value) ? (relogio = setTimeout(atualizar, 30000)) : tela()); relogio = setTimeout(atualizar, 30000); }
  } catch (e) { if (eu) aviso(e.message); }
}
window.addEventListener('hashchange', () => { $$('.modal').forEach((m) => m.remove()); if (eu) tela(); });
tela();
