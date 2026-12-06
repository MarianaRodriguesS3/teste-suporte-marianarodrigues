const crypto = require('crypto');
const path = require('path');
const express = require('express');
const { db, registrarEvento } = require('./db');

const app = express();
const PORT = process.env.PORT || 3000;
const SEGREDO = process.env.WEBHOOK_SECRET || 'amplopay_dev_secret';

app.use(express.json());
app.use(express.static(path.join(__dirname, '..', 'public')));

const receptor = {
  online: true,
  mode: 'ok',
  webhookUrl: `http://localhost:${PORT}/mock-producer/webhook`,
  seen: new Set()
};
const saqueCfg = { mode: 'ok', outcomes: new Map() };

const agora = () => new Date().toISOString();
const idGerar = (p) => `${p}_${crypto.randomBytes(5).toString('hex')}`;
const hashObj = (o) => crypto.createHash('sha256').update(JSON.stringify(o)).digest('hex');
const assinar = (raw) => crypto.createHmac('sha256', SEGREDO).update(raw).digest('hex');
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
const taxaCentavos = (cents) => Math.round((cents * 399) / 10000) + 39;

function lancamento({ chargeId = null, withdrawalId = null, entryType, amountCents, availableNow, description }) {
  db.prepare(
    `INSERT INTO ledger_entries (charge_id, withdrawal_id, entry_type, amount_cents, available_now, description, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(chargeId, withdrawalId, entryType, amountCents, availableNow ? 1 : 0, description, agora());
}

function saldos() {
  const rows = db.prepare(`SELECT amount_cents, available_now FROM ledger_entries`).all();
  let available_cents = 0;
  let pending_release_cents = 0;
  let total_cents = 0;
  for (const r of rows) {
    total_cents += r.amount_cents;
    if (r.available_now === 1) available_cents += r.amount_cents;
    else pending_release_cents += r.amount_cents;
  }
  return { available_cents, pending_release_cents, total_cents };
}

function comIdempotencia(scope, idemKey, reqPayload, fn) {
  if (!idemKey) return fn();
  const reqHash = hashObj(reqPayload);
  const row = db.prepare(`SELECT scope, request_hash, response_status, response_body FROM idempotency_keys WHERE idem_key = ?`).get(idemKey);
  if (row) {
    if (row.scope !== scope || row.request_hash !== reqHash) {
      return { statusCode: 409, body: { error: "Não foi possível concluir a operação pois essa chave já foi utilizada, selecione uma nova Idempotency-Key e tente novamente." } };
    }
    let parsedBody = {};
    try { parsedBody = row.response_body ? JSON.parse(row.response_body) : {}; } catch { parsedBody = {}; }
    return { statusCode: row.response_status || 200, body: parsedBody, replay: true };
  }
  try {
    const rawRes = fn();
    const statusCode = rawRes && Number.isInteger(rawRes.statusCode) ? rawRes.statusCode : 200;
    const rawBody = rawRes && Object.prototype.hasOwnProperty.call(rawRes, "body") ? rawRes.body : rawRes;
    const safeBody = rawBody && typeof rawBody === "object" ? rawBody : { ok: true };
    const serializedBody = JSON.stringify(safeBody) || "{}";
    db.prepare(
      `INSERT INTO idempotency_keys (idem_key, scope, request_hash, response_status, response_body, created_at) VALUES (?, ?, ?, ?, ?, ?)`
    ).run(idemKey, scope, reqHash, statusCode, serializedBody, agora());
    return { statusCode, body: safeBody };
  } catch (err) {
    if (err && String(err.code || "").includes("SQLITE_CONSTRAINT")) {
      const corrida = db.prepare(`SELECT scope, request_hash, response_status, response_body FROM idempotency_keys WHERE idem_key = ?`).get(idemKey);
      if (corrida) {
        if (corrida.scope !== scope || corrida.request_hash !== reqHash) {
          return { statusCode: 409, body: { error: "Não foi possível concluir a operação pois essa chave já foi utilizada, selecione uma nova Idempotency-Key e tente novamente." } };
        }
        let parsedBody = {};
        try { parsedBody = corrida.response_body ? JSON.parse(corrida.response_body) : {}; } catch { parsedBody = {}; }
        return { statusCode: corrida.response_status || 200, body: parsedBody, replay: true };
      }
    }
    throw err;
  }
}
async function enviarWebhook(charge, eventType = 'payment.approved') {
  const eventId = idGerar('evt');
  const payloadObj = {
    event_id: eventId,
    event_type: eventType,
    charge_id: charge.id,
    status: charge.status,
    amount_cents: charge.amount_cents,
    method: charge.method,
    timestamp: agora()
  };
  const raw = JSON.stringify(payloadObj);
  const sig = assinar(raw);
  const delays = [0, 800, 1600];
  const url = receptor.webhookUrl || `http://127.0.0.1:${PORT}/mock-producer/webhook`;

  for (let i = 0; i < delays.length; i++) {
    if (delays[i] > 0) await esperar(delays[i]);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 1500);
    try {
      const r = await fetch(url, {
        method: 'POST',
        redirect: 'manual',
        headers: { 'Content-Type': 'application/json', 'X-Event-Id': eventId, 'X-Signature': sig },
        body: raw,
        signal: ctrl.signal
      });
      clearTimeout(timer);
      const respBody = await r.text();
      const last = i === delays.length - 1;
      const ok = r.status >= 200 && r.status < 300;
      const outcome = ok ? 'delivered' : r.status === 301 ? (last ? 'redirect_301' : 'redirect_301_retry') : (last ? 'exhausted' : `http_${r.status}_retry`);
      db.prepare(
        `INSERT INTO webhook_attempts (event_id, charge_id, event_type, attempt_number, url, payload, signature, status_code, response_body, outcome, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(eventId, charge.id, eventType, i + 1, url, raw, sig, r.status, respBody, outcome, agora());
      if (ok) {
        registrarEvento('charge', charge.id, 'webhook_delivered', { event_id: eventId, event_type: eventType, attempt: i + 1 });
        return { delivered: true, eventId, attempt: i + 1 };
      }
    } catch (e) {
      clearTimeout(timer);
      const last = i === delays.length - 1;
      const outcome = last ? 'exhausted' : (e && e.name === 'AbortError' ? 'timeout_retry' : 'error_retry');
      db.prepare(
        `INSERT INTO webhook_attempts (event_id, charge_id, event_type, attempt_number, url, payload, signature, status_code, response_body, outcome, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(eventId, charge.id, eventType, i + 1, url, raw, sig, null, e?.message || 'err', outcome, agora());
    }
  }
  registrarEvento('charge', charge.id, 'webhook_exhausted', { event_id: eventId, event_type: eventType });
  return { delivered: false, eventId };
}

function liquidarPago(chargeId, eventId = null, origem = 'provider') {
  const r = db.transaction(() => {
    const c = db.prepare(`SELECT * FROM charges WHERE id = ?`).get(chargeId);
    if (!c) return { notFound: true };
    if (eventId) {
      if (db.prepare(`SELECT event_id FROM processed_provider_events WHERE event_id = ?`).get(eventId)) {
        registrarEvento('charge', chargeId, 'duplicate_event_ignored', { event_id: eventId });
        return { deduplicated: true, charge: c };
      }
      db.prepare(`INSERT INTO processed_provider_events (event_id, charge_id, outcome, created_at) VALUES (?, ?, 'paid', ?)`).run(eventId, chargeId, agora());
    }
    if (c.status !== 'pending' && c.status !== 'unknown') {
      return { ignored: true, charge: c };
    }
    const disp = c.method === 'pix';
    const fee = taxaCentavos(c.amount_cents);
    const ts = agora();
    db.prepare(`UPDATE charges SET status = 'paid', provider_status = 'paid', updated_at = ? WHERE id = ?`).run(ts, chargeId);
    lancamento({
      chargeId,
      entryType: disp ? 'credit_available' : 'credit_pending',
      amountCents: c.amount_cents,
      availableNow: disp,
      description: `Venda ${c.method.toUpperCase()} (${chargeId})`
    });
    lancamento({
      chargeId,
      entryType: 'fee',
      amountCents: -fee,
      availableNow: disp,
      description: `Taxa 3,99% + R$ 0,39 (${chargeId})`
    });
    registrarEvento('charge', chargeId, 'charge_paid', { origem, fee_cents: fee, available_now: disp });
    return { paid: true, charge: db.prepare(`SELECT * FROM charges WHERE id = ?`).get(chargeId) };
  })();

  if (r.paid && r.charge) {
    setImmediate(() => enviarWebhook(r.charge, 'payment.approved').catch(() => {}));
  }
  return r;
}

// Cobranças
app.post('/charges', async (req, res) => {
  console.log('[DEBUG /charges]', { ct: req.header('content-type'), headersIdem: req.header('Idempotency-Key'), body: req.body });
  const idemKey = req.header('Idempotency-Key') || null;
  const payload = req.body && typeof req.body === 'object' ? req.body : {};
  const { amount_cents, method, buyer, customer, provider_sim } = payload;
  const b = buyer || customer || {};
  const amount = Number(amount_cents);
  if (!Number.isInteger(amount) || amount <= 0 || !['pix', 'card'].includes(method)) {
    return res.status(400).json({ error: 'Confira o valor (deve ser maior que R$ 0,00) e escolha Pix ou Cartão para continuar.' });
  }
  if (method === 'card' && provider_sim === 'delay') await esperar(900);

  const norm = {
    amount_cents: amount,
    method,
    buyer: { name: b.name || 'Cliente', email: b.email || 'cliente@teste.com', cpf: b.cpf || b.document || '00000000000' },
    provider_sim: provider_sim || null
  };

  const out = comIdempotencia('charges:create', idemKey, norm, () => {
    const id = idGerar('chg');
    const ts = agora();
    let status = 'pending';
    let provider_status = 'pending';
    if (method === 'card' && provider_sim) {
      if (provider_sim === 'approve' || provider_sim === 'delay') provider_status = 'approved';
      else if (provider_sim === 'decline') { status = 'failed'; provider_status = 'declined'; }
      else if (provider_sim === 'timeout') { status = 'unknown'; provider_status = 'timeout'; }
      else if (provider_sim === 'error_500') { status = 'failed'; provider_status = 'error_500'; }
    }
    const pixCode = method === 'pix' ? `PIX:${id}:${amount}` : null;
    db.prepare(
      `INSERT INTO charges (id, amount_cents, refunded_cents, method, status, provider_status, buyer_name, buyer_email, buyer_cpf, pix_code, created_at, updated_at)
       VALUES (?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, amount, method, status, provider_status, norm.buyer.name, norm.buyer.email, norm.buyer.cpf, pixCode, ts, ts);
    registrarEvento('charge', id, 'charge_created', { amount_cents: amount, method, provider_sim: provider_sim || null });
    return { statusCode: 201, body: db.prepare(`SELECT * FROM charges WHERE id = ?`).get(id) };
  });

  if (out.statusCode === 201 && method === 'card' && (provider_sim === 'approve' || provider_sim === 'delay')) {
    const liq = liquidarPago(out.body.id, idGerar('evt_card'), 'card_sync');
    if (liq.charge) out.body = liq.charge;
  }
  res.status(out.statusCode).json(out.body);
});

app.get('/charges', (_req, res) => {
  const charges = db.prepare(`SELECT * FROM charges ORDER BY rowid DESC`).all();
  res.json({ charges });
});

app.get('/charges/:id', (req, res) => {
  const charge = db.prepare(`SELECT * FROM charges WHERE id = ?`).get(req.params.id);
  if (!charge) return res.status(404).json({ error: 'Cobrança não encontrada.' });
  const timeline = db.prepare(`SELECT * FROM timeline_events WHERE entity_type = 'charge' AND entity_id = ? ORDER BY id ASC`).all(req.params.id);
  const webhooks = db.prepare(`SELECT * FROM webhook_attempts WHERE charge_id = ? ORDER BY id ASC`).all(req.params.id);
  const ledger = db.prepare(`SELECT * FROM ledger_entries WHERE charge_id = ? ORDER BY id ASC`).all(req.params.id);
  res.json({ charge, timeline, webhooks, ledger });
});

// Provedor
app.post('/provider/charges/:id/pay-pix', (req, res) => {
  const c = db.prepare(`SELECT * FROM charges WHERE id = ?`).get(req.params.id);
  if (!c) return res.status(404).json({ error: 'Cobrança não encontrada.' });
  if (c.method !== 'pix') return res.status(400).json({ error: 'Cobrança não é PIX.' });
  res.json(liquidarPago(req.params.id, req.header('X-Event-Id') || null, 'pix'));
});

app.post('/provider/charges/:id/simulate', async (req, res) => {
  const { action } = req.body || {};
  const eventId = req.header('X-Event-Id') || null;
  const c = db.prepare(`SELECT * FROM charges WHERE id = ?`).get(req.params.id);
  if (!c) return res.status(404).json({ error: 'Cobrança não encontrada.' });

  if (action === 'delay') await esperar(900);
  if (action === 'approve' || action === 'delay') return res.json(liquidarPago(c.id, eventId, `sim_${action}`));
  if (action === 'decline') {
    if (c.status !== 'paid') {
      db.prepare(`UPDATE charges SET status = 'failed', provider_status = 'declined', updated_at = ? WHERE id = ?`).run(agora(), c.id);
      registrarEvento('charge', c.id, 'charge_declined', {});
    }
    return res.json({ charge: db.prepare(`SELECT * FROM charges WHERE id = ?`).get(c.id) });
  }
  if (action === 'timeout') {
    if (c.status !== 'paid') {
      db.prepare(`UPDATE charges SET status = 'unknown', provider_status = 'timeout', updated_at = ? WHERE id = ?`).run(agora(), c.id);
      registrarEvento('charge', c.id, 'charge_unknown', {});
    }
    return res.json({ charge: db.prepare(`SELECT * FROM charges WHERE id = ?`).get(c.id) });
  }
  if (action === 'error_500') {
    db.prepare(`UPDATE charges SET provider_status = 'error_500', updated_at = ? WHERE id = ?`).run(agora(), c.id);
    registrarEvento('charge', c.id, 'provider_error_500', {});
    return res.status(500).json({ error: 'Erro 500 simulado no provedor.' });
  }
  res.status(400).json({ error: 'Ação inválida.' });
});

app.post('/provider/charges/:id/force-divergence', (req, res) => {
  const c = db.prepare(`SELECT * FROM charges WHERE id = ?`).get(req.params.id);
  if (!c) return res.status(404).json({ error: 'Cobrança não encontrada.' });
  const gw = (req.body && req.body.gateway_status) || c.status;
  const pv = (req.body && req.body.provider_status) || 'paid';
  db.prepare(`UPDATE charges SET status = ?, provider_status = ?, updated_at = ? WHERE id = ?`).run(gw, pv, agora(), c.id);
  registrarEvento('charge', c.id, 'divergence_forced', { gateway_status: gw, provider_status: pv });
  res.json({ charge: db.prepare(`SELECT * FROM charges WHERE id = ?`).get(c.id) });
});

// Webhook e receptor
app.get('/mock-producer/config', (_req, res) => {
  res.json({ online: receptor.online, mode: receptor.mode, webhookUrl: receptor.webhookUrl, seen_count: receptor.seen.size });
});

app.post('/mock-producer/config', (req, res) => {
  const { online, mode, webhookUrl, clear_events, reset_seen } = req.body || {};
  if (typeof online === 'boolean') receptor.online = online;
  if (mode) receptor.mode = mode;
  if (webhookUrl) receptor.webhookUrl = webhookUrl;
  if (clear_events || reset_seen) receptor.seen.clear();
  res.json({ online: receptor.online, mode: receptor.mode, webhookUrl: receptor.webhookUrl, seen_count: receptor.seen.size });
});

app.post('/mock-producer/webhook', async (req, res) => {
  if (!receptor.online) return res.status(503).json({ error: 'Offline' });
  const sig = req.header('X-Signature');
  const raw = JSON.stringify(req.body || {});
  if (!sig || sig !== assinar(raw)) return res.status(401).json({ error: 'Assinatura inválida' });
  if (receptor.mode === '301') return res.status(301).send('Moved');
  if (receptor.mode === '500') return res.status(500).json({ error: 'Erro 500' });
  if (receptor.mode === 'slow') await esperar(2500);
  const eventId = req.header('X-Event-Id') || (req.body && req.body.event_id);
  if (eventId && receptor.seen.has(eventId)) return res.status(200).json({ ok: true, deduplicated: true });
  if (eventId) receptor.seen.add(eventId);
  res.status(200).json({ ok: true, deduplicated: false });
});

app.post('/webhooks/resend', async (req, res) => {
  const c = db.prepare(`SELECT * FROM charges WHERE id = ?`).get((req.body && req.body.charge_id) || '');
  if (!c) return res.status(404).json({ error: 'Cobrança não encontrada.' });
  res.json(await enviarWebhook(c, (req.body && req.body.event_type) || 'payment.approved'));
});

// Saldo, liberação e conciliação
app.get('/balance', (_req, res) => {
  const ledger = db.prepare(`SELECT * FROM ledger_entries ORDER BY id DESC LIMIT 100`).all();
  res.json({ balances: saldos(), ledger });
});

app.post('/balance/release-pending', (_req, res) => {
  const r = db.transaction(() => {
    const pending = db.prepare(`SELECT * FROM ledger_entries WHERE available_now = 0`).all();
    let released = 0;
    for (const row of pending) {
      released += row.amount_cents;
      db.prepare(`UPDATE ledger_entries SET available_now = 1 WHERE id = ?`).run(row.id);
      if (row.charge_id) {
        registrarEvento('charge', row.charge_id, 'pending_released', { amount_cents: row.amount_cents, entry_type: row.entry_type });
      }
    }
    return { released_cents: released, balances: saldos() };
  })();
  res.json(r);
});

app.get('/reconciliation', (_req, res) => {
  const charges = db.prepare(`SELECT * FROM charges ORDER BY id DESC`).all();
  const divergences = charges
    .filter((c) => c.status !== c.provider_status)
    .map((c) => ({
      charge_id: c.id,
      amount_cents: c.amount_cents,
      gateway_status: c.status,
      provider_status: c.provider_status,
      issue: `Gateway ${c.status} vs Provedor ${c.provider_status}`
    }));
  res.json({ total_charges: charges.length, divergences_count: divergences.length, divergences });
});

// Saques
app.get('/withdrawals', (_req, res) => {
  const withdrawals = db.prepare(`SELECT * FROM withdrawals ORDER BY id DESC`).all();
  res.json({ withdrawals });
});

app.post('/withdrawals', (req, res) => {
  try {
    const bodyObj = req.body && typeof req.body === "object" ? req.body : {};
    const idemKey = req.header("Idempotency-Key") || bodyObj.idem_key;
    const amount = Number(bodyObj.amount_cents);
    const outcomeInput = bodyObj.provider_outcome || saqueCfg.mode;
    const modo = outcomeInput === "decline" ? "recusa" : outcomeInput;

    if (!idemKey || !Number.isInteger(amount) || amount <= 0) {
      return res.status(400).json({ error: "Idempotency-Key e valor de saque válidos são obrigatórios." });
    }

    const out = comIdempotencia("withdrawals:create", idemKey, { amount_cents: amount, provider_outcome: outcomeInput }, () => {
      return db.transaction(() => {
        const sld = saldos();
        if (sld.available_cents < amount) {
          return { statusCode: 422, body: { error: "Saldo insuficiente para saque.", available_cents: sld.available_cents } };
        }
        const id = idGerar("wdr");
        const ts = agora();
        const status = modo === "ok" ? "completed" : modo === "recusa" ? "failed" : "unknown";
        const prov = status === "completed" ? "paid" : status === "failed" ? "rejected" : "timeout";
        db.prepare(
          `INSERT INTO withdrawals (id, idem_key, amount_cents, status, provider_status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`
        ).run(id, idemKey, amount, status, prov, ts, ts);

        lancamento({ withdrawalId: id, entryType: "withdrawal_reserve", amountCents: -amount, availableNow: true, description: `Reserva saque (${id})` });
        if (status === "failed") {
          lancamento({ withdrawalId: id, entryType: "withdrawal_release", amountCents: amount, availableNow: true, description: `Estorno recusa saque (${id})` });
        }
        saqueCfg.outcomes.set(idemKey, status);
        registrarEvento("withdrawal", id, "withdrawal_created", { amount_cents: amount, status, idem_key: idemKey });
        const criado = db.prepare(`SELECT * FROM withdrawals WHERE id = ?`).get(id);
        return { statusCode: 201, body: criado };
      })();
    });

    const code = Number.isInteger(out && out.statusCode) ? out.statusCode : 200;
    const respBody = out && out.body && typeof out.body === "object" ? out.body : { error: "Não foi possível realizar o saque." };
    return res.status(code).json(respBody);
  } catch (err) {
    console.error("[ERRO POST /withdrawals]", err);
    return res.status(500).json({ error: (err && err.message) || "Não foi possível realizar o saque." });
  }
});
app.get('/withdrawals/:id', (req, res) => {
  const withdrawal = db.prepare(`SELECT * FROM withdrawals WHERE id = ?`).get(req.params.id);
  if (!withdrawal) return res.status(404).json({ error: 'Saque não encontrado.' });
  const timeline = db.prepare(`SELECT * FROM timeline_events WHERE entity_type = 'withdrawal' AND entity_id = ? ORDER BY id ASC`).all(req.params.id);
  const ledger = db.prepare(`SELECT * FROM ledger_entries WHERE withdrawal_id = ? ORDER BY id ASC`).all(req.params.id);
  res.json({
    withdrawal,
    provider_lookup: { idem_key: withdrawal.idem_key, status: saqueCfg.outcomes.get(withdrawal.idem_key) || withdrawal.status },
    timeline,
    ledger
  });
});

app.post('/withdrawals/:id/resolve', (req, res) => {
  const { resolution } = req.body || {};
  if (!['completed', 'failed'].includes(resolution)) return res.status(400).json({ error: 'resolution inválida.' });
  const out = db.transaction(() => {
    const w = db.prepare(`SELECT * FROM withdrawals WHERE id = ?`).get(req.params.id);
    if (!w) return { statusCode: 404, body: { error: 'Saque não encontrado.' } };
    if (w.status !== 'unknown') return { statusCode: 200, body: { withdrawal: w } };
    db.prepare(`UPDATE withdrawals SET status = ?, provider_status = ?, updated_at = ? WHERE id = ?`).run(
      resolution, resolution === 'completed' ? 'paid' : 'rejected', agora(), w.id
    );
    if (resolution === 'failed') {
      lancamento({ withdrawalId: w.id, entryType: 'withdrawal_release', amountCents: w.amount_cents, availableNow: true, description: `Estorno resolução (${w.id})` });
    }
    saqueCfg.outcomes.set(w.idem_key, resolution);
    registrarEvento('withdrawal', w.id, 'withdrawal_resolved', { resolution });
    return { statusCode: 200, body: { withdrawal: db.prepare(`SELECT * FROM withdrawals WHERE id = ?`).get(w.id) } };
  })();
  res.status(out.statusCode).json(out.body);
});

app.post('/withdrawals/:id/reconcile-provider', (req, res) => {
  const w = db.prepare(`SELECT * FROM withdrawals WHERE id = ?`).get(req.params.id);
  if (!w) return res.status(404).json({ error: 'Saque não encontrado.' });
  const knownOutcome = saqueCfg.outcomes.get(w.idem_key);
  if (w.status === 'unknown' && (knownOutcome === 'completed' || knownOutcome === 'failed')) {
    db.prepare(`UPDATE withdrawals SET status = ?, provider_status = ?, updated_at = ? WHERE id = ?`).run(
      knownOutcome, knownOutcome === 'completed' ? 'paid' : 'rejected', agora(), w.id
    );
    if (knownOutcome === 'failed') {
      lancamento({ withdrawalId: w.id, entryType: 'withdrawal_release', amountCents: w.amount_cents, availableNow: true, description: `Estorno conciliação (${w.id})` });
    }
    registrarEvento('withdrawal', w.id, 'withdrawal_reconciled', { resolution: knownOutcome });
  }
  const updated = db.prepare(`SELECT * FROM withdrawals WHERE id = ?`).get(w.id);
  res.json({ withdrawal: updated, provider_status_seen: knownOutcome || updated.status });
});

// Estorno e Chargeback
app.post('/charges/:id/refund', (req, res) => {
  const idemKey = req.header('Idempotency-Key') || null;
  const c0 = db.prepare(`SELECT * FROM charges WHERE id = ?`).get(req.params.id);
  if (!c0) return res.status(404).json({ error: 'Cobrança não encontrada.' });
  const val = (req.body && req.body.amount_cents) !== undefined ? Number(req.body.amount_cents) : (c0.amount_cents - c0.refunded_cents);

  const out = comIdempotencia(`charges:refund:${c0.id}`, idemKey, { amount_cents: val }, () => {
    return db.transaction(() => {
      const c = db.prepare(`SELECT * FROM charges WHERE id = ?`).get(c0.id);
      if (!['paid', 'partially_refunded'].includes(c.status)) return { statusCode: 422, body: { error: 'Apenas cobranças pagas ou parcialmente estornadas podem ser estornadas.' } };
      if (!Number.isInteger(val) || val <= 0 || val > (c.amount_cents - c.refunded_cents)) return { statusCode: 400, body: { error: 'Valor de estorno inválido.' } };
      if (saldos().available_cents < val) return { statusCode: 422, body: { error: 'Saldo disponível insuficiente para realizar o estorno.' } };
      const novoRef = c.refunded_cents + val;
      const novoStatus = novoRef === c.amount_cents ? 'refunded' : 'partially_refunded';
      db.prepare(`UPDATE charges SET refunded_cents = ?, status = ?, provider_status = ?, updated_at = ? WHERE id = ?`).run(novoRef, novoStatus, novoStatus, agora(), c.id);
      lancamento({ chargeId: c.id, entryType: 'refund_debit', amountCents: -val, availableNow: true, description: `Estorno (${c.id})` });
      registrarEvento('charge', c.id, 'charge_refunded', { amount_cents: val, status: novoStatus });
      return { statusCode: 200, body: db.prepare(`SELECT * FROM charges WHERE id = ?`).get(c.id) };
    });
  });

  if (out.statusCode === 200 && !out.replay) {
    setImmediate(() => enviarWebhook(out.body, 'payment.refunded').catch(() => {}));
  }
  res.status(out.statusCode).json(out.body);
});

app.post('/provider/charges/:id/chargeback', (req, res) => {
  const { phase } = req.body || {};
  const eventId = req.header('X-Event-Id') || null;
  if (!['open', 'won', 'lost'].includes(phase)) return res.status(400).json({ error: 'phase inválida.' });

  const out = db.transaction(() => {
    const c = db.prepare(`SELECT * FROM charges WHERE id = ?`).get(req.params.id);
    if (!c) return { statusCode: 404, body: { error: 'Cobrança não encontrada.' } };
    if (eventId) {
      if (db.prepare(`SELECT event_id FROM processed_provider_events WHERE event_id = ?`).get(eventId)) {
        return { statusCode: 200, body: { deduplicated: true, charge: c } };
      }
      db.prepare(`INSERT INTO processed_provider_events (event_id, charge_id, outcome, created_at) VALUES (?, ?, ?, ?)`).run(eventId, c.id, `chargeback_${phase}`, agora());
    }
    if (phase === 'open') {
      if (c.status !== 'paid') return { statusCode: 422, body: { error: 'Chargeback só pode abrir em cobrança paid.' } };
      db.prepare(`UPDATE charges SET status = 'chargeback_open', provider_status = 'chargeback_open', updated_at = ? WHERE id = ?`).run(agora(), c.id);
      lancamento({ chargeId: c.id, entryType: 'chargeback_hold', amountCents: -c.amount_cents, availableNow: true, description: `Bloqueio chargeback (${c.id})` });
    } else if (phase === 'won') {
      if (c.status !== 'chargeback_open') return { statusCode: 422, body: { error: 'Disputa não está aberta.' } };
      db.prepare(`UPDATE charges SET status = 'paid', provider_status = 'paid', updated_at = ? WHERE id = ?`).run(agora(), c.id);
      lancamento({ chargeId: c.id, entryType: 'chargeback_release', amountCents: c.amount_cents, availableNow: true, description: `Liberação chargeback ganho (${c.id})` });
    } else if (phase === 'lost') {
      if (c.status !== 'chargeback_open') return { statusCode: 422, body: { error: 'Disputa não está aberta.' } };
      db.prepare(`UPDATE charges SET status = 'chargeback_lost', provider_status = 'chargeback_lost', updated_at = ? WHERE id = ?`).run(agora(), c.id);
    }
    registrarEvento('charge', c.id, `chargeback_${phase}`, {});
    return { statusCode: 200, body: { charge: db.prepare(`SELECT * FROM charges WHERE id = ?`).get(c.id) } };
  })();

  if (out.statusCode === 200 && out.body.charge && !out.body.deduplicated) {
    setImmediate(() => enviarWebhook(out.body.charge, `charge.dispute_${phase}`).catch(() => {}));
  }
  res.status(out.statusCode).json(out.body);
});

app.use((err, _req, res, _next) => {
  console.error("[ERRO EXPRESS]", err);
  res.status(500).json({ error: err && err.message ? err.message : "Erro interno do servidor." });
});

app.listen(PORT, () => console.log(`AmploPay rodando em http://localhost:${PORT}`));
