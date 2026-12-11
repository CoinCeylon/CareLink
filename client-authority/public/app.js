import {
  setAuthScope,
  loginUser,
  fetchCurrentUser,
  logoutUser,
  apiRequest,
  publishLiveToCardano,
  publishLiveToMidnight,
  deployLiveMidnightContract,
  shortHash,
} from '/shared/wallets.js';
import {
  mountTopbar,
  renderUserBadgeInTopbar,
  initTabs,
  showToast,
  withButtonLoading,
  badge,
  escapeHtml,
  openBlockInspector,
  openMidnightExplorerWithCopy,
  renderBlockReceipt,
} from '/shared/ui.js';

setAuthScope('authority');

mountTopbar({
  activeClient: 'authority',
  roleBadge: 'ADMINISTRATION',
  title: 'Health Governance & Clinic Registry',
});

const activateTab = initTabs('#app-workspace');
let allClinicsCache = [];

document.getElementById('btn-fill-admin')?.addEventListener('click', () => {
  document.getElementById('login-username').value = 'admin';
  document.getElementById('login-password').value = 'Admin@2026';
  showToast('Filled demo admin credentials — click Sign In.');
});

async function handleSignOut() {
  await logoutUser();
  renderUserBadgeInTopbar(null);
  document.getElementById('app-workspace').style.display = 'none';
  document.getElementById('auth-gate').style.display = 'block';
  showToast('Signed out of Health Governance Console.');
}

async function enterWorkspace(user) {
  document.getElementById('auth-gate').style.display = 'none';
  document.getElementById('app-workspace').style.display = 'block';
  renderUserBadgeInTopbar(user, handleSignOut);
  await loadRegistry();
}

document.getElementById('form-login').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const user = await loginUser({
      username: document.getElementById('login-username').value.trim(),
      password: document.getElementById('login-password').value,
      expectedRole: 'AUTHORITY',
    });
    document.getElementById('login-password').value = '';
    showToast(`Welcome, ${user.display_name}!`);
    await enterWorkspace(user);
  } catch (err) {
    showToast(err.message, true);
  }
});

async function loadRegistry() {
  try {
    const data = await apiRequest('/api/authority/registry');
    const activeCount = data.clinics.filter((c) => c.status === 'ACTIVE').length;
    const suspendedCount = data.clinics.filter((c) => c.status !== 'ACTIVE').length;

    document.getElementById('authority-stats').innerHTML = `
      <div class="stat-card">
        <div class="stat-label">Registered Clinics</div>
        <div class="stat-value">${data.clinics.length}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Active Issuers</div>
        <div class="stat-value" style="color: var(--success);">${activeCount}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Suspended / Revoked</div>
        <div class="stat-value" style="color: var(--warn);">${suspendedCount}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Governance Events</div>
        <div class="stat-value" style="color: var(--accent);">${data.audit_log.length}</div>
      </div>
    `;

    const mnStatus = await apiRequest('/api/midnight/status').catch(() => null);
    const alertBanner = document.getElementById('deploy-alert-banner');
    if (alertBanner) {
      alertBanner.innerHTML = mnStatus && !mnStatus.is_live_deployed
        ? `<div class="warn-banner">
             <div><strong>Midnight Contract Not Deployed Yet:</strong> Deploy <code>sti_credential.compact</code> once before registering live clinics on Midnight Preprod.</div>
             <button type="button" id="btn-jump-deploy" class="btn-secondary">Go to Contract Setup →</button>
           </div>`
        : '';
      document.getElementById('btn-jump-deploy')?.addEventListener('click', () => activateTab('governance'));
    }

    const contractHtml = mnStatus?.is_live_deployed
      ? `<a href="https://preprod.midnightexplorer.com/contracts/${encodeURIComponent(data.contract_address)}" target="_blank" rel="noopener" style="color:var(--accent);">${escapeHtml(data.contract_address)} ↗</a>`
      : escapeHtml(data.contract_address);
    document.getElementById('contract-info').innerHTML = `
      <div><strong>Midnight Network:</strong> ${escapeHtml(data.network)}</div>
      <div><strong>Compact Contract:</strong> ${contractHtml} ${mnStatus?.is_live_deployed ? badge('ACTIVE') : badge('WARN')}</div>
      <div><strong>Proof Server (:6300):</strong> ${mnStatus?.proof_server?.online ? `<span style="color:var(--success)">ONLINE (v${escapeHtml(mnStatus.proof_server.version || 'ok')})</span>` : '<span style="color:var(--danger)">OFFLINE</span>'}</div>
      <div><strong>Authority PubKey:</strong> ${escapeHtml(shortHash(data.authority_pub_key, 14, 10))}</div>
    `;

    allClinicsCache = data.clinics;
    renderClinicRows();

    const auditBody = document.getElementById('audit-table-body');
    auditBody.innerHTML = data.audit_log
      .map(
        (ev) => `
        <tr>
          <td class="mono">${new Date(ev.timestamp).toLocaleString()}</td>
          <td><strong>${escapeHtml(ev.action)}</strong></td>
          <td class="mono">${escapeHtml(ev.clinic_id)}</td>
          <td class="mono">${escapeHtml(ev.operator)}</td>
          <td class="mono">${escapeHtml(shortHash(ev.issuer_pub_key))}</td>
          <td>
            <div style="display:flex; gap:6px; flex-wrap:wrap;">
              <button class="btn-link-block" data-inspect-tx="${escapeHtml(ev.tx_hash)}">Midnight (${escapeHtml(shortHash(ev.tx_hash, 6, 4))})</button>
              ${
                ev.tx_hash && !ev.tx_hash.startsWith('mn_tx_')
                  ? `<button type="button" class="btn-link-block" data-mn-search="${escapeHtml(ev.tx_hash)}" style="border-color:var(--success); color:var(--success);">Copy &amp; Explorer ↗</button>`
                  : ''
              }
              ${
                ev.cardano_tx_hash
                  ? `<button class="btn-link-block" data-inspect-tx="${escapeHtml(ev.cardano_tx_hash)}">${ev.cardano_explorer_url ? 'LIVE ' : ''}Cardano (${escapeHtml(shortHash(ev.cardano_tx_hash, 6, 4))})</button>`
                  : ''
              }
              ${
                ev.cardano_explorer_url
                  ? `<a href="${escapeHtml(ev.cardano_explorer_url)}" target="_blank" rel="noopener" class="btn-link-block" style="text-decoration:none; border-color:var(--success); color:var(--success);">Cardanoscan ↗</a>`
                  : ''
              }
            </div>
          </td>
        </tr>
      `
      )
      .join('');
  } catch (err) {
    showToast(err.message, true);
  }
}

