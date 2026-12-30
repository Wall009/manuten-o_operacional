'use strict';
// Lê os abastecimentos do TC Fleet: só o que interessa (placa ou máquina, hodômetro ou horímetro, data).
const POR_PAGINA = 100, MAX_PAGINAS = 30, DIAS = 60; // só o passado recente interessa para saber o km de hoje
const configurado = () => !!process.env.TCFLEET_KEY;
const nomeDe = (v) => String(v ?? '').toUpperCase().replace(/\s+/g, ' ').trim().slice(0, 80);

function leituraDe(r) {
  const v = (r && r.vehicle) || {}, info = v.info || {};
  const medida = info.typeAverage === 'HOURMETER' ? 'h' : 'km';
  const valor = Number(medida === 'h' ? v.hourmeter : v.odometer), data = new Date(r && r.createdAt), nome = nomeDe(info.plate);
  if (!r._id || r.deletedAt || !nome || !(valor > 0) || valor > 99999999 || Number.isNaN(data.getTime())) return null;
  const antes = Number(medida === 'h' ? info.lastHourmeter : info.lastOdometer);
  return { tc_id: String(r._id), nome, medida, valor: Math.round(valor * 10) / 10, data, anterior: antes > 0 && antes <= 99999999 ? antes : null };
}

async function pagina(n) {
  const base = (process.env.TCFLEET_URL || 'https://api.tcfleet.app').replace(/\/+$/, '');
  const r = await fetch(`${base}/v1/supply?count=${POR_PAGINA}&page=${n}&sort=-createdAt`, {
    headers: { [(process.env.TCFLEET_HEADER || '').trim() || 'Authorization']: process.env.TCFLEET_KEY, 'x-slug-company': process.env.TCFLEET_SLUG || 'aa-alternativa-transportes-ltd' },
    signal: AbortSignal.timeout(20000),
  });
  if (r.status === 401 || r.status === 403) throw new Error('o TC Fleet recusou a chave (confira TCFLEET_KEY e TCFLEET_HEADER)');
  if (!r.ok) throw new Error(`o TC Fleet respondeu ${r.status}`);
  const corpo = await r.json();
  if (!Array.isArray(corpo.data)) throw new Error('resposta do TC Fleet em formato inesperado');
  return corpo;
}

// busca do mais novo para o mais antigo e para quando a página inteira já é conhecida
async function buscar(conhecidos) {
  const novas = [];
  for (let n = 1; n <= MAX_PAGINAS; n++) {
    const corpo = await pagina(n);
    const todas = corpo.data.map(leituraDe).filter(Boolean), corte = Date.now() - DIAS * 86400000;
    const lidas = todas.filter((x) => x.data >= corte);
    const ja = await conhecidos(lidas.map((x) => x.tc_id));
    novas.push(...lidas.filter((x) => !ja.has(x.tc_id)));
    if (!corpo.data.length || lidas.length < todas.length || n >= (corpo.totalPages || MAX_PAGINAS) || (lidas.length && lidas.every((x) => ja.has(x.tc_id)))) break;
  }
  return novas;
}
module.exports = { configurado, buscar, nomeDe, leituraDe };
