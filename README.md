Simulador Payment Gateway — AmploPay

1. Sobre o projeto

Este projeto consiste no desenvolvimento de um simulador local de um gateway de pagamentos, inspirado nos fluxos de processamento utilizados em plataformas financeiras.

O objetivo é reproduzir, em ambiente local e utilizando dados fictícios, operações comuns de um gateway, como criação de cobranças, processamento de pagamentos, simulação de provedores, envio de webhooks, controle de saldo, saques e conciliação financeira.

A aplicação foi desenvolvida como parte de um desafio técnico para a área de Suporte Técnico e Desenvolvimento da AmploPay.

Importante: o projeto é exclusivamente um simulador. Não realiza transações financeiras reais e não possui integração com instituições bancárias ou provedores de pagamento externos.

2. Tecnologias utilizadas

Backend

Node.js: ambiente de execução JavaScript.

Express: criação do servidor e das rotas da API REST.

SQLite: banco de dados local.

Better-SQLite3: integração entre Node.js e SQLite.

Helmet: configuração de cabeçalhos HTTP de segurança.

CORS: configuração de compartilhamento de recursos entre origens.

Crypto: geração de hashes e assinaturas HMAC-SHA256.

UUID: geração de identificadores únicos.

Dotenv: gerenciamento de variáveis de ambiente.

Frontend

HTML5: estrutura da interface.

CSS3: estilização e responsividade.

JavaScript: interação com a interface e comunicação com o backend por meio de requisições HTTP (fetch).

3. Estrutura do projeto

Estrutura identificada nos arquivos analisados:

paymentgateway/ │ ├── public/ │ ├── index.html │ ├── styles.css │ └── script.js │ ├── src/ │ ├── db.js │ └── server.js │ ├── tests/ │ └── server.test.js │ ├── gateway.db ├── package.json └── README.md 

Observação: a estrutura acima representa os arquivos identificados durante o desenvolvimento. Outros arquivos de configuração podem existir no repositório.

4. Funcionalidades implementadas

4.1. Checkout e criação de cobranças

Criação de cobranças por meio da API REST.

Suporte a pagamentos via Pix e cartão.

Conversão de valores em reais para centavos.

Geração de identificadores únicos para cobranças.

Geração de código Pix fictício.

Utilização de chaves de idempotência (Idempotency-Key).

Consulta de cobranças pelo identificador.

Armazenamento das informações no banco de dados SQLite.

4.2. Simulação de pagamentos

Implementação de um provedor fictício para simular diferentes resultados de processamento:

Aprovação de pagamento.

Recusa de pagamento.

Atraso no processamento.

Timeout.

Erro HTTP 500.

Para pagamentos via Pix, existe uma rota específica para simular a confirmação do pagamento.

4.3. Webhooks

Envio de notificações sobre eventos de pagamento.

Assinatura dos payloads utilizando HMAC-SHA256.

Verificação da assinatura por meio do cabeçalho X-Signature.

Simulação de receptor de webhooks.

Possibilidade de ativar ou desativar o receptor.

Simulação de respostas HTTP 200, 301 e 500.

Simulação de lentidão e timeout.

Até três tentativas de envio, com intervalos progressivos.

Registro das tentativas no banco de dados.

Possibilidade de reenviar manualmente um webhook.

4.4. Saldo e movimentações financeiras

Consulta do saldo disponível.

Consulta do saldo pendente de liberação.

Consulta do saldo total.

Registro de créditos e débitos em um ledger financeiro.

Cálculo de taxas sobre as cobranças.

Separação entre valores disponíveis e valores pendentes.

Histórico das movimentações financeiras.

4.5. Saques

Solicitação de saques.

Utilização de chave de idempotência.

Verificação do saldo disponível.

Reserva do valor solicitado.

Simulação de aprovação, recusa e timeout do provedor.

Registro das movimentações relacionadas ao saque.

Rota para tentativa de reconciliação do resultado do provedor.

4.6. Tela de suporte

A aplicação possui um módulo de suporte técnico que permite:

Consultar cobranças pelo identificador.

Consultar saques pelo identificador.

Visualizar informações e histórico das operações.

Consultar registros de webhooks.

Consultar lançamentos financeiros.

Executar a consulta de conciliação.

Identificar divergências entre o status interno e o status do provedor.

Tentar reconciliar operações de saque.

5. Banco de dados

O projeto utiliza SQLite para armazenamento local.

Entre as tabelas implementadas estão:

TabelaFinalidadechargesArmazenar cobranças.withdrawalsArmazenar solicitações de saque.idempotency_keysControlar requisições idempotentes.processed_provider_eventsRegistrar eventos processados do provedor.ledger_entriesRegistrar movimentações financeiras.webhook_attemptsArmazenar tentativas de envio de webhooks.timeline_eventsRegistrar o histórico de eventos das operações. 

O banco utiliza o modo WAL (Write-Ahead Logging), que auxilia no gerenciamento de operações de leitura e escrita.

6. Como executar o projeto

Pré-requisitos

