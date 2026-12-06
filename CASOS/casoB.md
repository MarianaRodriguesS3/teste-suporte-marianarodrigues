
# Passo a passo de como foi feita a simulação do caso B

1. Garanta saldo disponível:
   * Crie e liquide uma cobrança (ex.: Pix pago via `POST /provider/charges/:id/pay-pix`) para ter saldo em **Disponível** (`available_cents`).
2. Simule saque com timeout:
   * Na aba **Painel do Produtor**, informe o valor, selecione **Timeout** em **Resposta do Banco**, preencha/gere uma `Idempotency-Key` e clique em **Sacar** (`POST /withdrawals` com `provider_outcome: "timeout"`).
   * *Observação sobre o comportamento atual do código:* no `src/server.js`, um saque com `provider_outcome === "timeout"` entra com `status = "unknown"` e `provider_status = "timeout"`, reserva o valor (`withdrawal_reserve` com `-amount_cents`) e **não** estorna automaticamente até ser resolvido/conciliado via `POST /withdrawals/:id/resolve` ou `POST /withdrawals/:id/reconcile-provider` — o que já mostra o contraste importante com o cenário fictício do **Rafa Cursos** (`W-2001`, onde houve falha imediata + estorno em `14:20:09` e consulta posterior em `15:40:30` retornando `CONCLUÍDO`).

![Painel do Produtor com a simulação de saque em timeout e o registro da operação](imagensSimulador/img9.jpg)

3. Inspecione na aba **Suporte**:
   * Busque o `wdr_...` gerado para conferir **Eventos** (`withdrawal_created`), **Saldo (Ledger)** (`withdrawal_reserve` / `withdrawal_release`) e **Conciliar**.

![Tela do Suporte exibindo os eventos e lançamentos no ledger do saque em timeout](imagensSimulador/img10.jpg)

## Respostas às perguntas do Caso B

### 1. Por que o sistema mostrou "Falhou"?
Porque a chamada ao provedor sofreu `timeout (504)` após `6,8s` às `14:20:08` e o sistema interpretou a ausência de resposta dentro do tempo limite como falha (`status=FALHOU`), disparando em seguida (`14:20:09`) o estorno de `48000` centavos (`R$ 480,00`) ao saldo do produtor. Porém, na consulta posterior pela `Idempotency-Key` (`W-2001`) às `15:40:30`, o provedor informou `CONCLUÍDO` — indicando que a transferência foi efetivada do lado do banco/provedor apesar do timeout na resposta.

### 2. O que isso significa para o produtor?
Ele recebeu (ou o banco dele recebeu) os **R$ 480,00** referentes ao saque `W-2001`, mas o saldo na plataforma foi **devolvido/estornado indevidamente** às `14:20:09` como se o saque não tivesse ocorrido.

### 3. Qual é o risco para a plataforma?
**Duplo benefício / perda financeira (saldo indevido):** o produtor fica com os **R$ 480,00** no banco externo **e** com o mesmo valor disponível no saldo da plataforma para sacar novamente ou usar em outras operações, gerando rombo/divergência no ledger se não houver conciliação e ajuste contábil adequado.

### 4. O que você diz agora ao produtor, e o que escala?
* **Ao produtor:** informar que o saque `W-2001` (**R$ 480,00**) apresentou instabilidade de comunicação no momento do processamento, que a equipe já localizou a confirmação do provedor e que a operação está em conferência financeira/conciliação — orientando a não realizar novo saque desse valor até a regularização do saldo para evitar duplicidade.
* **Ao time técnico:** escalar como incidente de conciliação de saque (`W-2001` / `48000` centavos) para reconciliar o status real (`CONCLUÍDO` no provedor vs `FALHOU` + estorno no gateway), corrigir/reverter o estorno indevido no `ledger_entries` com rastreabilidade na `timeline_events` e revisar o tratamento de `timeout (504)` para que respostas inconclusivas fiquem em estado pendente/indefinido (`unknown`/`processing`) e passem por consulta por `Idempotency-Key` antes de estornar o saldo.

