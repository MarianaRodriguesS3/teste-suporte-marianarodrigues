# Passo a passo de como foi feita a simulação do caso C

1. Ajuste o receptor de webhook para `301`:
   * Na aba **Painel do Produtor**, em **Webhook**, selecione **301** e clique em **Salvar** (isso chama `POST /mock-producer/config` com `{ online: true, mode: "301" }`).

![Painel do Produtor com o receptor de webhook configurado em 301](imagensSimulador/img6.jpg)

2. Crie e aprove uma cobrança:
   * Na aba **Checkout**, gere uma `Idempotency-Key` e crie uma cobrança (ex.: Pix ou Cartão aprovado via `POST /charges` / `POST /provider/charges/:id/pay-pix`).
   * Na liquidação, o `enviarWebhook` envia `payment.approved` com `redirect: "manual"` e faz 3 tentativas (`delays = [0, 800, 1600]`). Como o mock devolve `301`, o código grava `outcome = "redirect_301_retry"` nas tentativas 1 e 2 e `"redirect_301"` na 3ª, registrando `webhook_exhausted` na `timeline_events`.

![Tela do Checkout exibindo a criação e aprovação da cobrança que dispara o webhook](imagensSimulador/img7.jpg)

3. Confira na aba **Suporte**:
   * Busque o `chg_...` gerado para ver **Eventos** (`charge_created`, `charge_paid`, `webhook_exhausted`), **Saldo (Ledger)** (crédito + taxa lançados normalmente) e **Webhooks** (3 tentativas com `HTTP 301` e resultado `redirect_301_retry` / `redirect_301`).
   * *Nota:* o `src/server.js` usa `http://localhost:3000/mock-producer/webhook` por padrão no `receptor.webhookUrl` e gera `evt_...` / `chg_...` dinamicamente — no Markdown abaixo ficam registrados os dados fictícios do enunciado (`EV-3001` e `http://duda.example/webhook`) como referência do caso.

![Tela do Suporte exibindo os eventos, lançamentos no ledger e as 3 tentativas de webhook com HTTP 301](imagensSimulador/img8.jpg)

## Perguntas do Caso C

### 1. Qual é a causa mais provável?
O endpoint configurado (`http://duda.example/webhook`) está retornando **HTTP 301 (Moved Permanently)** — por exemplo, por mudança de rota ou redirecionamento de `http` para `https` — e o gateway não segue redirecionamentos (`redirect: 'manual'`), considerando o `301` como falha e desistindo após 3 tentativas.

### 2. O que você pede à produtora?
* A **URL final e definitiva** do endpoint de webhook (sem redirecionamento `301`/`302`, idealmente já em `https://`).
* Confirmação de que o endpoint aceita requisições `POST` JSON, valida a assinatura HMAC (`X-Signature`) / `X-Event-Id` e retorna status `2xx` (como `200 OK`) rapidamente.
* Autorização/janela para reenviar o evento `payment.approved` após o ajuste no destino.

### 3. O que é responsabilidade dela e o que é nosso?
* **Da produtora:** manter o endpoint de webhook ativo, acessível, sem redirecionamentos (`301`) na URL cadastrada, respondendo `2xx` ao receber o `POST` e tratando idempotência/assinatura no lado dela.
* **Nossa (do gateway):** processar a venda/liquidação corretamente, assinar e disparar os webhooks com retentativas controladas, registrar todas as tentativas e respostas (`webhook_attempts` / `timeline_events`), oferecer reenvio manual/conciliação e orientar quando o destino retornar erro ou redirecionamento.

### 4. Como evitar que isso se repita?
* Validar e exigir URLs `https://` sem redirecionamento (`301`/`302`) no cadastro do webhook (ou testar o endpoint no cadastro).
* Monitorar taxas de `301`/`4xx`/`5xx` e `webhook_exhausted` com alerta automático quando um produtor acumular falhas consecutivas.
* Manter idempotência por `event_id` no receptor e permitir reenvio manual (`POST /webhooks/resend`) ou fila de reprocessamento após correção do endpoint.

# Caso C: Webhook não chega (301 Moved Permanently)

## O que sei (fatos)
* A produtora **Duda Infoprodutos** relatou que não recebe o aviso de venda aprovada na plataforma desde ontem.
* Registro do evento e das tentativas de entrega (dados fictícios do cenário):
  * Evento: `payment.approved` (`evento=EV-3001`, `destino=http://duda.example/webhook`).
  * Tentativa 1: resposta `301` (`Moved Permanently`).
  * Tentativa 2: resposta `301`.
  * Tentativa 3: resposta `301` -> desistiu após 3 tentativas (`webhook_exhausted`).
