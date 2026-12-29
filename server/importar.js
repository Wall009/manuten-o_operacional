'use strict';
// Importação de veículos e peças: lê a planilha (.xlsx) ou o texto colado do Excel,
// sugere as colunas, mostra a prévia e só grava depois da confirmação.
const ExcelJS = require('exceljs');
const { identificacao, EXTRAS } = require('./veiculo');
const { POSICOES, cabe, fogoDe } = require('./pneus');

const MAX = 20000;
const erro = (msg) => Object.assign(new Error(msg), { status: 400 });
const limpo = (v, max = 200) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const chave = (v) => limpo(v).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const vazio = (v) => ['', '-', 'n/a', 'nao possui'].includes(chave(v));
const valor = (v, max) => (vazio(v) ? '' : limpo(v, max));

const CAMPOS = {
  pneus: [['fogo', 'Nº de fogo', /(fogo|^pneu$|^numero|^n[º°o]\.? ?(de )?fogo)/], ['marca', 'Marca', /(marca|fabricante)/], ['medida', 'Medida', /(medida|dimensao|modelo)/],
    ['situacao', 'Situação', /(situacao|status)/], ['placa', 'Placa ou código', /^(placa|veiculo|frota)/], ['posicao', 'Posição', /(posicao|eixo)/],
    ['sulco', 'Sulco (mm)', /sulco/], ['recapagens', 'Recapagens', /recap/], ['custo', 'Custo', /(custo|valor|preco)/]],
  veiculos: [['placa', 'Placa ou código', /^(placa|codigo|identificacao|frota|prefixo)/], ['tipo', 'Tipo', /^(tipo|categoria|carroceria)/],
    ['modelo', 'Marca / modelo', /(modelo|marca)/], ['km', 'Km atual', /(^km|quilometr|hodometro)/], ['empresa', 'Empresa', /(empresa|proprietari)/],
    ['setor', 'Setor', /(setor|area|departamento|local)/], ['ano', 'Ano', /^ano/], ['cor', 'Cor', /^cor$/], ['chassi', 'Chassi', /chassi/],
    ['renavam', 'Renavam', /renavam/], ['motor', 'Motor', /motor/], ['obs', 'Observação', /^obs/]],
  itens: [['categoria', 'Categoria', /(plano de produto|categoria|^grupo|familia)/], ['almox', 'Almoxarifado', /^(almox|deposito)/], ['codigo', 'Código', /^(cod|referencia|sku)/], ['descricao', 'Descrição', /(descri|^item$|^peca|produto|material|^nome)/],
    ['unidade', 'Unidade', /^(un|und|unid)/], ['local', 'Local na prateleira', /(local|prateleira|posicao|endereco)/],
    ['saldo', 'Saldo atual', /(saldo|quantidade|^qtd|^qtde|estoque atual|^estoque$)/], ['minimo', 'Estoque mínimo', /(minim)/],
    ['custo', 'Custo unitário', /(custo|valor|preco)/]],
};

function celula(c) {
  const v = c.value;
  if (v == null) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  // número de verdade vira formato brasileiro, para o ponto não ser lido como milhar
  if (typeof v === 'number') return String(v).replace('.', ',');
  if (typeof v?.result === 'number') return String(v.result).replace('.', ',');
  if (typeof v === 'object') return String(v.result ?? (v.richText ? v.richText.map((x) => x.text).join('') : v.text ?? ''));
  return String(v);
}
async function lerXlsx(buffer) {
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(buffer); } catch { throw erro('Não consegui ler o arquivo. Envie um .xlsx (no Excel: Salvar como > Pasta de Trabalho).'); }
  const ws = wb.worksheets.find((w) => w.actualRowCount > 0);
  if (!ws) throw erro('A planilha está vazia');
  if (ws.actualRowCount > MAX) throw erro(`A planilha tem mais de ${MAX} linhas`);
  // columnCount percorre a planilha inteira: calcular uma vez só
  const linhas = [], colunas = Math.min(ws.columnCount, 40);
  ws.eachRow((row) => {
    const l = [];
    for (let i = 1; i <= colunas; i++) l.push(limpo(celula(row.getCell(i))));
    if (l.some(Boolean)) linhas.push(l);
  });
  return linhas;
}
const lerTexto = (t) => String(t || '').split(/\r?\n/).filter((l) => l.trim()).map((l) => l.split('\t').slice(0, 40).map((c) => limpo(c)));

