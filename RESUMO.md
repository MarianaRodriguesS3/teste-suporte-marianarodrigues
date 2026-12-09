Simulador Payment Gateway — AmploPay

Sobre o projeto

Simulador local de gateway de pagamentos criado para um desafio técnico, que reproduz cobranças, webhooks, saldos e saques com dados fictícios.

Backend

API em Node.js e Express que cria cobranças idempotentes, simula respostas de provedores, envia webhooks assinados com retentativas e gerencia saldos, taxas e saques.

 Banco de dados

Banco local em SQLite (Better-SQLite3) que garante a persistência transacional de cobranças, saques, livro-razão, webhooks e auditoria, integrado a um provedor simulado que testa todo o ciclo de pagamento.

Provedor Falso e Fluxo do Gateway

O gateway simula cenários de Pix e cartão no provedor falso, notifica o produtor via webhooks assinados com retentativas, liquida saldos com taxas e reconcilia saques com timeout.

Frontend

Interface web em HTML5, CSS3 e JavaScript dividida em Checkout (cobranças idempotentes), Painel do Produtor (vendas, saldos e saques), Provedor Falso (simulação de retornos) e Suporte (auditoria e reconciliação).

Considerações finais

O simulador consolida todo o ciclo de um gateway de pagamentos em ambiente local, facilitando a compreensão ponta a ponta, a rastreabilidade e a investigação de falhas e divergências financeiras.

Especificação do Simulador de Gateway

Etapa 1: Cobrança

Cria e consulta cobranças (POST /charges e GET /charges/{id}) com idempotência por Idempotency-Key e hash, validação de payload, geração de código Pix e registro na linha do tempo.

Pergunta: Quais informações mínimas uma cobrança precisa ter, e por que guardar o valor como inteiro em centavos?

Uma cobrança exige ID, valor em centavos, método, status do gateway e provedor, instrução de pagamento, dados do comprador e timestamps — usando inteiros em centavos para evitar erros de arredondamento e garantir precisão nos cálculos de taxas.

Pergunta: Quais estados a cobrança pode ter? Quais transições são permitidas e quais nunca podem acontecer?

Os estados são pending, paid, failed e unknown, permitindo evolução de pending ou unknown para paid/failed, mas bloqueando qualquer regressão após o pagamento ou dupla liquidação.

Pergunta: O que acontece se o produtor enviar o mesmo pedido de cobrança duas vezes (clicou 2x, ou deu timeout e tentou de novo)?

Mesma Idempotency-Key e mesmo payload retornam a resposta original sem duplicar cobrança ou saldo, payload diferente retorna 409 Conflict, e sem chave cada requisição gera uma nova cobrança.

Etapa 2: Pagamento e provedor

O provedor falso simula confirmação de Pix, aprovação/recusa de cartão, atrasos, timeouts (unknown) e erro 500, atualizando a cobrança e o ledger em transação única sem permitir dupla liquidação.

Pergunta: Qual é a diferença entre Pix e cartão no seu fluxo (quem avisa quem, e quando)?

O Pix é confirmado depois via provedor simulado liberando saldo na hora, enquanto o cartão pode responder na criação ou depois e entra pendente de liberação quando aprovado.

Pergunta: Se o provedor não responder dentro do seu limite de tempo, qual é o estado da cobrança e por que não marcá-la como "falhou"?

Em caso de timeout, a cobrança fica como unknown (não failed), pois a falta de resposta não é recusa e pode esconder um pagamento aprovado que exigiria reconciliação.

Pergunta: Como você evita processar duas vezes o mesmo aviso do provedor?

Em liquidarCobrancaPaga, o código ignora eventId duplicado ou cobrança já paid e executa a atualização, o registro do evento e os lançamentos no ledger dentro de uma transação (db.transaction).

Etapa 3: Aviso ao produtor (webhook)

Envia webhooks JSON assinados com HMAC-SHA256 (X-Signature e X-Event-Id) ao pagar uma cobrança, com até 3 tentativas ([0, 800, 1600] ms, timeout de 1500 ms), simulação de falhas e deduplicação no receptor, log em webhook_attempts e reenvio manual.

