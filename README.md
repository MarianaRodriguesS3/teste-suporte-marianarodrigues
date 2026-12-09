# Simulador Payment Gateway — AmploPay

## Sobre o projeto

Este projeto consiste no desenvolvimento de um simulador local de um gateway de pagamentos, inspirado nos fluxos de processamento utilizados em plataformas financeiras.

O objetivo é reproduzir, em ambiente local e utilizando dados fictícios, operações comuns de um gateway, como criação de cobranças, processamento de pagamentos, simulação de provedores, envio de webhooks, controle de saldo, saques e conciliação financeira.

A aplicação foi desenvolvida como parte de um desafio técnico para a área de Suporte Técnico e Desenvolvimento da AmploPay.

> **Importante:** o projeto é exclusivamente um simulador. Não realiza transações financeiras reais e não possui integração com instituições bancárias ou provedores de pagamento externos.

## Backend

**Tecnologias (Backend):** Node.js, Express, Better-SQLite3, Helmet, CORS, Crypto, UUID, Dotenv.

**(O gateway):** a API que cria cobranças, fala com o provedor, avisa o produtor e controla saldo e saque.

### Cria cobranças

Recebe o pedido de compra, confere os dados, evita cobranças duplicadas por acidente e gera a cobrança (com código Pix quando escolhido).

### Fala com o provedor

Simula o retorno do banco ou operadora — como aprovação, recusa, demora, falha temporária ou falta de resposta — e registra cada passo no histórico.

### Avisa o produtor

Envia notificações automáticas quando o pagamento é aprovado, com assinatura de segurança e novas tentativas caso o sistema do produtor esteja fora do ar ou lento.

### Controla saldo

Calcula quanto entra, desconta a taxa do serviço e separa o que já pode ser sacado (como Pix) do que ainda está aguardando liberação (como cartão).

### Controla saque

Confere se há saldo disponível, reserva o valor na hora do pedido, devolve ao saldo se o saque for recusado e permite concluir o processo quando houver indefinição.

## Banco de dados

**Tecnologias (Banco de dados):** SQLite, Better-SQLite3 (modo WAL e foreign_keys).

Armazena localmente e com segurança transacional as cobranças, saques, lançamentos imutáveis do livro-razão, chaves de idempotência, eventos já processados, tentativas de webhook e a linha do tempo de auditoria.

**Provedor falso:** um módulo ou página que faz o papel do banco ou adquirente, com botões para pagar um Pix, aprovar ou recusar um cartão, atrasar, não responder (timeout) e dar erro 500.

```text
Comprador → Checkout → GATEWAY → Provedor (falso)
                          │
                          ├→ avisa o Produtor (webhook assinado)
                          ├→ lança no saldo do Produtor (com taxa)
                          └→ Produtor pede saque → Provedor (falso)
```

## Provedor Falso e Fluxo do Gateway

### Pagar Pix e simular cartão (aprovar, recusar, atrasar, timeout e erro 500)

Simula o banco ou adquirente aprovando o Pix na hora, aprovando ou recusando cartão, aguardando 900ms para aprovar, marcando timeout (unknown) ou retornando erro 500, registrando cada passo na linha do tempo.

### Avisa o produtor (webhook assinado)

Envia notificações automáticas quando a cobrança é paga com assinatura HMAC-SHA256 (`X-Signature`), faz até 3 tentativas (`[0, 800, 1600]` ms) com timeout de 1500ms, permite simular receptor offline/301/500/lento/duplicado e permite reenviar manualmente.

### Lança no saldo do produtor (com taxa)

Desconta automaticamente a tarifa (`3,99% + R$ 0,39`) na liquidação, registra o lançamento no extrato e separa o que entra como disponível na hora (Pix) do que fica aguardando liberação (cartão).

### Produtor pede saque → Provedor (falso) e reconciliação

Reserva o saldo no pedido de saque, estorna se recusado, mantém o estado indefinido (`unknown` / `provider_status: 'unknown'`) quando ocorre timeout e permite concluir o saque depois na reconciliação com o provedor.

## Frontend

**Tecnologias (Frontend):** HTML5, CSS3, JavaScript

### Checkout

Mostra onde o comprador vê a cobrança gerada (valor, método, status e código Pix quando houver), permitindo gerar pagamento e testar repetição da mesma chave sem duplicar.

### Painel do produtor

Exibe as vendas, os saldos (disponível, a liberar e total), o extrato de lançamentos e os saques, permitindo pedir saque e simular o retorno.

### Tela de suporte

Permite buscar uma cobrança ou saque pelo ID e acompanhar o histórico completo (eventos, webhooks e lançamentos de saldo), identificar divergências entre gateway e provedor e reconciliar saques.

## Considerações finais

O simulador reúne em um único ambiente local os fluxos essenciais de um gateway de pagamentos — cobranças com idempotência, simulação de provedor, webhooks assinados com retentativas, livro-razão com cálculo de taxas e separação de saldo, saques com reconciliação e base para estornos e chargebacks.

A arquitetura facilita tanto o entendimento ponta a ponta do ciclo financeiro quanto a investigação de falhas, timeouts, duplicidades e divergências entre gateway e provedor, reforçando boas práticas de consistência, rastreabilidade e suporte técnico.

## Referências

Auxílio de IAs como ChatGPT e Gemini para:

* Pesquisas sobre o tema proposto.
* Pesquisa sobre meios alternativos para elaboração do projeto em dispositivo mobile.
* Tecnologias que teriam melhor compatibilidade com os recursos disponíveis.
* Elaboração, testes e ajustes para garantir o bom funcionamento do código.
* Elaboração e formatação de textos usados no projeto para melhorar leitura e entendimento.

Outras referências:

* **Gateway, adquirente e subadquirente:** [Stone](https://conteudo.stone.com.br/gateway-de-pagamento/) · [Hotmart](https://hotmart.com/pt-br/blog/gateway-de-pagamento)
* **Idempotência, ciclo de vida do pagamento e webhooks:** [Stripe — Idempotent Requests](https://docs.stripe.com/api/idempotent_requests) · [Stripe — Payment Intents](https://docs.stripe.com/payments/payment-intents)
* **Pix e devolução (MED):** [Nubank — Mecanismo Especial de Devolução](https://blog.nubank.com.br/mecanismo-especial-de-devolucao-pix-como-funciona/) · [Banco Central — FAQ MED](https://www.bcb.gov.br/meubc/faqs/p/o-que-e-e-como-funciona-o-mecanismo-especial-de-devolucao-med)

## Como rodar o projeto localmente

### 1. Clonar o repositório
```bash
git clone [https://github.com/MarianaRodriguesS3/teste-suporte-marianarodrigues.git](https://github.com/MarianaRodriguesS3/teste-suporte-marianarodrigues.git)
cd teste-suporte-marianarodrigues
```

### 2. Instalar as dependências
```bash
npm install
```

### 3. Colocar o servidor no ar
```bash
npm run dev
```
*(Ou `npm start` — o servidor sobe em `http://localhost:3000` e cria o `gateway.db` automaticamente.)*
