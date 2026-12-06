# Especificação do Simulador de Gateway

## Etapa 1: Cobrança

No mundo real: o produtor pede uma cobrança. O gateway devolve um ID, o status "pendente" e a forma de pagar (por exemplo, um código Pix). Como simular: `POST /charges` (valor em centavos, método, comprador fictício) e `GET /charges/{id}`. Aceite o cabeçalho `Idempotency-Key`.

O simulador recebe o pedido de cobrança com valor em centavos, método (`pix` ou `card`) e dados fictícios do comprador, valida os campos, gera um ID (`chg_...`) e o `pix_code` quando é PIX, aplica idempotência por `Idempotency-Key` + hash do pedido (com proteção contra conflito de concorrência e retorno `409` se os dados mudarem), registra o evento `charge_created` na timeline e permite consultar os detalhes pelo ID.

**Pergunta:** Quais informações mínimas uma cobrança precisa ter, e por que guardar o valor como inteiro em centavos?

**Resposta:** Uma cobrança precisa ter ao menos: identificador único (`id`), valor (`amount_cents`), método (`pix` ou `card`), status do gateway (`status`) e do provedor (`provider_status`), instrução/forma de pagamento (como `pix_code` no PIX), dados básicos do comprador fictício (nome, e-mail, CPF) e timestamps (`created_at`, `updated_at`), além da `Idempotency-Key` quando usada. Guardar o valor como inteiro em centavos evita erros de ponto flutuante (float / decimais) em somas, subtrações, reservas e cálculos de taxa (3,99% + R$ 0,39), garantindo precisão exata.

**Pergunta:** Quais estados a cobrança pode ter? Quais transições são permitidas e quais nunca podem acontecer?

**Resposta:** Os estados no simulador são `pending` (aguardando), `paid` (liquidada como paga), `failed` (recusada/falhou) e `unknown` (indefinida por timeout). São permitidas transições de `pending` para `paid`, `failed` ou `unknown`, e de `unknown` para `paid` ou `failed` após confirmação/reconciliação. Nunca podem acontecer transições regressivas após paga (`paid -> failed` ou `paid -> unknown`) nem dupla liquidação de uma cobrança já `paid` ou com o mesmo `event_id` já processado.

**Pergunta:** O que acontece se o produtor enviar o mesmo pedido de cobrança duas vezes (clicou 2x, ou deu timeout e tentou de novo)?

**Resposta:** Se enviar com a mesma `Idempotency-Key` e os mesmos dados (`request_hash` igual), o gateway não cria outra cobrança nem duplica eventos ou saldo, devolvendo a resposta original salva (mesmo status HTTP e mesmo ID). Se usar a mesma `Idempotency-Key` com dados diferentes (`request_hash` diferente), o gateway recusa com `409 Conflict`. Se enviar sem `Idempotency-Key`, cada requisição válida é tratada como um pedido novo e gera um novo ID de cobrança.

---

## Etapa 2: Pagamento e provedor

No mundo real: o Pix é confirmado depois, por aviso do banco. O cartão responde na hora. O provedor pode demorar, recusar ou nem responder. Como simular: o Provedor falso expõe "pagar Pix", "aprovar/recusar cartão", "atrasar" e "timeout". O gateway recebe o resultado e atualiza a cobrança.

O sistema simula o retorno do banco/adquirente para pagar Pix depois, aprovar ou recusar cartão, atrasar (900ms), simular timeout (`unknown`) ou erro 500, atualiza o estado da cobrança e os lançamentos no ledger dentro de transação, registra eventos na timeline e impede liquidação dupla por `event_id` repetido ou status já `paid`.

**Pergunta:** Qual é a diferença entre Pix e cartão no seu fluxo (quem avisa quem, e quando)?

**Resposta:** No Pix, a cobrança nasce `pending` com `pix_code` na criação e é confirmada depois, quando o Provedor (falso) avisa o Gateway (`POST /provider/charges/:id/pay-pix`), liberando o saldo na hora (`available_now = 1`). No cartão, o retorno pode ocorrer já na criação (`provider_sim` em `POST /charges`) ou ser simulado depois pelo Provedor (`POST /provider/charges/:id/simulate`), e quando aprovado entra como pendente de liberação (`available_now = 0`).

**Pergunta:** Se o provedor não responder dentro do seu limite de tempo, qual é o estado da cobrança e por que não marcá-la como "falhou"?

**Resposta:** O estado da cobrança fica como `unknown` (e não `failed`). Timeout indica falta de resposta ou demora além do limite, não recusa confirmada — o provedor pode ter processado o pagamento do outro lado sem devolver a resposta a tempo. Marcar como `failed` precipitadamente criaria divergência e risco de não creditar ou tratar como falha um pagamento aprovado.

