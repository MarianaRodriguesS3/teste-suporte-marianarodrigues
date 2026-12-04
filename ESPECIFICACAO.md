# ESPECIFICACAO.md — Simulador de Gateway de Pagamentos

## Etapa 1: Cobrança

### Quais informações mínimas uma cobrança precisa ter, e por que guardar o valor como inteiro em centavos?
Uma cobrança precisa de `id`, `amount_cents`, `method` (`pix` ou `card`), `status`, dados fictícios do comprador (`name`, `email`, `cpf`), `pix_code` (quando Pix) e timestamps (`created_at`, `updated_at`).
Guardar o valor como inteiro em centavos (ex.: `R$ 19,70` vira `1970`) evita erros de precisão de ponto flutuante (`0.1 + 0.2`) em cálculos de taxas e somas financeiras.
Também padroniza comparações, validações e lançamentos contábeis sem depender de formatação decimal.

### Quais estados a cobrança pode ter? Quais transições são permitidas e quais nunca podem acontecer?
Os estados da cobrança são `pending` (aguardando), `paid` (paga), `failed` (falhou) e `unknown` (desconhecido após timeout sem confirmação).
Transições permitidas: `pending -> paid`, `pending -> failed`, `pending -> unknown` e `unknown -> paid` ou `unknown -> failed` quando o resultado chega depois.
Transições proibidas: nunca voltar de `paid` para `pending` ou `failed`, nem alterar uma cobrança já finalizada por um aviso atrasado ou duplicado.

### O que acontece se o produtor enviar o mesmo pedido de cobrança duas vezes (clicou 2x, ou deu timeout e tentou de novo)?
Com o cabeçalho `Idempotency-Key`, o gateway verifica se aquela chave já foi registrada antes de criar uma nova cobrança.
Se a chave já existir com o mesmo corpo da requisição, retorna a mesma cobrança e resposta original sem gerar cobrança duplicada.
Se a chave for reutilizada com dados diferentes, retorna conflito (`409`); sem chave, cada requisição cria um novo registro.

---

## Etapa 2: Pagamento e provedor

### Qual é a diferença entre Pix e cartão no seu fluxo (quem avisa quem, e quando)?
No cartão, o gateway envia a transação ao provedor falso e aguarda uma resposta síncrona imediata (aprovado, recusado, atrasado, timeout ou erro 500).
No Pix, a cobrança nasce pendente com código Pix e a confirmação acontece de forma assíncrona quando o provedor (simulando o banco) dispara o aviso/callback ao gateway.
Em ambos os casos, o gateway centraliza a atualização do estado, o registro na linha do tempo e o disparo do webhook ao produtor.

### Se o provedor não responder dentro do seu limite de tempo, qual é o estado da cobrança e por que não marcá-la como "falhou"?
Quando estoura o limite de tempo (timeout), a cobrança deve ir para `unknown` (ou permanecer `pending` com registro de timeout) em vez de `failed`.
Marcar como `failed` pressupõe que o pagamento foi rejeitado, quando na verdade a rede ou o provedor pode ter aprovado e apenas não respondeu a tempo.
Isso evita tratar uma venda aprovada como falha e permite conciliar ou receber o aviso tardio com segurança.

### Como você evita processar duas vezes o mesmo aviso do provedor?
Cada aviso ou evento do provedor carrega um identificador único (`event_id` ou referência de confirmação) registrado em tabela de deduplicação/eventos.
Ao receber um aviso, o gateway verifica se o `event_id` já foi processado ou se a cobrança já está em estado terminal (`paid`).
Se já foi processado, registra o recebimento duplicado para auditoria e devolve resposta idempotente sem reaplicar saldo ou webhooks.

---

## Etapa 3: Aviso ao produtor (webhook)

### Quais informações vão no evento, e como o produtor sabe que ele veio do gateway e não de um impostor?
O payload do webhook inclui `event_id`, `event_type` (ex.: `payment.approved`), `charge_id`, `status`, `amount_cents`, `method` e `timestamp`.
O gateway calcula um HMAC-SHA256 sobre o corpo (ou `timestamp + payload`) usando um segredo compartilhado e envia no cabeçalho `X-Signature`.
O produtor recalcula o HMAC com o mesmo segredo e compara de forma segura; se não bater ou faltar assinatura, rejeita o evento.

