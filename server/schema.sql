CREATE TABLE IF NOT EXISTS usuarios (
  id SERIAL PRIMARY KEY, username TEXT NOT NULL UNIQUE, nome TEXT NOT NULL,
  perfil TEXT NOT NULL CHECK (perfil IN ('admin','encarregado','almoxarife','mecanico')),
  senha_hash TEXT NOT NULL, ativo BOOLEAN NOT NULL DEFAULT TRUE, criado_em TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS sessoes (
  token_hash TEXT PRIMARY KEY, usuario_id INT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE, expira_em TIMESTAMPTZ NOT NULL);
CREATE TABLE IF NOT EXISTS veiculos (
  id SERIAL PRIMARY KEY, placa TEXT NOT NULL UNIQUE, modelo TEXT, tipo TEXT, km INT NOT NULL DEFAULT 0, ativo BOOLEAN NOT NULL DEFAULT TRUE);
CREATE TABLE IF NOT EXISTS itens (
  id SERIAL PRIMARY KEY, codigo TEXT UNIQUE, descricao TEXT NOT NULL, unidade TEXT NOT NULL DEFAULT 'un', local TEXT,
  saldo NUMERIC(12,3) NOT NULL DEFAULT 0 CHECK (saldo >= 0), minimo NUMERIC(12,3) NOT NULL DEFAULT 0,
  custo_medio NUMERIC(12,2) NOT NULL DEFAULT 0, ativo BOOLEAN NOT NULL DEFAULT TRUE);
CREATE TABLE IF NOT EXISTS ordens (
  id SERIAL PRIMARY KEY,
  tipo TEXT NOT NULL CHECK (tipo IN ('oleo','preventiva','corretiva','pneu')),
  veiculo_id INT NOT NULL REFERENCES veiculos(id), km INT,
  responsavel_id INT REFERENCES usuarios(id),
  prioridade TEXT NOT NULL DEFAULT 'normal' CHECK (prioridade IN ('normal','alta','urgente')),
  parado BOOLEAN NOT NULL DEFAULT FALSE,
  descricao TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'aberta' CHECK (status IN ('aberta','execucao','concluida','cancelada')),
  aberta_por TEXT NOT NULL, aberta_em TIMESTAMPTZ NOT NULL DEFAULT now(), concluida_em TIMESTAMPTZ, solucao TEXT);
CREATE TABLE IF NOT EXISTS os_itens (
  id SERIAL PRIMARY KEY, os_id INT NOT NULL REFERENCES ordens(id), item_id INT REFERENCES itens(id),
  descricao TEXT NOT NULL, unidade TEXT NOT NULL DEFAULT 'un', qtd NUMERIC(12,3) NOT NULL CHECK (qtd > 0),
  destino TEXT NOT NULL CHECK (destino IN ('estoque','compra')),
  baixado_em TIMESTAMPTZ, custo_unit NUMERIC(12,2), pedido_id INT, removido BOOLEAN NOT NULL DEFAULT FALSE);
CREATE TABLE IF NOT EXISTS os_tempos (
  id SERIAL PRIMARY KEY, os_id INT NOT NULL REFERENCES ordens(id), usuario_id INT NOT NULL REFERENCES usuarios(id),
  inicio TIMESTAMPTZ NOT NULL DEFAULT now(), fim TIMESTAMPTZ);
CREATE UNIQUE INDEX IF NOT EXISTS um_cronometro_por_pessoa ON os_tempos (usuario_id) WHERE fim IS NULL;
CREATE TABLE IF NOT EXISTS os_fotos (
  id SERIAL PRIMARY KEY, os_id INT NOT NULL REFERENCES ordens(id), mimetype TEXT NOT NULL, conteudo BYTEA NOT NULL,
  enviado_por TEXT, criado_em TIMESTAMPTZ NOT NULL DEFAULT now());
-- pedido de compra: nasce aqui e é entregue ao Controle de Compras (reenviado até dar certo)
CREATE TABLE IF NOT EXISTS pedidos (
  id SERIAL PRIMARY KEY, ref TEXT NOT NULL UNIQUE, os_id INT REFERENCES ordens(id), solicitante TEXT NOT NULL,
  numero_compras TEXT, etapa TEXT NOT NULL DEFAULT 'enviando', fornecedor TEXT, erro TEXT,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now(), entrada_em TIMESTAMPTZ, entrada_por TEXT,
  entrada_parcial BOOLEAN NOT NULL DEFAULT FALSE, recebimento_avisado BOOLEAN NOT NULL DEFAULT FALSE);
CREATE TABLE IF NOT EXISTS pedido_itens (
  id SERIAL PRIMARY KEY, pedido_id INT NOT NULL REFERENCES pedidos(id), item_id INT REFERENCES itens(id), os_item_id INT REFERENCES os_itens(id),
  descricao TEXT NOT NULL, unidade TEXT NOT NULL DEFAULT 'un', qtd NUMERIC(12,3) NOT NULL, qtd_recebida NUMERIC(12,3) NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS movimentos (
  id SERIAL PRIMARY KEY, item_id INT NOT NULL REFERENCES itens(id), tipo TEXT NOT NULL CHECK (tipo IN ('entrada','saida','ajuste')),
  qtd NUMERIC(12,3) NOT NULL, custo_unit NUMERIC(12,2) NOT NULL DEFAULT 0, saldo_depois NUMERIC(12,3) NOT NULL,
  os_id INT REFERENCES ordens(id), pedido_id INT REFERENCES pedidos(id), motivo TEXT, usuario TEXT NOT NULL,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now());

-- dados completos do veículo / máquina
ALTER TABLE veiculos ADD COLUMN IF NOT EXISTS empresa TEXT, ADD COLUMN IF NOT EXISTS setor TEXT, ADD COLUMN IF NOT EXISTS ano TEXT,
  ADD COLUMN IF NOT EXISTS cor TEXT, ADD COLUMN IF NOT EXISTS chassi TEXT, ADD COLUMN IF NOT EXISTS renavam TEXT,
  ADD COLUMN IF NOT EXISTS motor TEXT, ADD COLUMN IF NOT EXISTS obs TEXT;
-- guarda que o veículo ficou parado, mesmo depois de concluir a OS (indicador de tempo parado)
ALTER TABLE ordens ADD COLUMN IF NOT EXISTS foi_parado BOOLEAN NOT NULL DEFAULT FALSE;
UPDATE ordens SET foi_parado = TRUE WHERE parado AND NOT foi_parado;

-- almoxarifados: cada um com seu saldo. itens.saldo continua sendo o total. O de id menor é o padrão.
CREATE TABLE IF NOT EXISTS almoxarifados (id SERIAL PRIMARY KEY, nome TEXT NOT NULL UNIQUE);
INSERT INTO almoxarifados (nome) SELECT x.n FROM (VALUES (1,'Suprimentos'),(2,'JCB'),(3,'João'),(4,'Ativos imobilizados')) x(o,n)
  WHERE NOT EXISTS (SELECT 1 FROM almoxarifados) ORDER BY x.o;
CREATE TABLE IF NOT EXISTS saldos (
  item_id INT NOT NULL REFERENCES itens(id), almox_id INT NOT NULL REFERENCES almoxarifados(id),
  saldo NUMERIC(12,3) NOT NULL DEFAULT 0 CHECK (saldo >= 0), PRIMARY KEY (item_id, almox_id));
ALTER TABLE itens ADD COLUMN IF NOT EXISTS categoria TEXT;
ALTER TABLE os_itens ADD COLUMN IF NOT EXISTS almox_id INT REFERENCES almoxarifados(id);
ALTER TABLE movimentos ADD COLUMN IF NOT EXISTS almox_id INT REFERENCES almoxarifados(id);
ALTER TABLE movimentos DROP CONSTRAINT IF EXISTS movimentos_tipo_check;
ALTER TABLE movimentos ADD CONSTRAINT movimentos_tipo_check CHECK (tipo IN ('entrada','saida','ajuste','transferencia'));
-- o que já existia antes dos almoxarifados fica no padrão
INSERT INTO saldos (item_id, almox_id, saldo) SELECT i.id, (SELECT MIN(id) FROM almoxarifados), i.saldo FROM itens i
  WHERE i.saldo > 0 AND NOT EXISTS (SELECT 1 FROM saldos s WHERE s.item_id = i.id);
UPDATE os_itens SET almox_id = (SELECT MIN(id) FROM almoxarifados) WHERE almox_id IS NULL AND destino = 'estoque';
CREATE INDEX IF NOT EXISTS os_itens_item ON os_itens (item_id);

-- pneus controlados um a um pelo número de fogo
ALTER TABLE veiculos ADD COLUMN IF NOT EXISTS pneus_config INT;
CREATE TABLE IF NOT EXISTS pneus (
  id SERIAL PRIMARY KEY, fogo TEXT NOT NULL UNIQUE, marca TEXT, medida TEXT,
  situacao TEXT NOT NULL DEFAULT 'estoque' CHECK (situacao IN ('estoque','uso','conserto','recapagem','descartado')),
  veiculo_id INT REFERENCES veiculos(id), posicao TEXT, sulco NUMERIC(5,1), recapagens INT NOT NULL DEFAULT 0,
  km_rodado INT NOT NULL DEFAULT 0, km_instalado INT, custo NUMERIC(12,2) NOT NULL DEFAULT 0,
  CHECK ((situacao = 'uso') = (veiculo_id IS NOT NULL AND posicao IS NOT NULL)));
CREATE UNIQUE INDEX IF NOT EXISTS um_pneu_por_posicao ON pneus (veiculo_id, posicao) WHERE situacao = 'uso';
-- serviço planejado na OS; o pneu só muda de lugar quando a OS é concluída
CREATE TABLE IF NOT EXISTS os_pneus (
  id SERIAL PRIMARY KEY, os_id INT NOT NULL REFERENCES ordens(id), posicao TEXT NOT NULL,
  servico TEXT NOT NULL CHECK (servico IN ('trocar','rodizio','conserto','recapagem','descarte')),
  sai_fogo TEXT, entra_fogo TEXT, destino TEXT, sulco NUMERIC(5,1), motivo TEXT, removido BOOLEAN NOT NULL DEFAULT FALSE);
CREATE TABLE IF NOT EXISTS pneu_eventos (
  id SERIAL PRIMARY KEY, pneu_id INT NOT NULL REFERENCES pneus(id), os_id INT REFERENCES ordens(id), tipo TEXT NOT NULL,
  veiculo_id INT REFERENCES veiculos(id), posicao TEXT, km INT, sulco NUMERIC(5,1), detalhe TEXT, usuario TEXT NOT NULL,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now());

-- troca de óleo por km (caminhões) ou horas (máquinas), com leituras vindas do TC Fleet
ALTER TABLE veiculos ADD COLUMN IF NOT EXISTS leitura NUMERIC(12,1), ADD COLUMN IF NOT EXISTS leitura_em TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS tcfleet_nome TEXT, ADD COLUMN IF NOT EXISTS oleo_intervalo INT,
  ADD COLUMN IF NOT EXISTS oleo_ultima NUMERIC(12,1), ADD COLUMN IF NOT EXISTS oleo_ultima_em DATE;
CREATE UNIQUE INDEX IF NOT EXISTS um_nome_tcfleet ON veiculos (tcfleet_nome) WHERE tcfleet_nome IS NOT NULL;
ALTER TABLE ordens ADD COLUMN IF NOT EXISTS oleo_ciclo NUMERIC(12,1);
CREATE TABLE IF NOT EXISTS leituras (
  id SERIAL PRIMARY KEY, tc_id TEXT UNIQUE, nome TEXT NOT NULL, medida TEXT NOT NULL CHECK (medida IN ('km','h')),
  valor NUMERIC(12,1) NOT NULL, data TIMESTAMPTZ NOT NULL, veiculo_id INT REFERENCES veiculos(id),
  status TEXT NOT NULL DEFAULT 'nova' CHECK (status IN ('nova','ok','conferir','ignorada','sem_veiculo')), motivo TEXT, decidido_por TEXT);
ALTER TABLE leituras ADD COLUMN IF NOT EXISTS anterior NUMERIC(12,1); -- última leitura que o TC Fleet tinha
CREATE INDEX IF NOT EXISTS leituras_status ON leituras (status);
CREATE TABLE IF NOT EXISTS estado (chave TEXT PRIMARY KEY, valor TEXT, quando TIMESTAMPTZ NOT NULL DEFAULT now());

-- 1.6.0: valor informado na OS, data real do serviço e histórico de alterações
ALTER TABLE os_itens ADD COLUMN IF NOT EXISTS valor NUMERIC(12,2);
ALTER TABLE ordens ADD COLUMN IF NOT EXISTS feita_em DATE;
ALTER TABLE veiculos ADD COLUMN IF NOT EXISTS oleo_os INT; -- OS que registrou a última troca
CREATE TABLE IF NOT EXISTS os_log (
  id SERIAL PRIMARY KEY, os_id INT NOT NULL REFERENCES ordens(id), quem TEXT NOT NULL, quando TIMESTAMPTZ NOT NULL DEFAULT now(), texto TEXT NOT NULL);
