Simulador Payment Gateway — AmploPay

Sobre o projeto
Este projeto consiste no desenvolvimento de um simulador local de um gateway de pagamentos, inspirado nos fluxos de processamento utilizados em plataformas financeiras.

O objetivo é reproduzir, em ambiente local e utilizando dados fictícios, operações comuns de um gateway, como criação de cobranças, processamento de pagamentos, simulação de provedores, envio de webhooks, controle de saldo, saques e conciliação financeira.

A aplicação foi desenvolvida como parte de um desafio técnico para a área de Suporte Técnico e Desenvolvimento da AmploPay.

Importante: o projeto é exclusivamente um simulador. Não realiza transações financeiras reais e não possui integração com instituições bancárias ou provedores de pagamento externos.

Backend (o gateway): a API que cria cobranças, fala com o provedor, avisa o produtor e controla saldo e saque.
Tecnologias (Backend): Node.js, Express, Better-SQLite3, Helmet, CORS, Crypto, UUID, Dotenv.

1. Cria cobranças
Código: POST /charges em src/server.js valida dados e valor em centavos, aplica idempotência por Idempotency-Key + hash do pedido e salva em charges (com pix_code no PIX).
O que ele faz: Recebe o pedido de compra, confere os dados, evita cobranças duplicadas por acidente e gera a cobrança (com código Pix quando escolhido).

2. Fala com o provedor
Código: Rotas /provider/charges/:id/pay-pix, /simulate e /force-divergence em src/server.js simulam aprovação, recusa, atraso, timeout ou erro 500, atualizando status e registrando em timeline_events.
O que ele faz: Simula o retorno do banco ou operadora — como aprovação, recusa, demora, falha temporária ou falta de resposta — e registra cada passo no histórico.

3. Avisa o produtor
Código: enviarWebhookComTentativas, /webhooks/resend e /mock-producer/webhook em src/server.js enviam eventos assinados com HMAC-SHA256 (X-Signature), fazem até 3 tentativas ([0, 800, 1600] ms) com timeout de 1500ms e salvam em webhook_attempts.
O que ele faz: Envia notificações automáticas quando o pagamento é aprovado, com assinatura de segurança e novas tentativas caso o sistema do produtor esteja fora do ar ou lento.

4. Controla saldo
Código: liquidarCobrancaPaga, obterSaldos e GET /balance em src/server.js descontam a taxa (3,99% + R$ 0,39) e gravam em ledger_entries com available_now = 1 (PIX) ou 0 (cartão).
O que ele faz: Calcula quanto entra, desconta a taxa do serviço e separa o que já pode ser sacado (como Pix) do que ainda está aguardando liberação (como cartão).

5. Controla saque
Código: POST /withdrawals, GET /withdrawals, GET /withdrawals/:id e /withdrawals/:id/reconcile-provider em src/server.js validam saldo disponível e Idempotency-Key, lançam reserva negativa no ledger, estornam em recusa e reconciliam estados desconhecidos.
O que ele faz: Confere se há saldo disponível, reserva o valor na hora do pedido, devolve ao saldo se o saque for recusado e permite concluir o processo quando houver indefinição.

Banco de dados
Tecnologias (Banco de dados): SQLite, Better-SQLite3 (modo WAL e foreign_keys).
Código: src/db.js cria as tabelas charges, withdrawals, ledger_entries, idempotency_keys, processed_provider_events, webhook_attempts e timeline_events, e exporta db e registrarEvento().
O que ele faz: Armazena localmente e com segurança transacional as cobranças, saques, lançamentos imutáveis do livro-razão, chaves de idempotência, eventos já processados, tentativas de webhook e a linha do tempo de auditoria.

Provedor falso: um módulo ou página que faz o papel do banco ou adquirente, com botões para pagar um Pix, aprovar ou recusar um cartão, atrasar, não responder (timeout) e dar erro 500.

