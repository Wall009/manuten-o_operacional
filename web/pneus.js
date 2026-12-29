'use strict';
// Telas de pneus: desenho dos eixos, serviços da OS e controle por número de fogo.
// Usa as funções de app.js (api, esc, modal...) na hora em que é chamado.
const POS = {
  '1E': 'Eixo 1 esquerdo', '1D': 'Eixo 1 direito',
  '2EE': 'Eixo 2 esquerdo externo', '2EI': 'Eixo 2 esquerdo interno', '2DI': 'Eixo 2 direito interno', '2DE': 'Eixo 2 direito externo',
  '3EE': 'Eixo 3 esquerdo externo', '3EI': 'Eixo 3 esquerdo interno', '3DI': 'Eixo 3 direito interno', '3DE': 'Eixo 3 direito externo', EST: 'Estepe',
};
const SERV = { trocar: 'Trocar', rodizio: 'Rodízio', conserto: 'Conserto', recapagem: 'Recapagem', descarte: 'Descarte' };
const SITPNEU = { estoque: 'No estoque', uso: 'Em uso', conserto: 'Em conserto', recapagem: 'Na recapadora', descartado: 'Descartado' };
const EIXOS = [['Eixo 1 · direção', ['1E'], ['1D']], ['Eixo 2 · tração', ['2EE', '2EI'], ['2DI', '2DE']], ['Eixo 3', ['3EE', '3EI'], ['3DI', '3DE']]];
const configDe = (v) => v.pneus_config || (/toco/i.test(v.tipo || '') ? 6 : /truck|truk|trucado/i.test(v.tipo || '') ? 10 : null);
const emUso = (pneus, veiculo) => Object.fromEntries(pneus.filter((p) => p.situacao === 'uso' && p.veiculo_id === veiculo).map((p) => [p.posicao, p]));

function desenho(config, uso, sel, marcadas = new Set()) {
  const roda = (pos) => {
    const p = uso[pos];
    return `<button type="button" class="roda${sel === pos ? ' sel' : ''}${p && p.sulco != null && p.sulco <= 3 ? ' baixo' : ''}${p ? '' : ' vazia'}${marcadas.has(pos) ? ' marcada' : ''}" data-pos="${pos}" aria-label="${POS[pos]}${p ? ', pneu ' + esc(p.fogo) : ', sem registro'}">${p ? `<b>${esc(p.fogo)}</b>${p.sulco != null ? `<span>${n(p.sulco)} mm</span>` : ''}` : '<span>—</span>'}</button>`;
  };
  return `<div class="chassi"><div class="cabine">Cabine</div>${EIXOS.slice(0, config === 6 ? 2 : 3).map(([t, e, d]) => `<div class="eixo"><span class="sub">${t}</span><div>${e.map(roda).join('')}<i></i>${d.map(roda).join('')}</div></div>`).join('')}
    <div class="eixo"><span class="sub">Estepe</span><div>${roda('EST')}</div></div></div>`;
}

