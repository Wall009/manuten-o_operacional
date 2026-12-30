'use strict';
// Telas de troca de óleo e leituras. Usa as funções de app.js na hora em que é chamado.
const EST_OLEO = { atrasada: ['ruim', 'Atrasada'], vencendo: ['at', 'Vencendo'], em_dia: ['ok', 'Em dia'], sem_leitura: ['', 'Sem leitura'], sem_troca: ['', 'Informar última troca'] };
const un = (v, m) => (v == null ? '—' : `${n(Math.round(v))} ${m}`);
const textoFalta = (v) => (v.falta == null ? '—' : v.falta <= 0 ? `passou ${un(-v.falta, v.medida)}` : un(v.falta, v.medida));

const TELAS_OLEO = {
  async oleo() {
    const d = await api('/oleo');
    const chefe = pode('encarregado');
    const conta = (e) => d.veiculos.filter((v) => v.estado === e).length;
    const linha = (v) => `<tr data-linha data-ir="#/veiculos/${v.id}" data-busca="${esc(`${v.placa} ${v.tipo || ''} ${v.modelo || ''}`)}" data-estado="${v.estado}"><td><b>${esc(v.placa)}</b><div class="sub">${esc(v.tipo || '')}</div></td>
      <td>${un(v.leitura, v.medida)}${v.leitura_em ? `<div class="sub">${data(v.leitura_em)}</div>` : ''}</td><td>${un(v.ultima, v.medida)}</td><td>${un(v.proxima, v.medida)}</td><td>${textoFalta(v)}</td>
      <td><span class="tag ${EST_OLEO[v.estado][0]}">${EST_OLEO[v.estado][1]}</span>${v.os_id ? ` <a href="#/os/${v.os_id}">OS ${nOS(v.os_id)}</a>` : ''}${v.conferir ? ' <a href="#/leituras">conferir leitura</a>' : ''}</td></tr>`;
    const quadro = (m, titulo, sub) => {
      const lista = d.veiculos.filter((v) => v.medida === m && v.estado !== 'sem_troca');
      return `<div class="card"><h2>${titulo}</h2><p class="sub">${sub}</p><div data-lista="${m}">${tabela([m === 'km' ? 'Placa' : 'Máquina', m === 'km' ? 'Km atual' : 'Horímetro atual', 'Última troca', 'Próxima', 'Faltam', 'Situação'], lista.map(linha), 'Informe a última troca para começar a contar.')}</div></div>`;
    };
    const sem = conta('sem_troca');
    return { html: `<div class="topo"><div><h1>Troca de óleo</h1><div class="sub">${d.configurado ? `TC Fleet ${d.atualizado ? 'atualizado em ' + data(d.atualizado) : 'ainda não consultado'}` : 'TC Fleet não configurado: as leituras são lançadas à mão'}</div></div>
      <div class="linha">${chefe ? '<button class="btn sec" id="atualizar">Atualizar agora</button>' : ''}<a class="btn" href="#/leituras">Leituras e última troca</a></div></div>
      ${d.erro ? `<div class="card"><span class="tag ruim">TC Fleet</span> Não consegui ler: ${esc(d.erro)}.</div>` : ''}
      <div class="kpis">${[['Trocas atrasadas', conta('atrasada')], ['Vencendo', conta('vencendo')], ['Em dia', conta('em_dia')], ['Leituras para conferir', d.suspeitas.length], ['Sem última troca', sem]].map(([t, v]) => `<div class="card"><span class="sub">${t}</span><b>${v}</b></div>`).join('')}</div>
      ${quadro('km', 'Caminhões', 'A cada 15.000 km (ou o intervalo do veículo). Avisa e abre a OS quando faltam 1.500 km.')}
      ${quadro('h', 'Máquinas', 'A cada 250 h (ou o intervalo da máquina). Avisa e abre a OS quando faltam 25 h.')}`,
    ligar: () => {
      ligarLinhas();
      if ($('#atualizar')) $('#atualizar').onclick = async (e) => {
        e.target.disabled = true; e.target.textContent = 'Atualizando…';
        try { const r = await api('/oleo/atualizar', { json: {} }); aviso(r.erro || (r.configurado ? `${r.novas} abastecimento(s) novo(s), ${r.os} OS aberta(s)` : 'Recalculado')); await tela(); } catch (er) { aviso(er.message); e.target.disabled = false; }
      };
    } };
  },

  async leituras() {
    const [d, b] = await Promise.all([api('/oleo'), api('/base')]);
    base = b;
    const chefe = pode('encarregado');
    const entrada = (k, valor, dica) => `<input data-k="${k}" value="${valor ?? ''}" placeholder="${dica}" aria-label="${dica}" style="min-width:90px;width:100%" ${chefe ? '' : 'disabled'}>`;
    const semLeitura = d.veiculos.filter((v) => v.estado === 'sem_troca').length;
    return { html: `<div class="topo"><div><h1>Leituras e última troca</h1><div class="sub">O que precisa de alguém antes de o sistema contar sozinho</div></div><a class="btn sec" href="#/oleo">Voltar</a></div>
      <div class="card"><h2>Leituras para conferir</h2><p class="sub">Não entram na contagem até alguém decidir.</p>${tabela(['Veículo', 'Leitura recebida', 'Leitura atual', 'Motivo', ''], d.suspeitas.map((l) => `<tr><td><b>${esc(l.placa)}</b><div class="sub">${data(l.data)}</div></td><td>${un(l.valor, l.medida)}</td><td>${un(l.anterior, l.medida)}</td><td>${esc(l.motivo)}</td><td>${chefe ? `<div class="linha"><button class="btn sm" data-leit="${l.id}" data-acao="corrigir">Corrigir</button><button class="btn sec sm" data-leit="${l.id}" data-acao="certo">Está certo</button><button class="btn sec sm" data-leit="${l.id}" data-acao="ignorar">Ignorar</button></div>` : ''}</td></tr>`), 'Nada para conferir.')}</div>
      <div class="card"><h2>Do TC Fleet, ainda sem cadastro ligado</h2><p class="sub">Feito uma vez, para o horímetro cair na máquina certa. Caminhões ligam sozinhos pela placa.</p>${tabela(['Nome no TC Fleet', 'Última leitura', 'Cadastro na Oficina'], d.soltas.map((s) => `<tr><td>${esc(s.nome)}</td><td>${un(s.valor, s.medida)}</td><td>${chefe ? `<select data-ligar="${esc(s.nome)}" aria-label="Cadastro de ${esc(s.nome)}">${opcoes([['', 'Escolha para ligar'], ...base.veiculos.filter((v) => v.ativo && !v.tcfleet_nome).map((v) => [v.id, [v.placa, v.tipo, v.modelo].filter(Boolean).join(' · ')])])}</select>` : '—'}</td></tr>`), 'Tudo ligado.')}</div>
      ${chefe ? `<div class="card"><h2>Importar última troca</h2><p class="sub">Cole do Excel ou envie um .xlsx com: placa ou máquina, km ou horas da troca e data (opcional).</p>
        <label class="btn sec" style="margin:0 0 10px">Escolher arquivo .xlsx<input type="file" id="arq" accept=".xlsx" hidden></label><label>Linhas<textarea id="texto" rows="4"></textarea></label><button class="btn sec" id="ver">Ver prévia</button><div id="previa"></div></div>` : ''}
      <div class="card"><h2>Última troca de óleo por veículo</h2><p class="sub">Feito uma vez${semLeitura ? ` (faltam ${semLeitura})` : ''}. Depois, concluir a OS de óleo atualiza sozinho. Preencha só o que quiser mudar.</p>
        ${filtrosHtml('trocas', 'Buscar placa ou máquina')}<div data-lista="trocas">${tabela(['Veículo', 'Leitura atual', 'Última troca', 'Data da troca', 'Intervalo', ''], [...d.veiculos].sort((a, z) => (z.estado === 'sem_troca') - (a.estado === 'sem_troca') || a.placa.localeCompare(z.placa)).map((v) => `<tr data-linha data-veic="${v.id}" data-busca="${esc(`${v.placa} ${v.tipo || ''}`)}"><td><b>${esc(v.placa)}</b><div class="sub">${esc(v.tipo || '')} · ${v.medida === 'km' ? 'km' : 'horas'}</div></td>
          <td>${entrada('leitura', '', v.leitura == null ? 'sem leitura' : String(Math.round(v.leitura)))}</td><td>${entrada('ultima', '', v.ultima == null ? 'informar' : String(Math.round(v.ultima)))}</td>
          <td>${entrada('data', '', v.ultima_em ? String(v.ultima_em).slice(0, 10).split('-').reverse().join('/') : 'dd/mm/aaaa')}</td><td>${entrada('intervalo', '', String(v.intervalo))}</td>
          <td>${chefe && v.estado === 'sem_troca' && v.leitura != null ? '<button class="btn sec sm" data-agora>Contar de agora</button>' : ''}</td></tr>`), 'Nenhum veículo cadastrado.')}</div>
        ${chefe ? '<p><button class="btn" id="salvar">Salvar</button></p>' : ''}</div>`,
    ligar: () => {
      ligarFiltros('trocas');
      const enviar = async (url, corpo, ok) => { try { await api(url, { json: corpo }); aviso(ok); await tela(); } catch (e) { aviso(e.message); } };
      $$('[data-leit]').forEach((bt) => bt.onclick = () => {
        const id = bt.dataset.leit, acao = bt.dataset.acao;
        if (acao === 'corrigir') return modal('Corrigir leitura', campo('valor', 'Valor certo', '', 'required inputmode="decimal"'), (v) => api(`/oleo/leituras/${id}`, { json: { ...v, acao } }));
        return enviar(`/oleo/leituras/${id}`, { acao }, acao === 'certo' ? 'Leitura aceita' : 'Leitura ignorada');
      });
      $$('[data-ligar]').forEach((s) => s.onchange = () => { if (s.value) enviar('/oleo/ligar', { nome: s.dataset.ligar, veiculo_id: +s.value }, 'Máquina ligada'); });
      $$('[data-agora]').forEach((bt) => bt.onclick = () => enviar('/oleo/informar', { itens: [{ veiculo_id: +bt.closest('tr').dataset.veic, agora: true }] }, 'Contando a partir de agora'));
      if ($('#salvar')) $('#salvar').onclick = () => {
        const itens = $$('[data-veic]').map((tr) => ({ veiculo_id: +tr.dataset.veic, ...Object.fromEntries($$('[data-k]', tr).map((i) => [i.dataset.k, i.value.trim()])) }))
          .filter((i) => i.leitura || i.ultima || i.intervalo || i.data);
        const soData = itens.find((i) => i.data && !i.ultima);
        if (soData) return aviso('Para mudar a data, preencha também o km ou as horas da troca');
        if (!itens.length) return aviso('Nada preenchido');
        return enviar('/oleo/informar', { itens }, 'Salvo');
      };
      if (!$('#ver')) return;
      let linhas = null;
      const previa = async (gravar) => {
        const corpo = linhas ? { linhas, gravar } : { texto: $('#texto').value, gravar };
        const r = await api('/oleo/importar', { json: corpo });
        if (gravar) { aviso(`${r.bons} trocas gravadas`); return tela(); }
        $('#previa').innerHTML = `${tabela(['Linha', 'Veículo', 'Última troca', 'Data', 'Situação'], r.itens.map((i) => `<tr><td>${i.linha}</td><td>${esc(i.nome)}</td><td>${i.ultima == null ? '—' : n(i.ultima)}</td><td>${i.data ? i.data.split('-').reverse().join('/') : '—'}</td><td><span class="tag ${i.motivo ? 'ruim' : 'ok'}">${esc(i.motivo || 'Pronto')}</span></td></tr>`), 'Nenhuma linha reconhecida.')}
          <p><button class="btn" id="gravar" ${r.bons ? '' : 'disabled'}>Confirmar ${r.bons} troca(s)</button></p>`;
        return ($('#gravar').onclick = () => previa(true).catch((e) => aviso(e.message)));
      };
      $('#ver').onclick = () => { linhas = null; previa(false).catch((e) => aviso(e.message)); };
      $('#arq').onchange = async (e) => {
        const arq = e.target.files[0]; if (!arq) return;
        try { linhas = (await api('/importar/oleo/arquivo', { body: arq, tipo: 'application/octet-stream' })).linhas; await previa(false); } catch (er) { aviso(er.message); }
        e.target.value = '';
      };
    } };
  },
};