Comprador → Checkout → GATEWAY → Provedor (falso)
                          │
                          ├→ avisa o Produtor (webhook assinado)
                          ├→ lança no saldo do Produtor (com taxa)
                          └→ Produtor pede saque → Provedor (falso)

Provedor Falso e Fluxo do Gateway
1. Pagar Pix e simular cartão (aprovar, recusar, atrasar, timeout e erro 500)
Código: Rotas POST /provider/charges/:id/pay-pix e POST /provider/charges/:id/simulate em src/server.js, com botões #btn-pay-pix e #btn-sim-* em public/index.html e public/script.js.
O que ele faz: Simula o banco ou adquirente aprovando o Pix na hora, aprovando ou recusando cartão, aguardando 900ms para aprovar, marcando timeout (unknown) ou retornando erro 500, registrando cada passo na linha do tempo.

2. Avisa o produtor (webhook assinado)
Código: enviarWebhookComTentativas, POST /mock-producer/webhook, GET/POST /mock-producer/config e POST /webhooks/resend em src/server.js, junto aos controles #wh-* em public/index.html e public/script.js.
O que ele faz: Envia notificações automáticas quando a cobrança é paga com assinatura HMAC-SHA256 (X-Signature), faz até 3 tentativas ([0, 800, 1600] ms) com timeout de 1500ms, permite simular receptor offline/301/500/lento/duplicado e permite reenviar manualmente.

3. Lança no saldo do produtor (com taxa)
Código: liquidarCobrancaPaga, calcularTaxaCentavos, obterSaldos e GET /balance em src/server.js, exibidos nos KPIs e extrato do ledger em public/index.html e public/script.js.
O que ele faz: Desconta automaticamente a tarifa (3,99% + R$ 0,39) na liquidação, registra o lançamento no extrato e separa o que entra como disponível na hora (Pix) do que fica aguardando liberação (cartão).

4. Produtor pede saque → Provedor (falso) e reconciliação
Código: POST /withdrawals e POST /withdrawals/:id/reconcile-provider em src/server.js, disparados pelo formulário #wdr-* e pelo botão #btn-sup-reconcile-wdr em public/index.html e public/script.js.
O que ele faz: Reserva o saldo no pedido de saque, estorna se recusado, mantém o estado indefinido (unknown / provider_status: 'unknown') quando ocorre timeout e permite concluir o saque depois na reconciliação com o provedor.

Frontend
Tecnologias (Frontend): HTML5, CSS3, JavaScript (fetch).

Checkout: onde o "comprador" vê a cobrança.
Painel do produtor: vendas, saldo, saque.
Tela de suporte: busca por ID e mostra a linha do tempo de uma cobrança ou saque (eventos, tentativas de webhook, lançamentos de saldo). É a tela mais importante para esta vaga.

1. Checkout
Código: #tab-checkout em public/index.html e criarCobranca(), reaisParaCentavos() e renderResumoComprador() em public/script.js convertem o valor em centavos, validam entradas, enviam POST /charges com Idempotency-Key e exibem resumo da cobrança, status e pix_code.
O que ele faz: Mostra onde o comprador vê a cobrança gerada (valor, método, status e código Pix quando houver), permitindo gerar pagamento e testar repetição da mesma chave sem duplicar.

2. Painel do produtor
Código: #tab-produtor em public/index.html e atualizarTudo() + handler de #btn-request-withdrawal em public/script.js consultam /balance, /charges e /withdrawals, atualizando KPIs de saldo, tabelas de vendas, saques e extrato do ledger, além de solicitar saques em POST /withdrawals.
O que ele faz: Exibe as vendas, os saldos (disponível, a liberar e total), o extrato de lançamentos e os saques, permitindo pedir saque e simular o retorno.

