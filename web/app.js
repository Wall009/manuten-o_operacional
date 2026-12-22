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
const linhaOS = (o) => `<tr><td><a href="#/os/${o.id}"><b>${nOS(o.id)}</b></a></td><td>${esc(o.placa)}<div class="sub">${esc(o.modelo)}</div></td><td>${TIPO[o.tipo]}<div class="sub">${esc(o.descricao.slice(0, 80))}</div></td><td>${esc(o.responsavel || '—')}</td><td>${statusOS(o)}${prio(o)}</td><td class="sub">${data(o.aberta_em)}</td></tr>`;
const CAB_OS = ['OS', 'Veículo', 'Serviço', 'Responsável', 'Situação', 'Aberta em'];

function telaLogin() {
  app.innerHTML = `<div class="login"><img src="/logo.png" alt="Grupo AA Alternativa"><form class="card"><h2>Oficina AA</h2>${campo('username', 'Usuário', '', 'autocomplete="username" required')}${campo('senha', 'Senha', '', 'type="password" autocomplete="current-password" required')}<button class="btn">Entrar</button></form></div>`;
  $('form').onsubmit = async (e) => {
    e.preventDefault();
    try { eu = await api('/login', { json: Object.fromEntries(new FormData(e.target)) }); location.hash = ''; await tela(); } catch (er) { aviso(er.message); }
  };
}

function menu(rota) {
  const itens = eu.perfil === 'mecanico'
    ? [['minhas', 'Minhas OS'], ['nova', '+ Abrir OS']]
    : [['painel', 'Painel'], ['os', 'Ordens de serviço'], ['almox', 'Almoxarifado'], ['compras', 'Pedidos de compra'], ['veiculos', 'Veículos'], ...(eu.perfil === 'admin' ? [['usuarios', 'Usuários']] : [])];
  return `<nav><div class="marca"><img src="/logo.png" alt="Grupo AA Alternativa"></div>${itens.map(([r, t]) => `<a href="#/${r}" class="${rota === r ? 'on' : ''}">${t}</a>`).join('')}
    <div class="fim"><button id="senha">${esc(eu.nome)} · senha</button><button id="sair">Sair</button></div></nav>`;
}

