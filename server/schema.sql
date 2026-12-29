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
