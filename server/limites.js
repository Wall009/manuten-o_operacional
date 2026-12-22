'use strict';
// Limitador simples em memória (janela deslizante). Suficiente para uma instância única.
const baldes = new Map(); // chave -> [timestamps]
function limpar(agora) { for (const [k, v] of baldes) if (!v.length || agora - v[v.length - 1] > 3600000) baldes.delete(k); }
setInterval(() => limpar(Date.now()), 300000).unref();

function conta(chave, janelaMs, agora = Date.now()) {
  const v = (baldes.get(chave) || []).filter((t) => agora - t < janelaMs);
  baldes.set(chave, v); return v;
}
const registrar = (chave, janelaMs) => { const v = conta(chave, janelaMs); v.push(Date.now()); return v.length; };
const quantos = (chave, janelaMs) => conta(chave, janelaMs).length;
const zerar = (chave) => baldes.delete(chave);
const tudoZero = () => baldes.clear();

// middleware: máximo de pedidos por IP por janela
const porIP = (nome, max, janelaMs) => (req, res, next) => {
  const lim = typeof max === 'function' ? max() : max;
  if (registrar(`${nome}|${req.ip}`, janelaMs) > lim) { res.setHeader('Retry-After', Math.ceil(janelaMs / 1000)); return res.status(429).json({ erro: 'Muitas requisições. Aguarde um instante.' }); }
  next();
};
module.exports = { registrar, quantos, zerar, porIP, tudoZero };
