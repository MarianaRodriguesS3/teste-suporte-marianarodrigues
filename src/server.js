require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const crypto = require('crypto');
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const { db, registrarEvento } = require('./db');

const app = express();
app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, '..', 'public')));

const SEGREDO_WEBHOOK = process.env.WEBHOOK_SECRET || 'segredo-ficticio-amplopay-dev';
const TAXA_PERCENTUAL_BPS = 399;
const TAXA_FIXA_CENTAVOS = 39;

const configuracaoReceptor = {
  online: true,
  mode: 'ok',
  webhookUrl: 'http://localhost:3000/mock-producer/webhook',
  eventosProcessados: new Set()
};

const gerarHash = (obj) => crypto.createHash('sha256').update(JSON.stringify(obj)).digest('hex');
const assinarPayload = (raw) => crypto.createHmac('sha256', SEGREDO_WEBHOOK).update(raw).digest('hex');
const calcularTaxaCentavos = (amountCents) => Math.round((amountCents * TAXA_PERCENTUAL_BPS) / 10000) + TAXA_FIXA_CENTAVOS;

function obterSaldos() {
  const rows = db.prepare('SELECT amount_cents, available_now FROM ledger_entries').all();
  let available_cents = 0, pending_release_cents = 0, total_cents = 0;
  for (const row of rows) {
    total_cents += row.amount_cents;
    if (row.available_now === 1) available_cents += row.amount_cents;
    else pending_release_cents += row.amount_cents;
  }
  return { available_cents, pending_release_cents, total_cents };
}

function liquidarCobrancaPaga(chargeId, eventId, origem) {
  const charge = db.prepare('SELECT * FROM charges WHERE id = ?').get(chargeId);
  if (!charge) return { error: 'Cobrança não encontrada.', statusCode: 404 };
  if (eventId && db.prepare('SELECT * FROM processed_provider_events WHERE event_id = ?').get(eventId)) {
    registrarEvento('charge', chargeId, 'duplicate_provider_event_ignored', { event_id: eventId, origem });
    return { duplicate: true, charge };
  }
  if (charge.status === 'paid') {
    registrarEvento('charge', chargeId, 'ignored_transition_already_paid', { origem, event_id: eventId || null });
    return { alreadyPaid: true, charge };
  }
  const agora = new Date().toISOString();
  const feeCents = calcularTaxaCentavos(charge.amount_cents);
  const netCents = Math.max(0, charge.amount_cents - feeCents);
  const availableNow = charge.method === 'pix' ? 1 : 0;

  db.transaction(() => {
    db.prepare(`UPDATE charges SET status = 'paid', provider_status = 'paid', updated_at = ? WHERE id = ?`).run(agora, chargeId);
    if (eventId) db.prepare(`INSERT INTO processed_provider_events (event_id, charge_id, outcome, created_at) VALUES (?, ?, 'paid', ?)`).run(eventId, chargeId, agora);
    db.prepare(`INSERT INTO ledger_entries (charge_id, entry_type, amount_cents, available_now, description, created_at) VALUES (?, ?, ?, ?, ?, ?)`).run(chargeId, availableNow ? 'credit_available' : 'credit_pending', charge.amount_cents, availableNow, `Venda aprovada (${charge.method.toUpperCase()}) #${chargeId}`, agora);
    db.prepare(`INSERT INTO ledger_entries (charge_id, entry_type, amount_cents, available_now, description, created_at) VALUES (?, 'fee', ?, ?, ?, ?)`).run(chargeId, -feeCents, availableNow, `Taxa gateway (3,99% + R$ 0,39) #${chargeId}`, agora);
  })();

  registrarEvento('charge', chargeId, 'charge_paid', { origem, event_id: eventId || null, gross_cents: charge.amount_cents, fee_cents: feeCents, net_cents: netCents, available_now: availableNow === 1 });
  const updatedCharge = db.prepare('SELECT * FROM charges WHERE id = ?').get(chargeId);
  enviarWebhookComTentativas(updatedCharge, 'payment.approved').catch(() => {});
  return { charge: updatedCharge, fee_cents: feeCents, net_cents: netCents };
}

