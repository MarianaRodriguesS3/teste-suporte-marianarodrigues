let lastIdempotencyKey = '';
let lastChargeId = '';
let lastWithdrawalId = '';

function reaisParaCentavos(valorTexto) {
  if (typeof valorTexto === 'number') {
    return Math.round(valorTexto * 100);
  }
  const limpo = String(valorTexto || '')
    .trim()
    .replace(/\s+/g, '')
    .replace(/^R\$/i, '')
    .replace(/\.(?=\d{3}(?:,|$))/g, '')
    .replace(',', '.');

  const num = Number(limpo);
  if (!Number.isFinite(num) || num <= 0) return NaN;
  return Math.round(num * 100);
}

function formatarCentavos(cents) {
  const n = Number(cents || 0) / 100;
  return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function setBadge(elId, statusCode) {
  const el = document.getElementById(elId);
  if (!el) return;
  if (statusCode >= 200 && statusCode < 300) {
    el.innerHTML = `<span class="badge badge-ok">HTTP ${statusCode}</span>`;
  } else if (statusCode >= 400 && statusCode < 500) {
    el.innerHTML = `<span class="badge badge-warn">ERRO ${statusCode}</span>`;
  } else {
    el.innerHTML = `<span class="badge badge-err">ERRO ${statusCode || 500}</span>`;
  }
}

async function chamarApi(url, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  const resp = await fetch(url, { ...options, headers });
  const text = await resp.text();
  let data;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text };
  }
  return { status: resp.status, ok: resp.ok, data };
}

document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById(`tab-${btn.dataset.tab}`).classList.add('active');
    atualizarTudo().catch(() => {});
  });
});

document.getElementById('chk-method').addEventListener('change', (e) => {
  document.getElementById('card-sim-box').style.display = e.target.value === 'card' ? 'block' : 'none';
});

