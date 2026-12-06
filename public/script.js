function converterReaisParaCentavos(valorBruto) {
  const normalizado = String(valorBruto ?? '').trim().replace(',', '.');
  const numero = Number(normalizado);
  if (!Number.isFinite(numero) || numero <= 0) return NaN;
  return Math.round(numero * 100);
}

let idSuporteAtual = null;

function formatarMoeda(centavos) {
  return ((Number(centavos) || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function formatarData(iso) {
  return iso ? new Date(iso).toLocaleString('pt-BR') : '-';
}

function gerarChaveIdem(prefixo) {
  return `${prefixo}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function mostrarAviso(mensagem, tipo = 'info') {
  const box = document.getElementById('avisoGlobal');
  if (!box) return;
  const textoLimpo = String(mensagem ?? '').replace(/\bundefined\b/g, '').trim() || 'Operação concluída.';
  box.textContent = textoLimpo;
  box.className = 'aviso ' + tipo;
  clearTimeout(box._timer);
  box._timer = setTimeout(() => box.classList.add('oculto'), 6000);
}

function badgeStatus(status) {
  return `<span class="badge badge-${status}">${status}</span>`;
}

async function api(url, opcoes = {}) {
  const headers = Object.assign({ 'Content-Type': 'application/json' }, opcoes.headers || {});
  const resp = await fetch(url, Object.assign({}, opcoes, { headers }));
  const texto = await resp.text();
  let dados = {};
  try { dados = texto ? JSON.parse(texto) : {}; } catch { dados = { error: texto || 'Resposta inválida do servidor.' }; }
  return { ok: resp.ok, status: resp.status, dados };
}

function abrirAba(nomeAba) {
  document.querySelectorAll('.aba-btn').forEach((b) => b.classList.toggle('ativa', b.dataset.aba === nomeAba));
  document.querySelectorAll('.aba-conteudo').forEach((s) => s.classList.toggle('ativa', s.id === `aba-${nomeAba}`));
}

document.querySelectorAll('.aba-btn').forEach((btn) => {
  btn.addEventListener('click', () => { abrirAba(btn.dataset.aba); carregarTudo(); });
});

const selectMetodo = document.getElementById('chkMetodo');
const grupoCenarioCartao = document.getElementById('grupoCenarioCartao');
selectMetodo.addEventListener('change', () => {
  grupoCenarioCartao.style.display = selectMetodo.value === 'card' ? 'block' : 'none';
});
document.getElementById('btnNovaIdemCheckout').addEventListener('click', () => {
  document.getElementById('chkIdem').value = gerarChaveIdem('chk');
});

document.getElementById('formCheckout').addEventListener('submit', async (e) => {
  e.preventDefault();
  const amount_cents = converterReaisParaCentavos(document.getElementById('chkValor').value);
  if (!Number.isInteger(amount_cents) || amount_cents <= 0) {
    mostrarAviso('Informe um valor válido maior que R$ 0,00.', 'alerta');
    return;
  }
  const method = ['pix', 'card'].includes(selectMetodo.value) ? selectMetodo.value : 'pix';
  const provider_sim = method === 'card' ? document.getElementById('chkCenarioCartao').value : null;
  const idemKey = document.getElementById('chkIdem').value.trim();

  const { ok, status, dados } = await api('/charges', {
    method: 'POST',
    headers: { 'Idempotency-Key': idemKey },
    body: JSON.stringify({
      amount_cents,
      method,
      provider_sim,
      buyer: {
        name: document.getElementById('chkNome').value.trim(),
        cpf: document.getElementById('chkCpf').value.trim(),
        email: document.getElementById('chkEmail').value.trim()
      }
    })
  });

  if (!ok) {
    mostrarAviso(status === 409 ? `Bloqueio de Idempotência (409): ${dados.error}` : (dados.error || 'Erro ao criar cobrança.'), status === 409 ? 'alerta' : 'erro');
    return;
  }

  document.querySelectorAll('#listaEtapasCheckout li').forEach((li) => li.classList.add('concluida'));
  const boxRes = document.getElementById('resultadoCheckout');
  boxRes.classList.remove('oculto');

  const extraPix = dados.method === 'pix' && dados.status === 'pending'
    ? `<button type="button" class="btn-primario btn-pequeno" onclick="pagarPix('${dados.id}')">Simular Pagamento do Pix Agora</button>`
    : '';

  boxRes.innerHTML = `
    <div class="resultado-info">
      <div class="resultado-linha">
        <strong>Cobrança:</strong>
        <code class="resultado-codigo">${dados.id}</code>
        <span>—</span>
        ${badgeStatus(dados.status)}
      </div>

      <div class="resultado-linha">
        <strong>Valor:</strong>
        <span>${formatarMoeda(dados.amount_cents)}</span>
        <span class="separador-resultado">|</span>
        <strong>Provedor:</strong>
        <span>${dados.provider_status}</span>
      </div>

      ${dados.method === 'pix' && dados.status === 'pending'
        ? `<div class="resultado-linha">
             <strong>Código Pix:</strong>
             <code class="resultado-codigo">${dados.pix_code}</code>
           </div>`
        : ''}
    </div>

    <div class="resultado-acoes">
      ${extraPix}
      <button type="button" class="btn-secundario btn-pequeno" onclick="abrirSuporte('${dados.id}')">Ver no Suporte</button>
    </div>
  `;

  const mChk = {
    paid: `Cobrança ${dados.id} aprovada!`,
    pending: `Cobrança ${dados.id} criada. Aguardando pagamento.`,
    failed: `Cobrança ${dados.id} recusada pelo provedor.`,
    unknown: `Cobrança ${dados.id} em estado indefinido por timeout.`
  };
  mostrarAviso(
    mChk[dados.status] || `Cobrança ${dados.id} registrada.`,
    dados.status === 'paid' ? 'sucesso' : (dados.status === 'failed' ? 'erro' : 'alerta')
  );
  await carregarTudo();
});

document.getElementById('btnLiberarPendentes').addEventListener('click', async () => {
  const { ok, dados } = await api('/balance/release-pending', { method: 'POST' });
  if (ok) { mostrarAviso(`Liberados ${formatarMoeda(dados.released_cents)}!`, 'sucesso'); carregarTudo(); }
});

document.getElementById('btnNovaIdemSaque').addEventListener('click', () => {
  document.getElementById('saqIdem').value = gerarChaveIdem('wdr');
});

document.getElementById('formSaque').addEventListener('submit', async (e) => {
  e.preventDefault();
  const amount_cents = converterReaisParaCentavos(document.getElementById('saqValor').value);
  const provider_outcome = document.getElementById('saqCenario').value;
  let idemKey = document.getElementById('saqIdem').value.trim();

  if (!Number.isInteger(amount_cents) || amount_cents <= 0) {
    mostrarAviso('Informe um valor de saque válido maior que R$ 0,00.', 'alerta');
    return;
  }

  if (!idemKey) {
    idemKey = gerarChaveIdem('wdr');
    document.getElementById('saqIdem').value = idemKey;
  }

  const { ok, status, dados } = await api('/withdrawals', {
    method: 'POST',
    headers: { 'Idempotency-Key': idemKey },
    body: JSON.stringify({ amount_cents, provider_outcome })
  });

  if (!ok || !dados || !dados.id) {
    const textoSaldo = document.getElementById('saldoDisponivel')?.textContent || '';
    const semSaldo = status === 422 || /R\$\s*0,00/.test(textoSaldo);
    const msgPadrao = semSaldo ? 'Saldo insuficiente para saque.' : 'Não foi possível realizar o saque.';
    const msgErro = (dados && typeof dados.error === 'string' && dados.error.trim() && dados.error !== 'undefined')
      ? dados.error.trim()
      : msgPadrao;
    mostrarAviso(msgErro, status === 409 ? 'alerta' : 'erro');
    return;
  }

  const mSaq = {
    completed: `Saque ${dados.id} concluído com sucesso!`,
    failed: `Saque ${dados.id} falhou. O valor voltou ao saldo disponível.`,
    unknown: `Saque ${dados.id} sem resposta do banco (timeout). Resolva na tabela de saques.`
  };
  mostrarAviso(
    mSaq[dados.status] || `Saque ${dados.id} registrado.`,
    dados.status === 'completed' ? 'sucesso' : (dados.status === 'failed' ? 'erro' : 'alerta')
  );
  document.getElementById('saqIdem').value = gerarChaveIdem('wdr');
  carregarTudo();
});

document.getElementById('btnSalvarWebhookCfg').addEventListener('click', async () => {
  const sel = document.getElementById('whModo').value;
  const body = sel === 'offline' ? { online: false } : { online: true, mode: sel };
  const { ok, dados } = await api('/mock-producer/config', { method: 'POST', body: JSON.stringify(body) });
  if (ok) {
    document.getElementById('statusWebhookCfg').textContent = dados.online ? `Ativo: ${dados.mode}` : 'Offline (503)';
    mostrarAviso('Receptor de webhook atualizado.', 'info');
  }
});

async function estornarCobranca(id) {
  const { ok, dados } = await api(`/charges/${id}/refund`, {
    method: 'POST',
    headers: { 'Idempotency-Key': gerarChaveIdem('ref') },
    body: JSON.stringify({})
  });
  mostrarAviso(ok ? `Cobrança ${id} estornada.` : (dados.error || 'Falha ao estornar.'), ok ? 'sucesso' : 'erro');
  if (ok) carregarTudo();
}

async function resolverSaque(id, resolution) {
  const { ok, dados } = await api(`/withdrawals/${id}/resolve`, { method: 'POST', body: JSON.stringify({ resolution }) });
  if (ok) {
    mostrarAviso(
      dados.withdrawal.status === 'completed'
        ? `Saque ${id} confirmado como pago.`
        : `Saque ${id} marcado como falha. Valor devolvido ao saldo disponível.`,
      dados.withdrawal.status === 'completed' ? 'sucesso' : 'alerta'
    );
    carregarTudo();
  }
}

async function conciliarSaqueProvedor(id) {
  const { ok, dados } = await api(`/withdrawals/${id}/reconcile-provider`, { method: 'POST' });
  if (ok) {
    mostrarAviso(
      `Conciliação do saque ${id} concluída: status atual no provedor é ${dados.withdrawal.status === 'completed' ? 'pago' : dados.withdrawal.status === 'failed' ? 'falha' : 'pendente de confirmação'}.`,
      'info'
    );
    carregarTudo();
  }
}

async function pagarPix(id) {
  const { ok, dados } = await api(`/provider/charges/${id}/pay-pix`, {
    method: 'POST',
    headers: { 'X-Event-Id': gerarChaveIdem('evt_pix') }
  });
  mostrarAviso(ok ? `Pagamento via Pix da cobrança ${id} confirmado!` : (dados.error || 'Não foi possível confirmar o Pix.'), ok ? 'sucesso' : 'erro');
  if (ok) carregarTudo();
}

async function simularAcaoProvedor(id, action) {
  const { ok, dados } = await api(`/provider/charges/${id}/simulate`, {
    method: 'POST',
    headers: { 'X-Event-Id': gerarChaveIdem('evt_sim') },
    body: JSON.stringify({ action })
  });
  const mAct = {
    approve: 'Aprovação simulada',
    decline: 'Recusa simulada',
    delay: 'Aprovação com atraso simulada',
    timeout: 'Timeout simulado',
    error_500: 'Erro 500 simulado'
  };
  mostrarAviso(
    ok ? `${mAct[action] || 'Ação'} aplicada na cobrança ${id}.` : (dados.error || `Falha ao simular ${mAct[action] || action}.`),
    ok ? 'info' : 'erro'
  );
  carregarTudo();
}

async function simularChargeback(id, phase) {
  const { ok, dados } = await api(`/provider/charges/${id}/chargeback`, {
    method: 'POST',
    headers: { 'X-Event-Id': gerarChaveIdem('evt_cb') },
    body: JSON.stringify({ phase })
  });
  const mCb = {
    open: `Chargeback aberto na cobrança ${id}; valor bloqueado.`,
    won: `Chargeback ganho na cobrança ${id}; valor liberado.`,
    lost: `Chargeback perdido na cobrança ${id}.`
  };
  mostrarAviso(ok ? (mCb[phase] || `Chargeback atualizado em ${id}.`) : (dados.error || 'Erro ao atualizar chargeback.'), ok ? 'alerta' : 'erro');
  if (ok) carregarTudo();
}

async function forcarDivergencia(id) {
  const { ok } = await api(`/provider/charges/${id}/force-divergence`, {
    method: 'POST',
    body: JSON.stringify({ gateway_status: 'pending', provider_status: 'paid' })
  });
  if (ok) { mostrarAviso(`Divergência simulada entre gateway e provedor em ${id}.`, 'alerta'); carregarTudo(); }
}

document.getElementById('formBuscaSuporte').addEventListener('submit', (e) => {
  e.preventDefault();
  const id = document.getElementById('supBuscaId').value.trim();
  if (id) investigarId(id);
});

document.getElementById('btnReenviarWebhook').addEventListener('click', async () => {
  if (!idSuporteAtual || !idSuporteAtual.startsWith('chg_')) return;
  const { ok, dados } = await api('/webhooks/resend', { method: 'POST', body: JSON.stringify({ charge_id: idSuporteAtual }) });
  if (ok) {
    mostrarAviso(dados.delivered ? `Webhook entregue na tentativa ${dados.attempt}!` : 'Não foi possível entregar o webhook após todas as tentativas.', dados.delivered ? 'sucesso' : 'erro');
    investigarId(idSuporteAtual);
  }
});

function abrirSuporte(id) {
  abrirAba('suporte');
  document.getElementById('supBuscaId').value = id;
  investigarId(id);
}

async function investigarId(id) {
  idSuporteAtual = id;
  const ehSaque = id.startsWith('wdr_');
  const { ok, dados } = await api(ehSaque ? `/withdrawals/${id}` : `/charges/${id}`);
  const painel = document.getElementById('painelResultadoSuporte');
  if (!ok) { painel.classList.add('oculto'); mostrarAviso(dados.error || 'ID não encontrado.', 'erro'); return; }

  painel.classList.remove('oculto');
  const resumoBox = document.getElementById('supResumoEntidade');
  const cardWebhooks = document.getElementById('cardSupWebhooks');

  if (ehSaque) {
    const w = dados.withdrawal;
    cardWebhooks.classList.add('oculto');
    resumoBox.innerHTML = `<h3>Saque <code>${w.id}</code> — ${badgeStatus(w.status)}</h3><p><strong>Valor:</strong> ${formatarMoeda(w.amount_cents)} | <strong>Provedor:</strong> ${w.provider_status} | <strong>Idem:</strong> <code>${w.idem_key}</code></p>`;
  } else {
    const c = dados.charge;
    cardWebhooks.classList.remove('oculto');
    resumoBox.innerHTML = `<h3>Cobrança <code>${c.id}</code> — GW: ${badgeStatus(c.status)} | PV: ${badgeStatus(c.provider_status)}</h3><p><strong>Valor:</strong> ${formatarMoeda(c.amount_cents)} (${c.method.toUpperCase()}) | <strong>Cliente:</strong> ${c.buyer_name}</p>`;
    document.getElementById('supWebhooks').innerHTML = dados.webhooks.length
      ? dados.webhooks.map((wh) => `<tr><td>#${wh.attempt_number}</td><td><code>${wh.event_type}</code></td><td>${wh.status_code || 'Erro/Timeout'}</td><td>${badgeStatus(wh.outcome)}</td><td><code>${wh.signature.slice(0, 14)}...</code></td></tr>`).join('')
      : '<tr><td colspan="5">Sem webhooks registrados.</td></tr>';
  }

  document.getElementById('supTimeline').innerHTML = dados.timeline.length
    ? dados.timeline.map((ev) => `<li class="timeline-item"><div><strong>${ev.event_type}</strong> <span class="timeline-hora">${formatarData(ev.created_at)}</span></div><div class="timeline-detalhe">${ev.details}</div></li>`).join('')
    : '<li>Sem eventos.</li>';

  document.getElementById('supLedger').innerHTML = dados.ledger.length
    ? dados.ledger.map((l) => `<tr><td><code>${l.entry_type}</code></td><td class="${l.amount_cents >= 0 ? 'valor-verde' : 'valor-amarelo'}">${formatarMoeda(l.amount_cents)}</td><td>${l.available_now ? 'Sim' : 'A liberar'}</td><td>${l.description}</td></tr>`).join('')
    : '<tr><td colspan="4">Sem lançamentos.</td></tr>';
}

async function carregarConciliacao() {
  const { ok, dados } = await api('/reconciliation');
  if (!ok) return;
  const box = document.getElementById('boxConciliacao');
  box.innerHTML = dados.divergences_count === 0
    ? `<span class="valor-verde">Tudo conciliado (${dados.total_charges} cobranças, 0 divergências).</span>`
    : `<p class="valor-amarelo"><strong>${dados.divergences_count} divergência(s):</strong></p><ul style="margin-left:1.2rem;margin-top:0.4rem;">${dados.divergences.map((d) => `<li><code>${d.charge_id}</code> (${formatarMoeda(d.amount_cents)}): ${d.issue} <button type="button" class="btn-secundario btn-pequeno" onclick="abrirSuporte('${d.charge_id}')">Investigar</button></li>`).join('')}</ul>`;
}

async function carregarTudo() {
  const [resBal, resChg, resWdr, resWh] = await Promise.all([api('/balance'), api('/charges'), api('/withdrawals'), api('/mock-producer/config')]);
  if (resBal.ok) {
    const b = resBal.dados.balances;
    document.getElementById('saldoDisponivel').textContent = formatarMoeda(b.available_cents);
    document.getElementById('saldoPendente').textContent = formatarMoeda(b.pending_release_cents);
    document.getElementById('saldoTotal').textContent = formatarMoeda(b.total_cents);
  }
  if (resWh.ok) {
    document.getElementById('statusWebhookCfg').textContent = resWh.dados.online ? `Ativo: ${resWh.dados.mode}` : 'Offline (503)';
  }
  if (resChg.ok) {
    const lista = resChg.dados.charges;
    document.getElementById('tabelaVendasProdutor').closest('table')?.classList.add('tabela-vendas-igual');
    document.getElementById('tabelaVendasProdutor').innerHTML = lista.length
      ? lista.map((c) => `<tr><td><code>${c.id}</code></td><td>${c.method.toUpperCase()}</td><td>${formatarMoeda(c.amount_cents)}</td><td>${badgeStatus(c.status)}</td><td class="acoes-celula"><button type="button" class="btn-secundario btn-pequeno" onclick="abrirSuporte('${c.id}')">Suporte</button>${['paid', 'partially_refunded'].includes(c.status) ? `<button type="button" class="btn-perigo btn-pequeno" onclick="estornarCobranca('${c.id}')">Estornar</button>` : ''}</td></tr>`).join('')
      : '<tr><td colspan="5">Nenhuma venda ainda.</td></tr>';

    document.getElementById('tabelaProvedor').innerHTML = lista.length
      ? lista.map((c) => `<tr><td><code>${c.id}</code>${c.pix_code ? `<br><small>${c.pix_code}</small>` : ''}</td><td>${c.method.toUpperCase()} — <strong>${formatarMoeda(c.amount_cents)}</strong></td><td>GW: ${badgeStatus(c.status)}<br>PV: ${badgeStatus(c.provider_status)}</td><td class="acoes-celula">${c.method === 'pix' && c.status !== 'paid' ? `<button type="button" class="btn-sucesso btn-pequeno" onclick="pagarPix('${c.id}')">Pagar Pix</button>` : ''}<button type="button" class="btn-sucesso btn-pequeno" onclick="simularAcaoProvedor('${c.id}','approve')">Aprovar</button><button type="button" class="btn-perigo btn-pequeno" onclick="simularAcaoProvedor('${c.id}','decline')">Recusar</button><button type="button" class="btn-secundario btn-pequeno" onclick="simularAcaoProvedor('${c.id}','delay')">Atrasar</button><button type="button" class="btn-alerta btn-pequeno" onclick="simularAcaoProvedor('${c.id}','timeout')">Timeout</button><button type="button" class="btn-perigo btn-pequeno" onclick="simularAcaoProvedor('${c.id}','error_500')">Erro 500</button></td><td class="acoes-celula">${c.status === 'paid' ? `<button type="button" class="btn-alerta btn-pequeno" onclick="simularChargeback('${c.id}','open')">Abrir CB</button>` : ''}${c.status === 'chargeback_open' ? `<button type="button" class="btn-sucesso btn-pequeno" onclick="simularChargeback('${c.id}','won')">Ganhar CB</button><button type="button" class="btn-perigo btn-pequeno" onclick="simularChargeback('${c.id}','lost')">Perder CB</button>` : ''}<button type="button" class="btn-secundario btn-pequeno" onclick="forcarDivergencia('${c.id}')">Forçar Divergência</button></td></tr>`).join('')
      : '<tr><td colspan="5">Nenhuma cobrança.</td></tr>';

    const atalhos = lista.slice(0, 6).map((c) => `<button type="button" class="btn-secundario btn-pequeno" onclick="abrirSuporte('${c.id}')">${c.id} (${c.status})</button>`);
    if (resWdr.ok) resWdr.dados.withdrawals.slice(0, 4).forEach((w) => atalhos.push(`<button type="button" class="btn-secundario btn-pequeno" onclick="abrirSuporte('${w.id}')">${w.id} (${w.status})</button>`));
    document.getElementById('atalhosSuporte').innerHTML = atalhos.join('');
  }
  if (resWdr.ok) {
    const saques = resWdr.dados.withdrawals;
    document.getElementById('tabelaSaquesProdutor').innerHTML = saques.length
      ? saques.map((w) => `<tr><td><code>${w.id}</code></td><td>${formatarMoeda(w.amount_cents)}</td><td>${badgeStatus(w.status)} <small style="color:var(--muted)">(${w.provider_status})</small></td><td class="acoes-celula"><button type="button" class="btn-secundario btn-pequeno" onclick="abrirSuporte('${w.id}')">Suporte</button>${w.status === 'unknown' ? `<button type="button" class="btn-secundario btn-pequeno" onclick="conciliarSaqueProvedor('${w.id}')">Conciliar Provedor</button><button type="button" class="btn-sucesso btn-pequeno" onclick="resolverSaque('${w.id}','completed')">Confirmar Pago</button><button type="button" class="btn-perigo btn-pequeno" onclick="resolverSaque('${w.id}','failed')">Marcar Falha</button>` : ''}</td></tr>`).join('')
      : '<tr><td colspan="4">Nenhum saque ainda.</td></tr>';
  }
  await carregarConciliacao();
}

document.getElementById('chkIdem').value = gerarChaveIdem('chk');
document.getElementById('saqIdem').value = gerarChaveIdem('wdr');
carregarTudo();
