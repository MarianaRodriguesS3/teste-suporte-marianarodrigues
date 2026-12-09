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

Cria e consulta cobranças (POST /charges e GET /charges/{id}) com idempotência poRESUMO.mdr Idempotency-Key e hash, validação de payload, geração de código Pix e registro na linha do tempo.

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

# GUIA DA LIA - Fit Cultural

**Situação 1 — A chegada**
* **Fala da Lia:** Dá boas-vindas, explica taxas (percentual e fixa) e prazo de liberação para saque em linguagem simples, abre espaço para dúvidas sem pressa e diz *"Vou conferir e já te volto com a resposta certa"*.
* **Por que assim:** Reduz ansiedade de iniciantes, evita expectativas erradas e cria confiança com transparência desde o início.
* **Conselho pessoal:** Explicar o básico sem pressa/julgamento, mostrar o mapa inicial, deixar claro onde perguntar e usar checkpoints curtos para dar segurança.

**Situação 2 — A pressão**
* **Fala da Lia:** Reconhece a irritação sem defensiva ou pessoalidade, anota na divisória *"Saque"*, checa o status real, informa o que sabe e o que vai checar, dá horário concreto de retorno e mantém tom firme e respeitoso.
* **Por que assim:** Quem está com dinheiro parado quer previsibilidade e escuta, não desculpas genéricas; isso evita escalada de tensão e protege o dinheiro e a relação.
* **Lidar com irritação:** Falhou justificar demais no início; funcionou ouvir sem interromper, validar o impacto e dar próximo passo claro.

**Situação 3 — O deslize**
* **Ação e fala da Lia:** Assume o erro na hora sem culpar sistema, fila ou terceiros; explica que prometeu prazo sem confirmar, pede desculpa pelo impacto nos clientes e mostra o cenário real. Anota no *Caderno de Pedras* e no diário para não prometer prazo sem confirmação prévia.
* **Por que assim:** Assumir logo acelera a correção e respeita a palavra e a honestidade; registrar evita repetir o erro para agradar.
* **Erro próprio:** Assumir rápido, ajudar a reorganizar e passar a confirmar prazos/dados antes de responder.

**Situação 4 — O limite**
* **Fala da Lia:** Diz com honestidade que não sabe de cabeça e não pode garantir prazo impossível; explica que abrirá bilhete de escalonamento técnico com o que sabe, supõe e falta, e marca hora exata de retorno.
* **Por que assim:** Prazos impossíveis geram frustração maior depois; falar o limite protege a credibilidade e evita chutes no suporte técnico.
* **Dizer "não sei" / sem prazo:** Evitar inventar ou forçar "sim", assumir o limite, buscar apoio de quem tem mais contexto e priorizar transparência para evitar retrabalho.

**Situação 5 — O time**
* **Dia e fila:** Com 30 conversas, prioriza por impacto (saques travados/urgências), agrupa temas similares, avisa com sinceridade sobre volume alto, ordem de atendimento e prazos realistas, e escala/pede apoio no que exige análise profunda.
* **Com o colega:** Fala em particular e com respeito sobre o risco de expor dados por atalho, pois proteger dados e dinheiro é responsabilidade coletiva e evita incidentes.
* **Risco visto em outro:** Conversar direto e com calma, apontando o risco prático e propondo alternativa segura sem gerar climão.

Respostas às perguntas do Caso A
1. O que provavelmente aconteceu?
Callback CONFIRMADO (10:02:41) chegou dessincronizado/antes da gravação da TX-1001 (10:02:42) ou falhou na transição de estado, deixando o status em PENDENTE sem liquidação no ledger nem webhook payment.approved.

2. O que você verifica primeiro?
Conciliação status vs. provider_status da TX-1001, logs em processed_provider_events e timeline_events (10:02:41–10:02:42), e ausência de duplicidade/tentativas em ledger_entries e webhook_attempts.

3. O que responde à produtora?
Informa que o Pix de R$ 197,00 (TX-1001) foi confirmado no banco, explica a dessincronização interna no gateway, garante que a cliente não precisa pagar de novo, avisa da priorização técnica e dá prazo de retorno.