async function criarCobranca(reusarChave = false) {
  const amountCents = reaisParaCentavos(document.getElementById('chk-amount').value);
  const method = document.getElementById('chk-method').value;
  const providerSim = document.getElementById('chk-card-sim').value;
  const buyer = {
    name: document.getElementById('chk-name').value.trim(),
    email: document.getElementById('chk-email').value.trim(),
    cpf: document.getElementById('chk-cpf').value.trim()
  };

  const idemInput = document.getElementById('chk-idem');
  let idemKey = idemInput.value.trim();

  if (reusarChave) {
    idemKey = idemKey || lastIdempotencyKey || `idem-${Date.now().toString(36)}`;
    idemInput.value = idemKey;
  } else if (!idemKey) {
    idemKey = `idem-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    idemInput.value = idemKey;
  }
  lastIdempotencyKey = idemKey;

  const payload = { amount_cents: amountCents, method, buyer };
  if (method === 'card' && providerSim) {
    payload.provider_sim = providerSim;
  }

  const res = await chamarApi('/charges', {
    method: 'POST',
    headers: { 'Idempotency-Key': idemKey },
    body: JSON.stringify(payload)
  });

  setBadge('chk-status-badge', res.status);
  document.getElementById('chk-output').textContent = JSON.stringify(res.data, null, 2);

  if (res.data?.id) {
    lastChargeId = res.data.id;
    document.getElementById('sup-entity-id').value = lastChargeId;
  }

  await atualizarTudo();
}

document.getElementById('btn-create-charge').addEventListener('click', () => criarCobranca(false));
document.getElementById('btn-repeat-idem').addEventListener('click', () => criarCobranca(true));

async function atualizarTudo() {
  const [balRes, chgRes, whCfgRes] = await Promise.all([
    chamarApi('/balance'),
    chamarApi('/charges'),
    chamarApi('/mock-producer/config')
  ]);

  if (balRes.ok && balRes.data.balances) {
    document.getElementById('bal-available').textContent = formatarCentavos(balRes.data.balances.available_cents);
    document.getElementById('bal-pending').textContent = formatarCentavos(balRes.data.balances.pending_release_cents);
    document.getElementById('bal-total').textContent = formatarCentavos(balRes.data.balances.total_cents);

    const ledgerTbody = document.getElementById('ledger-tbody');
    ledgerTbody.innerHTML = (balRes.data.ledger || [])
      .map(
        (l) => `
        <tr>
          <td>${l.entry_type}</td>
          <td>${formatarCentavos(l.amount_cents)}</td>
          <td>${l.available_now === 1 ? 'Sim' : 'Não'}</td>
          <td>${l.description}</td>
        </tr>`
      )
      .join('');
  }

  if (chgRes.ok && Array.isArray(chgRes.data.charges)) {
    const charges = chgRes.data.charges;
    const chargesTbody = document.getElementById('charges-tbody');
    chargesTbody.innerHTML = charges
      .map(
        (c) => `
        <tr>
          <td>${c.id}</td>
          <td>${formatarCentavos(c.amount_cents)}</td>
          <td>${c.method}</td>
          <td>${c.status} (prov: ${c.provider_status})</td>
          <td>${c.buyer_name}</td>
        </tr>`
      )
      .join('');

    const select = document.getElementById('prov-charge-select');
    const prevVal = select.value || lastChargeId;
    select.innerHTML = charges
      .map((c) => `<option value="${c.id}">${c.id} · ${c.method.toUpperCase()} · ${c.status}</option>`)
      .join('');
    if (prevVal && charges.some((c) => c.id === prevVal)) {
      select.value = prevVal;
    }
  }

  if (whCfgRes.ok) {
    document.getElementById('wh-online').value = String(Boolean(whCfgRes.data.online));
    document.getElementById('wh-mode').value = whCfgRes.data.mode || 'ok';
  }
}

document.getElementById('btn-refresh-all').addEventListener('click', () => atualizarTudo());

document.getElementById('btn-request-withdrawal').addEventListener('click', async () => {
  const amountCents = reaisParaCentavos(document.getElementById('wdr-amount').value);
  const outcome = document.getElementById('wdr-outcome').value;
  let idem = document.getElementById('wdr-idem').value.trim();
  if (!idem) {
    idem = `wdr-${Date.now().toString(36)}`;
    document.getElementById('wdr-idem').value = idem;
  }

  const res = await chamarApi('/withdrawals', {
    method: 'POST',
    headers: { 'Idempotency-Key': idem },
    body: JSON.stringify({ amount_cents: amountCents, provider_outcome: outcome })
  });

  document.getElementById('wdr-output').textContent = JSON.stringify(res.data, null, 2);
  if (res.data?.id) {
    lastWithdrawalId = res.data.id;
    document.getElementById('sup-entity-id').value = lastWithdrawalId;
  }
  await atualizarTudo();
});

function obterCobrancaSelecionadaId() {
  return document.getElementById('prov-charge-select').value || lastChargeId;
}

document.getElementById('btn-pay-pix').addEventListener('click', async () => {
  const id = obterCobrancaSelecionadaId();
  if (!id) return;
  const res = await chamarApi(`/provider/charges/${id}/pay-pix`, { method: 'POST', body: JSON.stringify({}) });
  document.getElementById('prov-output').textContent = JSON.stringify(res.data, null, 2);
  await atualizarTudo();
});

async function simularAcaoCobranca(action) {
  const id = obterCobrancaSelecionadaId();
  if (!id) return;
  const res = await chamarApi(`/provider/charges/${id}/simulate`, {
    method: 'POST',
    body: JSON.stringify({ action })
  });
  document.getElementById('prov-output').textContent = JSON.stringify(res.data, null, 2);
  await atualizarTudo();
}

document.getElementById('btn-sim-approve').addEventListener('click', () => simularAcaoCobranca('approve'));
document.getElementById('btn-sim-decline').addEventListener('click', () => simularAcaoCobranca('decline'));
document.getElementById('btn-sim-delay').addEventListener('click', () => simularAcaoCobranca('delay'));
document.getElementById('btn-sim-timeout').addEventListener('click', () => simularAcaoCobranca('timeout'));
document.getElementById('btn-sim-500').addEventListener('click', () => simularAcaoCobranca('error_500'));

document.getElementById('btn-prov-diverge').addEventListener('click', async () => {
  const id = obterCobrancaSelecionadaId();
  if (!id) return;
  const provider_status = document.getElementById('prov-div-status').value;
  const res = await chamarApi(`/provider/charges/${id}/force-divergence`, {
    method: 'POST',
    body: JSON.stringify({ provider_status })
  });
  document.getElementById('prov-output').textContent = JSON.stringify(res.data, null, 2);
  await atualizarTudo();
});

document.getElementById('btn-save-wh-config').addEventListener('click', async () => {
  const online = document.getElementById('wh-online').value === 'true';
  const mode = document.getElementById('wh-mode').value;
  const res = await chamarApi('/mock-producer/config', {
    method: 'POST',
    body: JSON.stringify({ online, mode })
  });
  document.getElementById('wh-output').textContent = JSON.stringify(res.data, null, 2);
});

document.getElementById('btn-reset-wh-seen').addEventListener('click', async () => {
  const res = await chamarApi('/mock-producer/config', {
    method: 'POST',
    body: JSON.stringify({ reset_seen: true })
  });
  document.getElementById('wh-output').textContent = JSON.stringify(res.data, null, 2);
});

document.getElementById('btn-resend-wh').addEventListener('click', async () => {
  const id = obterCobrancaSelecionadaId();
  if (!id) return;
  const res = await chamarApi('/webhooks/resend', {
    method: 'POST',
    body: JSON.stringify({ charge_id: id, event_type: 'payment.approved' })
  });
  document.getElementById('wh-output').textContent = JSON.stringify(res.data, null, 2);
});

document.getElementById('btn-sup-search').addEventListener('click', async () => {
  const rawId = document.getElementById('sup-entity-id').value.trim();
  if (!rawId) return;
  const endpoint = rawId.startsWith('wdr_') ? `/withdrawals/${rawId}` : `/charges/${rawId}`;
  const res = await chamarApi(endpoint);
  document.getElementById('sup-detail-output').textContent = JSON.stringify(res.data, null, 2);
});

document.getElementById('btn-sup-reconcile').addEventListener('click', async () => {
  const res = await chamarApi('/reconciliation');
  document.getElementById('sup-reconcile-output').textContent = JSON.stringify(res.data, null, 2);
});

document.getElementById('btn-sup-reconcile-wdr').addEventListener('click', async () => {
  const rawId = document.getElementById('sup-entity-id').value.trim() || lastWithdrawalId;
  if (!rawId) return;
  const res = await chamarApi(`/withdrawals/${rawId}/reconcile-provider`, { method: 'POST' });
  document.getElementById('sup-detail-output').textContent = JSON.stringify(res.data, null, 2);
  await atualizarTudo();
});

atualizarTudo().catch(() => {});