// escolher o pneu no desenho e o serviço. "servicos" são os já lançados na OS.
function editorPneus(caixa, { veiculo, pneus, servicos, adicionar, retirar }) {
  let sel = null, servico = 'trocar';
  const desenhar = () => {
    const config = configDe(veiculo), uso = emUso(pneus, veiculo.id);
    const tipos = `<div class="linha">${[[6, 'Toco · 6 pneus'], [10, 'Truck · 10 pneus']].map(([c, t]) => `<button type="button" class="btn ${config === c ? '' : 'sec'}" data-config="${c}">${t}</button>`).join('')}</div>`;
    const usados = new Set(servicos.flatMap((s) => [s.sai_fogo || s.sai, s.entra_fogo || s.entra]).filter(Boolean));
    const marcadas = new Set(servicos.flatMap((s) => [s.posicao, s.destino]).filter(Boolean));
    const p = sel && uso[sel];
    const livres = pneus.filter((x) => x.situacao === 'estoque' && !usados.has(x.fogo));
    const entra = servico !== 'rodizio';
    caixa.innerHTML = `${tipos}${config ? `<div class="pneus-duas"><div>${desenho(config, uso, sel, marcadas)}<p class="sub">Borda vermelha: sulco até 3 mm. Borda tracejada: já tem serviço nesta OS.</p></div>
      <div class="ficha-pneu">${sel ? `<h2>${POS[sel]}</h2>${marcadas.has(sel) ? '<p class="sub">Esta posição já tem serviço nesta OS.</p>' : `
        <div class="linha">${Object.entries(SERV).map(([k, t]) => `<button type="button" class="btn sm ${servico === k ? '' : 'sec'}" data-serv="${k}">${t}</button>`).join('')}</div>
        <label>Sai: pneu nº${p ? `<input data-sai value="${esc(p.fogo)}" readonly>` : '<input data-sai placeholder="Nº do pneu que está aí (vazio se não há)">'}</label>
        ${entra ? `<label>Entra: pneu nº ${servico === 'trocar' ? '(do estoque)' : '(opcional)'}<select data-entra>${opcoes([['', servico === 'trocar' ? 'Escolha' : 'Nenhum'], ...livres.map((x) => [x.fogo, [x.fogo, x.marca, x.medida, x.sulco != null ? n(x.sulco) + ' mm' : ''].filter(Boolean).join(' · ')])])}</select></label>`
        : `<label>Vai para a posição<select data-destino>${opcoes(Object.entries(POS).filter(([k]) => k !== sel && !(config === 6 && k.startsWith('3'))))}</select></label>`}
        ${servico === 'trocar' && !livres.length ? '<p class="sub">Não há pneu no estoque. Cadastre em Pneus.</p>' : ''}
        <label>Sulco medido do que sai (mm)<input data-sulco inputmode="decimal" value="${p && p.sulco != null ? String(p.sulco).replace('.', ',') : ''}"></label>
        <label>Motivo<select data-motivo>${opcoes(['Desgaste', 'Furo', 'Corte ou bolha', 'Preventivo'].map((x) => [x, x]))}</select></label>
        <button type="button" class="btn" data-add>Adicionar à OS</button>`}` : '<p class="sub">Toque em um pneu no desenho.</p>'}</div></div>` : '<p class="sub">Escolha quantos pneus este veículo tem.</p>'}
      <h2>Serviços de pneu desta OS</h2>${tabela(['Posição', 'Serviço', 'Sai', 'Entra ou vai para', 'Sulco', ''], servicos.map((s, i) => `<tr><td>${POS[s.posicao]}</td><td>${SERV[s.servico]}</td><td>${esc(s.sai_fogo || s.sai || '—')}</td><td>${esc(s.destino ? POS[s.destino] : s.entra_fogo || s.entra || '—')}</td><td>${s.sulco != null && s.sulco !== '' ? esc(s.sulco) + ' mm' : '—'}</td><td>${retirar ? `<button type="button" class="btn sec sm" data-tirar="${i}">Retirar</button>` : ''}</td></tr>`), 'Nenhum serviço lançado.')}`;
    $$('[data-config]', caixa).forEach((b) => b.onclick = async () => {
      try { await api(`/veiculos/${veiculo.id}/eixos`, { json: { config: +b.dataset.config } }); veiculo.pneus_config = +b.dataset.config; sel = null; desenhar(); } catch (e) { aviso(e.message); }
    });
    $$('[data-pos]', caixa).forEach((b) => b.onclick = () => { sel = b.dataset.pos; desenhar(); });
    $$('[data-serv]', caixa).forEach((b) => b.onclick = () => { servico = b.dataset.serv; desenhar(); });
    $$('[data-tirar]', caixa).forEach((b) => b.onclick = async () => { try { await retirar(+b.dataset.tirar); desenhar(); } catch (e) { aviso(e.message); } });
    const add = $('[data-add]', caixa);
    if (add) add.onclick = async () => {
      const v = (s) => ($(s, caixa) ? $(s, caixa).value.trim() : '');
      const s = { posicao: sel, servico, sai: v('[data-sai]').toUpperCase(), entra: v('[data-entra]'), destino: v('[data-destino]'), sulco: v('[data-sulco]'), motivo: v('[data-motivo]') };
      if (!s.sai && !(servico === 'trocar' && s.entra)) return aviso('Informe o número do pneu que sai');
      if (servico === 'trocar' && !s.entra) return aviso('Escolha o pneu que entra');
      add.disabled = true;
      try { await adicionar(s); sel = null; desenhar(); } catch (e) { aviso(e.message); add.disabled = false; }
    };
  };
  desenhar();
}

