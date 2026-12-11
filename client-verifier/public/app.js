import {
  API_BASE,
  IS_MULTI_PORT_DEV,
  walletState,
  apiRequest,
  publishLiveToCardano,
  publishLiveToMidnight,
  shortHash,
} from '/shared/wallets.js';
import { mountTopbar, initTabs, showToast, withButtonLoading, badge, escapeHtml, openBlockInspector, renderBlockReceipt } from '/shared/ui.js';

mountTopbar({
  activeClient: 'verifier',
  roleBadge: 'PUBLIC SERVICES',
  title: 'Verification Desk',
});

const activateTab = initTabs();

const VERIFIER_KEY_STORAGE = 'sti_verifier_desk_key_v1';
function getOrCreateVerifierKey() {
  try {
    const saved = localStorage.getItem(VERIFIER_KEY_STORAGE);
    if (saved && saved.length >= 16) return saved;
  } catch {
    // ignore
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const key = 'ver_key_' + [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  localStorage.setItem(VERIFIER_KEY_STORAGE, key);
  return key;
}

const verifierKey = getOrCreateVerifierKey();
let sessionsMap = {};

const deskPill = document.getElementById('desk-key-pill');
if (deskPill) deskPill.textContent = `Desk: ${shortHash(verifierKey, 10, 4)}`;

document.querySelectorAll('button[data-preset-test]').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.getElementById('ver-test').value = btn.dataset.presetTest;
    document.getElementById('ver-outcome').value = 'NON_REACTIVE';
    document.getElementById('ver-days').value = btn.dataset.presetDays;
    showToast(`Applied preset: ${btn.textContent}`);
  });
});

document.getElementById('btn-refresh-verifier')?.addEventListener('click', async () => {
  await loadSessions();
  showToast('Checked for incoming phone proofs.');
});

function showChallengeQr(session) {
  const host = window.location.hostname || '127.0.0.1';
  const patientUrl = IS_MULTI_PORT_DEV
    ? `http://${host}:3003/?session=${encodeURIComponent(session.session_id)}`
    : `${window.location.origin}/patient/?session=${encodeURIComponent(session.session_id)}`;
  const qrSrc = `https://api.qrserver.com/v1/create-qr-code/?size=190x190&data=${encodeURIComponent(patientUrl)}`;
  const box = document.getElementById('challenge-qr-box');
  box.style.display = 'block';
  box.innerHTML = `
    <div class="stat-card" style="display:flex; gap:14px; align-items:center; flex-wrap:wrap; border-color:var(--accent);">
      <img src="${qrSrc}" alt="Challenge QR" width="140" height="140" style="border-radius:8px; background:#fff; padding:6px;" />
      <div style="flex:1; min-width:180px;">
        <strong>Scan with Patient Phone</strong>
        <div class="mono" style="font-size:11px; color:var(--muted); margin-top:4px; word-break:break-all;">
          Session: ${escapeHtml(session.session_id)} (${escapeHtml(session.predicate_id)})<br/>
          <a href="${escapeHtml(patientUrl)}" target="_blank" style="color:var(--accent);">${escapeHtml(patientUrl)}</a>
        </div>
        <div style="font-size:11px; color:var(--muted); margin-top:6px;">
          Patient scans QR → generates ZK proof → taps <strong>Send Proof Directly to Verifier Desk</strong> → click <strong>Load Phone Proof</strong> below!
        </div>
      </div>
    </div>
  `;
}

