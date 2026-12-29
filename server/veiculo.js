'use strict';
// Placa (ABC1D23 / ABC1234) ou código de máquina (ESC-01). Devolve null se não for nenhum dos dois.
function identificacao(v) {
  const t = String(v ?? '').toUpperCase().replace(/\s+/g, '');
  const placa = t.replace(/-/g, '');
  if (/^[A-Z]{3}\d[A-Z0-9]\d\d$/.test(placa)) return placa;
  return /^[A-Z]{2,4}-\d{2,3}$/.test(t) ? t : null;
}
const EXTRAS = ['empresa', 'setor', 'ano', 'cor', 'chassi', 'renavam', 'motor', 'obs'];
module.exports = { identificacao, EXTRAS };