4. O que escala ao time técnico, e com quais dados?
Escala como divergência de liquidação Pix enviando TX-1001, 19700 centavos (R$ 197,00), timestamps (10:02:41, 10:02:42, 10:03:05, 10:09:15), status CONFIRMADO vs. PENDENTE, https://lojaana.example/hook e vazio em ledger_entries e webhook_attempts.

O que sei (fatos)
Loja Ana relatou Pix de R$ 197,00 (19700 centavos) às 10:02 preso em "aguardando", com banco CONFIRMADO (10:02:41), gateway PENDENTE (10:02:42 e 10:09:15), gatilho payment.approved às 10:03:05 para https://lojaana.example/hook sem envio e sem ledger/webhook.

O que suponho (hipóteses)
Race condition com callback (10:02:41) antes da persistência (10:02:42) ou falha silenciosa do consumidor ao liquidar o gateway, lançar no ledger e disparar o webhook.

O que preciso confirmar
Logs brutos do provedor (10:02:40–10:02:45) e HTTP retornado, presença do event_id em processed_provider_events, ausência de credit_available/fee em ledger_entries para TX-1001 e outras transações Pix com o mesmo sintoma.

Resposta ao produtor
Confirma o recebimento bancário do Pix de R$ 197,00 (TX-1001) às 10:02, explica a falha na sincronização interna que impediu o payment.approved, dispensa novo pagamento da cliente e informa priorização técnica e retorno.

Ticket de escalonamento ao time técnico
Abre incidente de alta severidade para a TX-1001 (Loja Ana, 19700 centavos / R$ 197,00, CONFIRMADO no banco vs. PENDENTE no gateway, timeline e suspeita de race condition) pedindo logs das 10:02:41, liquidação idempotente no ledger e envio de payment.approved para https://lojaana.example/hook.

Respostas às perguntas do Caso B
1. Por que o sistema mostrou "Falhou"?
A chamada ao provedor teve timeout (504) após 6,8s às 14:20:08, o gateway marcou FALHOU e estornou 48000 centavos (R$ 480,00) às 14:20:09, mas a consulta por Idempotency-Key (W-2001) às 15:40:30 mostrou CONCLUÍDO no provedor.

2. O que isso significa para o produtor?
O produtor recebeu (ou seu banco recebeu) os R$ 480,00 do saque W-2001, mas teve o valor estornado indevidamente de volta ao saldo na plataforma às 14:20:09.

3. Qual é o risco para a plataforma?
Saldo duplicado / perda financeira (rombo no ledger): o produtor pode sacar ou usar novamente os R$ 480,00 estornados enquanto já recebeu o dinheiro no banco.

4. O que você diz agora ao produtor, e o que escala?
Ao produtor: informa a instabilidade na resposta do provedor no saque W-2001 (R$ 480,00), a conferência em andamento e pede para não sacar/usar o valor até regularizar; ao time técnico: escala a conciliação de W-2001 (48000 centavos), ajuste do estorno em ledger_entries/timeline_events e revisão do 504 para consultar Idempotency-Key antes de estornar.

O que sei (fatos)
Rafa Cursos relatou saque de R$ 480,00 (48000 centavos) exibido como "Falhou", estornado em seguida e pago no banco, com W-2001 em PROCESSANDO (14:20:01), timeout 504 em 6,8s -> FALHOU (14:20:08), estorno de 48000 (14:20:09) e consulta por Idempotency-Key retornando CONCLUÍDO (15:40:30).

O que suponho (hipóteses)
O provedor liquidou a transferência mas a resposta estourou o timeout (6,8s / 504), e o fluxo tratou 504 como falha com estorno imediato em vez de consultar o estado pela Idempotency-Key antes de devolver o saldo.

O que preciso confirmar
Lançamentos em ledger_entries e timeline_events da W-2001, evidência da consulta por Idempotency-Key W-2001 às 15:40:30 (CONCLUÍDO / 48000) e eventual uso ou novo saque do valor estornado após 14:20:09.