Node.js instalado.

npm instalado.

Instalação

Na pasta raiz do projeto, execute:

npm install 

Inicialização

Inicie o servidor com:

npm run dev 

O servidor é executado na porta 3000, conforme a configuração utilizada durante o desenvolvimento.

Acesse pelo navegador:

http://localhost:3000 

Observação: o comando npm run dev foi utilizado durante o desenvolvimento. As versões das dependências e os scripts configurados devem ser consultados no package.json.

7. Testes realizados

7.1. Teste automatizado

Foi executada a suíte de testes disponível em tests/server.test.js.

Resultado obtido:

PASS tests/server.test.js Test Suites: 1 passed, 1 total Tests: 1 total 

O resultado confirma que a suíte executada foi aprovada.

7.2. Teste manual do frontend

Foi realizada uma validação manual da aplicação diretamente pelo navegador, verificando a abertura da interface e a comunicação entre frontend e backend.

Cenário testado: criação de cobrança Pix

Dados utilizados:

CampoValorValorR$ 100,00MétodoPixCompradorMariana TesteE-mailmariana.teste@exemplo.comCPF123.456.789-00 

Resultado obtido:

{ "id": "chg_860ec7f0", "amount_cents": 10000, "method": "pix", "status": "pending", "buyer": { "name": "Mariana Teste", "email": "mariana.teste@exemplo.com", "cpf": "123.456.789-00" }, "pix_code": "00020126360014BR.GOV.BCB.PIX0114chg_860ec7f05204000053039865802BR", "created_at": "2026-12-04T11:05:54.715Z" } 

Resultado: HTTP 201 — Created.

A resposta demonstrou que:

A cobrança foi criada com sucesso.

O valor de R$ 100,00 foi convertido corretamente para 10.000 centavos.

O método Pix foi registrado.

Um identificador único foi gerado.

Os dados fictícios do comprador foram armazenados.

Um código Pix fictício foi gerado.

O status inicial da cobrança foi registrado como pending.

O status pendente é esperado nesse momento, pois o teste validou a criação da cobrança, não a confirmação do pagamento.

8. Cenários de suporte do desafio

O arquivo CASOS.md disponibiliza quatro situações fictícias para reprodução e análise.

CasoCenárioSituaçãoAPix pago e não creditadoPrecisa ser reproduzido e documentado.BSaque falhou, mas foi estornado e posteriormente confirmadoDesejável; precisa ser reproduzido e documentado.CWebhook não chega devido a respostas HTTP 301Precisa ser reproduzido e documentado.DProdutor irritadoCaso exclusivamente textual; requer elaboração de resposta profissional. 

Para cada caso A, B e C, o desafio solicita a criação de um arquivo na pasta casos/, contendo:

Fatos conhecidos.

Hipóteses.

Informações que precisam ser confirmadas.

Resposta ao produtor.

Ticket de escalonamento para o time técnico.

Os arquivos esperados são:

casos/ ├── caso-a.md ├── caso-b.md └── caso-c.md 

9. Pontos de atenção e melhorias

Durante a análise do código, foram identificados pontos que precisam de correção ou validação:

Corrigir a consulta de saque, que utiliza nomes de tabela e colunas diferentes dos definidos no banco de dados.

Revisar o tratamento de timeout nos saques, garantindo que um resultado desconhecido não seja considerado automaticamente como pagamento concluído.

Validar formalmente as transições permitidas entre os estados das cobranças.

Avaliar a persistência do controle de eventos recebidos pelo receptor de webhooks.

Melhorar a atomicidade das operações de idempotência e das transações financeiras.

Validar os cenários de divergência e conciliação.

Verificar o comportamento de todos os cenários obrigatórios definidos no desafio.

Avaliar a liberação dos valores pendentes após o período de liquidação.

10. Próximas etapas

Para completar a validação do desafio técnico, ainda é necessário:

Corrigir os problemas identificados nas rotas de saque e conciliação.

Reproduzir e documentar os casos A e C.

Reproduzir e documentar o caso B, se possível.

Elaborar a resposta textual do caso D.

Conferir as respostas das 15 perguntas solicitadas em ESPECIFICACAO.md.

Criar ou finalizar o LEIAME.md, documentando as fontes consultadas e a utilização de inteligência artificial.

Realizar uma validação geral dos fluxos de cobrança, pagamento, webhook, saldo, saque e suporte.

11. Considerações finais

O projeto foi estruturado para simular os principais componentes de um gateway de pagamentos, utilizando tecnologias acessíveis e ferramentas gratuitas.

A implementação contempla uma API REST, banco de dados local, interface de operação, simulação de provedor, controle de idempotência, webhooks e mecanismos de acompanhamento financeiro.

Os testes realizados até o momento demonstram a execução da suíte automatizada disponível e a criação de uma cobrança Pix por meio da interface web.

O desenvolvimento também permite explorar conceitos importantes de backend, integração entre sistemas, persistência de dados, processamento de eventos, conciliação financeira e suporte técnico a operações de pagamento.