Pergunta: Quais informações vão no evento, e como o produtor sabe que ele veio do gateway e não de um impostor?

O evento envia event_id, event_type, charge_id, status, amount_cents, method e timestamp no corpo, com assinatura HMAC-SHA256 em X-Signature e X-Event-Id validada pelo segredo compartilhado (rejeitando com 401 se ausente ou inválida).

Pergunta: Quantas vezes tentar de novo, com que intervalo, e o que fazer quando as tentativas acabam?

Até 3 tentativas ([0, 800, 1600] ms, timeout de 1500 ms cada); sem resposta 2xx, registra outcome: 'exhausted' em webhook_attempts, marca falha na timeline e libera o reenvio manual via POST /webhooks/resend.

Pergunta: Como o produtor evita processar o mesmo evento duas vezes? E o que muda se ele responder 301, 500 ou muito devagar?

O receptor deduplica event_id repetidos retornando 200 OK ({ ok: true, deduplicated: true }); 301 (com redirect: 'manual') e 500 disparam nova tentativa até exhausted, e lentidão de 2500 ms estoura o timeout de 1500 ms, aborta e agenda retry.

Etapa 4: Saldo, taxas e conciliação

Lançamentos imutáveis em ledger_entries somam para formar o saldo separado em disponível e a liberar, aplicando taxa de 3,99% + R$ 0,39 e comparando status com provider_status para detectar divergências.

Pergunta: Por que guardar lançamentos em vez de só atualizar um número de saldo?

Lançamentos imutáveis em ledger_entries mantêm o histórico completo para auditoria, rastreabilidade e reconstrução do saldo a qualquer momento, vinculando cada movimentação à sua origem (charge_id ou withdrawal_id) e data/hora em vez de sobrescrever um único valor.

Pergunta: Dê um exemplo numérico de taxa e valor líquido de uma venda, e diga quando esse dinheiro fica disponível.

Numa venda de R$ 100,00 (10.000 centavos), desconta-se R$ 4,38 (438 centavos) de taxa e credita-se R$ 95,62 (9.562 centavos) no ledger como disponível na hora no Pix (available_now = 1) ou pendente de liberação no cartão (available_now = 0).

Pergunta: Como descobrir que gateway e provedor discordam (por exemplo, "pago no provedor, pendente aqui")?

GET /reconciliation compara status e provider_status em cada cobrança e sinaliza divergências sempre que diferem (ex.: pending ou unknown no gateway vs. paid no provedor) para investigação e reconciliação.

Etapa 5: Saque

POST /withdrawals com Idempotency-Key valida o saldo disponível, registra reserva pendente no ledger para evitar duplo gasto, simula ok, recusa ou timeout no provedor e permite resolver o desfecho pela chave de idempotência.

Pergunta: O que acontece com o saldo do produtor desde o pedido até a conclusão, em cada desfecho (sucesso, recusa, desconhecido)?

O saque reserva o saldo e mantém a saída em sucesso, estorna em recusa ou retém a reserva no estado desconhecido até confirmação para evitar duplo gasto.

Pergunta: Quando o provedor não responde, qual é o estado do saque e por que não devolver o saldo na hora?

O saque fica em unknown e mantém o saldo retido porque timeout não é falha confirmada, evitando duplo saque caso o provedor tenha pago.

Pergunta: Como evitar pagar duas vezes o mesmo saque, e como o suporte descobre o desfecho real?

O saque evita duplicidade com Idempotency-Key, transação atômica na reserva e bloqueio de transições inválidas, sendo resolvido pelo suporte via consulta ao provedor pela chave e cruzamento com ledger e logs.

Etapa Bônus: Estorno e Disputa (Chargeback)

Estornos e chargebacks partem de cobranças paid e usam lançamentos imutáveis em centavos (db.transaction), regras de saldo/retenção e taxas, idempotência/deduplicação, conciliação de divergências e registro na timeline.
