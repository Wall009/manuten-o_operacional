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

  // pneus: importar, serviço na OS e troca de lugar só ao concluir
  const lp = 'Nº de fogo\tMarca\tMedida\tSituação\tPlaca\tPosição\tSulco\n0457\tPirelli\t295/80\tem uso\tABC1D23\tEixo 3 esquerdo externo\t3\n0433\t\t\t\tABC-1D23\t2EE\t7\n0512\t\t\testoque\t\t\t16\n0600\t\t\tem uso\tZZZ0000\t1E\t\n0601\t\t\tem uso\tABC1D23\t2EE\t';
  const pp = await ok(of('POST', '/api/importar/pneus', { texto: lp }));
  assert.deepEqual([pp.contagem.novo, pp.contagem.erro], [3, 2], JSON.stringify(pp.registros));
  assert.equal((await ok(of('POST', '/api/importar/pneus', { texto: lp, gravar: true }))).total, 3);
  const todos = async () => Object.fromEntries((await ok(of('GET', '/api/pneus'))).map((p) => [p.fogo, p]));
  let t = await todos();
  assert.deepEqual([t['0457'].posicao, t['0433'].posicao, t['0512'].situacao], ['3EE', '2EE', 'estoque']);
  assert.equal((await of('POST', `/api/veiculos/${veiculo}/eixos`, { config: 6 })).s, 409, 'tem pneu no eixo 3');
  const km = 2000;
  assert.equal((await of('POST', '/api/os', { tipo: 'pneu', veiculo_id: veiculo, km, pneus: [{ posicao: '3EE', servico: 'trocar', entra: '9999' }] })).s, 400);
  const op = await ok(of('POST', '/api/os', { tipo: 'pneu', veiculo_id: veiculo, km, pneus: [
    { posicao: '3EE', servico: 'trocar', entra: '0512', sulco: '2,5', motivo: 'Desgaste' },
    { posicao: '2EE', servico: 'rodizio', destino: '1E' },
    { posicao: '1D', servico: 'recapagem', sai: '0700' }] }));
  let dp = await ok(of('GET', `/api/os/${op.id}`));
  assert.equal(dp.pneus.length, 3); assert.match(dp.descricao, /Trocar eixo 3/);
  assert.equal((await todos())['0457'].situacao, 'uso', 'só muda ao concluir');
  assert.equal((await of('POST', `/api/os/${op.id}/pneus`, { pneus: [{ posicao: '3EE', servico: 'conserto' }] })).s, 409);
  await ok(of('POST', `/api/os/${op.id}/acao`, { acao: 'concluir' }));
  t = await todos();
  assert.deepEqual([t['0457'].situacao, t['0457'].sulco, t['0512'].posicao, t['0433'].posicao, t['0700'].situacao], ['estoque', 2.5, '3EE', '1E', 'recapagem']);
  await ok(of('POST', `/api/pneus/${t['0700'].id}/acao`, { acao: 'voltou', custo: '450,00', sulco: 14 }));
  t = await todos();
  assert.deepEqual([t['0700'].situacao, t['0700'].recapagens, t['0700'].custo], ['estoque', 1, 450]);
  // km rodado soma na retirada
  const o3 = await ok(of('POST', '/api/os', { tipo: 'pneu', veiculo_id: veiculo, km: 2600, pneus: [{ posicao: '3EE', servico: 'trocar', entra: '0457' }] }));
  await ok(of('POST', `/api/os/${o3.id}/acao`, { acao: 'concluir' }));
  assert.equal((await todos())['0512'].km_rodado, 600);
  assert.ok((await ok(of('GET', `/api/pneus/${(await todos())['0512'].id}`))).eventos.length >= 3);
  assert.equal((await ok(of('GET', '/api/busca?q=0457'))).pneus.length, 1);

  // troca de óleo: leituras de um TC Fleet de mentira, OS automática e correções
  let abastecimentos = [];
  const falso = require('http').createServer((req, res) => {
    if (req.headers.authorization !== 'chave-de-teste' || !req.headers['x-slug-company']) { res.statusCode = 401; return res.end('{}'); }
    const u = new URL(req.url, 'http://x'), n = +u.searchParams.get('page'), por = +u.searchParams.get('count');
    const ord = [...abastecimentos].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return res.end(JSON.stringify({ data: ord.slice((n - 1) * por, n * por), totalPages: Math.ceil(ord.length / por) }));
  });
  await new Promise((r) => falso.listen(0, r));
  Object.assign(process.env, { TCFLEET_URL: `http://127.0.0.1:${falso.address().port}`, TCFLEET_KEY: 'errada' });
  assert.match((await ok(of('POST', '/api/oleo/atualizar', {}))).erro, /recusou a chave/);
  process.env.TCFLEET_KEY = 'chave-de-teste';
  let seq = 0;
  const ab = (nome, tipo, valor, dias) => abastecimentos.push({ _id: 'a' + (seq += 1), createdAt: new Date(Date.now() - dias * 86400000).toISOString(),
    vehicle: { info: { plate: nome, typeAverage: tipo }, [tipo === 'HOURMETER' ? 'hourmeter' : 'odometer']: valor } });
  await ok(of('POST', '/api/veiculos', { placa: 'OLE1A11', ativo: true }));
  await ok(of('POST', '/api/veiculos', { placa: 'ESC-09', ativo: true }));
  const vid = async (p) => (await ok(of('GET', '/api/base'))).veiculos.find((v) => v.placa === p).id;
  const cam = await vid('OLE1A11'), maq = await vid('ESC-09');
  ab('OLE1A11', 'ODOMETER', 376000, 3); ab('OLE1A11', 'ODOMETER', 37600, 2); ab('OLE1A11', 'ODOMETER', 376300, 1);
  ab('ESCAVADEIRA JCB', 'HOURMETER', 2887, 1); ab('OUTRA', 'HOURMETER', 0, 1);
  assert.equal((await ok(of('POST', '/api/oleo/atualizar', {}))).novas, 4);
  assert.equal((await ok(of('POST', '/api/oleo/atualizar', {}))).novas, 0);
  const ver = async () => { const d = await ok(of('GET', '/api/oleo')); return { ...d, c: d.veiculos.find((v) => v.id === cam), m: d.veiculos.find((v) => v.id === maq) }; };
  let o = await ver();
  assert.deepEqual([o.c.leitura, o.c.estado, o.suspeitas.length, o.suspeitas[0].motivo, o.soltas[0].nome], [376300, 'sem_troca', 1, 'Voltou para trás', 'ESCAVADEIRA JCB']);
  await ok(of('POST', `/api/oleo/leituras/${o.suspeitas[0].id}`, { acao: 'ignorar' }));
  await ok(of('POST', '/api/oleo/ligar', { nome: 'escavadeira  jcb', veiculo_id: maq }));
  assert.equal((await of('POST', '/api/oleo/informar', { itens: [{ veiculo_id: cam, ultima: '900000' }] })).s, 400);
  const pl = await ok(of('POST', '/api/oleo/importar', { texto: 'Placa\tKm\tData\nOLE-1A11\t362.000\t10/11/2026\nZZZ\t1\t', gravar: true }));
  assert.equal(pl.bons, 1, JSON.stringify(pl));
  await ok(of('POST', '/api/oleo/informar', { itens: [{ veiculo_id: maq, agora: true }] }));
  o = await ver();
  assert.deepEqual([o.c.estado, o.c.proxima, o.c.falta, o.c.ultima_em, o.m.medida, o.m.estado, o.m.proxima], ['vencendo', 377000, 700, '2026-11-10', 'h', 'em_dia', 3137]);
  assert.ok(o.c.os_id, 'abre a OS sozinho');
  await ok(of('POST', '/api/oleo/atualizar', {}));
  assert.equal((await ok(of('GET', '/api/os'))).filter((x) => x.veiculo_id === cam).length, 1, 'não duplica');
  assert.equal((await ok(of('GET', '/api/painel'))).oleo.length, 1);
  assert.equal((await ok(of('GET', '/api/contadores'))).oleo, 1);
  // concluir recomeça a contagem
  await ok(of('POST', `/api/os/${o.c.os_id}/acao`, { acao: 'concluir' }));
  o = await ver();
  assert.deepEqual([o.c.ultima, o.c.proxima, o.c.estado, o.c.os_id], [376300, 391300, 'em_dia', null]);
  // máquina: salto fica para conferir, "está certo" aceita e abre a OS atrasada
  ab('ESCAVADEIRA JCB', 'HOURMETER', 49648, 0.5);
  await ok(of('POST', '/api/oleo/atualizar', {}));
  o = await ver();
  assert.equal(o.suspeitas[0].motivo, 'Salto grande demais'); assert.equal(o.m.leitura, 2887);
  await ok(of('POST', `/api/oleo/leituras/${o.suspeitas[0].id}`, { acao: 'corrigir', valor: '3.140' }));
  o = await ver();
  assert.deepEqual([o.m.leitura, o.m.estado], [3140, 'atrasada']); assert.ok(o.m.os_id);
  // cancelada não reabre no mesmo ciclo
  await ok(of('POST', `/api/os/${o.m.os_id}/acao`, { acao: 'cancelar' }));
  await ok(of('POST', '/api/oleo/atualizar', {}));
  assert.equal((await ver()).m.os_id, null);
  // primeira leitura errada: a anterior guardada no TC Fleet denuncia
  await ok(of('POST', '/api/veiculos', { placa: 'OLE2B22', ativo: true }));
  ab('OLE2B22', 'ODOMETER', 554, 0.2); abastecimentos.at(-1).vehicle.info.lastOdometer = 202085;
  await ok(of('POST', '/api/oleo/atualizar', {}));
  assert.ok((await ver()).suspeitas.some((l) => l.placa === 'OLE2B22' && l.motivo === 'Muito diferente da anterior no TC Fleet'));
  // histórico longo: nada antigo demais entra e uso normal não vira suspeita
  await ok(of('POST', '/api/veiculos', { placa: 'OLE3C33', ativo: true }));
  for (let d = 400; d >= 1; d -= 2) ab('OLE3C33', 'ODOMETER', 500000 - d * 400, d);
  const lidas = (await ok(of('POST', '/api/oleo/atualizar', {}))).novas;
  assert.ok(lidas >= 25 && lidas <= 31, `lidas ${lidas}`);
  o = await ver();
  assert.equal(o.suspeitas.filter((l) => l.placa === 'OLE3C33').length, 0);
  assert.equal(o.veiculos.find((v) => v.placa === 'OLE3C33').leitura, 499200);
  // painel: filtros, mapa da frota e detalhe do veículo
  for (const per of ['hoje', '7', 'mes', 'x']) await ok(of('GET', `/api/painel?periodo=${per}`));
  const pn = await ok(of('GET', `/api/painel?veiculo=${cam}`));
  assert.ok(pn.frota.length > 3 && pn.series.abertas.length === 7 && pn.agora.every((x) => x.veiculo_id === cam));
  const det = await ok(of('GET', `/api/painel/veiculo/${cam}?periodo=7`));
  assert.deepEqual([det.placa, det.medida, det.ultima], ['OLE1A11', 'km', 376300]);
  assert.equal((await of('GET', '/api/painel/veiculo/999999')).s, 404);
  // 1.6.0: valor na OS, edição com histórico e troca de óleo retroativa
  await ok(of('POST', '/api/veiculos', { placa: 'RET1A11', ativo: true }));
  const ret = await vid('RET1A11');
  ab('RET1A11', 'ODOMETER', 386601, 0.1);
  await ok(of('POST', '/api/oleo/atualizar', {}));
  await ok(of('POST', '/api/oleo/informar', { itens: [{ veiculo_id: ret, ultima: '370900' }] }));
  const auto = (await ver()).veiculos.find((v) => v.id === ret).os_id;
  assert.ok(auto);
  const base0 = { tipo: 'oleo', veiculo_id: ret, descricao: 'Troca feita', ja_feita: true, km: '380.150', data_troca: '18/12/2026' };
  assert.equal((await of('POST', '/api/os', base0)).s, 409, 'com OS aberta, conclui nela');
  assert.equal((await of('POST', `/api/os/${auto}/acao`, { acao: 'concluir', km: '999999' })).s, 400);
  await ok(of('POST', `/api/os/${auto}/acao`, { acao: 'concluir', km: '380.150', data_troca: '18/12/2026' }));
  const oleoDe = async () => (await ver()).veiculos.find((v) => v.id === ret);
  let r = await oleoDe();
  assert.deepEqual([r.ultima, r.ultima_em, r.proxima, r.estado], [380150, '2026-12-18', 395150, 'em_dia']);
  // corrigir o km da OS corrige a troca
  await ok(of('PUT', `/api/os/${auto}`, { km: '381000' }));
  assert.equal((await oleoDe()).ultima, 381000);
  // troca mais antiga vai para o histórico e não substitui
  const velha = await ok(of('POST', '/api/os', { ...base0, km: '375000', data_troca: '01/12/2026', pecas: [{ descricao: 'Filtro avulso', qtd: 2, valor: '48,50' }] }));
  let dv = await ok(of('GET', `/api/os/${velha.id}`));
  assert.deepEqual([dv.status, dv.custo, dv.itens[0].baixado_em !== null, dv.pedidos.length], ['concluida', 97, true, 0]);
  assert.equal((await oleoDe()).ultima, 381000);
  // valor aparece antes da baixa; edição registra quem mudou
  const nv = await ok(of('POST', '/api/os', { tipo: 'corretiva', veiculo_id: ret, descricao: 'Cubo', pecas: [{ descricao: 'Junta nova', qtd: 2, valor: '35,50' }] }));
  dv = await ok(of('GET', `/api/os/${nv.id}`));
  assert.equal(dv.custo, 71);
  await ok(of('PUT', `/api/os/${nv.id}`, { prioridade: 'urgente', descricao: 'Cubo traseiro', pecas: [{ id: dv.itens[0].id, valor: '40' }] }));
  dv = await ok(of('GET', `/api/os/${nv.id}`));
  assert.deepEqual([dv.prioridade, dv.custo, dv.log.length], ['urgente', 80, 3]);
  assert.equal((await of('PUT', `/api/os/${nv.id}`, { pecas: [{ id: dv.itens[0].id, qtd: 9 }] })).s, 409, 'no Compras a quantidade não muda');
  assert.equal((await mec('PUT', `/api/os/${velha.id}`, { descricao: 'x' })).s, 403);
  assert.equal((await mec('PUT', `/api/os/${nv.id}`, { prioridade: 'normal' })).s, 403);
  assert.equal((await ok(of('GET', `/api/painel?veiculo=${ret}`))).custo_total, 177);
  falso.close(); delete process.env.TCFLEET_KEY;

  console.log('Oficina + Compras: ok');
  srvOf.close(); srvCc.close(); await dbo.pool.end(); await dbc.pool.end(); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