3. Tela de suporte
Código: #tab-suporte em public/index.html e renderDetalhesSuporte() + handlers de #btn-sup-search, #btn-sup-reconcile e #btn-sup-reconcile-wdr em public/script.js buscam cobrança ou saque por ID (GET /charges/:id ou GET /withdrawals/:id), renderizam tabelas de linha do tempo, tentativas de webhook e ledger, rodam /reconciliation e reconciliam saques via /withdrawals/:id/reconcile-provider recarregando os detalhes.
O que ele faz: Permite buscar uma cobrança ou saque pelo ID e acompanhar o histórico completo (eventos, webhooks e lançamentos de saldo), identificar divergências entre gateway e provedor e reconciliar saques.

Frontend:
Checkout: onde o "comprador" vê a cobrança.
Painel do produtor: vendas, saldo, saque.
Tela de suporte: busca por ID e mostra a linha do tempo de uma cobrança ou saque (eventos, tentativas de webhook, lançamentos de saldo). É a tela mais importante para esta vaga.

Tecnologias
HTML5, CSS3, JavaScript (fetch).

1. Checkout
Código: #tab-checkout em public/index.html e criarCobranca(), reaisParaCentavos() e renderResumoComprador() em public/script.js convertem o valor em centavos, validam entradas, enviam POST /charges com Idempotency-Key e exibem resumo da cobrança, status e pix_code.
O que ele faz: Mostra onde o comprador vê a cobrança gerada (valor, método, status e código Pix quando houver), permitindo gerar pagamento e testar repetição da mesma chave sem duplicar.

2. Painel do produtor
Código: #tab-produtor em public/index.html e atualizarTudo() + handler de #btn-request-withdrawal em public/script.js consultam /balance, /charges e /withdrawals, atualizando KPIs de saldo, tabelas de vendas, saques e extrato do ledger, além de solicitar saques em POST /withdrawals.
O que ele faz: Exibe as vendas, os saldos (disponível, a liberar e total), o extrato de lançamentos e os saques, permitindo pedir saque e simular o retorno.

3. Tela de suporte
Código: #tab-suporte em public/index.html e renderDetalhesSuporte() + handlers de #btn-sup-search, #btn-sup-reconcile e #btn-sup-reconcile-wdr em public/script.js buscam cobrança ou saque por ID (GET /charges/:id ou GET /withdrawals/:id), renderizam tabelas de linha do tempo, tentativas de webhook e ledger, rodam /reconciliation e reconciliam saques via /withdrawals/:id/reconcile-provider recarregando os detalhes.
O que ele faz: Permite buscar uma cobrança ou saque pelo ID e acompanhar o histórico completo (eventos, webhooks e lançamentos de saldo), identificar divergências entre gateway e provedor e reconciliar saques.

