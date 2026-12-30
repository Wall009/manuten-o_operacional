'use strict';
// Custo de uma linha de peça: o da baixa; antes dela, o valor informado na OS (menos em OS cancelada).
const UNIT = 'COALESCE(x.custo_unit, x.valor)';
const CONTA = (o) => `NOT x.removido AND (x.baixado_em IS NOT NULL OR ${o}.status <> 'cancelada')`;
const DATA = (o) => `COALESCE(x.baixado_em, ${o}.aberta_em)`;
module.exports = { UNIT, CONTA, DATA };