// acha a linha de cabeçalho (se houver) e casa as colunas pelo nome
function sugerir(tipo, linhas) {
  const campos = CAMPOS[tipo];
  const casar = (linha) => {
    const mapa = {};
    linha.forEach((t, i) => { const k = chave(t); const c = k && campos.find(([n, , re]) => !(n in mapa) && re.test(k)); if (c) mapa[c[0]] = i; });
    return mapa;
  };
  let cab = -1, mapa = {};
  for (let i = 0; i < Math.min(5, linhas.length); i++) {
    const m = casar(linhas[i]);
    if (Object.keys(m).length >= 2 && Object.keys(m).length > Object.keys(mapa).length) { cab = i; mapa = m; }
  }
  const dados = linhas.slice(cab + 1);
  if (cab < 0 && tipo === 'veiculos') mapa = adivinharVeiculos(dados);
  const largura = Math.max(0, ...linhas.map((l) => l.length));
  const colunas = Array.from({ length: largura }, (_, i) => ({ i, nome: cab >= 0 && linhas[cab][i] ? linhas[cab][i] : `Coluna ${i + 1}`, exemplo: (dados.find((l) => !vazio(l[i])) || [])[i] || '' }));
  return { colunas, mapa, dados };
}
// sem cabeçalho: reconhece pelo conteúdo o que dá para reconhecer com segurança
function adivinharVeiculos(dados) {
  const mapa = {}, largura = Math.max(0, ...dados.map((l) => l.length));
  const fracao = (i, fn) => { const v = dados.map((l) => l[i] || '').filter((x) => !vazio(x)); return v.length ? v.filter(fn).length / v.length : 0; };
  const testes = [['placa', (x) => identificacao(x), 0.5], ['chassi', (x) => /^[A-HJ-NPR-Z0-9]{17}$/i.test(x), 0.6], ['ano', (x) => /^(19|20)\d\d(\/(19|20)\d\d)?$/.test(x), 0.6],
    ['renavam', (x) => /^\d{9,11}$/.test(x), 0.6], ['cor', (x) => /^(branc|pret|verde|azul|amarel|laranja|vermelh|prata|cinza)/i.test(x), 0.6], ['empresa', (x) => /alternativa|transhenrique/i.test(x), 0.6], ['setor', (x) => /operac|transbordo|comercial|administr/i.test(x), 0.6]];
  const usadas = new Set();
  for (const [campo, fn, min] of testes) {
    for (let i = 0; i < largura; i++) if (!usadas.has(i) && fracao(i, fn) >= min) { mapa[campo] = i; usadas.add(i); break; }
  }
  // na lista sem cabeçalho, o tipo e o modelo costumam vir logo depois da empresa
  if (mapa.empresa !== undefined) for (const [c, d] of [['tipo', 1], ['modelo', 2]]) { const i = mapa.empresa + d; if (i < largura && !usadas.has(i)) { mapa[c] = i; usadas.add(i); } }
  return mapa;
}

const numero = (v) => {
  let t = String(v ?? '').replace(/[R$\s]/g, '');
  if (!t || t === '-') return 0;
  // 6.821 = seis mil oitocentos e vinte e um; 2,000 = dois
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 && n <= 1e8 ? n : null;
};
const PREFIXO = [[/escavad/, 'ESC'], [/carregad/, 'PC'], [/empilh/, 'EMP'], [/reboc/, 'REB'], [/retro/, 'RET'], [/trator/, 'TRA']];