function alterarEstadoCobranca(chargeId, nextStatus, motivo, origem) {
  const charge = db.prepare('SELECT * FROM charges WHERE id = ?').get(chargeId);
  if (!charge) return { error: 'Cobrança não encontrada.', statusCode: 404 };
  if (charge.status === 'paid') {
    registrarEvento('charge', chargeId, 'blocked_transition_after_paid', { nextStatus, motivo, origem });
    return { blocked: true, charge };
  }
  const agora = new Date().toISOString();
  const providerStatus = nextStatus === 'failed' ? 'failed' : charge.provider_status;
  db.prepare(`UPDATE charges SET status = ?, provider_status = ?, updated_at = ? WHERE id = ?`).run(nextStatus, providerStatus, agora, chargeId);
  registrarEvento('charge', chargeId, nextStatus === 'failed' ? 'charge_failed' : 'charge_unknown_timeout', { motivo, origem });
  return { charge: db.prepare('SELECT * FROM charges WHERE id = ?').get(chargeId) };
}

async function enviarWebhookComTentativas(charge, eventType, manualEventId = null) {
  const eventId = manualEventId || `evt_${uuidv4().slice(0, 8)}`;
  const rawPayload = JSON.stringify({ event_id: eventId, event_type: eventType, charge_id: charge.id, status: charge.status, amount_cents: charge.amount_cents, method: charge.method, timestamp: new Date().toISOString() });
  const signature = assinarPayload(rawPayload);
  const intervalosMs = [0, 800, 1600];

  for (let i = 0; i < intervalosMs.length; i++) {
    if (intervalosMs[i] > 0) await new Promise((resolve) => setTimeout(resolve, intervalosMs[i]));
    const attempt = i + 1, agora = new Date().toISOString(), ultima = attempt === intervalosMs.length;
    if (!configuracaoReceptor.online) {
      db.prepare(`INSERT INTO webhook_attempts (event_id, charge_id, attempt_number, url, payload, signature, status_code, response_body, outcome, created_at) VALUES (?, ?, ?, ?, ?, ?, NULL, 'Receptor desligado', ?, ?)`).run(eventId, charge.id, attempt, configuracaoReceptor.webhookUrl, rawPayload, signature, ultima ? 'exhausted' : 'retry_scheduled', agora);
      registrarEvento('charge', charge.id, 'webhook_attempt_failed', { event_id: eventId, attempt, reason: 'receiver_offline' });
      continue;
    }
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 1500);
      const resp = await fetch(configuracaoReceptor.webhookUrl, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Signature': signature, 'X-Event-Id': eventId }, body: rawPayload, redirect: 'manual', signal: controller.signal });
      clearTimeout(timeoutId);
      const responseText = await resp.text();
      const ok = resp.status >= 200 && resp.status < 300;
      const isRedirect = resp.status >= 300 && resp.status < 400;
      const outcome = ok ? 'delivered' : isRedirect ? (ultima ? 'redirect_301' : 'redirect_301_retry') : (ultima ? 'exhausted' : 'retry_scheduled');
      db.prepare(`INSERT INTO webhook_attempts (event_id, charge_id, attempt_number, url, payload, signature, status_code, response_body, outcome, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(eventId, charge.id, attempt, configuracaoReceptor.webhookUrl, rawPayload, signature, resp.status, responseText.slice(0, 200), outcome, agora);
      registrarEvento('charge', charge.id, ok ? 'webhook_delivered' : 'webhook_attempt_failed', { event_id: eventId, attempt, status_code: resp.status, outcome });
      if (ok) break;
    } catch (err) {
      const isTimeout = err.name === 'AbortError';
      db.prepare(`INSERT INTO webhook_attempts (event_id, charge_id, attempt_number, url, payload, signature, status_code, response_body, outcome, created_at) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`).run(eventId, charge.id, attempt, configuracaoReceptor.webhookUrl, rawPayload, signature, isTimeout ? 'Timeout no receptor' : err.message, ultima ? 'exhausted' : 'retry_scheduled', agora);
      registrarEvento('charge', charge.id, 'webhook_attempt_failed', { event_id: eventId, attempt, outcome: isTimeout ? 'timeout' : 'network_error' });
    }
  }
}

app.post('/charges', async (req, res) => {
  const idemKey = req.header('Idempotency-Key');
  const { amount_cents, method, buyer, provider_sim } = req.body || {};
  if (!Number.isInteger(amount_cents) || amount_cents <= 0) return res.status(400).json({ error: 'amount_cents deve ser inteiro positivo em centavos.' });
  if (!['pix', 'card'].includes(method)) return res.status(400).json({ error: 'method deve ser pix ou card.' });
  if (!buyer?.name || !buyer?.email || !buyer?.cpf) return res.status(400).json({ error: 'Dados fictícios do comprador são obrigatórios.' });

  const reqHash = gerarHash({ amount_cents, method, buyer, provider_sim: provider_sim || null });
  if (idemKey) {
    const existing = db.prepare(`SELECT * FROM idempotency_keys WHERE idem_key = ? AND scope = 'charges'`).get(idemKey);
    if (existing) return existing.request_hash !== reqHash ? res.status(409).json({ error: 'Idempotency-Key já usada com dados diferentes.' }) : res.status(existing.response_status).json(JSON.parse(existing.response_body));
  }

  const id = `chg_${uuidv4().slice(0, 8)}`, agora = new Date().toISOString();
  const pixCode = method === 'pix' ? `00020126360014BR.GOV.BCB.PIX0114${id}5204000053039865802BR` : null;
  db.prepare(`INSERT INTO charges (id, amount_cents, method, status, provider_status, buyer_name, buyer_email, buyer_cpf, pix_code, created_at, updated_at) VALUES (?, ?, ?, 'pending', 'pending', ?, ?, ?, ?, ?, ?)`).run(id, amount_cents, method, buyer.name, buyer.email, buyer.cpf, pixCode, agora, agora);
  registrarEvento('charge', id, 'charge_created', { amount_cents, method, status: 'pending' });

  if (method === 'card' && provider_sim) {
    if (provider_sim === 'approve') liquidarCobrancaPaga(id, `prov_${uuidv4().slice(0, 8)}`, 'card_sync_approve');
    else if (provider_sim === 'decline') alterarEstadoCobranca(id, 'failed', 'Cartão recusado pelo provedor', 'card_sync_decline');
    else if (provider_sim === 'error_500') alterarEstadoCobranca(id, 'failed', 'Erro 500 no provedor ao processar cartão', 'card_sync_500');
    else if (provider_sim === 'delay') { await new Promise((resolve) => setTimeout(resolve, 900)); liquidarCobrancaPaga(id, `prov_${uuidv4().slice(0, 8)}`, 'card_sync_delayed_approve'); }
    else if (provider_sim === 'timeout') alterarEstadoCobranca(id, 'unknown', 'Timeout na resposta síncrona do provedor', 'card_sync_timeout');
  }

  const charge = db.prepare('SELECT * FROM charges WHERE id = ?').get(id);
  const body = { id: charge.id, amount_cents: charge.amount_cents, method: charge.method, status: charge.status, buyer, pix_code: charge.pix_code, created_at: charge.created_at };
  if (idemKey) db.prepare(`INSERT INTO idempotency_keys (idem_key, scope, request_hash, response_status, response_body, created_at) VALUES (?, 'charges', ?, 201, ?, ?)`).run(idemKey, reqHash, JSON.stringify(body), agora);
  return res.status(201).json(body);
});

app.get('/charges', (req, res) => res.json({ charges: db.prepare('SELECT * FROM charges ORDER BY rowid DESC').all() }));

app.get('/charges/:id', (req, res) => {
  const charge = db.prepare('SELECT * FROM charges WHERE id = ?').get(req.params.id);
  if (!charge) return res.status(404).json({ error: 'Cobrança não encontrada.' });
  const timeline = db.prepare(`SELECT * FROM timeline_events WHERE entity_type = 'charge' AND entity_id = ? ORDER BY id ASC`).all(charge.id).map((item) => ({ ...item, details: JSON.parse(item.details) }));
  return res.json({ charge, timeline, webhooks: db.prepare('SELECT * FROM webhook_attempts WHERE charge_id = ? ORDER BY id ASC').all(charge.id), ledger: db.prepare('SELECT * FROM ledger_entries WHERE charge_id = ? ORDER BY id ASC').all(charge.id) });
});

app.post('/provider/charges/:id/pay-pix', (req, res) => {
  const eventId = req.body?.event_id || `pix_ev_${uuidv4().slice(0, 8)}`;
  const resultado = liquidarCobrancaPaga(req.params.id, eventId, 'provider_pix_callback');
  return resultado.error ? res.status(resultado.statusCode).json({ error: resultado.error }) : res.json({ ok: true, event_id: eventId, ...resultado });
});

app.post('/provider/charges/:id/simulate', async (req, res) => {
  const { action, event_id } = req.body;
  const charge = db.prepare('SELECT * FROM charges WHERE id = ?').get(req.params.id);
  if (!charge) return res.status(404).json({ error: 'Cobrança não encontrada.' });
  if (action === 'approve') return res.json(liquidarCobrancaPaga(charge.id, event_id || `prov_${uuidv4().slice(0, 8)}`, 'provider_sim_approve'));
  if (action === 'decline') return res.json(alterarEstadoCobranca(charge.id, 'failed', 'Recusado pelo provedor falso', 'provider_sim_decline'));
  if (action === 'error_500') {
    db.prepare(`UPDATE charges SET provider_status = 'error_500', updated_at = ? WHERE id = ?`).run(new Date().toISOString(), charge.id);
    registrarEvento('charge', charge.id, 'provider_error_500', { action: 'error_500' });
    return res.status(500).json({ error: 'Erro 500 simulado no provedor falso.' });
  }
  if (action === 'delay') { await new Promise((resolve) => setTimeout(resolve, 900)); return res.json(liquidarCobrancaPaga(charge.id, event_id || `prov_${uuidv4().slice(0, 8)}`, 'provider_sim_delayed_approve')); }
  if (action === 'timeout') return res.json(alterarEstadoCobranca(charge.id, 'unknown', 'Timeout simulado no provedor falso', 'provider_sim_timeout'));
  return res.status(400).json({ error: 'Ação inválida.' });
});

app.post('/provider/charges/:id/force-divergence', (req, res) => {
  const charge = db.prepare('SELECT * FROM charges WHERE id = ?').get(req.params.id);
  if (!charge) return res.status(404).json({ error: 'Cobrança não encontrada.' });
  const providerStatus = req.body?.provider_status || 'paid';
  db.prepare(`UPDATE charges SET provider_status = ?, updated_at = ? WHERE id = ?`).run(providerStatus, new Date().toISOString(), charge.id);
  registrarEvento('charge', charge.id, 'provider_status_diverged', { gateway_status: charge.status, provider_status: providerStatus });
  res.json({ ok: true, charge: db.prepare('SELECT * FROM charges WHERE id = ?').get(charge.id) });
});

app.post('/webhooks/resend', async (req, res) => {
  const charge = db.prepare('SELECT * FROM charges WHERE id = ?').get(req.body?.charge_id);
  if (!charge) return res.status(404).json({ error: 'Cobrança não encontrada.' });
  registrarEvento('charge', charge.id, 'webhook_manual_resend', { event_type: req.body?.event_type || 'payment.approved' });
  await enviarWebhookComTentativas(charge, req.body?.event_type || 'payment.approved');
  res.json({ ok: true, charge_id: charge.id });
});

app.get('/balance', (req, res) => res.json({ balances: obterSaldos(), ledger: db.prepare('SELECT * FROM ledger_entries ORDER BY id DESC').all() }));

app.get('/reconciliation', (req, res) => {
  const charges = db.prepare('SELECT * FROM charges ORDER BY rowid DESC').all();
  const divergences = charges.filter((item) => item.status !== item.provider_status).map((item) => ({ charge_id: item.id, amount_cents: item.amount_cents, gateway_status: item.status, provider_status: item.provider_status, issue: `Gateway está '${item.status}' e provedor está '${item.provider_status}'` }));
  res.json({ total_charges: charges.length, divergences });
});

app.post('/withdrawals', (req, res) => {
  const idemKey = req.header('Idempotency-Key');
  const { amount_cents, provider_outcome } = req.body;
  if (!idemKey) return res.status(400).json({ error: 'Cabeçalho Idempotency-Key é obrigatório para saques.' });
  if (!Number.isInteger(amount_cents) || amount_cents <= 0) return res.status(400).json({ error: 'amount_cents deve ser inteiro positivo em centavos.' });

  const reqHash = gerarHash({ amount_cents, provider_outcome: provider_outcome || 'ok' });
  const existing = db.prepare(`SELECT * FROM idempotency_keys WHERE idem_key = ? AND scope = 'withdrawals'`).get(idemKey);
  if (existing) return existing.request_hash !== reqHash ? res.status(409).json({ error: 'Idempotency-Key de saque já usada com dados diferentes.' }) : res.status(existing.response_status).json(JSON.parse(existing.response_body));

  const balances = obterSaldos();
  if (balances.available_cents < amount_cents) return res.status(400).json({ error: 'Saldo disponível insuficiente.', balances });

  const id = `wdr_${uuidv4().slice(0, 8)}`, agora = new Date().toISOString(), outcome = provider_outcome || 'ok';
  const finalStatus = outcome === 'ok' ? 'completed' : outcome === 'decline' ? 'failed' : 'unknown';
  const finalProviderStatus = outcome === 'ok' ? 'completed' : outcome === 'decline' ? 'failed' : 'completed';

  db.transaction(() => {
    db.prepare(`INSERT INTO withdrawals (id, idem_key, amount_cents, status, provider_status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`).run(id, idemKey, amount_cents, finalStatus, finalProviderStatus, agora, agora);
    db.prepare(`INSERT INTO ledger_entries (withdrawal_id, entry_type, amount_cents, available_now, description, created_at) VALUES (?, 'withdrawal_hold', ?, 1, ?, ?)`).run(id, -amount_cents, `Reserva de saque #${id} (idem: ${idemKey})`, agora);
    if (outcome === 'decline') db.prepare(`INSERT INTO ledger_entries (withdrawal_id, entry_type, amount_cents, available_now, description, created_at) VALUES (?, 'withdrawal_release', ?, 1, ?, ?)`).run(id, amount_cents, `Estorno de saque recusado #${id}`, agora);
  })();

  registrarEvento('withdrawal', id, 'withdrawal_created', { amount_cents, idem_key: idemKey, outcome });
  if (outcome === 'ok') registrarEvento('withdrawal', id, 'withdrawal_completed', { amount_cents });
  if (outcome === 'decline') registrarEvento('withdrawal', id, 'withdrawal_failed_released', { amount_cents });
  if (outcome === 'timeout') registrarEvento('withdrawal', id, 'withdrawal_unknown_held', { amount_cents, reason: 'provider_timeout' });

  const body = { id, idem_key: idemKey, amount_cents, status: finalStatus, balances: obterSaldos() };
  db.prepare(`INSERT INTO idempotency_keys (idem_key, scope, request_hash, response_status, response_body, created_at) VALUES (?, 'withdrawals', ?, 201, ?, ?)`).run(idemKey, reqHash, JSON.stringify(body), agora);
  return res.status(201).json(body);
});