function renderClinicRows() {
  const q = (document.getElementById('search-clinics')?.value || '').trim().toLowerCase();
  const filtered = allClinicsCache.filter(
    (c) =>
      !q ||
      c.clinic_id.toLowerCase().includes(q) ||
      c.clinic_name.toLowerCase().includes(q) ||
      c.status.toLowerCase().includes(q)
  );
  const tbody = document.getElementById('clinic-table-body');
  if (!filtered.length) {
    tbody.innerHTML = `<tr><td colspan="6" style="color:var(--muted); text-align:center; padding:20px;">No clinics match "${escapeHtml(q)}".</td></tr>`;
    return;
  }
  tbody.innerHTML = filtered
    .map(
      (c) => `
      <tr>
        <td class="mono">${escapeHtml(c.clinic_id)}</td>
        <td><strong>${escapeHtml(c.clinic_name)}</strong></td>
        <td class="mono" title="${escapeHtml(c.issuer_pub_key)}">${escapeHtml(shortHash(c.issuer_pub_key))}</td>
        <td>${badge(c.status)}</td>
        <td class="mono">${new Date(c.updated_at).toLocaleString()}</td>
        <td>
          <div style="display:flex; gap:6px; flex-wrap:wrap;">
            <button class="btn-secondary" data-action="sync-midnight" data-status="${escapeHtml(c.status)}" data-id="${escapeHtml(c.clinic_id)}" title="Publish this clinic's current status to the deployed Midnight contract">Sync to Midnight</button>
            <button class="btn-secondary" data-action="rotate" data-id="${escapeHtml(c.clinic_id)}">Rotate Key</button>
            ${
              c.status !== 'ACTIVE'
                ? `<button class="btn-success" data-action="status" data-status="ACTIVE" data-id="${escapeHtml(c.clinic_id)}">Activate</button>`
                : `<button class="btn-secondary" data-action="status" data-status="SUSPENDED" data-id="${escapeHtml(c.clinic_id)}">Suspend</button>`
            }
            ${
              c.status !== 'REVOKED'
                ? `<button class="btn-danger" data-action="status" data-status="REVOKED" data-id="${escapeHtml(c.clinic_id)}">Revoke</button>`
                : ''
            }
          </div>
        </td>
      </tr>
    `
    )
    .join('');
}

document.getElementById('search-clinics')?.addEventListener('input', renderClinicRows);