const TELAS = {
  async painel() {
    const d = await api('/painel');
    const total = d.custo.reduce((t, x) => t + x.total, 0);
    return { html: `<div class="topo"><h1>Painel da oficina</h1><a class="btn" href="#/nova">+ Nova OS</a></div>
      <div class="kpis">${[['Caminhões parados', d.parados], ['OS abertas', d.abertas], ['Itens abaixo do mínimo', d.abaixo], ['Pedidos em compra', d.em_compra]].map(([t, v]) => `<div class="card"><span class="sub">${t}</span><b>${v}</b></div>`).join('')}</div>
      <div class="card"><h2>Na oficina agora</h2>${tabela(CAB_OS, d.agora.map(linhaOS), 'Nenhuma OS aberta.')}</div>
      <div class="card"><h2>Peças usadas no mês · ${brl(total)}</h2>${tabela(['Tipo de serviço', 'Custo'], d.custo.map((x) => `<tr><td>${TIPO[x.tipo]}</td><td>${brl(x.total)}</td></tr>`), 'Nenhuma baixa este mês.')}</div>
      <div class="card"><h2>Atenção</h2>${[...d.baixo.map((i) => `<p><span class="tag ruim">Estoque baixo</span> ${esc(i.descricao)}: ${n(i.saldo)} de ${n(i.minimo)} ${esc(i.unidade)}</p>`),
        ...d.compras.map((p) => `<p><span class="tag at">Compra</span> <a href="#/compras">${esc(p.numero_compras || 'aguardando envio')}</a> — ${p.etapa === 'cancelado' ? 'recusado no Compras' : p.erro ? 'não chegou ao Compras' : 'aguardando entrada no estoque'}</p>`)].join('') || '<p class="sub">Nada pendente.</p>'}</div>` };
  },

  async os() {
    const lista = await api('/os');
    return { html: `<div class="topo"><h1>Ordens de serviço</h1><a class="btn" href="#/nova">+ Nova OS</a></div>
      <div class="card"><input id="busca" placeholder="Buscar por placa, número ou descrição">${tabela(CAB_OS, lista.map(linhaOS), 'Nenhuma OS ainda.')}</div>`,
    ligar: () => { $('#busca').oninput = (e) => { const t = e.target.value.toLowerCase(); $$('table tr').slice(1).forEach((tr) => { tr.hidden = !tr.textContent.toLowerCase().includes(t); }); }; } };
  },

  async minhas() {
    const lista = await api('/os?minhas=1');
    return { html: `<div class="topo"><h1>Minhas OS</h1><a class="btn" href="#/nova">+ Abrir OS</a></div>
      ${lista.map((o) => `<a href="#/os/${o.id}"><div class="card"><div class="linha"><b>${nOS(o.id)} · ${esc(o.placa)}</b>${statusOS(o)}${prio(o)}</div><div>${TIPO[o.tipo]} — ${esc(o.descricao.slice(0, 120))}</div></div></a>`).join('') || '<div class="card sub">Nenhuma OS na sua fila.</div>'}`, auto: true };
  },

  async nova() {
    base = await api('/base');
    const equipe = base.equipe.filter((u) => u.perfil === 'mecanico').map((u) => [u.id, u.nome]);
    return { html: `<div class="topo"><h1>Nova ordem de serviço</h1></div><form class="card" id="nova"><div class="grade">
      ${selecao('tipo', 'Tipo', Object.entries(TIPO), 'corretiva')}
      ${selecao('veiculo_id', 'Placa', [['', 'Escolha...'], ...base.veiculos.filter((v) => v.ativo).map((v) => [v.id, `${v.placa} · ${v.modelo || ''}`])])}
      ${campo('km', 'Km atual', '', 'inputmode="numeric"')}
      ${eu.perfil === 'mecanico' ? '' : selecao('responsavel_id', 'Responsável', [['', 'Qualquer um'], ...equipe])}
      ${selecao('prioridade', 'Prioridade', [['normal', 'Normal'], ['alta', 'Alta'], ['urgente', 'Urgente']])}
      <label class="largo"><input type="checkbox" name="parado"> Caminhão parado</label>
      <label class="largo">Serviço ou defeito<textarea name="descricao" rows="3" required></textarea></label></div>
      ${blocoPecas()}<button class="btn">Salvar OS</button></form>`,
    ligar: () => {
      const f = $('#nova'), lerPecas = ligarPecas(f);
      f.onsubmit = async (e) => {
        e.preventDefault(); const b = $('button.btn:not([type])', f); b.disabled = true;
        try {
          const corpo = Object.fromEntries(new FormData(f));
          corpo.parado = !!corpo.parado; corpo.pecas = lerPecas();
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

  async almox() {
    const [b, mov] = await Promise.all([api('/base'), api('/movimentos')]);
    base = b;
    const st = (i) => (i.minimo > 0 && i.saldo < i.minimo ? `<span class="tag ruim">Abaixo do mínimo</span>${i.em_compra ? ' <span class="tag at">em compra</span>' : pode('almoxarife') ? ` <button class="btn sec sm" data-repor="${i.id}">Pedir reposição</button>` : ''}` : '<span class="tag ok">OK</span>');
    return { html: `<div class="topo"><h1>Almoxarifado</h1>${pode('almoxarife') ? '<div class="linha"><button class="btn sec" id="mov">Entrada / saída</button><button class="btn" id="novo">+ Novo item</button></div>' : ''}</div>
      <div class="card"><h2>Itens</h2>${tabela(['Código', 'Item', 'Local', 'Saldo', 'Mínimo', 'Custo médio', 'Situação', ''], base.itens.filter((i) => i.ativo).map((i) => `<tr><td>${esc(i.codigo || '—')}</td><td>${esc(i.descricao)}</td><td>${esc(i.local || '—')}</td><td><b>${n(i.saldo)}</b> ${esc(i.unidade)}${i.reservado ? `<div class="sub">${n(i.reservado)} reservado</div>` : ''}</td><td>${n(i.minimo)}</td><td>${brl(i.custo_medio)}</td><td>${st(i)}</td><td>${pode('almoxarife') ? `<button class="btn sec sm" data-edit="${i.id}">Editar</button>` : ''}</td></tr>`), 'Nenhum item cadastrado.')}</div>
      <div class="card"><h2>Últimas movimentações</h2>${tabela(['Quando', 'Item', 'Qtd', 'Saldo', 'Motivo', 'Quem'], mov.map((m) => `<tr><td>${data(m.criado_em)}</td><td>${esc(m.descricao)}</td><td>${m.qtd > 0 ? '+' : ''}${n(m.qtd)} ${esc(m.unidade)}</td><td>${n(m.saldo_depois)}</td><td>${esc(m.motivo || '')}</td><td>${esc(m.usuario)}</td></tr>`), 'Sem movimentações.')}</div>`,
    ligar: () => {
      const editar = (i = {}) => modal(i.id ? 'Editar item' : 'Novo item', `<div class="grade">${campo('codigo', 'Código', i.codigo)}${campo('descricao', 'Descrição', i.descricao, 'required')}${campo('unidade', 'Unidade', i.unidade || 'un')}${campo('local', 'Local na prateleira', i.local)}${campo('minimo', 'Estoque mínimo', i.minimo || 0, 'inputmode="decimal"')}${i.id ? '' : campo('saldo', 'Saldo que já tem hoje', 0, 'inputmode="decimal"') + campo('custo', 'Custo unitário (R$)', '', 'inputmode="decimal"')}</div>`, (v) => api('/itens', { json: { ...v, id: i.id } }));
      if ($('#novo')) $('#novo').onclick = () => editar();
      $$('[data-edit]').forEach((bt) => bt.onclick = () => editar(base.itens.find((i) => i.id === +bt.dataset.edit)));
      if ($('#mov')) $('#mov').onclick = () => modal('Entrada / saída avulsa', `${selecao('item_id', 'Item', base.itens.filter((i) => i.ativo).map((i) => [i.id, `${i.descricao} (${n(i.saldo)} ${i.unidade})`]))}${selecao('tipo', 'Tipo', [['saida', 'Saída'], ['entrada', 'Entrada'], ['ajuste', 'Ajuste de inventário (diferença, pode ser negativa)']])}${campo('qtd', 'Quantidade', '', 'required inputmode="decimal"')}${campo('custo', 'Custo unitário (só entrada)', '', 'inputmode="decimal"')}${campo('motivo', 'Motivo', '', 'required')}`, (v) => api('/movimentos', { json: v }));
      $$('[data-repor]').forEach((bt) => bt.onclick = () => { const i = base.itens.find((x) => x.id === +bt.dataset.repor); modal('Pedir reposição', `<p>${esc(i.descricao)} — há ${n(i.saldo)}, mínimo ${n(i.minimo)}</p>${campo('qtd', 'Quantidade a comprar', Math.max(1, i.minimo - i.saldo), 'required inputmode="decimal"')}`, (v) => api('/pedidos', { json: { itens: [{ item_id: i.id, qtd: v.qtd }] } })); });
    } };
  },

  async compras() {
    const lista = await api('/pedidos');
    return { html: `<div class="topo"><h1>Pedidos de compra</h1>${pode('almoxarife') ? '<button class="btn" id="novo">+ Novo pedido para estoque</button>' : ''}</div>
      ${lista.map((p) => `<div class="card"><div class="linha"><b>${esc(p.numero_compras || 'Aguardando envio')}</b>${p.os_id ? `<a href="#/os/${p.os_id}">OS ${nOS(p.os_id)}</a> ${esc(p.placa)}` : '<span class="tag">Reposição de estoque</span>'}<span class="sub">${esc(p.solicitante)} · ${data(p.criado_em)}</span></div>
        <p>${p.itens.map((i) => `${n(i.qtd)} ${esc(i.unidade)} ${esc(i.descricao)}${p.entrada_em ? ` (chegou ${n(i.qtd_recebida)})` : ''}`).join('<br>')}</p>${barra(p)}
        ${!p.entrada_em && ['entrega', 'recebido'].includes(p.etapa) && pode('almoxarife') ? `<button class="btn" data-entrada="${p.id}">Conferir e dar entrada</button>` : ''}</div>`).join('') || '<div class="card sub">Nenhum pedido ainda.</div>'}`, auto: true,
    ligar: () => {
      $$('[data-entrada]').forEach((bt) => bt.onclick = () => {
        const p = lista.find((x) => x.id === +bt.dataset.entrada);
        modal('Conferir material · ' + p.numero_compras, p.itens.map((i) => `<div class="grade"><b class="largo">${esc(i.descricao)} (pedido: ${n(i.qtd)} ${esc(i.unidade)})</b>${campo('q' + i.id, 'Quantidade que chegou', i.qtd, 'inputmode="decimal"')}${campo('c' + i.id, 'Custo unitário (R$, da nota)', '', 'inputmode="decimal"')}</div>`).join(''),
          (v) => api(`/pedidos/${p.id}/entrada`, { json: { itens: p.itens.map((i) => ({ id: i.id, qtd: v['q' + i.id], custo: v['c' + i.id] })) } }));
      });
      if ($('#novo')) $('#novo').onclick = async () => { base = await api('/base'); let ler; const m = modal('Pedido para estoque', blocoPecas(), () => api('/pedidos', { json: { itens: ler() } })); ler = ligarPecas(m); };
    } };
  },

  async veiculos() {
    base = await api('/base');
    return { html: `<div class="topo"><h1>Veículos</h1>${pode('encarregado') ? '<button class="btn" id="novo">+ Novo veículo</button>' : ''}</div>
      <div class="card">${tabela(['Placa', 'Modelo', 'Tipo', 'Km', ''], base.veiculos.map((v) => `<tr><td><b>${esc(v.placa)}</b>${v.ativo ? '' : ' <span class="tag">inativo</span>'}</td><td>${esc(v.modelo)}</td><td>${esc(v.tipo)}</td><td>${n(v.km)}</td><td>${pode('encarregado') ? `<button class="btn sec sm" data-edit="${v.id}">Editar</button>` : ''}</td></tr>`), 'Nenhum veículo cadastrado.')}</div>`,
    ligar: () => {
      const editar = (v = {}) => modal(v.id ? 'Editar veículo' : 'Novo veículo', `<div class="grade">${campo('placa', 'Placa', v.placa, 'required')}${campo('modelo', 'Modelo', v.modelo)}${selecao('tipo', 'Tipo', ['Toco', 'Truck', 'Cavalo', 'Carreta', 'Utilitário', 'Máquina'].map((x) => [x, x]), v.tipo)}${campo('km', 'Km', v.km || 0, 'inputmode="numeric"')}${v.id ? selecao('ativo', 'Situação', [['1', 'Ativo'], ['', 'Inativo']], v.ativo ? '1' : '') : ''}</div>`, (d) => api('/veiculos', { json: { ...d, id: v.id, ativo: v.id ? !!d.ativo : true } }));
      if ($('#novo')) $('#novo').onclick = () => editar();
      $$('[data-edit]').forEach((bt) => bt.onclick = () => editar(base.veiculos.find((v) => v.id === +bt.dataset.edit)));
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
  };
  $('[data-mais]', el).onclick = nova;
  return () => $$('.peca', caixa).map((d) => ({ item_id: +$('[data-item]', d).value || null, descricao: $('[data-desc]', d).value, qtd: $('[data-qtd]', d).value })).filter((p) => p.item_id || p.descricao.trim());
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
    const t = await TELAS[nome](id);
    if (vez !== pedido) return; // o usuário já mudou de tela
    app.innerHTML = `<div class="shell">${menu(rota)}<main>${t.html}</main></div>`;
    $('#sair').onclick = async () => { await api('/logout', { method: 'POST' }); eu = null; telaLogin(); };
    $('#senha').onclick = () => modal('Trocar minha senha', campo('atual', 'Senha atual', '', 'type="password" required') + campo('nova', 'Nova senha (mínimo 8)', '', 'type="password" required'), (v) => api('/senha', { json: v }));
    if (t.ligar) t.ligar();
    if (t.auto) { const atualizar = () => ($('.modal') ? (relogio = setTimeout(atualizar, 30000)) : tela()); relogio = setTimeout(atualizar, 30000); }
  } catch (e) { if (eu) aviso(e.message); }
}
window.addEventListener('hashchange', () => { $$('.modal').forEach((m) => m.remove()); if (eu) tela(); });
tela();