## O que sei (fatos)
* O produtor **Rafa Cursos** relatou que solicitou um saque de **R$ 480,00** (`48000` centavos), o sistema exibiu **"Falhou"**, o valor voltou para o saldo em segundos e o banco dele informou que recebeu o dinheiro.
* Sequência de eventos registrada no cenário:
  * `14:20:01` — Saque `W-2001` criado (`valor=48000`, `status=PROCESSANDO`).
  * `14:20:08` — Chamada ao provedor retornou `timeout (504)` após `6,8s`.
  * `14:20:08` — `W-2001` atualizado para `status=FALHOU` (`motivo="erro do provedor"`).
  * `14:20:09` — Estorno ao saldo do produtor (`valor=48000`).
  * `15:40:30` — Consulta ao provedor pela `Idempotency-Key` `W-2001` retornou `status=CONCLUÍDO`.

## O que suponho (hipóteses)
* **Hipótese 1:** O provedor concluiu a transferência de `48000` centavos, mas a resposta HTTP ultrapassou o tempo limite (`6,8s` / `504`), fazendo o gateway assumir falha e executar o estorno automático às `14:20:09`.
* **Hipótese 2:** O tratamento de `timeout (504)` no fluxo de saque converteu diretamente uma resposta inconclusiva em `FALHOU` com devolução imediata do saldo, em vez de aguardar/consultar o estado real pela `Idempotency-Key` antes de estornar.

## O que preciso confirmar
* Lançamentos completos no `ledger_entries` e eventos na `timeline_events` vinculados ao saque `W-2001` (reserva, estorno e saldos resultantes).
* Evidência/resposta da consulta ao provedor pela `Idempotency-Key` `W-2001` às `15:40:30` confirmando o estado `CONCLUÍDO` de `48000` centavos.
* Se o produtor realizou novos saques ou movimentou o saldo estornado após `14:20:09`.

## Resposta ao produtor
> Olá, equipe da **Rafa Cursos**! Tudo bem?
>
> Já localizamos o seu saque de **R$ 480,00** (referência `W-2001`) e identificamos uma falha de comunicação na resposta do provedor no momento da solicitação, o que gerou o estorno automático no sistema.
>
> Nosso time técnico já está conciliando o retorno do provedor com o saldo da plataforma para regularizar o registro. Por favor, aguarde a conclusão dessa conferência e evite utilizar ou sacar novamente esse valor até a nossa confirmação, para não gerar inconsistência no seu saldo.

## Ticket de escalonamento ao time técnico
* **Título:** `[INCIDENTE][SAQUE] W-2001 marcado como FALHOU e estornado após 504, mas CONCLUÍDO no provedor`
* **Severidade:** Alta (risco de crédito indevido / saldo duplicado por estorno após timeout com liquidação no provedor)
* **Produtor:** Rafa Cursos
* **Referência / Idempotency-Key:** `W-2001`
* **Valor:** `48000` centavos (R$ 480,00)
* **Linha do tempo:**
  * `14:20:01` — Saque `W-2001` criado (`PROCESSANDO`)
  * `14:20:08` — `timeout (504)` após `6,8s` -> marcado como `FALHOU` (`"erro do provedor"`)
  * `14:20:09` — Estorno de `48000` centavos ao saldo do produtor
  * `15:40:30` — Consulta por `Idempotency-Key` `W-2001` retorna `CONCLUÍDO`
* **Diagnóstico preliminar:** Resposta `timeout (504)` na chamada inicial disparou falha e estorno imediato, enquanto a consulta posterior pela `Idempotency-Key` indicou que o saque foi concluído no provedor.
* **Ação solicitada:**
  1. Conciliar `W-2001` como concluído e regularizar o estorno de `48000` centavos no `ledger_entries` com registro na `timeline_events`.
  2. Verificar se o valor estornado foi utilizado ou sacado novamente após `14:20:09`.
  3. Revisar o tratamento de `504`/timeout em saques para que respostas inconclusivas passem por consulta de estado pela `Idempotency-Key` antes de estornar o saldo.