**Pergunta:** Como você evita processar duas vezes o mesmo aviso do provedor?

**Resposta:** Em `liquidarCobrancaPaga`, o código consulta `processed_provider_events` pelo `eventId` para ignorar avisos duplicados (`duplicate_provider_event_ignored`), verifica se `charge.status === 'paid'` para não liquidar novamente (`ignored_transition_already_paid`) e executa a atualização da cobrança, o registro do evento processado e os lançamentos no ledger dentro de uma transação (`db.transaction`).

---

## Etapa 3: Aviso ao produtor (webhook)

No mundo real: o gateway faz um POST no endereço do produtor, assinado. Se o produtor estiver fora do ar, o gateway tenta de novo. Como simular: um receptor local do "produtor" (um servidor pequeno) que você liga e desliga. Assinatura com HMAC (segredo e `X-Signature`). Até 3 tentativas com espera crescente. Log das tentativas e botão "reenviar".

O sistema dispara notificações JSON assinadas com HMAC-SHA256 (`X-Signature` e `X-Event-Id`) quando uma cobrança é paga, executa até 3 tentativas com intervalos de `[0, 800, 1600]` ms e timeout de 1500ms, simula falhas do receptor (`offline`, `301`, `500`, `slow` de 2500ms), deduplica `event_id` já recebidos no receptor simulado, grava o log de cada tentativa em `webhook_attempts` e permite reenviar manualmente.

**Pergunta:** Quais informações vão no evento, e como o produtor sabe que ele veio do gateway e não de um impostor?

**Resposta:** O evento envia `event_id`, `event_type` (como `payment.approved`), `charge_id`, `status`, `amount_cents`, `method` e `timestamp` no corpo, além de `X-Signature` e `X-Event-Id` nos cabeçalhos. O produtor sabe que veio do gateway porque o gateway calcula um HMAC-SHA256 com o segredo compartilhado (`SEGREDO_WEBHOOK`) sobre o payload e envia em `X-Signature`; o receptor recalcula o HMAC com o mesmo segredo e rejeita (`401`) se a assinatura faltar ou não bater.

**Pergunta:** Quantas vezes tentar de novo, com que intervalo, e o que fazer quando as tentativas acabam?

**Resposta:** O gateway faz até 3 tentativas (`attempt` 1, 2 e 3) com intervalos crescentes de `[0, 800, 1600]` ms antes de cada envio e timeout de 1500ms por tentativa. Quando as tentativas acabam sem resposta 2xx, a última tentativa é registrada com `outcome: 'exhausted'` em `webhook_attempts` e falha na timeline, encerrando o ciclo automático para o operador investigar o log e acionar o reenvio manual (`POST /webhooks/resend`) quando necessário.

**Pergunta:** Como o produtor evita processar o mesmo evento duas vezes? E o que muda se ele responder 301, 500 ou muito devagar?

**Resposta:** O receptor mantém o registro de `event_id` já processados (`eventosProcessados`) e, se receber um `event_id` repetido, responde `200 OK` com `{ ok: true, deduplicated: true }` sem reaplicar o efeito do evento. Se responder `301`, o `fetch` usa `redirect: 'manual'` e trata como não entregue (`redirect_301_retry` / `redirect_301`); se responder `500`, trata como falha e agenda nova tentativa até `exhausted`; se responder muito devagar (2500ms no modo `slow`), estoura o timeout de 1500ms do cliente, aborta a tentativa e agenda retry.

---

## Etapa 4: Saldo, taxas e conciliação

No mundo real: uma venda aprovada vira saldo do produtor (possivelmente "a liberar" por alguns dias), menos a taxa. Gateway e provedor precisam concordar. Como simular: uma tabela de lançamentos (crédito e débito, nunca apagados). Saldo = soma dos lançamentos. Taxa de percentual + valor fixo. Saldo disponível x a liberar. Um relatório que compara gateway e provedor.

O gateway registra os lançamentos imutáveis em `ledger_entries` (créditos, taxas negativas e movimentações de saque) sem apagar histórico, calcula o saldo somando os lançamentos e separando disponível (`available_now = 1`) de pendente/a liberar (`available_now = 0`), desconta a taxa de 3,99% + R$ 0,39 na liquidação e compara status do gateway com `provider_status` para listar divergências.

**Pergunta:** Por que guardar lançamentos em vez de só atualizar um número de saldo?

