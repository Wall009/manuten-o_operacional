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

## Pneus (1.3.0)
- Controle um a um pelo número de fogo. Menu **Pneus**: contadores, desenho por veículo (6 ou 10 pneus, mais estepe), ficha e histórico.
- **Importar lista** (.xlsx ou colar do Excel): nº de fogo (obrigatório), marca, medida, situação, placa, posição, sulco, recapagens, custo.
  Posição aceita "eixo 3 esquerdo externo", "estepe" ou os códigos 1E, 2EI, 3DE, EST.
- **OS do tipo Pneu**: toque no pneu no desenho e escolha trocar, rodízio, conserto, recapagem ou descarte. Os pneus mudam de lugar quando a OS é concluída; cancelar a OS não muda nada.
- Sem lista, dá para começar digitando o nº do pneu que sai: ele entra no cadastro quando a OS é concluída.
- Conserto sem pneu substituto é feito no próprio veículo. Os km rodados contam a partir do km informado na instalação.

## Troca de óleo automática (1.4.0)

Caminhões a cada 15.000 km (aviso com 1.500 km) e máquinas a cada 250 h (aviso com 25 h); o intervalo pode ser mudado por veículo. Ao chegar no aviso, o sistema abre a OS sozinho; ao concluir a OS de óleo, a contagem recomeça.

No EasyPanel, em variáveis de ambiente do app da Oficina:

- `TCFLEET_HEADER`: o **nome** do cabeçalho da credencial usada no n8n (vazio = `Authorization`).
- `TCFLEET_KEY`: o **valor** completo desse cabeçalho.

O app consulta o TC Fleet ao iniciar e a cada 15 minutos (a primeira consulta traz os últimos 60 dias). Depois, na tela **Troca de óleo > Leituras e última troca**: ligue cada máquina ao cadastro, informe a última troca (ou importe a planilha) e resolva as leituras marcadas para conferir.

## Centro de operação (1.5.0)

O painel agora é escuro, com filtro de período e de veículo, mapa da frota, detalhe do veículo ao clicar, filtro de OS por tipo e tela cheia. Atualiza sozinho a cada 30 segundos (para enquanto o detalhe está aberto). Os mini gráficos mostram os últimos 7 dias de veículos parados, OS abertas e custo.

## 1.6.0
- Valor unitário da peça ao abrir a OS (vem preenchido quando o estoque já tem custo; é opcional). Entra no custo da OS e do painel.
- Botão **Editar** na OS, com histórico de quem mudou o quê. Encarregado e admin editam tudo; o mecânico corrige descrição e km.
- Troca de óleo com km e data retroativos: marque "Esta troca já foi feita" na Nova OS, ou informe o km ao concluir.

