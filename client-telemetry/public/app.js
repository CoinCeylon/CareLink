import { apiRequest, shortHash } from '/shared/wallets.js';
import { mountTopbar, initTabs, showToast, badge, escapeHtml, openBlockInspector } from '/shared/ui.js';

mountTopbar({
  activeClient: 'telemetry',
  roleBadge: 'PUBLIC SERVICES',
  title: 'Public Health Telemetry',
});

initTabs();

let telemetryClinicsCache = [];

function renderTelemetryClinics() {
  const q = (document.getElementById('search-telemetry-clinics')?.value || '').trim().toLowerCase();
  const filtered = telemetryClinicsCache.filter(
    (c) =>
      !q ||
      c.clinic_name.toLowerCase().includes(q) ||
      c.clinic_id.toLowerCase().includes(q) ||
      c.available_tests.join(' ').toLowerCase().includes(q)
  );
  const tbody = document.getElementById('clinics-telemetry-body');
  if (!filtered.length) {
    tbody.innerHTML = `<tr><td colspan="7" style="color:var(--muted); text-align:center; padding:20px;">No clinics match "${escapeHtml(q)}".</td></tr>`;
    return;
  }
  tbody.innerHTML = filtered
    .map((c) => {
      const kitsSummary = Object.entries(c.test_kit_counts)
        .map(([t, qVal]) => `${t}:${qVal}`)
        .join(', ');
      return `
        <tr>
          <td><strong>${escapeHtml(c.clinic_name)}</strong><div class="mono" style="color:var(--muted);">${escapeHtml(c.clinic_id)}</div></td>
          <td>${badge(c.status)}</td>
          <td class="mono">${escapeHtml(c.available_tests.join(', '))}</td>
          <td class="mono" style="font-size:11px;">${escapeHtml(kitsSummary)}</td>
          <td>${c.low_stock_tests.length ? badge('LOW: ' + c.low_stock_tests.join(', ')) : badge('ACTIVE')}</td>
          <td class="mono">${c.totals.certificates_issued} / ${c.totals.proofs_verified}</td>
          <td><button class="btn-link-block" data-inspect-tx="${escapeHtml(c.utxo_ref)}">View Block (${escapeHtml(shortHash(c.utxo_ref, 8, 4))})</button></td>
        </tr>
      `;
    })
    .join('');
}

document.getElementById('search-telemetry-clinics')?.addEventListener('input', renderTelemetryClinics);

async function loadTelemetry() {
  try {
    const data = await apiRequest('/api/telemetry/overview');
    const s = data.summary;

    document.getElementById('summary-kpis').innerHTML = `
      <div class="stat-card">
        <div class="stat-label">Active Clinics</div>
        <div class="stat-value" style="color: var(--success);">${s.active_clinics} / ${s.total_clinics}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Total Certificates Issued</div>
        <div class="stat-value" style="color: var(--accent);">${s.total_certificates_issued}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Total Proofs Verified</div>
        <div class="stat-value" style="color: var(--accent-2);">${s.total_proofs_verified}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Cardano Network</div>
        <div class="mono" style="margin-top:10px; font-size:14px;">${escapeHtml(data.cardano_network)}</div>
      </div>
    `;

    const maxPos = Math.max(1, ...Object.values(s.positive_counts_by_disease));
    document.getElementById('positives-chart').innerHTML = Object.entries(s.positive_counts_by_disease)
      .map(
        ([disease, count]) => `
        <div class="bar-row">
          <div class="bar-label mono">${escapeHtml(disease)}</div>
          <div class="bar-track">
            <div class="bar-fill danger" style="width: ${(count / maxPos) * 100}%"></div>
          </div>
          <div class="bar-count">${count}</div>
        </div>
      `
      )
      .join('');

    const maxKits = Math.max(1, ...Object.values(s.total_kits_by_disease));
    document.getElementById('kits-chart').innerHTML = Object.entries(s.total_kits_by_disease)
      .map(
        ([disease, count]) => `
        <div class="bar-row">
          <div class="bar-label mono">${escapeHtml(disease)}</div>
          <div class="bar-track">
            <div class="bar-fill" style="width: ${(count / maxKits) * 100}%"></div>
          </div>
          <div class="bar-count">${count}</div>
        </div>
      `
      )
      .join('');

    telemetryClinicsCache = data.clinics;
    renderTelemetryClinics();

    const liveTxs = (data.recent_cardano_txs || []).filter(
      (tx) =>
        tx.publication_mode === 'LIVE_PREPROD' ||
        tx.publication_mode === 'LIVE_MAINNET' ||
        tx.publication_mode === 'LIVE_TESTNET' ||
        Boolean(tx.explorer_url)
    );
    document.getElementById('tx-history-body').innerHTML = liveTxs.length
      ? liveTxs
          .map(
            (tx) => `
        <tr>
          <td class="mono">${new Date(tx.timestamp).toLocaleString()}</td>
          <td class="mono">${escapeHtml(tx.clinic_id)}</td>
          <td><strong>${escapeHtml(tx.action)}</strong></td>
          <td class="mono">${escapeHtml(tx.wallet_mode || 'LIVE:1am')}</td>
          <td>
            <div style="display:flex; gap:6px; flex-wrap:wrap;">
              <button class="btn-link-block" data-inspect-tx="${escapeHtml(tx.tx_hash)}">LIVE View Block (${escapeHtml(shortHash(tx.tx_hash, 8, 4))})</button>
              ${
                tx.explorer_url
                  ? `<a href="${escapeHtml(tx.explorer_url)}" target="_blank" rel="noopener" class="btn-link-block" style="text-decoration:none; border-color:var(--success); color:var(--success);">Cardanoscan ↗</a>`
                  : ''
              }
            </div>
          </td>
        </tr>
      `
          )
          .join('')
      : `<tr><td colspan="5" style="color:var(--muted); text-align:center; padding:20px;">No live Cardano Preprod transactions published yet. Connect 1AM Wallet and publish a clinic or verification action to see live Plutus V3 transactions here.</td></tr>`;
  } catch (err) {
    showToast(err.message, true);
  }
}

document.getElementById('btn-refresh').addEventListener('click', () => {
  loadTelemetry();
  showToast('Refreshed Cardano eUTXO telemetry.');
});

document.body.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-inspect-tx]');
  if (btn) openBlockInspector(btn.dataset.inspectTx);
});

loadTelemetry();