### Quantas vezes tentar de novo, com que intervalo, e o que fazer quando as tentativas acabam?
O gateway faz até 3 tentativas automáticas com espera crescente (ex.: imediata, após 2s e após 5s no simulador, e backoff exponencial em produção).
Cada tentativa é gravada em log com status HTTP, resposta e horário, e pode ser reenviada manualmente pela tela de suporte.
Quando as 3 tentativas falham, o evento fica marcado como esgotado/pendente de reenvio manual para investigação e ação do suporte/produtor.

### Como o produtor evita processar o mesmo evento duas vezes? E o que muda se ele responder 301, 500 ou muito devagar?
O produtor deve guardar o `event_id` já processado e ignorar repetições de forma idempotente, retornando `2xx`.
Se responder `500` ou demorar além do timeout, o gateway considera falha temporária e agenda nova tentativa (até o limite).
Se responder `301` (redirecionamento), o gateway não deve seguir cegamente como sucesso nem duplicar efeito; trata como falha/não confirmado e exige URL correta (`https` direto).

---

## Etapa 4: Saldo, taxas e conciliação

### Por que guardar lançamentos em vez de só atualizar um número de saldo?
Guardar lançamentos imutáveis (crédito e débito, nunca apagados) cria uma trilha de auditoria completa de onde cada centavo veio ou saiu.
Um único número de saldo sobrescrito apaga o histórico e dificulta descobrir bugs, estornos, taxas ou saques duplicados.
Com lançamentos, o saldo é calculado ou conferido pela soma das entradas e fica rastreável na linha do tempo de suporte.

### Dê um exemplo numérico de taxa e valor líquido de uma venda, e diga quando esse dinheiro fica disponível.
Em uma venda de `R$ 197,00` (`19700` centavos) com taxa de `3,99%` (`786` centavos) + `R$ 0,39` (`39` centavos) fixos, a taxa total é `825` centavos (`R$ 8,25`).
O valor líquido lançado ao produtor é `19700 - 825 = 18875` centavos (`R$ 188,75`), registrado com crédito e débito de taxa.
O valor entra como a liberar (`credit_pending`) e passa a disponível (`credit_available`) após o prazo de liberação configurado (ex.: D+2 no Pix ou D+14 no cartão).

### Como descobrir que gateway e provedor discordam (por exemplo, "pago no provedor, pendente aqui")?
A conciliação compara o extrato/estado das transações no provedor com os registros e lançamentos do gateway por `id`, referência externa e valor em centavos.
Divergências como "confirmado no provedor e pendente no gateway" ou "concluído no provedor e estornado aqui" aparecem no relatório de conciliação.
A partir dessas diferenças, o time técnico ou de suporte investiga eventos perdidos, timeouts ou falhas de webhook e regulariza o estado.

---

## Etapa 5: Saque

### O que acontece com o saldo do produtor desde o pedido até a conclusão, em cada desfecho (sucesso, recusa, desconhecido)?
Ao pedir o saque (`POST /withdrawals` com `Idempotency-Key`), o gateway reserva o valor criando um lançamento de retenção/bloqueio (`withdrawal_hold`) para o saldo disponível não ser gasto duas vezes.
Se o provedor confirmar sucesso, a reserva se consolida como saque concluído e o saldo permanece debitado.
Se o provedor recusar explicitamente, o gateway lança estorno/liberação (`withdrawal_release`) devolvendo o valor ao saldo disponível; se o desfecho for desconhecido, o valor continua reservado até confirmação real.

### Quando o provedor não responde, qual é o estado do saque e por que não devolver o saldo na hora?
Quando há timeout ou ausência de resposta, o saque fica em estado pendente/desconhecido (`processing` / `unknown`) e a reserva é mantida.
Não se deve devolver o saldo na hora porque o provedor pode ter processado e enviado o dinheiro mesmo sem responder dentro do tempo limite.
Devolver o saldo cedo permitiria ao produtor sacar o mesmo valor de novo e gerar prejuízo financeiro real para a plataforma.

### Como evitar pagar duas vezes o mesmo saque, e como o suporte descobre o desfecho real?
Evita-se pagar duas vezes exigindo `Idempotency-Key` no pedido de saque e enviando a mesma chave de idempotência ao provedor em consultas e retentativas.
O suporte descobre o desfecho real consultando o provedor pela chave de idempotência/referência do saque e cruzando com os logs e lançamentos na tela de suporte.
Com a resposta oficial do provedor em mãos, o gateway conclui o saque ou estorna a reserva com segurança.
