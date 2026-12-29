// Ponta a ponta: Oficina e Controle de Compras conversando de verdade, cada um no seu banco.
// Precisa do repositório do Compras (COMPRAS_DIR) e de dois bancos PostgreSQL terminados em _test.
const assert = require('assert');
const path = require('path');
const COMPRAS = path.resolve(process.env.COMPRAS_DIR || path.join(__dirname, '../../controle-compras'));
const dbOf = process.env.TEST_DATABASE_URL || 'postgres://postgres@localhost:5433/of_test';
const dbCc = process.env.TEST_COMPRAS_DATABASE_URL || 'postgres://postgres@localhost:5433/cc_test';
for (const u of [dbOf, dbCc]) if (!/_test$/.test(new URL(u).pathname)) throw new Error('Use bancos terminados em _test');
Object.assign(process.env, { ADMIN_USER: 'admin', ADMIN_PASSWORD: 'senha-de-teste-123', OFICINA_API_KEY: 'chave-oficina-de-teste', N8N_API_KEY: 'chave-teste', COOKIE_SECURE: 'false' });

async function zerar(url) {
  const { Client } = require(path.join(__dirname, '../node_modules/pg'));
  const c = new Client({ connectionString: url }); await c.connect();
  await c.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;'); await c.end();
}
const cliente = (base) => {
  let cookie = '';
  return async (m, url, body, h = {}) => {
    const r = await fetch(base + url, { method: m, headers: { 'content-type': 'application/json', cookie, ...h }, body: Buffer.isBuffer(body) ? body : body ? JSON.stringify(body) : undefined });
    const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    return { s: r.status, d: await r.json() };
  };
};
const subir = (app) => new Promise((ok) => { const s = app.listen(0, () => ok(s)); });
const url = (s) => `http://127.0.0.1:${s.address().port}`;