Estrutura do projeto
amplopay/
|-- public/
|   |-- index.html
|   |-- script.js
|   `-- styles.css
|-- src/
|   |-- db.js
|   `-- server.js
|-- tests/
|-- .gitignore
|-- ESPECIFICACAO.md
|-- GUIA-DA-LIA.md
|-- README.md
|-- gateway.db
|-- gateway.db-shm
`-- gateway.db-wal

Etapa 1: Cobrança
No mundo real: o produtor pede uma cobrança. O gateway devolve um ID, o status "pendente" e a forma de pagar (por exemplo, um código Pix). Como simular: POST /charges (valor em centavos, método, comprador fictício) e GET /charges/{id}. Aceite o cabeçalho Idempotency-Key.

Código: POST /charges, GET /charges, GET /charges/:id, gerarHash e o tratamento de idempotência (idempotency_keys e SQLITE_CONSTRAINT) em src/server.js, junto ao formulário #tab-checkout em public/index.html e criarCobranca() em public/script.js.
O que ele faz: Recebe o pedido de cobrança com valor em centavos, método (pix ou card) e dados fictícios do comprador, valida os campos, gera um ID (chg_...) e o pix_code quando é PIX, aplica idempotência por Idempotency-Key + hash do pedido (com proteção contra conflito de concorrência e retorno 409 se os dados mudarem), registra o evento charge_created na timeline e permite consultar os detalhes pelo ID.

Pergunta: Quais informações mínimas uma cobrança precisa ter, e por que guardar o valor como inteiro em centavos?
Resposta: Uma cobrança precisa ter ao menos: identificador único (id), valor (amount_cents), método (pix ou card), status do gateway (status) e do provedor (provider_status), instrução/forma de pagamento (como pix_code no PIX), dados básicos do comprador fictício (nome, e-mail, CPF) e timestamps (created_at, updated_at), além da Idempotency-Key quando usada. Guardar o valor como inteiro em centavos evita erros de ponto flutuante (float / decimais) em somas, subtrações, reservas e cálculos de taxa (3,99% + R$ 0,39), garantindo precisão exata.

Pergunta: Quais estados a cobrança pode ter? Quais transições são permitidas e quais nunca podem acontecer?
Resposta: Os estados no simulador são pending (aguardando), paid (liquidada como paga), failed (recusada/falhou) e unknown (indefinida por timeout). São permitidas transições de pending para paid, failed ou unknown, e de unknown para paid ou failed após confirmação/reconciliação. Nunca podem acontecer transições regressivas após paga (paid -> failed ou paid -> unknown) nem dupla liquidação de uma cobrança já paid ou com o mesmo event_id já processado.

Pergunta: O que acontece se o produtor enviar o mesmo pedido de cobrança duas vezes (clicou 2x, ou deu timeout e tentou de novo)?
Resposta: Se enviar com a mesma Idempotency-Key e os mesmos dados (request_hash igual), o gateway não cria outra cobrança nem duplica eventos ou saldo, devolvendo a resposta original salva (mesmo status HTTP e mesmo id). Se usar a mesma Idempotency-Key com dados diferentes (request_hash diferente), o gateway recusa com 409 Conflict. Se enviar sem Idempotency-Key, cada requisição válida é tratada como um pedido novo e gera um novo ID de cobrança.

Etapa 2: Pagamento e provedor
No mundo real: o Pix é confirmado depois, por aviso do banco. O cartão responde na hora. O provedor pode demorar, recusar ou nem responder. Como simular: o Provedor falso expõe "pagar Pix", "aprovar/recusar cartão", "atrasar" e "timeout". O gateway recebe o resultado e atualiza a cobrança.

Código: liquidarCobrancaPaga, alterarEstadoCobranca, POST /provider/charges/:id/pay-pix, POST /provider/charges/:id/simulate, a verificação em processed_provider_events e a criação síncrona com provider_sim em POST /charges em src/server.js, junto aos botões #btn-pay-pix e #btn-sim-* em public/index.html e public/script.js.
O que ele faz: Simula o retorno do banco/adquirente para pagar Pix depois, aprovar ou recusar cartão, atrasar (900ms), simular timeout (unknown) ou erro 500, atualiza o estado da cobrança e os lançamentos no ledger dentro de transação, registra eventos na timeline e impede liquidação dupla por event_id repetido ou status já paid.

Pergunta: Qual é a diferença entre Pix e cartão no seu fluxo (quem avisa quem, e quando)?
Resposta: No Pix, a cobrança nasce pending com pix_code na criação e é confirmada depois, quando o Provedor (falso) avisa o Gateway (POST /provider/charges/:id/pay-pix), liberando o saldo na hora (available_now = 1). No cartão, o retorno pode ocorrer já na criação (provider_sim em POST /charges) ou ser simulado depois pelo Provedor (POST /provider/charges/:id/simulate), e quando aprovado entra como pendente de liberação (available_now = 0).

Pergunta: Se o provedor não responder dentro do seu limite de tempo, qual é o estado da cobrança e por que não marcá-la como "falhou"?
Resposta: O estado da cobrança fica como unknown (e não failed). Timeout indica falta de resposta ou demora além do limite, não recusa confirmada — o provedor pode ter processado o pagamento do outro lado sem devolver a resposta a tempo. Marcar como failed precipitadamente criaria divergência e risco de não creditar ou tratar como falha um pagamento aprovado.

Pergunta: Como você evita processar duas vezes o mesmo aviso do provedor?
Resposta: Em liquidarCobrancaPaga, o código consulta processed_provider_events pelo eventId para ignorar avisos duplicados (duplicate_provider_event_ignored), verifica se charge.status === 'paid' para não liquidar novamente (ignored_transition_already_paid) e executa a atualização da cobrança, o registro do evento processado e os lançamentos no ledger dentro de uma transação (db.transaction).

Etapa 3: Aviso ao produtor (webhook)
No mundo real: o gateway faz um POST no endereço do produtor, assinado. Se o produtor estiver fora do ar, o gateway tenta de novo. Como simular: um receptor local do "produtor" (um servidor pequeno) que você liga e desliga. Assinatura com HMAC (segredo e X-Signature). Até 3 tentativas com espera crescente. Log das tentativas e botão "reenviar".

Código: enviarWebhookComTentativas, POST /mock-producer/webhook, GET/POST /mock-producer/config e POST /webhooks/resend em src/server.js, junto aos controles #wh-*, #btn-resend-wh e tabela #sup-webhooks-tbody em public/index.html e public/script.js.
O que ele faz: Dispara notificações JSON assinadas com HMAC-SHA256 (X-Signature e X-Event-Id) quando uma cobrança é paga, executa até 3 tentativas com intervalos de [0, 800, 1600] ms e timeout de 1500ms, simula falhas do receptor (offline, 301, 500, slow de 2500ms), deduplica event_id já recebidos no receptor simulado, grava o log de cada tentativa em webhook_attempts e permite reenviar manualmente.

Pergunta: Quais informações vão no evento, e como o produtor sabe que ele veio do gateway e não de um impostor?
Resposta: O evento envia event_id, event_type (como payment.approved), charge_id, status, amount_cents, method e timestamp no corpo, além de X-Signature e X-Event-Id nos cabeçalhos. O produtor sabe que veio do gateway porque o gateway calcula um HMAC-SHA256 com o segredo compartilhado (SEGREDO_WEBHOOK) sobre o payload e envia em X-Signature; o receptor recalcula o HMAC com o mesmo segredo e rejeita (401) se a assinatura faltar ou não bater.

Pergunta: Quantas vezes tentar de novo, com que intervalo, e o que fazer quando as tentativas acabam?
Resposta: O gateway faz até 3 tentativas (attempt 1, 2 e 3) com intervalos crescentes de [0, 800, 1600] ms antes de cada envio e timeout de 1500ms por tentativa. Quando as tentativas acabam sem resposta 2xx, a última tentativa é registrada com outcome: 'exhausted' em webhook_attempts e falha na timeline, encerrando o ciclo automático para o operador investigar o log e acionar o reenvio manual (POST /webhooks/resend) quando necessário.

Pergunta: Como o produtor evita processar o mesmo evento duas vezes? E o que muda se ele responder 301, 500 ou muito devagar?
Resposta: O receptor mantém o registro de event_id já processados (eventosProcessados) e, se receber um event_id repetido, responde 200 OK com { ok: true, deduplicated: true } sem reaplicar o efeito do evento. Se responder 301, o fetch usa redirect: 'manual' e trata como não entregue (redirect_301_retry / redirect_301); se responder 500, trata como falha e agenda nova tentativa até exhausted; se responder muito devagar (2500ms no modo slow), estoura o timeout de 1500ms do cliente, aborta a tentativa e agenda retry.

Etapa 4: Saldo, taxas e conciliação
No mundo real: uma venda aprovada vira saldo do produtor (possivelmente "a liberar" por alguns dias), menos a taxa. Gateway e provedor precisam concordar. Como simular: uma tabela de lançamentos (crédito e débito, nunca apagados). Saldo = soma dos lançamentos. Taxa de percentual + valor fixo. Saldo disponível x a liberar. Um relatório que compara gateway e provedor.

Código: liquidarCobrancaPaga, calcularTaxaCentavos, obterSaldos, GET /balance, GET /reconciliation e POST /provider/charges/:id/force-divergence em src/server.js, junto aos KPIs de saldo, extrato do ledger e relatório de conciliação em public/index.html e public/script.js.
O que ele faz: Registra lançamentos imutáveis em ledger_entries (créditos, taxas negativas e movimentações de saque) sem apagar histórico, calcula o saldo somando os lançamentos e separando disponível (available_now = 1) de pendente/a liberar (available_now = 0), desconta a taxa de 3,99% + R$ 0,39 na liquidação e compara status do gateway com provider_status para listar divergências.

Pergunta: Por que guardar lançamentos em vez de só atualizar um número de saldo?
Resposta: Guardar lançamentos imutáveis garante auditoria, rastreabilidade e precisão contábil: cada entrada explica a origem do valor (charge_id ou withdrawal_id, tipo e data/hora) e permite reconstruir ou verificar o saldo a qualquer momento, em vez de sobrescrever um único número e perder o histórico do que aconteceu.

Pergunta: Dê um exemplo numérico de taxa e valor líquido de uma venda, e diga quando esse dinheiro fica disponível.
Resposta: Em uma venda de 10000 centavos (R$ 100,00) com a taxa de 3,99% + R$ 0,39, o percentual dá 399 centavos (R$ 3,99) mais 39 centavos (R$ 0,39) fixos, totalizando 438 centavos (R$ 4,38) de taxa e 9562 centavos (R$ 95,62) líquidos. No Pix, o lançamento entra com available_now = 1 (disponível na hora); no cartão, entra com available_now = 0 (pendente de liberação).

Pergunta: Como descobrir que gateway e provedor discordam (por exemplo, "pago no provedor, pendente aqui")?
Resposta: Comparando o estado gravado no gateway (status) com o estado registrado para o provedor (provider_status) em cada cobrança (como faz GET /reconciliation): quando status !== provider_status — por exemplo, pending no gateway e paid no provedor — o sistema identifica a divergência para investigação e reconciliação.

Etapa 5: Saque
No mundo real: o produtor pede um saque. O gateway reserva o saldo e chama o provedor. O resultado pode ser sucesso, recusa ou desconhecido (nenhuma resposta). Como simular: POST /withdrawals com Idempotency-Key. Reserva do saldo como lançamento pendente. O Provedor falso responde "ok", "recusa" ou "timeout". Consulta posterior ao provedor pela chave de idempotência.

Código: Endpoints e funções de saque (POST /withdrawals, reserva em ledger_entries, simulação de ok / recusa / timeout, resolução/consulta por chave de idempotência e controles de saque na UI, conforme estruturado no fluxo de src/server.js).
O que ele faz: Recebe pedidos de saque com Idempotency-Key, valida saldo disponível, registra reserva pendente no ledger para evitar duplo gasto, simula respostas do provedor (ok, recusa ou timeout) e permite consultar/resolver o desfecho real pela chave de idempotência.

Pergunta: O que acontece com o saldo do produtor desde o pedido até a conclusão, em cada desfecho (sucesso, recusa, desconhecido)?
Resposta: No pedido, o valor é reservado no ledger e sai do saldo disponível. Se der sucesso, a reserva se mantém efetivada e o dinheiro sai definitivamente do saldo. Se der recusa, a reserva é estornada e o valor volta ao saldo disponível. Se ficar desconhecido, a reserva continua retida até a confirmação real do provedor para evitar duplo gasto.

Pergunta: Quando o provedor não responde, qual é o estado do saque e por que não devolver o saldo na hora?
Resposta: O estado fica como unknown (indefinido/pendente de confirmação). Não se devolve o saldo na hora porque timeout não garante falha — o provedor pode ter pago a transferência sem responder a tempo, e devolver o saldo permitiria um segundo saque e pagamento duplicado.

Pergunta: Como evitar pagar duas vezes o mesmo saque, e como o suporte descobre o desfecho real?
Resposta: Evita-se pagamento duplicado usando Idempotency-Key no gateway e no provedor, verificando saldo e criando a reserva dentro de uma transação atômica e bloqueando transições inválidas após conclusão. O suporte descobre o desfecho real consultando o provedor pela chave de idempotência e cruzando com o ledger/logs para confirmar o saque ou estornar a reserva.

Etapa Bônus: Estorno e Disputa (Chargeback)

Elegibilidade e estados:
- Estorno (refund): Aplica-se a cobranças pagas (paid) (total ou parcial) e exige checagem de disponibilidade financeira/saldo conforme a regra do gateway.
- Chargeback (chargeback): Representa contestação do pagamento já pago (paid) no provedor/bandeira, passando pelo ciclo de disputa (aberto, ganho ou perdido).

Contabilidade no ledger:
- Nunca apaga lançamentos anteriores; grava novos lançamentos em centavos inteiros dentro de transação atômica (db.transaction).
- Define regras claras para saldo disponível vs. a liberar (incluindo bloqueio por falta de saldo ou retenção/disputa) e para devolução da taxa do gateway (3,99% + R$ 0,39) ou taxas de disputa.

Resiliência e conciliação:
- Garante idempotência (Idempotency-Key) em solicitações de estorno e deduplicação (event_id e estado) em avisos do provedor.
- Expõe divergências entre gateway e provedor (ex.: paid no gateway vs. refunded ou chargebacked no provedor) na conciliação e registra tudo na timeline.

Simulação:
- Provedor falso simula estorno (total/parcial) e disputa/chargeback (abrir, ganhar, perder, com atraso/falha/timeout), atualizando cobrança, ledger, saldo, timeline e relatório de conciliação.

Testes realizados

Teste automatizado
Foi executada a suíte de testes disponível em tests/server.test.js.

Resultado obtido:
PASS tests/server.test.js Test Suites: 1 passed, 1 total Tests: 1 total

O resultado confirma que a suíte executada foi aprovada.

Teste manual do frontend
Foi realizada uma validação manual da aplicação diretamente pelo navegador, verificando a abertura da interface e a comunicação entre frontend e backend.

Cenário testado: criação de cobrança Pix

Dados utilizados:
- Valor: R$ 100,00
- Método: Pix
- Comprador: Mariana Teste
- E-mail: mariana.teste@exemplo.com
- CPF: 123.456.789-00

Resultado obtido:
{ "id": "chg_860ec7f0", "amount_cents": 10000, "method": "pix", "status": "pending", "buyer": { "name": "Mariana Teste", "email": "mariana.teste@exemplo.com", "cpf": "123.456.789-00" }, "pix_code": "00020126360014BR.GOV.BCB.PIX0114chg_860ec7f05204000053039865802BR", "created_at": "2026-12-04T11:05:54.715Z" }

Resultado: HTTP 201 — Created.

A resposta demonstrou que:
- A cobrança foi criada com sucesso.
- O valor de R$ 100,00 foi convertido corretamente para 10.000 centavos.
- O método Pix foi registrado.
- Um identificador único foi gerado.
- Os dados fictícios do comprador foram armazenados.
- Um código Pix fictício foi gerado.
- O status inicial da cobrança foi registrado como pending.
- O status pendente é esperado nesse momento, pois o teste validou a criação da cobrança, não a confirmação do pagamento.

Considerações finais
O simulador reúne em um único ambiente local os fluxos essenciais de um gateway de pagamentos — cobranças com idempotência, simulação de provedor, webhooks assinados com retentativas, livro-razão com cálculo de taxas e separação de saldo, saques com reconciliação e base para estornos e chargebacks.

A arquitetura facilita tanto o entendimento ponta a ponta do ciclo financeiro quanto a investigação de falhas, timeouts, duplicidades e divergências entre gateway e provedor, reforçando boas práticas de consistência, rastreabilidade e suporte técnico.
