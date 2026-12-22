const crypto = require('crypto');
const { q } = require('./db');
const TTL_MS = 12 * 60 * 60 * 1000;
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
const scrypt = (s, salt) => new Promise((ok, no) => crypto.scrypt(s, salt, 64, (e, h) => (e ? no(e) : ok(h))));

async function hashSenha(senha) {
  const salt = crypto.randomBytes(16);
  return `${salt.toString('hex')}$${(await scrypt(senha, salt)).toString('hex')}`;
}
async function confereSenha(senha, hash) {
  const [s, h] = String(hash).split('$');
  const esperado = Buffer.from(h || '', 'hex');
  const obtido = await scrypt(senha, Buffer.from(s || '00', 'hex'));
  return obtido.length === esperado.length && crypto.timingSafeEqual(obtido, esperado);
}
const token = (req) => (String(req.headers.cookie || '').match(/(?:^|;\s*)ofsessao=([0-9a-f]{64})/) || [])[1];
const seguro = (req) => process.env.COOKIE_SECURE !== 'false' && (process.env.COOKIE_SECURE === 'true' || req.secure);
const cookie = (req, v, idade) => `ofsessao=${v}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${idade}${seguro(req) ? '; Secure' : ''}`;

async function entrar(req, res, u) {
  const t = crypto.randomBytes(32).toString('hex');
  await q('DELETE FROM sessoes WHERE expira_em < now()');
  await q('INSERT INTO sessoes VALUES ($1,$2,$3)', [sha(t), u.id, new Date(Date.now() + TTL_MS)]);
  res.setHeader('Set-Cookie', cookie(req, t, TTL_MS / 1000));
}
async function sair(req, res) {
  if (token(req)) await q('DELETE FROM sessoes WHERE token_hash = $1', [sha(token(req))]);
  res.setHeader('Set-Cookie', cookie(req, '', 0));
}
async function sessao(req, res, next) {
  try {
    const t = token(req);
    if (t) req.user = (await q(`SELECT u.id, u.username, u.nome, u.perfil FROM sessoes s JOIN usuarios u ON u.id = s.usuario_id
                                 WHERE s.token_hash = $1 AND s.expira_em > now() AND u.ativo`, [sha(t)])).rows[0];
    next();
  } catch (e) { next(e); }
}
async function garantirAdmin() {
  const { ADMIN_USER: u, ADMIN_PASSWORD: s, ADMIN_NAME: n } = process.env;
  if (!u || !s || (await q('SELECT 1 FROM usuarios LIMIT 1')).rows[0]) return;
  await q("INSERT INTO usuarios (username, nome, perfil, senha_hash) VALUES ($1,$2,'admin',$3)", [u.toLowerCase(), n || u, await hashSenha(s)]);
}
module.exports = { hashSenha, confereSenha, entrar, sair, sessao, garantirAdmin };