app.get('/withdrawals/:id', (req, res) => {
  const withdrawal = db.prepare('SELECT * FROM withdrawals WHERE id = ?').get(req.params.id);
  if (!withdrawal) return res.status(404).json({ error: 'Saque não encontrado.' });
  const timeline = db.prepare(`SELECT * FROM timeline_events WHERE entity_type = 'withdrawal' AND entity_id = ? ORDER BY id ASC`).all(withdrawal.id).map((item) => ({ ...item, details: JSON.parse(item.details) }));
  res.json({ withdrawal, timeline, ledger: db.prepare('SELECT * FROM ledger_entries WHERE withdrawal_id = ? ORDER BY id ASC').all(withdrawal.id) });
});

app.post('/withdrawals/:id/reconcile-provider', (req, res) => {
  const withdrawal = db.prepare('SELECT * FROM withdrawals WHERE id = ?').get(req.params.id);
  if (!withdrawal) return res.status(404).json({ error: 'Saque não encontrado.' });
  const agora = new Date().toISOString();
  if (withdrawal.provider_status === 'completed' && withdrawal.status !== 'completed') {
    db.prepare(`UPDATE withdrawals SET status = 'completed', updated_at = ? WHERE id = ?`).run(agora, withdrawal.id);
    registrarEvento('withdrawal', withdrawal.id, 'withdrawal_reconciled_completed', { idem_key: withdrawal.idem_key });
  }
  res.json({ withdrawal: db.prepare('SELECT * FROM withdrawals WHERE id = ?').get(withdrawal.id), balances: obterSaldos() });
});

const PORT = process.env.PORT || 3000;
if (require.main === module) app.listen(PORT, () => console.log(`Gateway rodando na porta ${PORT}`));
module.exports = app;
