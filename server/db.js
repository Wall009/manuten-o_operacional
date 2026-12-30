const fs = require('fs');
const path = require('path');
const { Pool, types } = require('pg');
types.setTypeParser(1700, (v) => (v === null ? null : parseFloat(v)));
types.setTypeParser(1082, (v) => v); // datas sem hora chegam como texto
types.setTypeParser(20, (v) => (v === null ? null : parseInt(v, 10)));

const cfg = process.env.DB_HOST
  ? { host: process.env.DB_HOST, port: +(process.env.DB_PORT || 5432), user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME }
  : { connectionString: process.env.DATABASE_URL || 'postgres://postgres@localhost:5433/oficina' };
const pool = new Pool({ ...cfg, max: 10 });
const q = (text, params) => pool.query(text, params);
const migrate = () => pool.query(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));

async function transacao(fn) {
  const c = await pool.connect();
  try { await c.query('BEGIN'); const r = await fn(c); await c.query('COMMIT'); return r; }
  catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; }
  finally { c.release(); }
}
module.exports = { pool, q, migrate, transacao };