(async () => {
  await zerar(dbOf); await zerar(dbCc);
  process.env.DATABASE_URL = dbCc;
  const srvCc = await subir(await require(path.join(COMPRAS, 'server/index')).criarApp());
  const dbc = require(path.join(COMPRAS, 'server/db'));
  process.env.DATABASE_URL = dbOf; process.env.COMPRAS_URL = url(srvCc);
  const srvOf = await subir(await require('../server/index').criarApp());
  const dbo = require('../server/db');
  const { sincronizarAgora } = require('../server/compras');

  const of = cliente(url(srvOf)), cc = cliente(url(srvCc));
  const ok = async (p) => { const r = await p; assert.equal(r.s, 200, JSON.stringify(r.d)); return r.d; };
  assert.equal((await of('GET', '/api/os')).s, 401);
  await ok(of('POST', '/api/login', { username: 'admin', senha: 'senha-de-teste-123' }));
  await ok(of('POST', '/api/veiculos', { placa: 'ABC1D23', modelo: 'VW 17.230', tipo: 'Truck', km: 1000 }));
  await ok(of('POST', '/api/itens', { codigo: 'F1', descricao: 'Filtro de óleo', saldo: 3, custo: '40,00', minimo: 2 }));
  await ok(of('POST', '/api/usuarios', { username: 'mec', nome: 'Mecânico Teste', perfil: 'mecanico', senha: 'senha-mec-123' }));
  let b = await ok(of('GET', '/api/base'));
  const veiculo = b.veiculos[0].id, filtro = (await ok(of('GET', '/api/itens'))).itens[0].id;
  const [sup, jcb] = b.almoxarifados.map((a) => a.id);

  // OS com peça parcialmente em estoque e outra que não existe: o que falta vai para o Compras
  const { id } = await ok(of('POST', '/api/os', { tipo: 'oleo', veiculo_id: veiculo, km: 1500, descricao: 'Troca de óleo', parado: true,
    pecas: [{ item_id: filtro, qtd: 5 }, { descricao: 'Retentor', qtd: 2 }] }));
  let os = await ok(of('GET', `/api/os/${id}`));
  assert.deepEqual(os.itens.map((x) => [x.destino, x.qtd]), [['estoque', 3], ['compra', 2], ['compra', 2]]);
  assert.equal(os.pedidos[0].numero_compras, 'OF-0001');
  assert.equal(os.pedidos[0].etapa, 'assinatura');
  assert.equal((await dbc.q("SELECT os_relacionada FROM pedidos WHERE numero_pedido = 'OF-0001'")).rows[0].os_relacionada, 'OFC-0001');

  // chave errada não entra; reenvio com a mesma ref não duplica
  const ref = (await dbo.q('SELECT ref FROM pedidos')).rows[0].ref;
  const corpo = { ref, solicitante: 'x', itens: [{ descricao: 'x', quantidade: 1 }] };
  assert.equal((await cc('POST', '/api/oficina/pedidos', corpo, { 'x-api-key': 'chave-teste' })).s, 401);
  assert.equal((await ok(cc('POST', '/api/oficina/pedidos', corpo, { 'x-api-key': 'chave-oficina-de-teste' }))).numero, 'OF-0001');

  // antes de aprovar, não dá entrada nem conclui a OS
  const pid = os.pedidos[0].id, linhas = (await dbo.q('SELECT id FROM pedido_itens ORDER BY id')).rows;
  const entrada = { itens: [{ id: linhas[0].id, qtd: 2, custo: 45 }, { id: linhas[1].id, qtd: 1, custo: 10 }] };
  assert.equal((await of('POST', `/api/pedidos/${pid}/entrada`, entrada)).s, 409);
  assert.equal((await of('POST', `/api/os/${id}/acao`, { acao: 'concluir' })).s, 409);

  // Assinatura dentro do Compras: só quem é da vez
  await ok(cc('POST', '/api/login', { username: 'admin', senha: 'senha-de-teste-123' }));
  assert.equal((await cc('POST', '/api/assinaturas/OF-0001/assinar', {})).s, 403, 'admin não assina por outra pessoa');
  assert.equal((await cc('POST', '/api/usuarios', { username: 'abner', nome: 'Abner', perfil: 'aprovador', senha: 'Tr0ca-oleo-2026x', decisor_final: true })).s, 201);
  await dbc.q("UPDATE usuarios SET decisor_final = TRUE WHERE username = 'abner'");
  const abner = cliente(url(srvCc));
  await ok(abner('POST', '/api/login', { username: 'abner', senha: 'Tr0ca-oleo-2026x' }));
  const vez = await ok(abner('GET', '/api/minha-vez'));
  const card = vez.grupos.find((g) => g.id === 'assinar').itens.find((x) => x.numero === 'OF-0001');
  assert.equal(card.acao, 'assinar'); assert.match(card.sub, /Retentor/);
  await ok(abner('POST', '/api/assinaturas/OF-0001/assinar', {}));
  assert.equal((await abner('POST', '/api/assinaturas/OF-0001/assinar', {})).s, 409);
  await sincronizarAgora();
  assert.equal((await ok(of('GET', `/api/os/${id}`))).pedidos[0].etapa, 'cotacao');

  // aprovado no Compras -> entrega; chega parcial
  await dbc.q("INSERT INTO aprovacoes (pedido_numero, status, criado_em, decidido_em) VALUES ('OF-0001','aprovada', now(), now())");
  await sincronizarAgora();
  assert.equal((await ok(of('GET', `/api/os/${id}`))).pedidos[0].etapa, 'entrega');
  await ok(of('POST', `/api/pedidos/${pid}/entrada`, entrada));
  assert.equal((await of('POST', `/api/pedidos/${pid}/entrada`, entrada)).s, 409);
  const rec = (await dbc.q("SELECT * FROM recebimentos WHERE numero_pedido = 'OF-0001'")).rows;
  assert.equal(rec.length, 1); assert.equal(rec[0].recebimento_parcial, true);

  // o que faltou fica pendente e pode ser pedido de novo; recusado libera a OS
  assert.equal((await of('POST', `/api/os/${id}/acao`, { acao: 'concluir' })).s, 409);
  await ok(of('POST', `/api/os/${id}/repedir`, {}));
  await ok(abner('POST', '/api/assinaturas/OF-0002/assinar', { recusar: true, motivo: 'comprar no mês que vem' }));
  await sincronizarAgora();
  os = await ok(of('GET', `/api/os/${id}`));
  assert.equal(os.pedidos[1].etapa, 'cancelado');

  // baixa do estoque: custo médio entra na OS
  for (const x of os.itens.filter((i) => i.destino === 'estoque')) await ok(of('POST', `/api/os/${id}/pecas/${x.id}/baixa`, {}));
  await ok(of('POST', `/api/os/${id}/acao`, { acao: 'iniciar' }));
  await ok(of('POST', `/api/os/${id}/fotos`, Buffer.from([0xff, 0xd8, 0xff, 0xd9]), { 'content-type': 'image/jpeg' }));
  await ok(of('POST', `/api/os/${id}/acao`, { acao: 'concluir', solucao: 'ok' }));
  os = await ok(of('GET', `/api/os/${id}`));
  assert.equal(os.status, 'concluida'); assert.ok(os.custo > 200);
  const peca = async (id) => (await ok(of('GET', `/api/itens?id=${id}`))).itens[0];
  assert.equal((await peca(filtro)).saldo, 0);
  assert.equal((await of('POST', '/api/movimentos', { item_id: filtro, tipo: 'saida', qtd: 1, motivo: 't' })).s, 409, 'não deixa saldo negativo');
  await ok(of('GET', '/api/painel'));

  // mecânico: não vê estoque nem usuários; abre OS para si
  const mec = cliente(url(srvOf));
  await ok(mec('POST', '/api/login', { username: 'mec', senha: 'senha-mec-123' }));
  for (const u of ['/api/usuarios', '/api/painel', '/api/movimentos']) assert.equal((await mec('GET', u)).s, 403, u);
  const nova = await ok(mec('POST', '/api/os', { tipo: 'corretiva', veiculo_id: veiculo, descricao: 'Freio' }));
  assert.equal((await ok(mec('GET', '/api/os')))[0].id, nova.id);

  // Compras fora do ar: o pedido fica guardado e vai depois
  process.env.COMPRAS_URL = 'http://127.0.0.1:1';
  await ok(mec('POST', `/api/os/${nova.id}/pecas`, { pecas: [{ descricao: 'Lona de freio', qtd: 4 }] }));
  assert.equal((await ok(mec('GET', `/api/os/${nova.id}`))).pedidos[0].etapa, 'enviando');
  process.env.COMPRAS_URL = url(srvCc);
  await sincronizarAgora();
  assert.equal((await ok(mec('GET', `/api/os/${nova.id}`))).pedidos[0].etapa, 'assinatura');

  // importação: prévia não grava; máquina sem placa ganha código; reimportar não duplica
  const lista = 'Placa\tTipo\tChassi\nXYZ1A23\tTruck\tCH1\nESCAVADEIRA\tEscavadeira\tCH2\nESCAVADEIRA\tEscavadeira\tCH3';
  const previa = await ok(of('POST', '/api/importar/veiculos', { texto: lista }));
  assert.deepEqual(previa.registros.map((r) => r.placa), ['XYZ1A23', 'ESC-01', 'ESC-02']);
  assert.equal((await ok(of('GET', '/api/base'))).veiculos.length, 1);
  assert.equal((await ok(of('POST', '/api/importar/veiculos', { texto: lista, gravar: true }))).total, 3);
  assert.equal((await ok(of('POST', '/api/importar/veiculos', { texto: lista, gravar: true }))).total, 0);
  assert.equal((await mec('POST', '/api/importar/veiculos', { texto: lista })).s, 403);
  assert.equal((await ok(of('GET', `/api/veiculos/${veiculo}/resumo?tipo=oleo`))).veiculo.placa, 'ABC1D23');
  assert.equal((await ok(of('GET', '/api/busca?q=ESC-0'))).veiculos.length, 2);

  // almoxarifados: uma linha por lugar vira um produto só; ponto é milhar
  const prods = 'Plano de Produtos\tAlmoxarifado\tCódigo\tProduto\tUnidade de Saída\tEstoque Atual\n'
    + 'ABASTECIMENTO\tSUPRIMENTOS\t1689\tARLA 32\tLITRO(S)\t6.821\nABASTECIMENTO\tJCB ALMOXARIFADO\t1689\tARLA 32\tLITRO(S)\t2,000\nMECANICA\tALMOXARIFADO JOAO\t9\tPORCA\tUNIDADE(S)\t0,000';
  const p = await ok(of('POST', '/api/importar/itens', { texto: prods }));
  assert.deepEqual([p.contagem.novo, p.resumo.almox.map((a) => a.quantidade)], [2, [6821, 2, 0]]);
  assert.equal((await ok(of('POST', '/api/importar/itens', { texto: prods, gravar: true }))).total, 2);
  assert.equal((await ok(of('POST', '/api/importar/itens', { texto: prods, gravar: true }))).total, 0);
  assert.equal((await ok(of('GET', '/api/base'))).almoxarifados.length, 4, 'não duplica almoxarifado');
  const arla = (await ok(of('GET', '/api/itens?q=arla'))).itens[0];
  assert.deepEqual([arla.saldo, arla.saldos[sup], arla.saldos[jcb], arla.unidade], [6823, 6821, 2, 'L']);
  assert.equal((await of('POST', '/api/transferencias', { item_id: arla.id, de: jcb, para: sup, qtd: 3 })).s, 409);
  await ok(of('POST', '/api/transferencias', { item_id: arla.id, de: sup, para: jcb, qtd: 10 }));
  assert.deepEqual([(await peca(arla.id)).saldo, (await peca(arla.id)).saldos[jcb]], [6823, 12]);
  assert.equal((await ok(of('GET', `/api/itens?almox=${jcb}&situacao=saldo`))).total, 1);
  // a OS reserva e baixa do almoxarifado escolhido; o reservado não sai por transferência
  const o2 = await ok(of('POST', '/api/os', { tipo: 'corretiva', veiculo_id: veiculo, descricao: 'x', pecas: [{ item_id: arla.id, almox_id: jcb, qtd: 12 }] }));
  assert.equal((await of('POST', '/api/transferencias', { item_id: arla.id, de: jcb, para: sup, qtd: 1 })).s, 409);
  const linha = (await ok(of('GET', `/api/os/${o2.id}`))).itens[0];
  assert.equal(linha.almox, 'JCB');
  await ok(of('POST', `/api/os/${o2.id}/pecas/${linha.id}/baixa`, {}));
  assert.deepEqual([(await peca(arla.id)).saldos[jcb], (await peca(arla.id)).saldo], [0, 6811]);

  console.log('Oficina + Compras: ok');
  srvOf.close(); srvCc.close(); await dbo.pool.end(); await dbc.pool.end(); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
