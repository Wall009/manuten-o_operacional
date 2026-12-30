const path = require('path');
const express = require('express');
const { migrate } = require('./db');
const auth = require('./auth');
const api = require('./api');
const { sincronizar } = require('./compras');
const oleo = require('./oleo');

async function criarApp() {
  await migrate();
  await auth.garantirAdmin();
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'");
    if (req.secure) res.setHeader('Strict-Transport-Security', 'max-age=15552000');
    next();
  });
  // a importação tem limite próprio, maior, definido na rota
  const json = express.json({ limit: '200kb' });
  app.use('/api', (req, res, next) => (req.path.startsWith('/importar/') ? next() : json(req, res, next)), auth.sessao, api);
  app.use('/api', (_req, res) => res.status(404).json({ erro: 'Rota não encontrada' }));
  app.use(express.static(path.join(__dirname, '..', 'web'), { setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache') }));
  // eslint-disable-next-line no-unused-vars
  app.use((e, req, res, _next) => {
    const status = e.status >= 400 && e.status < 500 ? e.status : 500;
    if (status === 500) console.error(`[erro] ${req.method} ${req.path}:`, e.message);
    res.status(status).json({ erro: status === 500 ? 'Erro interno' : e.expose === false || e.type ? 'Requisição inválida' : e.message });
  });
  return app;
}
if (require.main === module) {
  criarApp().then((app) => {
    const porta = process.env.PORT || 3000;
    app.listen(porta, () => console.log(`Oficina AA na porta ${porta}`));
    sincronizar();
    setInterval(sincronizar, 30000);
    oleo.sincronizar();
    setInterval(oleo.sincronizar, 15 * 60000);
  }).catch((e) => { console.error('Falha ao iniciar:', e); process.exit(1); });
}
module.exports = { criarApp };