* No simulador (`src/server.js`), o envio do webhook usa `redirect: 'manual'` e executa até 3 tentativas com intervalos de `0ms`, `800ms` e `1600ms`, marcando `redirect_301_retry` nas falhas intermediárias e `redirect_301` na última tentativa quando recebe `301`.

## O que suponho (hipóteses)
* **Hipótese 1:** A URL de destino (`http://duda.example/webhook`) foi alterada ou redirecionada no servidor/proxy da produtora (por exemplo, de `http://` para `https://` ou para outro endpoint), fazendo o servidor responder `301` em vez de `2xx`.
* **Hipótese 2:** O gateway não segue redirecionamentos `301` automaticamente (`redirect: 'manual'`) por segurança/integridade de payload e assinatura HMAC (`X-Signature`), tratando `301` como falha de entrega e esgotando as 3 tentativas sem entregar o evento.
* **Hipótese 3:** A venda foi aprovada e contabilizada normalmente no gateway/ledger, mas a fila de webhooks encerrou as tentativas automáticas após o terceiro `301`, deixando a plataforma da produtora sem a notificação `payment.approved`.

## O que preciso confirmar
* Registros em `webhook_attempts` e `timeline_events` da cobrança relacionada ao `EV-3001` (status HTTP, corpo da resposta `301`, cabeçalho `Location` retornado e `X-Event-Id` / `X-Signature`).
* Se a cobrança consta como `paid` e com os lançamentos esperados no `ledger_entries` (confirmando que o problema é apenas na entrega do webhook, não na aprovação/liquidação).
* Qual é a URL definitiva e ativa configurada para a **Duda Infoprodutos** (`https://...`) e se o endpoint aceita `POST` com assinatura HMAC válida retornando `200`/`2xx` sem redirecionamento.
* Se houve reenvio manual (`POST /webhooks/resend`) após correção do endpoint e se a entrega foi concluída.

## Resposta ao produtor
> Olá, equipe da **Duda Infoprodutos**! Tudo bem?
>
> Verificamos o envio do evento `payment.approved` (`EV-3001`) para o endereço `http://duda.example/webhook` e identificamos que o servidor de destino respondeu **HTTP 301 (Moved Permanently)** nas três tentativas realizadas pelo gateway. Por segurança, nosso disparador não segue redirecionamentos automaticamente e encerra as tentativas após o terceiro retorno `301`.
>
> A venda segue registrada normalmente no gateway, e para normalizar o recebimento automático pedimos que confirmem a **URL final** do endpoint de webhook (preferencialmente em `https://` e sem redirecionamento `301`/`302`, respondendo `200 OK` na recepção). Assim que nos informarem a URL atualizada ou ajustarem o redirecionamento no servidor de vocês, podemos reenviar os eventos pendentes.

## Ticket de escalonamento ao time técnico
* **Título:** `[WEBHOOK][301] Falha na entrega de payment.approved (EV-3001) para Duda Infoprodutos após 3 redirecionamentos 301`
* **Severidade:** Média (venda aprovada no gateway, mas notificação `payment.approved` não entregue ao destino por `301`)
* **Produtor:** Duda Infoprodutos
* **Evento / Destino:** `payment.approved` | `EV-3001` | `http://duda.example/webhook`
* **Evidências / Tentativas:**
  * Tentativa 1: `301 Moved Permanently`
  * Tentativa 2: `301 Moved Permanently`
  * Tentativa 3: `301 Moved Permanently` -> esgotado após 3 tentativas (`webhook_exhausted`)
* **Diagnóstico preliminar:** O endpoint de destino retornou `301` em todas as tentativas e o emissor de webhook não segue redirects (`redirect: 'manual'`), resultando em esgotamento das tentativas automáticas.
* **Ação solicitada:**
  1. Conferir em `webhook_attempts` e `timeline_events` os detalhes do `301` (inclusive `Location`, se disponível) para o evento `EV-3001`.
  2. Validar com a produtora a URL definitiva do webhook (sem `301`, em `https://`) e atualizar o cadastro/configuração do destino.
  3. Acionar o reenvio do webhook (`payment.approved`) para o endpoint válido e confirmar resposta `2xx` e deduplicação por `event_id`.