document.getElementById('btn-toggle-mfa-qr')?.addEventListener('click', async () => {
  const panel = document.getElementById('mfa-qr-panel');
  if (!panel) return;
  if (panel.style.display === 'block') {
    panel.style.display = 'none';
    return;
  }
  try {
    const mfa = await apiRequest('/api/authority/mfa');
    const qrSrc = `https://api.qrserver.com/v1/create-qr-code/?size=180x180&data=${encodeURIComponent(mfa.otpauth_uri)}`;
    panel.style.display = 'block';
    panel.innerHTML = `
      <div class="stat-card card-dark" style="display:flex; gap:16px; align-items:center; flex-wrap:wrap;">
        <img src="${qrSrc}" alt="CareLink Admin TOTP QR" width="144" height="144" style="border-radius:14px; background:#fff; padding:8px;" />
        <div style="flex:1; min-width:200px;">
          <div class="stat-label">RFC 6238 TOTP Authenticator Setup</div>
          <div style="font-size:15px; font-weight:800; margin-top:4px; color:var(--lime);">Scan with Google Authenticator / Authy</div>
          <p class="subtitle" style="margin:6px 0 10px; font-size:12.5px;">
            Scan this QR code once on your phone. Enter the rolling 6-digit code whenever registering a new clinic.
          </p>
          <div class="mono" style="font-size:12px;">
            <strong>Account:</strong> ${escapeHtml(mfa.issuer)}:${escapeHtml(mfa.account)}<br/>
            <strong>Manual Key:</strong> <code>${escapeHtml(mfa.secret)}</code>
          </div>
        </div>
      </div>
    `;
  } catch (err) {
    showToast(err.message, true);
  }
});

document.getElementById('form-onboard').addEventListener('submit', async (e) => {
  e.preventDefault();
  const submitBtn = e.target.querySelector('button[type="submit"]');
  await withButtonLoading(submitBtn, 'Registering On-Chain...', async () => {
    try {
    const clinicId = document.getElementById('clinic_id').value.trim();
    const clinicName = document.getElementById('clinic_name').value.trim();
    const location = document.getElementById('location').value.trim();
    const operator = document.getElementById('operator').value.trim();
    const mfaCode = document.getElementById('mfa_code').value.trim();

    // 1. Cryptographically verify the 6-digit TOTP code BEFORE prompting 1AM Wallet!
    await apiRequest('/api/authority/mfa/verify', {
      method: 'POST',
      body: { mfa_code: mfaCode },
    });

    showToast('TOTP MFA verified ✓ — publishing to Midnight Preprod & Cardano Preprod via 1AM Wallet...');
    const liveMn = await publishLiveToMidnight({
      circuitId: 'setClinicStatus',
      args: [clinicId, 'ACTIVE'],
    });
    const liveAda = await publishLiveToCardano({
      action: 'INIT_CLINIC_DATUM',
      summary: `CareLink Authority: Onboard ${clinicId} (${clinicName})`,
      payload: { clinic_id: clinicId, clinic_name: clinicName, status: 'ACTIVE' },
      force: true,
    });

    const res = await apiRequest('/api/authority/clinics', {
      method: 'POST',
      body: {
        clinic_id: clinicId,
        clinic_name: clinicName,
        location,
        operator,
        mfa_code: mfaCode,
        clinic_password: document.getElementById('clinic_password').value.trim() || undefined,
        ...liveMn,
        ...liveAda,
      },
    });
    const credsNote = res.clinic_credentials
      ? ` Clinic Login → username: ${res.clinic_credentials.username} | password: ${res.clinic_credentials.password}`
      : '';
    showToast(`Clinic ${res.clinic.clinic_id} onboarded!${credsNote}`);
    renderBlockReceipt(document.getElementById('onboard-receipt'), {
      midnightBlock: res.midnight_block,
      cardanoBlock: res.cardano_block,
      label: res.clinic_credentials
        ? `Clinic ${res.clinic.clinic_id} Registered · Login: ${res.clinic_credentials.username} / ${res.clinic_credentials.password}`
        : `Clinic ${res.clinic.clinic_id} Registered`,
    });
    document.getElementById('clinic_id').value = '';
    document.getElementById('clinic_name').value = '';
    document.getElementById('clinic_password').value = '';
    loadRegistry();
  } catch (err) {
    showToast(err.message, true);
  }
  });
});