async function loadSessions() {
  const data = await apiRequest('/api/verifier/sessions', {
    headers: { 'X-Verifier-Key': verifierKey },
  });
  sessionsMap = Object.fromEntries(data.sessions.map((s) => [s.session_id, s]));

  // Update unread phone proof badge on Tab 3
  const pendingCount = data.sessions.filter((s) => s.status === 'OPEN' && s.submitted_proof_package).length;
  const badgeEl = document.getElementById('pending-proof-badge');
  if (badgeEl) {
    badgeEl.textContent = String(pendingCount);
    badgeEl.style.display = pendingCount > 0 ? 'inline-flex' : 'none';
  }
  const tbody = document.getElementById('sessions-body');
  if (!data.sessions.length) {
    tbody.innerHTML = `<tr><td colspan="7" style="color:var(--muted);">No verification sessions yet. Create a challenge above.</td></tr>`;
    return;
  }
  tbody.innerHTML = data.sessions
    .map(
      (s) => `
      <tr>
        <td class="mono">${escapeHtml(s.session_id)}</td>
        <td><strong>${escapeHtml(s.verifier_name)}</strong></td>
        <td class="mono">${escapeHtml(s.predicate_id)}</td>
        <td class="mono">${escapeHtml(s.challenge_nonce)}</td>
        <td>${badge(s.status)}</td>
        <td class="mono">${escapeHtml(s.result?.disclosed_nic || '—')}</td>
        <td>
          <div style="display:flex; gap:6px; flex-wrap:wrap;">
            ${s.status === 'OPEN' ? `<button class="btn-secondary" data-qr="${escapeHtml(s.session_id)}">QR</button>` : ''}
            ${
              s.submitted_proof_package
                ? `<button class="btn-success" data-load-proof="${escapeHtml(s.session_id)}">Load Phone Proof</button>`
                : ''
            }
          </div>
        </td>
      </tr>
    `
    )
    .join('');
}

document.getElementById('sessions-body').addEventListener('click', (e) => {
  const qrBtn = e.target.closest('button[data-qr]');
  if (qrBtn && sessionsMap[qrBtn.dataset.qr]) {
    showChallengeQr(sessionsMap[qrBtn.dataset.qr]);
    activateTab('challenge');
    return;
  }
  const loadBtn = e.target.closest('button[data-load-proof]');
  if (loadBtn && sessionsMap[loadBtn.dataset.loadProof]?.submitted_proof_package) {
    const pkg = sessionsMap[loadBtn.dataset.loadProof].submitted_proof_package;
    document.getElementById('proof-json-input').value = JSON.stringify(pkg, null, 2);
    activateTab('verify');
    showToast(`Loaded proof package sent from Patient Phone for ${pkg.session_id}! Confirm physical NIC & click Verify.`);
  }
});

document.getElementById('form-challenge').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const res = await apiRequest('/api/verifier/sessions', {
      method: 'POST',
      headers: { 'X-Verifier-Key': verifierKey },
      body: {
        verifier_name: document.getElementById('ver-name').value.trim(),
        verifier_scope: document.getElementById('ver-scope').value.trim(),
        test_type: document.getElementById('ver-test').value,
        outcome: document.getElementById('ver-outcome').value,
        issued_within_days: Number(document.getElementById('ver-days').value),
      },
    });
    showToast(`Challenge created: ${res.session.session_id} (nonce: ${res.session.challenge_nonce})`);
    showChallengeQr(res.session);
    loadSessions();
  } catch (err) {
    showToast(err.message, true);
  }
});

