# Passo a passo de como foi feita a simulação do caso A

* Criar a cobrança Pix de **R$ 197,00**.
* No **Checkout**, preencha:
  * **Valor:** R$ 197,00
  * **Método:** Pix
  * **Nome:** Cliente loja Ana
  * Mantenha uma `Idempotency-Key` e clique em **pagar**.
* Copie o ID gerado (`chg_...`).

![Checkout exibindo a cobrança Pix criada de R$ 197,00 com ID chg_b152cb92e8 em status PENDING](imagensSimulador/img1.jpg)

* Copie o ID gerado (`chg_...`).
* Simular o cenário de divergência ("Confirmado no banco/provedor, mas Pendente no gateway e sem webhook"):
* Vá na aba **Provedor Falso**, localize a cobrança de **R$ 197,00** e clique em **Forçar Divergência** (isso define `GW: pending` e `PV: paid`, registrando `divergence_forced` na timeline sem liquidar no ledger nem disparar webhook).

![Tela do Provedor Falso mostrando a cobrança de R$ 197,00 e a opção Forçar Divergência](imagensSimulador/img2.jpg)

* Conferir na aba **Suporte**:
* Vá em **Suporte**, clique em **Conciliar** (aparecerá 1 divergência(s) para a cobrança de R$ 197,00) e clique em **Investigar** (ou busque o `chg_...`).
* Na tela aparecerão:
* Resumo: `GW: pending` | `PV: paid`.
* Eventos (Timeline): `charge_created` e `divergence_forced`.
* Saldo (Ledger): Sem lançamentos. (confirmando que não foi creditado).
* Webhooks: Sem webhooks registrados. (confirmando que `payment.approved` não foi disparado).

![Tela do Suporte exibindo a investigação da cobrança de R$ 197,00 com divergência GW pending e PV paid](imagensSimulador/img3.jpg)

* Para testar a resolução ponta a ponta após capturar a tela da divergência): na aba **Provedor Falso**, clique em **Pagar Pix** nessa cobrança para liquidar (`credit_available` `+19700`, `fee` `-825`, líquido `18875` centavos = **R$ 188,75**) e disparar `payment.approved`.

![Tela do Provedor Falso após clicar em Pagar Pix para liquidar a cobrança](imagensSimulador/img4.jpg)

![Tela de conferência exibindo liquidação no ledger e disparo do webhook payment.approved](imagensSimulador/img5.jpg)

## Respostas às perguntas do Caso A

### 1. O que provavelmente aconteceu?

O aviso do banco/provedor (`CONFIRMADO` às `10:02:41`) chegou antes ou dessincronizado em relação à persistência/processamento da transação `TX-1001` (`10:02:42`), ou falhou na transição de estado no gateway. Como o status interno permaneceu `PENDENTE`, a liquidação no ledger (crédito de `19700` centavos menos taxa) e o disparo do webhook `payment.approved` nunca foram executados.

### 2. O que você verifica primeiro?

* Conciliação entre gateway e provedor (`status` vs. `provider_status` da `TX-1001`) para confirmar que o provedor consta como confirmado/pago.
* Logs de recebimento/fila de eventos do provedor (`processed_provider_events` e `timeline_events`) por volta de `10:02:41–10:02:42` para ver se o callback foi descartado, falhou ou ficou preso.
* Tabela de lançamentos (`ledger_entries`) e tentativas de webhook (`webhook_attempts`) para garantir que não houve crédito duplicado nem tentativa oculta de envio.

### 3. O que responde à produtora?

Tranquiliza a Loja Ana confirmando que identificamos a confirmação bancária do Pix de **R$ 197,00** (`TX-1001`), esclarece que houve uma dessincronização interna na atualização do status no gateway (por isso o pedido ainda aparece como aguardando e o webhook não foi enviado), informa que o caso já foi priorizado para regularização/reprocessamento e dá um prazo claro de retorno sem que a cliente precise pagar novamente.

### 4. O que escala ao time técnico, e com quais dados?

Escala como divergência de liquidação Pix (confirmado no banco, pendente no gateway) anexando: ID da transação (`TX-1001`), valor (`19700` centavos / **R$ 197,00**), timestamps exatos (`10:02:41` recebimento banco, `10:02:42` criação gateway, `10:03:05` gatilho esperado do webhook, `10:09:15` consulta), status no banco (`CONFIRMADO`) vs. gateway (`PENDENTE`), URL de destino (`https://lojaana.example/hook`) e evidência de ausência de registros em `ledger_entries` e `webhook_attempts`.