const vistaPneus = { veiculo: '', pos: null, situacao: '' };
const TELAS_PNEUS = {
  async pneus(foco) {
    const [lista, b] = await Promise.all([api('/pneus'), api('/base')]);
    base = b;
    const gestao = pode('encarregado', 'almoxarife');
    const alvo = lista.find((p) => p.id === +foco);
    if (alvo && alvo.veiculo_id) Object.assign(vistaPneus, { veiculo: String(alvo.veiculo_id), pos: alvo.posicao });
    const frota = base.veiculos.filter((v) => v.ativo && (v.pneus_config || configDe(v) || lista.some((p) => p.veiculo_id === v.id)));
    const conta = (s, f = () => true) => lista.filter((p) => p.situacao === s && f(p)).length;
    return { html: `<div class="topo"><h1>Pneus</h1>${gestao ? '<div class="linha"><button class="btn sec" id="novo">+ Novo pneu</button><a class="btn" href="#/importar/pneus">Importar lista</a></div>' : ''}</div>
      <div class="kpis">${[['Novos em estoque', conta('estoque', (p) => !p.recapagens)], ['Recapados em estoque', conta('estoque', (p) => p.recapagens > 0)], ['Em conserto', conta('conserto')], ['Na recapadora', conta('recapagem')], ['Em uso', conta('uso')]].map(([t, v]) => `<div class="card"><span class="sub">${t}</span><b>${v}</b></div>`).join('')}</div>
      <div class="card"><h2>Pneus por veículo</h2><select id="veic" aria-label="Veículo">${opcoes([['', 'Escolha o veículo'], ...base.veiculos.filter((v) => v.ativo).map((v) => [v.id, [v.placa, v.tipo, v.modelo].filter(Boolean).join(' · ')])], vistaPneus.veiculo)}</select><div id="mapa"></div></div>
      <div class="card" id="detalhe" hidden></div>
      <div class="card"><h2>Todos os pneus</h2>${filtrosHtml('pneus', 'Buscar por nº de fogo, marca, medida ou placa', [['situacao', 'Todas as situações', Object.entries(SITPNEU)]])}
      <div data-lista="pneus">${tabela(['Nº de fogo', 'Marca / medida', 'Situação', 'Veículo e posição', 'Sulco', 'Recap.', 'Km rodados'], lista.map((p) => `<tr data-linha data-pneu="${p.id}" data-situacao="${p.situacao}" data-busca="${esc(`${p.fogo} ${p.marca || ''} ${p.medida || ''} ${p.placa || ''}`)}"><td><b>${esc(p.fogo)}</b></td><td>${esc([p.marca, p.medida].filter(Boolean).join(' · ') || '—')}</td><td>${SITPNEU[p.situacao]}</td><td>${p.placa ? esc(p.placa) + ' · ' + POS[p.posicao] : '—'}</td><td>${p.sulco == null ? '—' : n(p.sulco) + ' mm'}</td><td>${p.recapagens}</td><td>${n(p.km_rodado)}</td></tr>`), 'Nenhum pneu cadastrado.')}</div></div>`,
    ligar: () => {
      ligarFiltros('pneus');
      const editar = (p = {}) => modal(p.id ? 'Editar pneu' : 'Novo pneu', `<div class="grade">${campo('fogo', 'Nº de fogo', p.fogo, 'required')}${campo('marca', 'Marca', p.marca || '')}${campo('medida', 'Medida', p.medida || '')}${campo('sulco', 'Sulco (mm)', p.sulco ?? '', 'inputmode="decimal"')}${campo('recapagens', 'Recapagens', p.recapagens || 0, 'inputmode="numeric"')}${campo('custo', 'Custo acumulado (R$)', p.custo || '', 'inputmode="decimal"')}</div>`, (v) => api('/pneus', { json: { ...v, id: p.id } }));
      if ($('#novo')) $('#novo').onclick = () => editar();
      const abrir = async (id) => {
        const p = await api('/pneus/' + id), caixa = $('#detalhe');
        const fora = ['conserto', 'recapagem'].includes(p.situacao);
        caixa.hidden = false;
        caixa.innerHTML = `<h2>Pneu nº ${esc(p.fogo)} · ${SITPNEU[p.situacao]}</h2><p>${p.placa ? `${esc(p.placa)} · ${POS[p.posicao]}<br>` : ''}${esc([p.marca, p.medida].filter(Boolean).join(' · ') || 'Marca não informada')}<br>Sulco ${p.sulco == null ? 'não medido' : n(p.sulco) + ' mm'} · ${n(p.km_rodado)} km · ${p.recapagens} recapagem(ns)<br>Custo ${brl(p.custo)}${p.km_rodado && p.custo ? ` · ${brl(p.custo / p.km_rodado)} por km` : ''}</p>
          ${gestao ? `<div class="linha">${p.veiculo_id ? `<a class="btn" href="#/nova/${p.veiculo_id}">Abrir OS</a>` : ''}${fora ? '<button class="btn" data-op="voltou">Voltou para o estoque</button>' : ''}<button class="btn sec" data-op="medir">Medir sulco</button><button class="btn sec" id="editar">Editar</button>${p.situacao !== 'uso' && p.situacao !== 'descartado' ? '<button class="btn perigo" data-op="descartar">Descartar</button>' : ''}</div>` : ''}
          <h2>Histórico</h2>${tabela(['Quando', 'O que', 'Onde', 'Sulco', 'Quem'], p.eventos.map((e) => `<tr><td>${data(e.criado_em)}</td><td>${esc(e.tipo)}${e.detalhe ? `<div class="sub">${esc(e.detalhe)}</div>` : ''}</td><td>${e.placa ? esc(e.placa) + (e.posicao ? ' · ' + POS[e.posicao] : '') : '—'}${e.os_id ? ` <a href="#/os/${e.os_id}">${nOS(e.os_id)}</a>` : ''}</td><td>${e.sulco == null ? '—' : n(e.sulco)}</td><td>${esc(e.usuario)}</td></tr>`), 'Sem registros.')}`;
        if ($('#editar')) $('#editar').onclick = () => editar(p);
        $$('[data-op]', caixa).forEach((bt) => bt.onclick = () => {
          const acao = bt.dataset.op;
          const campos = acao === 'voltou' ? campo('sulco', 'Sulco (mm)', '', 'inputmode="decimal"') + campo('custo', 'Custo do serviço (R$)', '', 'inputmode="decimal"')
            : acao === 'medir' ? campo('sulco', 'Sulco (mm)', p.sulco ?? '', 'required inputmode="decimal"') : campo('motivo', 'Motivo do descarte', '', 'required');
          modal({ voltou: 'Retorno do pneu ', medir: 'Medir sulco do pneu ', descartar: 'Descartar pneu ' }[acao] + p.fogo, campos, (v) => api(`/pneus/${p.id}/acao`, { json: { ...v, acao } }));
        });
      };
      const tentar = (id) => abrir(id).catch((e) => aviso(e.message));
      const mapa = () => {
        const v = base.veiculos.find((x) => String(x.id) === vistaPneus.veiculo), caixa = $('#mapa');
        if (!v) { caixa.innerHTML = `<p class="sub">${frota.length ? 'Escolha um veículo para ver o desenho.' : 'Escolha um veículo.'}</p>`; return; }
        const config = configDe(v), uso = emUso(lista, v.id);
        caixa.innerHTML = config ? desenho(config, uso, vistaPneus.pos) : `<p class="sub">Quantos pneus este veículo tem?</p><div class="linha">${[6, 10].map((c) => `<button class="btn sec" data-config="${c}">${c} pneus</button>`).join('')}</div>`;
        $$('[data-config]', caixa).forEach((bt) => bt.onclick = async () => { try { await api(`/veiculos/${v.id}/eixos`, { json: { config: +bt.dataset.config } }); v.pneus_config = +bt.dataset.config; mapa(); } catch (e) { aviso(e.message); } });
        $$('[data-pos]', caixa).forEach((bt) => bt.onclick = () => { vistaPneus.pos = bt.dataset.pos; mapa(); if (uso[vistaPneus.pos]) tentar(uso[vistaPneus.pos].id); else $('#detalhe').hidden = true; });
      };
      $('#veic').onchange = (e) => { vistaPneus.veiculo = e.target.value; vistaPneus.pos = null; $('#detalhe').hidden = true; mapa(); };
      $$('[data-pneu]').forEach((tr) => tr.onclick = () => { tentar(tr.dataset.pneu); $('#detalhe').scrollIntoView({ block: 'nearest' }); });
      mapa();
      if (alvo) tentar(alvo.id);
    } };
  },
};