**Resposta:** Guardar lançamentos imutáveis garante auditoria, rastreabilidade e precisão contábil: cada entrada explica a origem do valor (`charge_id` ou `withdrawal_id`, tipo e data/hora) e permite reconstruir ou verificar o saldo a qualquer momento, em vez de sobrescrever um único número e perder o histórico do que aconteceu.

**Pergunta:** Dê um exemplo numérico de taxa e valor líquido de uma venda, e diga quando esse dinheiro fica disponível.

**Resposta:** Em uma venda de 10000 centavos (R$ 100,00) com a taxa de 3,99% + R$ 0,39, o percentual dá 399 centavos (R$ 3,99) mais 39 centavos (R$ 0,39) fixos, totalizando 438 centavos (R$ 4,38) de taxa e 9562 centavos (R$ 95,62) líquidos. No Pix, o lançamento entra com `available_now = 1` (disponível na hora); no cartão, entra com `available_now = 0` (pendente de liberação).

**Pergunta:** Como descobrir que gateway e provedor discordam (por exemplo, "pago no provedor, pendente aqui")?

**Resposta:** Comparando o estado gravado no gateway (`status`) com o estado registrado para o provedor (`provider_status`) em cada cobrança (como faz `GET /reconciliation`): quando `status !== provider_status` — por exemplo, `pending` no gateway e `paid` no provedor — o sistema identifica a divergência para investigação e reconciliação.

---

## Etapa 5: Saque

No mundo real: o produtor pede um saque. O gateway reserva o saldo e chama o provedor. O resultado pode ser sucesso, recusa ou desconhecido (nenhuma resposta). Como simular: `POST /withdrawals` com `Idempotency-Key`. Reserva do saldo como lançamento pendente. O Provedor falso responde "ok", "recusa" ou "timeout". Consulta posterior ao provedor pela chave de idempotência.

O simulador recebe pedidos de saque com `Idempotency-Key`, valida saldo disponível, registra reserva pendente no ledger para evitar duplo gasto, simula respostas do provedor (`ok`, `recusa` ou `timeout`) e permite consultar/resolver o desfecho real pela chave de idempotência.

**Pergunta:** O que acontece com o saldo do produtor desde o pedido até a conclusão, em cada desfecho (sucesso, recusa, desconhecido)?

**Resposta:** No pedido, o valor é reservado no ledger e sai do saldo disponível. Se der sucesso, a reserva se mantém efetivada e o dinheiro sai definitivamente do saldo. Se der recusa, a reserva é estornada e o valor volta ao saldo disponível. Se ficar desconhecido, a reserva continua retida até a confirmação real do provedor para evitar duplo gasto.

**Pergunta:** Quando o provedor não responde, qual é o estado do saque e por que não devolver o saldo na hora?

**Resposta:** O estado fica como `unknown` (indefinido/pendente de confirmação). Não se devolve o saldo na hora porque timeout não garante falha — o provedor pode ter pago a transferência sem responder a tempo, e devolver o saldo permitiria um segundo saque e pagamento duplicado.

**Pergunta:** Como evitar pagar duas vezes o mesmo saque, e como o suporte descobre o desfecho real?

**Resposta:** Evita-se pagamento duplicado usando `Idempotency-Key` no gateway e no provedor, verificando saldo e criando a reserva dentro de uma transação atômica e bloqueando transições inválidas após conclusão. O suporte descobre o desfecho real consultando o provedor pela chave de idempotência e cruzando com o ledger/logs para confirmar o saque ou estornar a reserva.

---

## Etapa Bônus: Estorno e Disputa (Chargeback)

### Elegibilidade e estados

* **Estorno (`refund`):** Aplica-se a cobranças pagas (`paid`) (total ou parcial) e exige checagem de disponibilidade financeira/saldo conforme a regra do gateway.
* **Chargeback (`chargeback`):** Representa contestação do pagamento já pago (`paid`) no provedor/bandeira, passando pelo ciclo de disputa (aberto, ganho ou perdido).

### Contabilidade no ledger

* Nunca apaga lançamentos anteriores; grava novos lançamentos em centavos inteiros dentro de transação atômica (`db.transaction`).
* Define regras claras para saldo disponível vs. a liberar (incluindo bloqueio por falta de saldo ou retenção/disputa) e para devolução da taxa do gateway (3,99% + R$ 0,39) ou taxas de disputa.

### Resiliência e conciliação

* Garante idempotência (`Idempotency-Key`) em solicitações de estorno e deduplicação (`event_id` e estado) em avisos do provedor.
* Expõe divergências entre gateway e provedor (ex.: `paid` no gateway vs. `refunded` ou `chargebacked` no provedor) na conciliação e registra tudo na timeline.