## O que sei (fatos)
* A produtora **Loja Ana** reportou que uma cliente pagou **R$ 197,00** (`19700` centavos) via Pix às `10:02`, mas o pedido permanece como `"aguardando"`.
* Registro de eventos do sistema:
  * `10:02:41` — PIX recebido do banco (`ref=TX-1001`, `valor=19700`, `status_banco=CONFIRMADO`).
  * `10:02:42` — `TX-1001` criada no gateway (`status_gateway=PENDENTE`).
  * `10:03:05` — Gatilho de webhook `payment.approved` (`destino=https://lojaana.example/hook`), porém **nenhum envio registrado**.
  * `10:09:15` — `TX-1001` consultada novamente e mantida como `status_gateway=PENDENTE`.
* Há divergência direta entre o estado no banco (`CONFIRMADO`) e no gateway (`PENDENTE`), sem liquidação no ledger e sem tentativa de webhook gravada.

## O que suponho (hipóteses)
* **Hipótese 1 (Condição de corrida / ordem de chegada):** O callback do banco (`10:02:41`) chegou 1 segundo antes da gravação final da `TX-1001` no gateway (`10:02:42`), não encontrando a cobrança pronta para transição de estado e deixando-a presa em `PENDENTE`.
* **Hipótese 2 (Falha silenciosa no consumidor de eventos):** O evento bancário foi recebido, mas falhou ao executar a transação de liquidação no gateway (atualização de status + lançamento no ledger), impedindo o disparo subsequente do webhook `payment.approved`.

## O que preciso confirmar
* Logs brutos de entrada do provedor/banco entre `10:02:40` e `10:02:45` para a referência `TX-1001` (payload recebido e código HTTP retornado ao banco).
* Se o `event_id` da notificação bancária consta na tabela de eventos processados (`processed_provider_events`) ou se foi rejeitado/ignorado.
* Ausência de lançamentos (`credit_available` e `fee`) vinculados à `TX-1001` no `ledger_entries` antes de reprocessar a liquidação, evitando crédito duplicado.
* Se há outras transações Pix na mesma janela de horário com o mesmo sintoma.

## Resposta ao produtor
> Olá, equipe da **Loja Ana**! Tudo bem?
>
> Já localizamos o pagamento Pix de **R$ 197,00** (referência `TX-1001`) realizado às 10:02 e confirmamos que o valor foi recebido pelo banco.
>
> Identificamos uma falha pontual na sincronização interna entre a confirmação bancária e a atualização de status no gateway, o que manteve o pedido como "aguardando" e impediu o envio automático da notificação (`payment.approved`) para o seu sistema.
>
> **Não é necessário que a cliente refaça o pagamento.** Já acionamos nosso time técnico em prioridade para regularizar o status da transação, liberar o crédito correspondente no seu saldo e reenviar o webhook de aprovação. Retornaremos com a confirmação assim que a atualização for concluída.

## Ticket de escalonamento ao time técnico
* **Título:** `[INCIDENTE][PIX] Divergência de liquidação — TX-1001 confirmada no banco e presa em PENDENTE no gateway`
* **Severidade:** Alta (pagamento confirmado sem crédito ao produtor e sem disparo de webhook)
* **Produtor:** Loja Ana
* **Referência / ID:** `TX-1001`
* **Valor:** `19700` centavos (R$ 197,00) — Método: Pix
* **Status atual:** Banco/Provedor = `CONFIRMADO` | Gateway = `PENDENTE`
* **Linha do tempo:**
  * `10:02:41` — Recebimento Pix no banco (`CONFIRMADO`)
  * `10:02:42` — Criação da `TX-1001` no gateway (`PENDENTE`)
  * `10:03:05` — Evento `payment.approved` esperado para `https://lojaana.example/hook` (0 tentativas registradas)
  * `10:09:15` — Consulta da `TX-1001` ainda `PENDENTE`
* **Diagnóstico preliminar:** Possível race condition entre o callback bancário (`10:02:41`) e a persistência da cobrança (`10:02:42`), resultando em ausência de transição para `paid`, ausência de lançamentos no `ledger_entries` e não enfileiramento do webhook.
* **Ação solicitada:**
  1. Verificar logs de ingestão do callback bancário da `TX-1001` às `10:02:41`.
  2. Reconciliar/reprocessar de forma idempotente a liquidação da `TX-1001` (crédito de `19700` centavos + taxa aplicável em saldo disponível).
  3. Confirmar o disparo e entrega do webhook `payment.approved` para `https://lojaana.example/hook`.
