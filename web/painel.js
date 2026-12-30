'use strict';
// Painel "centro de operação". Usa as funções de app.js na hora em que é chamado.
const COR_TIPO = { corretiva: '#ff6b5e', oleo: '#ffc247', preventiva: '#2ee57f', pneu: '#7db7ff' };
const ESTADO_FROTA = { parado: 'Parado', atencao: 'Atenção (OS ou óleo)', conferir: 'Conferir leitura', ok: 'Rodando' };
const PERIODOS = [['hoje', 'Hoje'], ['7', '7 dias'], ['mes', 'Mês']];
const filtroPainel = { veiculo: '', tipo: '' };

function faisca(valores, classe) {
  if (!valores || valores.length < 2) return '';
  const max = Math.max(1, ...valores);
  const pts = valores.map((v, i) => `${(i * 100 / (valores.length - 1)).toFixed(1)},${(30 - Math.max(0, v) * 27 / max).toFixed(1)}`).join(' ');
  return `<svg class="faisca ${classe}" viewBox="0 0 100 32" preserveAspectRatio="none" aria-hidden="true"><polygon points="0,32 ${pts} 100,32"/><polyline points="${pts}" vector-effect="non-scaling-stroke"/></svg>`;
}
function rosca(tipos, total) {
  let antes = 0;
  const arcos = tipos.map((t) => {
    const parte = t.total * 100 / total, arco = `<circle cx="21" cy="21" r="15.9" data-tipo-os="${t.tipo}" stroke="${COR_TIPO[t.tipo]}" stroke-dasharray="${Math.max(0.5, parte - (tipos.length > 1 ? 1 : 0))} 100" stroke-dashoffset="${25 - antes}"/>`;
    antes += parte; return arco;
  }).join('');
  return `<svg class="rosca" viewBox="0 0 42 42" role="img" aria-label="${total} OS abertas">${arcos}<text x="21" y="24">${total}</text></svg>`;
}

async function gaveta(id, periodo) {
  $('.gaveta-fundo')?.remove();
  const d = await api(`/painel/veiculo/${id}?periodo=${periodo}`);
  const usado = d.ultima != null && d.leitura != null ? Math.max(0, d.leitura - d.ultima) : null;
  const cor = d.estado === 'atrasada' ? 'ruim' : d.estado === 'vencendo' ? 'at' : 'ok';
  const linha = (r, v) => `<div class="par"><span class="sub">${r}</span><b>${v}</b></div>`;
  const el = document.createElement('div');
  el.className = 'gaveta-fundo';
  el.innerHTML = `<aside class="gaveta" role="dialog" aria-label="Detalhe de ${esc(d.placa)}"><div class="linha entre"><div><h2 class="placa">${esc(d.placa)}</h2><div class="sub">${[d.tipo, d.modelo].filter(Boolean).map(esc).join(' · ')}</div></div><button class="btn sec" data-fechar>✕ Fechar</button></div>
    ${usado == null ? '<p class="sub">Informe a última troca de óleo para ver o ciclo.</p>' : `<p class="sub">Ciclo do óleo</p><div class="ciclo ${cor}"><i style="width:${Math.min(100, usado * 100 / d.intervalo)}%"></i></div><p class="sub">${d.falta <= 0 ? 'passou ' + un(-d.falta, d.medida) : 'faltam ' + un(d.falta, d.medida)} (a cada ${un(d.intervalo, d.medida)})</p>`}
    ${linha(d.medida === 'km' ? 'Km atual' : 'Horímetro atual', un(d.leitura, d.medida))}${linha('Última troca', un(d.ultima, d.medida))}
    ${linha('OS abertas', d.os.map((o) => `<a href="#/os/${o.id}">${nOS(o.id)} · ${TIPO[o.tipo]}${o.parado ? ' (parado)' : ''}</a>`).join('<br>') || 'Nenhuma')}
    ${linha('Custo de peças no período', brl(d.custo))}${linha('Dias parado no período', d.dias_parado.toLocaleString('pt-BR', { maximumFractionDigits: 1 }))}
    ${d.rodado.length > 1 ? `<p class="sub">${d.medida === 'km' ? 'Km rodados' : 'Horas'} entre os últimos abastecimentos</p>${faisca(d.rodado, 'verde')}` : ''}
    <div class="linha"><a class="btn" href="#/veiculos/${d.id}">Abrir ficha</a><a class="btn sec" href="#/nova/${d.id}">+ Abrir OS</a></div></aside>`;
  $('.shell').appendChild(el);
  const tecla = (e) => { if (e.key === 'Escape') fechar(); };
  const fechar = () => { el.remove(); document.removeEventListener('keydown', tecla); };
  el.onclick = (e) => { if (e.target === el || e.target.closest('[data-fechar]')) fechar(); };
  document.addEventListener('keydown', tecla);
  $('[data-fechar]', el).focus();
}