document.getElementById('form-verify').addEventListener('submit', async (e) => {
  e.preventDefault();
  const submitBtn = e.target.querySelector('button[type="submit"]');
  await withButtonLoading(submitBtn, 'Verifying & Recording...', async () => {
  let proofPackage;
  try {
    proofPackage = JSON.parse(document.getElementById('proof-json-input').value.trim());
  } catch {
    return showToast('Invalid JSON in Proof Submission Package', true);
  }

  const expectedNic = document.getElementById('expected-nic').value.trim();

  try {
    // 1. Pre-check all 8 cryptographic & physical NIC checks BEFORE spending tDUST/tADA in 1AM!
    const dryRes = await fetch(`${API_BASE}/api/verifier/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Verifier-Key': verifierKey,
      },
      body: JSON.stringify({ proof_package: proofPackage, expected_nic: expectedNic, dry_run: true }),
    });
    const dryData = await dryRes.json();
    if (!dryData.verified) {
      renderVerificationResult(dryData);
      showToast('Verification REJECTED (no blockchain fee spent) — inspect the 8-point audit below.', true);
      return;
    }

    // 2. All 9 checks PASSED! Record nullifier LIVE on Midnight Preprod & increment Cardano Plutus V3 proofs_verified!
    showToast('All 9 checks PASSED! Publishing nullifier on Midnight Preprod & telemetry on Cardano Preprod via 1AM Wallet...');
    let liveMn = {};
    let liveAda = {};
    try {
      liveMn = await publishLiveToMidnight({
        circuitId: 'revokeCredential',
        args: [proofPackage.nullifier],
      });
      liveAda = await publishLiveToCardano({
        action: 'VERIFY_PROOF_TELEMETRY',
        summary: `CareLink Verifier: Proof verified for ${dryData.issuer_clinic_id}`,
        payload: {
          clinic_id: dryData.issuer_clinic_id,
          predicate_id: dryData.predicate_id,
        },
        force: true,
      });
    } catch (walletErr) {
      return showToast(walletErr.message, true);
    }

    // 3. Finalize verification with full 1AM wallet headers + live Midnight & Cardano txHashes
    const res = await fetch(`${API_BASE}/api/verifier/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Verifier-Key': verifierKey,
        'X-Wallet-Midnight': `${walletState.midnight.mode}:${walletState.midnight.walletKey || 'none'}`,
        'X-Wallet-Cardano': `${walletState.cardano.mode}:${walletState.cardano.walletKey || 'none'}`,
        'X-Wallet-Midnight-Address': walletState.midnight.address || '',
        'X-Wallet-Cardano-Address': walletState.cardano.address || '',
      },
      body: JSON.stringify({ proof_package: proofPackage, expected_nic: expectedNic, ...liveMn, ...liveAda }),
    });
    const data = await res.json();
    renderVerificationResult(data);
    loadSessions();
setInterval(() => {
  if (!document.hidden) loadSessions().catch(() => {});
}, 5000);
    if (data.verified) {
      showToast(
        liveMn.midnight_tx_hash
          ? `ZK Proof VERIFIED & PUBLISHED LIVE on Midnight Preprod (${shortHash(liveMn.midnight_tx_hash)})!`
          : 'ZK Proof VERIFIED & Disclosed NIC matched!'
      );
    } else {
      showToast('Verification FAILED — inspect the 8-point audit below.', true);
    }
  } catch (err) {
    showToast(err.message, true);
  }
  });
});

function renderVerificationResult(data) {
  const card = document.getElementById('verify-result-card');
  card.style.display = 'block';

  document.getElementById('verify-result-banner').innerHTML = data.verified
    ? `<div class="stat-card" style="border-color: var(--success);">
         <strong style="color:var(--success); font-size:16px;">VERIFIED — Predicate Satisfied &amp; Physical NIC Matched</strong>
         <div class="mono" style="margin-top:6px; color:var(--muted);">
           Disclosed NIC: <strong>${escapeHtml(data.disclosed_nic)}</strong> | Predicate: ${escapeHtml(data.predicate_id)} | Issuing Clinic: ${escapeHtml(data.issuer_clinic_id)} | Engine: <strong>${escapeHtml(data.proof_engine || 'MIDNIGHT_COMPACT_RUNTIME')}</strong>
         </div>
         <div id="verify-block-receipt"></div>
       </div>`
    : `<div class="stat-card" style="border-color: var(--danger);">
         <strong style="color:var(--danger); font-size:16px;">REJECTED — Verification Failed</strong>
         <div class="mono" style="margin-top:6px; color:var(--muted);">
           ${escapeHtml(data.error || 'One or more cryptographic or identity checks failed.')}
         </div>
       </div>`;

  if (data.verified) {
    renderBlockReceipt(document.getElementById('verify-block-receipt'), {
      midnightBlock: data.midnight_block,
      cardanoBlock: data.cardano_block,
      label: data.cardano_block?.explorer_url
        ? 'Verified LIVE on Midnight Preprod & Cardano Plutus V3'
        : 'Verified & Nullifier Recorded on Midnight Preprod',
    });
  }

  const checks = data.checks || {};
  document.getElementById('verify-checks-grid').innerHTML = Object.entries(checks)
    .map(
      ([k, ok]) => `
      <div class="stat-card" style="border-color: ${ok ? 'rgba(34,197,94,0.4)' : 'rgba(239,68,68,0.5)'};">
        <div class="stat-label">${escapeHtml(k.replaceAll('_', ' '))}</div>
        <div style="margin-top:6px; font-weight:800; color:${ok ? 'var(--success)' : 'var(--danger)'};">
          ${ok ? 'PASS' : 'FAIL'}
        </div>
      </div>
    `
    )
    .join('');
}

loadSessions();
setInterval(() => {
  if (!document.hidden) loadSessions().catch(() => {});
}, 5000);