// monta os registros e diz o que é novo, repetido ou com erro
function analisar(tipo, dados, mapa, existentes) {
  if (dados.length > MAX) throw erro(`São mais de ${MAX} linhas`);
  const pega = (l, c, max) => (mapa[c] === undefined || mapa[c] === null || mapa[c] === '' ? '' : valor(l[+mapa[c]], max));
  if (tipo === 'veiculos') {
    if (mapa.placa === undefined || mapa.placa === '') return [];
    const placas = new Set(existentes.map((v) => v.placa)), chassis = new Set(existentes.map((v) => chave(v.chassi)).filter(Boolean));
    const seq = {};
    existentes.forEach((v) => { const m = /^([A-Z]+)-(\d+)$/.exec(v.placa); if (m) seq[m[1]] = Math.max(seq[m[1]] || 0, +m[2]); });
    dados.forEach((l) => { const m = /^([A-Z]{2,4})-(\d{2,3})$/.exec(identificacao(l[+mapa.placa]) || ''); if (m) seq[m[1]] = Math.max(seq[m[1]] || 0, +m[2]); });
    return dados.map((l, n) => {
      const bruto = limpo(l[+mapa.placa]), km = numero(pega(l, 'km'));
      const r = { linha: n + 1, placa: identificacao(bruto), tipo: pega(l, 'tipo', 40), modelo: pega(l, 'modelo', 80), km: Math.round(km || 0) };
      for (const c of EXTRAS) r[c] = pega(l, c, c === 'obs' ? 200 : 60);
      const chassi = chave(r.chassi);
      if (!bruto) return { ...r, situacao: 'erro', motivo: 'sem placa ou nome' };
      if (km === null) return { ...r, placa: r.placa || bruto, situacao: 'erro', motivo: 'km inválido' };
      if ((chassi && chassis.has(chassi)) || (r.placa && placas.has(r.placa))) return { ...r, placa: r.placa || bruto, situacao: 'repetido', motivo: 'já cadastrado' };
      if (!r.placa) {
        // máquina sem placa: ganha um código (ESC-01, PC-01...)
        const texto = chave(`${bruto} ${r.tipo}`);
        const p = (PREFIXO.find(([re]) => re.test(texto)) || [])[1];
        if (!p) return { ...r, placa: bruto, situacao: 'erro', motivo: 'placa inválida' };
        seq[p] = (seq[p] || 0) + 1; r.placa = `${p}-${String(seq[p]).padStart(2, '0')}`;
        if (!r.tipo) r.tipo = bruto.slice(0, 40);
      }
      placas.add(r.placa); if (chassi) chassis.add(chassi);
      return { ...r, situacao: 'novo' };
    });
  }
  if (tipo === 'pneus') return analisarPneus(dados, pega, mapa, existentes);
  if (mapa.descricao === undefined || mapa.descricao === '') return [];
  const cods = new Set(existentes.map((i) => chave(i.codigo)).filter(Boolean)), nomes = new Set(existentes.map((i) => chave(i.descricao)));
  // um produto pode vir em várias linhas, uma por almoxarifado: vira um registro só
  const grupos = new Map(), lista = [];
  dados.forEach((l, n) => {
    const r = { linha: n + 1, codigo: pega(l, 'codigo', 40), descricao: pega(l, 'descricao', 200), categoria: categoria(pega(l, 'categoria', 60)), unidade: unidade(pega(l, 'unidade', 20)), local: pega(l, 'local', 40),
      saldo: numero(pega(l, 'saldo')), minimo: numero(pega(l, 'minimo')), custo: numero(pega(l, 'custo')), almox: pega(l, 'almox', 60), saldos: {} };
    if (!r.descricao) return lista.push({ ...r, situacao: 'erro', motivo: 'sem descrição' });
    if ([r.saldo, r.minimo, r.custo].includes(null)) return lista.push({ ...r, situacao: 'erro', motivo: 'número inválido em saldo, mínimo ou custo' });
    // com código, o código identifica a peça; sem código, a descrição
    const k = r.codigo ? `c:${chave(r.codigo)}` : `d:${chave(r.descricao)}`, a = chaveAlmox(r.almox), g = grupos.get(k);
    if (g) {
      if (!r.almox || g.vistos.has(a)) return lista.push({ ...r, situacao: 'repetido', motivo: 'repetido na planilha' });
      g.vistos.add(a); g.r.saldos[r.almox] = r.saldo; g.r.saldo = Math.round((g.r.saldo + r.saldo) * 1000) / 1000;
      return;
    }
    const existe = r.codigo ? cods.has(chave(r.codigo)) : nomes.has(chave(r.descricao));
    r.saldos[r.almox] = r.saldo;
    const reg = { ...r, situacao: existe ? 'repetido' : 'novo', ...(existe ? { motivo: 'já cadastrado' } : {}) };
    grupos.set(k, { r: reg, vistos: new Set([a]) });
    lista.push(reg);
  });
  return lista;
}
// "eixo 3 esquerdo externo", "3EE" ou "estepe"
function posicaoDe(v) {
  const t = chave(v); if (!t) return '';
  const cod = t.replace(/\s+/g, '').toUpperCase();
  if (cod in POSICOES) return cod;
  if (/estepe|step/.test(t)) return 'EST';
  const eixo = (/(?:eixo\s*)?([123])/.exec(t) || [])[1], lado = /esq/.test(t) ? 'E' : /dir/.test(t) ? 'D' : '', banda = /ext|fora/.test(t) ? 'E' : /int|dentro/.test(t) ? 'I' : '';
  const p = eixo && lado ? (eixo === '1' ? `1${lado}` : `${eixo}${lado}${banda}`) : '';
  return p in POSICOES ? p : null;
}
const situacaoDe = (v) => {
  const t = chave(v);
  if (!t) return '';
  return /uso|rodando|instalad|montad/.test(t) ? 'uso' : /recap/.test(t) ? 'recapagem' : /consert|borrach/.test(t) ? 'conserto' : /descart|sucata|baixad/.test(t) ? 'descartado' : /estoque|novo|reserva|disponivel/.test(t) ? 'estoque' : null;
};
function analisarPneus(dados, pega, mapa, { pneus, veiculos }) {
  if (mapa.fogo === undefined || mapa.fogo === '') return [];
  const fogos = new Set(pneus.map((p) => p.fogo)), ocupadas = new Set(pneus.filter((p) => p.posicao).map((p) => `${p.veiculo_id}|${p.posicao}`));
  const frota = new Map(veiculos.map((v) => [v.placa.replace(/-/g, ''), v]));
  return dados.map((l, n) => {
    const sit = pega(l, 'situacao', 40), placaBruta = pega(l, 'placa', 20), posBruta = pega(l, 'posicao', 60);
    const r = { linha: n + 1, fogo: fogoDe(pega(l, 'fogo', 20)), marca: pega(l, 'marca', 60), medida: pega(l, 'medida', 40), placa: placaBruta, posicao: posBruta,
      sulco: pega(l, 'sulco') ? numero(pega(l, 'sulco')) : null, recapagens: Math.round(numero(pega(l, 'recapagens')) ?? -1), custo: numero(pega(l, 'custo')) };
    const falha = (motivo) => ({ ...r, situacao: 'erro', motivo });
    if (!r.fogo) return falha('sem número de fogo');
    if (fogos.has(r.fogo)) return { ...r, situacao: 'repetido', motivo: 'já cadastrado' };
    if (r.custo === null || r.recapagens < 0 || (pega(l, 'sulco') && r.sulco === null)) return falha('número inválido em sulco, recapagens ou custo');
    r.situacao_pneu = situacaoDe(sit) || (placaBruta && posBruta ? 'uso' : '') || (sit ? null : 'estoque');
    if (r.situacao_pneu === null) return falha(`situação não reconhecida: ${sit}`);
    if (r.situacao_pneu === 'uso') {
      const v = frota.get((identificacao(placaBruta) || '').replace(/-/g, '')), pos = posicaoDe(posBruta);
      if (!v) return falha(placaBruta ? `veículo ${placaBruta} não cadastrado` : 'pneu em uso sem placa');
      if (!pos || !cabe(pos, v.pneus_config)) return falha(posBruta ? `posição não reconhecida: ${posBruta}` : 'pneu em uso sem posição');
      if (ocupadas.has(`${v.id}|${pos}`)) return falha(`já há outro pneu em ${POSICOES[pos]} do ${v.placa}`);
      ocupadas.add(`${v.id}|${pos}`); Object.assign(r, { veiculo_id: v.id, placa: v.placa, posicao: pos });
    }
    fogos.add(r.fogo);
    return { ...r, situacao: 'novo' };
  });
}
// "JCB ALMOXARIFADO" e "JCB" são o mesmo lugar
const chaveAlmox = (v) => chave(v).replace(/\balmoxarifado\b/g, '').trim();
const UNIDADES = [[/^unidade|^und?$|^un\b/, 'un'], [/^pec/, 'pç'], [/^caixa/, 'cx'], [/^metro/, 'm'], [/^litro|^l$/, 'L'], [/^pacote/, 'pct'], [/^quilo|^kg/, 'kg'], [/^jogo/, 'jg'], [/^mililitro|^ml/, 'ml']];
const unidade = (v) => (!v ? 'un' : (UNIDADES.find(([re]) => re.test(chave(v))) || [])[1] || v.toLowerCase().slice(0, 10));
const ACENTOS = { mecanica: 'Mecânica', eletrica: 'Elétrica' };
const categoria = (v) => (v ? ACENTOS[chave(v)] || v.charAt(0).toUpperCase() + v.slice(1).toLowerCase().replace(/\bjcb\b/g, 'JCB') : '');

// números para conferir antes de gravar
function resumir(regs, linhas) {
  const bons = regs.filter((r) => r.situacao !== 'erro'), almox = new Map(), nomes = new Map();
  for (const r of bons) {
    for (const [a, q] of Object.entries(r.saldos)) {
      const x = almox.get(a) || { nome: a, produtos: 0, quantidade: 0 };
      if (q > 0) { x.produtos++; x.quantidade = Math.round((x.quantidade + q) * 1000) / 1000; }
      almox.set(a, x);
    }
    const k = chave(r.descricao); nomes.set(k, (nomes.get(k) || 0) + 1);
  }
  return { linhas, produtos: bons.length, comSaldo: bons.filter((r) => r.saldo > 0).length, categorias: new Set(bons.map((r) => r.categoria).filter(Boolean)).size,
    nomesRepetidos: [...nomes.values()].filter((v) => v > 1).length, almox: [...almox.values()].filter((x) => x.nome).sort((a, b) => b.produtos - a.produtos) };
}
module.exports = { CAMPOS, lerXlsx, lerTexto, sugerir, analisar, resumir, chaveAlmox };
