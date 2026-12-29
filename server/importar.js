'use strict';
// Importação de veículos e peças: lê a planilha (.xlsx) ou o texto colado do Excel,
// sugere as colunas, mostra a prévia e só grava depois da confirmação.
const ExcelJS = require('exceljs');
const { identificacao, EXTRAS } = require('./veiculo');

const MAX = 2000;
const erro = (msg) => Object.assign(new Error(msg), { status: 400 });
const limpo = (v, max = 200) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const chave = (v) => limpo(v).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const vazio = (v) => ['', '-', 'n/a', 'nao possui'].includes(chave(v));
const valor = (v, max) => (vazio(v) ? '' : limpo(v, max));

const CAMPOS = {
  veiculos: [['placa', 'Placa ou código', /^(placa|codigo|identificacao|frota|prefixo)/], ['tipo', 'Tipo', /^(tipo|categoria|carroceria)/],
    ['modelo', 'Marca / modelo', /(modelo|marca)/], ['km', 'Km atual', /(^km|quilometr|hodometro)/], ['empresa', 'Empresa', /(empresa|proprietari)/],
    ['setor', 'Setor', /(setor|area|departamento|local)/], ['ano', 'Ano', /^ano/], ['cor', 'Cor', /^cor$/], ['chassi', 'Chassi', /chassi/],
    ['renavam', 'Renavam', /renavam/], ['motor', 'Motor', /motor/], ['obs', 'Observação', /^obs/]],
  itens: [['codigo', 'Código', /^(cod|referencia|sku)/], ['descricao', 'Descrição', /(descri|^item$|^peca|produto|material|^nome)/],
    ['unidade', 'Unidade', /^(un|und|unid)/], ['local', 'Local na prateleira', /(local|prateleira|posicao|endereco)/],
    ['saldo', 'Saldo atual', /(saldo|quantidade|^qtd|^qtde|estoque atual|^estoque$)/], ['minimo', 'Estoque mínimo', /(minim)/],
    ['custo', 'Custo unitário', /(custo|valor|preco)/]],
};

function celula(c) {
  const v = c.value;
  if (v == null) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') return String(v.result ?? (v.richText ? v.richText.map((x) => x.text).join('') : v.text ?? ''));
  return String(v);
}
async function lerXlsx(buffer) {
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(buffer); } catch { throw erro('Não consegui ler o arquivo. Envie um .xlsx (no Excel: Salvar como > Pasta de Trabalho).'); }
  const ws = wb.worksheets.find((w) => w.actualRowCount > 0);
  if (!ws) throw erro('A planilha está vazia');
  if (ws.actualRowCount > MAX) throw erro(`A planilha tem mais de ${MAX} linhas`);
  const linhas = [];
  ws.eachRow((row) => {
    const l = [];
    for (let i = 1; i <= Math.min(ws.columnCount, 40); i++) l.push(limpo(celula(row.getCell(i))));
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
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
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
  if (mapa.descricao === undefined || mapa.descricao === '') return [];
  const cods = new Set(existentes.map((i) => chave(i.codigo)).filter(Boolean)), nomes = new Set(existentes.map((i) => chave(i.descricao)));
  return dados.map((l, n) => {
    const r = { linha: n + 1, codigo: pega(l, 'codigo', 40), descricao: pega(l, 'descricao', 200), unidade: pega(l, 'unidade', 10).toLowerCase().replace(/^l$/, 'L') || 'un', local: pega(l, 'local', 40),
      saldo: numero(pega(l, 'saldo')), minimo: numero(pega(l, 'minimo')), custo: numero(pega(l, 'custo')) };
    if (!r.descricao) return { ...r, situacao: 'erro', motivo: 'sem descrição' };
    if ([r.saldo, r.minimo, r.custo].includes(null)) return { ...r, situacao: 'erro', motivo: 'número inválido em saldo, mínimo ou custo' };
    // com código, o código identifica a peça; sem código, a descrição
    const k = r.codigo ? chave(r.codigo) : chave(r.descricao), conjunto = r.codigo ? cods : nomes;
    if (conjunto.has(k)) return { ...r, situacao: 'repetido', motivo: 'já cadastrado' };
    conjunto.add(k); if (r.codigo) nomes.add(chave(r.descricao));
    return { ...r, situacao: 'novo' };
  });
}
module.exports = { CAMPOS, lerXlsx, lerTexto, sugerir, analisar };
