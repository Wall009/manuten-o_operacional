# Oficina AA · mecânica, borracharia e almoxarifado

Node + PostgreSQL, no mesmo padrão do Controle de Compras.

## Publicar no EasyPanel
1. Crie um banco PostgreSQL novo e um app a partir deste repositório (Dockerfile, porta 3000).
2. Variáveis: veja `.env.example`. `OFICINA_API_KEY` = chave aleatória de 32+ caracteres.
3. No Controle de Compras (v2.28.0), crie a variável `OFICINA_API_KEY` com o mesmo valor e publique.
4. Entre com o admin, cadastre usuários, veículos e o estoque atual (item novo aceita saldo inicial).

## Fluxo
OS com peça que falta → pedido `OF-0001` no Compras → assinatura → cotação → aprovação → compra →
almoxarife confere e dá entrada → baixa na OS. Com o Compras fora do ar o pedido fica guardado e é reenviado.

## Ainda não faz
Pneus por número de fogo, preventivas programadas, km pelo Chiptronic e aviso diário no WhatsApp.

## Teste
`npm test` sobe os dois sistemas (precisa do repositório do Compras ao lado, ou `COMPRAS_DIR`, e dos bancos `of_test` e `cc_test`).

## Importar veículos e peças

Menu **Veículos e máquinas** ou **Almoxarifado** > **Importar planilha**: envie um `.xlsx` (ou cole as linhas copiadas do Excel),
confira as colunas e a prévia, e confirme. Quem já está cadastrado não é duplicado nem alterado.
Máquina sem placa recebe um código (`ESC-01`, `PC-01`, `EMP-01`, `REB-01`).

## Almoxarifados

Cada almoxarifado tem seu saldo (Suprimentos, JCB, João e Ativos imobilizados). A OS usa o Suprimentos por padrão, podendo trocar na peça.
Há transferência entre eles. Na planilha de produtos, use uma linha por produto e almoxarifado; número com ponto (6.821) é lido como milhar.