document.getElementById('clinic-table-body').addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-action]');
  if (!btn) return;
  const clinicId = btn.dataset.id;
  const action = btn.dataset.action;

  try {
    if (action === 'sync-midnight') {
      const status = btn.dataset.status || 'ACTIVE';
      showToast(`Publishing ${clinicId} (${status}) to deployed Midnight Preprod contract via 1AM Wallet...`);
      const liveMn = await publishLiveToMidnight({
        circuitId: 'setClinicStatus',
        args: [clinicId, status],
      });
      const res = await apiRequest(`/api/authority/clinics/${encodeURIComponent(clinicId)}/status`, {
        method: 'PATCH',
        body: { status, reason: 'Synced clinic key status to deployed Midnight contract', ...liveMn },
      });
      renderBlockReceipt(document.getElementById('registry-receipt'), {
        midnightBlock: res.midnight_block,
        label: `LIVE on Midnight Preprod — ${clinicId} synced as ${status}`,
      });
      showToast(`Clinic ${clinicId} synced to Midnight Preprod! Wait ~15s for block confirmation before issuing certs.`);
    } else if (action === 'rotate') {
      showToast('Publishing key rotation to Midnight Preprod & Cardano Preprod via 1AM Wallet...');
      const liveMn = await publishLiveToMidnight({
        circuitId: 'setClinicStatus',
        args: [clinicId, 'ACTIVE'],
      });
      const liveAda = await publishLiveToCardano({
        action: 'CLINIC_KEY_ROTATED',
        summary: `CareLink Authority: Rotate issuer key for ${clinicId}`,
        payload: { clinic_id: clinicId, reason: 'Authority-initiated key rotation' },
        force: true,
      });
      const res = await apiRequest(`/api/authority/clinics/${encodeURIComponent(clinicId)}/rotate-key`, {
        method: 'POST',
        body: { reason: 'Authority-initiated key rotation', ...liveMn, ...liveAda },
      });
      renderBlockReceipt(document.getElementById('registry-receipt'), {
        midnightBlock: res.midnight_block,
        cardanoBlock: res.cardano_block,
        label: liveAda.cardano_tx_hash
          ? `LIVE on Midnight + Cardano Preprod — Key Rotated for ${clinicId}`
          : `Key Rotated for ${clinicId}`,
      });
      showToast(
        liveAda.cardano_tx_hash
          ? `Key rotation for ${clinicId} PUBLISHED LIVE on Midnight + Cardano Preprod!`
          : `Rotated Ed25519 issuer key for ${clinicId}`
      );
    } else if (action === 'status') {
      const status = btn.dataset.status;
      showToast(`Publishing ${clinicId} → ${status} to Midnight Preprod & Cardano Preprod via 1AM Wallet...`);
      const liveMn = await publishLiveToMidnight({
        circuitId: 'setClinicStatus',
        args: [clinicId, status],
      });
      const liveAda = await publishLiveToCardano({
        action: `CLINIC_STATUS_${status}`,
        summary: `CareLink Authority: Set ${clinicId} status to ${status}`,
        payload: { clinic_id: clinicId, status },
        force: true,
      });
      const res = await apiRequest(`/api/authority/clinics/${encodeURIComponent(clinicId)}/status`, {
        method: 'PATCH',
        body: { status, reason: `Authority set status to ${status}`, ...liveMn, ...liveAda },
      });
      renderBlockReceipt(document.getElementById('registry-receipt'), {
        midnightBlock: res.midnight_block,
        cardanoBlock: res.cardano_block,
        label: liveAda.cardano_tx_hash
          ? `LIVE on Midnight + Cardano Preprod — ${clinicId} → ${status}`
          : `Status → ${status} for ${clinicId}`,
      });
      showToast(
        liveAda.cardano_tx_hash
          ? `Clinic ${clinicId} status (${status}) PUBLISHED LIVE on Midnight + Cardano Preprod!`
          : `Clinic ${clinicId} status updated to ${status}`
      );
    }
    loadRegistry();
  } catch (err) {
    showToast(err.message, true);
  }
});

document.getElementById('audit-table-body').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-inspect-tx]');
  if (btn) return openBlockInspector(btn.dataset.inspectTx);
  const mnBtn = e.target.closest('button[data-mn-search]');
  if (mnBtn) openMidnightExplorerWithCopy(mnBtn.dataset.mnSearch, 'Tx Hash');
});

document.getElementById('btn-deploy-midnight').addEventListener('click', async (e) => {
  await withButtonLoading(e.currentTarget, 'Proving & Deploying...', async () => {
    try {
      showToast('Generating ZK deploy proof via local Midnight Proof Server (:6300) & prompting 1AM Wallet...');
      const deployed = await deployLiveMidnightContract();
      renderBlockReceipt(document.getElementById('deploy-receipt'), {
        midnightBlock: deployed.midnight_block,
        label: `LIVE Midnight Contract Deployed: ${shortHash(deployed.contractAddress, 10, 6)}`,
      });
      showToast(`Deployed sti_credential.compact LIVE on Midnight Preprod!`);
      loadRegistry();
    } catch (err) {
      showToast(err.message, true);
    }
  });
});

document.getElementById('btn-reset-demo').addEventListener('click', async () => {
  try {
    await apiRequest('/api/admin/reset', { method: 'POST' });
    showToast('All Midnight, Cardano, and off-chain demo data reset to clean seed.');
    await handleSignOut();
  } catch (err) {
    showToast(err.message, true);
  }
});

(async () => {
  const user = await fetchCurrentUser();
  if (user && user.role === 'AUTHORITY') {
    await enterWorkspace(user);
  }
})();