Resposta ao produtor
Informa que localizou o saque de R$ 480,00 (W-2001), explica a falha de comunicação do provedor que gerou o estorno automático, avisa da conciliação técnica e pede para não usar ou sacar o valor até a confirmação.

Ticket de escalonamento ao time técnico
Abre incidente de alta severidade para W-2001 (Rafa Cursos, 48000 centavos / R$ 480,00, 504/FALHOU + estorno às 14:20:08–14:20:09 vs. CONCLUÍDO às 15:40:30) pedindo conciliação no ledger_entries/timeline_events, checagem de uso pós-14:20:09 e consulta por Idempotency-Key em timeouts 504 antes de estornar.

Respostas às perguntas do Caso C
1. Qual é a causa mais provável?
O endpoint http://duda.example/webhook está retornando HTTP 301 (ex.: mudança de rota ou redirecionamento http para https) e o gateway não segue redirecionamentos (redirect: 'manual'), falhando após 3 tentativas.

2. O que você pede à produtora?
A URL final sem redirecionamento (idealmente em https://), confirmação de que aceita POST JSON validando HMAC/X-Event-Id com resposta 2xx rápida, e autorização para reenviar o payment.approved após o ajuste.

3. O que é responsabilidade dela e o que é nosso?
Dela: manter endpoint ativo sem 301, responder 2xx e tratar assinatura/idempotência; nossa: liquidar a venda, assinar e tentar entregar webhooks registrando logs (webhook_attempts/timeline_events), orientar e disponibilizar reenvio.

4. Como evitar que isso se repita?
Exigir e testar URLs https:// sem redirect 301/302 no cadastro, alertar falhas consecutivas/webhook_exhausted e manter idempotência por event_id com reenvio manual (POST /webhooks/resend).

O que sei (fatos)
Duda Infoprodutos não recebe avisos de venda desde ontem; o evento payment.approved (EV-3001 para http://duda.example/webhook) recebeu HTTP 301 nas 3 tentativas (0ms, 800ms, 1600ms com redirect: 'manual') e encerrou como webhook_exhausted.

O que suponho (hipóteses)
A URL foi redirecionada (ex.: http para https) no servidor da produtora, o gateway bloqueia redirect 301 (redirect: 'manual') por segurança da assinatura HMAC esgotando as tentativas, e a venda seguiu aprovada no ledger sem notificar o destino.

O que preciso confirmar
Logs em webhook_attempts e timeline_events do EV-3001 (Location, X-Event-Id, X-Signature), liquidação normal da cobrança no ledger_entries, URL definitiva https:// ativa da produtora e sucesso após POST /webhooks/resend.

Resposta ao produtor
Informa que o payment.approved (EV-3001) para http://duda.example/webhook recebeu 3 retornos HTTP 301, explica que o gateway não segue redirecionamentos por segurança, confirma que a venda está salva e pede a URL final https:// sem 301 para reenvio.

Ticket de escalonamento ao time técnico
Abre incidente de média severidade para EV-3001 (Duda Infoprodutos, payment.approved, 3 tentativas com 301 em http://duda.example/webhook -> webhook_exhausted) pedindo checagem do Location nos logs, atualização da URL https:// e reenvio com confirmação 2xx.

Caso D: Produtor irritado
Resposta ao produtor
Lamenta a frustração pelo terceiro contato sem solução, valida a preocupação com o valor parado, assume o caso de ponta a ponta revisando o histórico sem fazê-lo repetir tudo e pede apenas o ID (chg_... ou wdr_...) ou e-mail/CPF para localizar o registro e dar um retorno claro.

Como conduzir esse atendimento na prática
Validar sem rebatimento defensivo: reconhecer o desgaste e o dinheiro parado sem reagir à ameaça de denúncia.
Assumir responsabilidade e continuidade: puxar o caso de ponta a ponta sem transferir culpa nem pedir que repita a história.
Pedir só o mínimo necessário para localizar o registro: solicitar chg_.../wdr_... ou dado da conta para cruzar eventos e lançamentos antes de dar prazo concreto.