const TELAS_PAINEL = {
  async painel() {
    const periodo = PERIODOS.some(([p]) => p === ler('periodo')) ? ler('periodo') : 'mes';
    const [d, b] = await Promise.all([api(`/painel?periodo=${periodo}&veiculo=${filtroPainel.veiculo}`), api('/base')]);
    base = b;
    const alerta = (cor, texto, acao) => `<div class="alerta"><i class="${cor}" aria-hidden="true"></i><div>${texto}</div>${acao}</div>`;
    const ir = (href, t) => `<a href="${href}">${t}</a>`;
    const alertas = [];
    d.agora.forEach((o) => { const dias = Math.floor((Date.now() - new Date(o.aberta_em)) / 86400000);
      if (o.parado && (dias >= 1 || o.prioridade === 'urgente')) alertas.push(alerta('ruim', `<b>${esc(o.placa)}</b> · parado há ${dias || 'menos de 1'} dia(s)${o.etapa_compra ? ', esperando peça' : ''}`, ir('#/os/' + o.id, 'OS ' + nOS(o.id)))); });
    d.oleo.forEach((v) => alertas.push(alerta(v.estado === 'atrasada' ? 'ruim' : 'at', `<b>${esc(v.placa)}</b> · troca de óleo ${v.estado === 'atrasada' ? 'atrasada ' + un(-v.falta, v.medida) : 'vence em ' + un(v.falta, v.medida)}`, ir('#/oleo', 'Ver'))));
    d.compras.forEach((p) => {
      const nome = `<b>${esc(p.numero_compras ? 'Pedido ' + p.numero_compras : 'Pedido aguardando envio')}</b>`, link = ir(p.os_id ? '#/os/' + p.os_id : '#/compras', 'Ver pedido');
      if (p.etapa === 'cancelado') alertas.push(alerta('ruim', `${nome} recusado no Compras`, link));
      else if (p.erro) alertas.push(alerta('ruim', `${nome} não chegou ao Compras`, link));
      else if (p.etapa === 'assinatura') alertas.push(alerta('at', `${nome} aguardando assinatura há ${p.dias} dia(s)`, link));
      else if (['entrega', 'recebido'].includes(p.etapa)) alertas.push(alerta('at', `${nome} aprovado: conferir quando o material chegar`, ir('#/compras', 'Dar entrada')));
    });
    d.baixo.forEach((i) => alertas.push(alerta('at', `<b>${esc(i.descricao)}</b> · saldo ${n(i.saldo)}, mínimo ${n(i.minimo)}`, pode('almoxarife') ? `<button class="btn sec sm" data-repor="${i.id}">Pedir compra</button>` : ir('#/almox/' + i.id, 'Ver estoque'))));
    d.suspeitas.forEach((v) => alertas.push(alerta('info', `<b>${esc(v.placa)}</b> · leitura para conferir`, ir('#/leituras', 'Ver'))));

    const atrasadas = d.oleo.filter((v) => v.estado === 'atrasada').length;
    const kpi = (titulo, valor, extra, cor, href, serie) => `<a class="card kpi ${cor}" href="${href}"><span class="sub">${titulo}</span><div><b>${valor}</b> <span class="sub">${extra}</span></div>${faisca(serie, cor)}</a>`;
    const rotuloPeriodo = { hoje: 'hoje', 7: 'em 7 dias', mes: 'no mês' }[d.periodo];
    const frota = filtroPainel.veiculo ? d.frota.filter((v) => v.id === +filtroPainel.veiculo) : d.frota;
    const ordem = { parado: 0, atencao: 1, conferir: 2, ok: 3 };
    if (!d.tipos.some((t) => t.tipo === filtroPainel.tipo)) filtroPainel.tipo = '';

    return { html: `<div class="topo"><div><h1>Centro de operação</h1><div class="sub"><span class="vivo">● ao vivo</span> · atualizado às ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</div></div>
      <div class="linha">${PERIODOS.map(([p, t]) => `<button class="btn sec${p === d.periodo ? ' on' : ''}" data-periodo="${p}" aria-pressed="${p === d.periodo}">${t}</button>`).join('')}
        <select id="frota-filtro" aria-label="Veículo">${opcoes([['', 'Toda a frota'], ...base.veiculos.filter((v) => v.ativo).map((v) => [v.id, v.placa])], filtroPainel.veiculo)}</select>
        <button class="btn sec" id="cheia">⛶ Tela cheia</button><a class="btn" href="#/nova">+ Abrir OS</a></div></div>
      <div class="kpis">${kpi('Veículos parados', d.parados, `de ${frota.length}`, 'vermelho', '#/os', d.series.parados)}${kpi('OS abertas', d.abertas, `${d.novas_hoje} criada(s) hoje`, 'ambar', '#/os', d.series.abertas)}${kpi('Óleo: atrasadas e vencendo', d.oleo.length, `${atrasadas} atrasada(s)`, 'ambar', '#/oleo')}${kpi('Peças abaixo do mínimo', d.abaixo, `${d.em_compra} pedido(s) em compra`, 'vermelho', '#/almox')}${kpi(`Custo de peças ${rotuloPeriodo}`, 'R$ ' + Number(d.custo_total).toLocaleString('pt-BR', { notation: d.custo_total >= 10000 ? 'compact' : 'standard', maximumFractionDigits: d.custo_total >= 10000 ? 1 : 0 }), '', 'verde', '#/almox', d.series.custo)}</div>
      <div class="bloco b-frota"><div class="card"><div class="linha entre"><h2>Mapa da frota</h2><span class="sub">clique num bloco para ver o detalhe</span></div>
        <div class="frota">${[...frota].sort((a, z) => ordem[a.estado] - ordem[z.estado]).map((v) => `<button class="${v.estado}" data-veiculo="${v.id}" title="${esc(v.placa)} · ${ESTADO_FROTA[v.estado]}">${esc(v.placa)}</button>`).join('') || '<p class="sub">Nenhum veículo cadastrado.</p>'}</div>
        <div class="linha legenda">${Object.entries(ESTADO_FROTA).map(([k, t]) => `<span class="${k}">${t}</span>`).join('')}</div></div>
        <div class="card"><div class="linha entre"><h2>OS abertas por tipo</h2><span class="sub">clique para filtrar</span></div>${d.abertas ? `<div class="donut">${rosca(d.tipos, d.abertas)}<div>${d.tipos.map((t) => `<button data-tipo-os="${t.tipo}"><span style="color:${COR_TIPO[t.tipo]}">●</span> ${TIPO[t.tipo]}<b>${t.total}</b></button>`).join('')}</div></div>` : '<p class="sub">Nenhuma OS aberta.</p>'}</div></div>
      <div class="bloco b-meio">${grafico(`Custo de peças por veículo ${rotuloPeriodo}`, d.custo.map((x) => ({ t: x.placa, v: x.total, id: x.id })), brl, 'Nenhuma baixa no período.')}
        <div class="card vivo-lista"><div class="linha entre"><h2>Precisa de ação</h2><span class="sub">${alertas.length} item(ns)</span></div>${alertas.join('') || '<p class="sub">Nada pendente.</p>'}</div></div>
      <div class="graficos">${grafico(`Tempo parado ${rotuloPeriodo}`, d.parado.map((x) => ({ t: x.placa, v: x.dias, id: x.id })), (v) => `${v.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} dia(s)`, 'Nenhum veículo parado no período.')}
        ${grafico(`Peças mais usadas ${rotuloPeriodo}`, d.pecas.map((x) => ({ t: x.descricao, v: x.qtd, u: x.unidade })), (v, x) => `${n(v)} ${esc(x.u)}`, 'Nenhuma baixa no período.')}</div>
      <div class="card" id="na-oficina"><h2>Na oficina agora <span class="sub" id="qual-tipo"></span></h2>${tabela(CAB_OS, d.agora.map(linhaOS), 'Nenhuma OS aberta.')}</div>`,
    ligar: () => {
      ligarLinhas();
      const filtrar = () => {
        $$('#na-oficina tr[data-tipo]').forEach((tr) => { tr.hidden = !!filtroPainel.tipo && tr.dataset.tipo !== filtroPainel.tipo; });
        $$('.donut button').forEach((bt) => bt.setAttribute('aria-pressed', bt.dataset.tipoOs === filtroPainel.tipo));
        $('#qual-tipo').textContent = filtroPainel.tipo ? `· só ${TIPO[filtroPainel.tipo]} (clique de novo para ver todas)` : '';
      };
      filtrar();
      $$('[data-tipo-os]').forEach((el) => el.addEventListener('click', () => {
        filtroPainel.tipo = filtroPainel.tipo === el.dataset.tipoOs ? '' : el.dataset.tipoOs; filtrar();
        if (filtroPainel.tipo) $('#na-oficina').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }));
      $$('[data-periodo]').forEach((bt) => bt.onclick = () => { guardar('periodo', bt.dataset.periodo); tela(); });
      $('#frota-filtro').onchange = (e) => { filtroPainel.veiculo = e.target.value; e.target.blur(); tela(); };
      $$('[data-veiculo]').forEach((el) => el.addEventListener('click', (e) => { e.preventDefault(); gaveta(el.dataset.veiculo, d.periodo).catch((er) => aviso(er.message)); }));
      $('#cheia').onclick = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.()?.catch(() => aviso('Este navegador não permite tela cheia')));
      $$('[data-repor]').forEach((bt) => bt.onclick = () => reporItem(d.baixo.find((i) => i.id === +bt.dataset.repor)));
    }, auto: true };
  },
};
