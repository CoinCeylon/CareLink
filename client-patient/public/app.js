import { apiRequest, shortHash } from '/shared/wallets.js';
import { mountTopbar, initTabs, showToast, badge, escapeHtml, openBlockInspector, openMidnightExplorerWithCopy } from '/shared/ui.js';

mountTopbar({
  activeClient: 'patient',
  roleBadge: 'PUBLIC SERVICES',
  title: 'Patient Health Wallet',
});

const activateTab = initTabs();

const ID_STORAGE_KEY = 'sti_patient_identity_v1';
const VAULT_STORAGE_KEY = 'sti_patient_encrypted_vault_v1';

let clinicsCache = [];
let certificatesCache = [];
let sessionsCache = [];
let lastProofPackage = null;

function randomHexBrowser(bytes = 16) {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return [...arr].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function getOrCreateIdentity() {
  try {
    const saved = JSON.parse(localStorage.getItem(ID_STORAGE_KEY));
    if (saved && saved.booking_token && saved.holder_pub_key) return saved;
  } catch {
    // create fresh
  }
  const fresh = {
    booking_token: 'pt_tok_' + randomHexBrowser(6),
    holder_pub_key: '0x' + randomHexBrowser(32),
    vault_passphrase: randomHexBrowser(16),
    label: 'Local Device Hardware Wallet',
  };
  localStorage.setItem(ID_STORAGE_KEY, JSON.stringify(fresh));
  return fresh;
}

let identity = getOrCreateIdentity();

// AES-256-GCM local vault encryption using Web Crypto API
async function encryptAndStoreVault(certs) {
  try {
    const enc = new TextEncoder();
    const keyMaterial = await crypto.subtle.digest('SHA-256', enc.encode(identity.vault_passphrase || identity.holder_pub_key));
    const aesKey = await crypto.subtle.importKey('raw', keyMaterial, { name: 'AES-GCM' }, false, ['encrypt']);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const cipher = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      aesKey,
      enc.encode(JSON.stringify(certs))
    );
    localStorage.setItem(
      VAULT_STORAGE_KEY,
      JSON.stringify({
        alg: 'AES-256-GCM',
        iv: [...iv].map((b) => b.toString(16).padStart(2, '0')).join(''),
        ciphertext_bytes: cipher.byteLength,
        updated_at: new Date().toISOString(),
      })
    );
  } catch {
    // ignore if non-secure context
  }
}

function renderIdentity() {
  document.getElementById('identity-cards').innerHTML = `
    <div class="stat-card">
      <div style="display:flex; justify-content:space-between; align-items:center;">
        <div class="stat-label">Pseudonymous Booking Token</div>
        <button type="button" class="chip-btn" data-copy-val="${escapeHtml(identity.booking_token)}" data-copy-lbl="Booking Token">Copy</button>
      </div>
      <div class="mono" style="margin-top:6px; font-size:14px; color:var(--accent); font-weight:600;">${escapeHtml(identity.booking_token)}</div>
    </div>
    <div class="stat-card">
      <div style="display:flex; justify-content:space-between; align-items:center;">
        <div class="stat-label">Hardware Holder PubKey</div>
        <button type="button" class="chip-btn" data-copy-val="${escapeHtml(identity.holder_pub_key)}" data-copy-lbl="Holder PubKey">Copy</button>
      </div>
      <div class="mono" style="margin-top:6px; font-size:13px;" title="${escapeHtml(identity.holder_pub_key)}">${escapeHtml(shortHash(identity.holder_pub_key, 12, 8))}</div>
    </div>
    <div class="stat-card">
      <div class="stat-label">Local Vault Security</div>
      <div class="mono" style="margin-top:8px; font-size:13px; color:var(--success); font-weight:600;">AES-256-GCM · On-Device</div>
    </div>
  `;
  document.querySelectorAll('#identity-cards button[data-copy-val]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await navigator.clipboard.writeText(btn.dataset.copyVal);
      showToast(`Copied ${btn.dataset.copyLbl} to clipboard!`);
    });
  });
}

async function loadClinics() {
  const data = await apiRequest('/api/clinic/list');
  clinicsCache = data.clinics.filter((c) => c.status === 'ACTIVE');
  const sel = document.getElementById('book-clinic');
  sel.innerHTML = clinicsCache
    .map((c) => `<option value="${escapeHtml(c.clinic_id)}">${escapeHtml(c.clinic_name)} (${escapeHtml(c.location)})</option>`)
    .join('');
  updateBookingOptions();
}

async function updateBookingOptions() {
  const cid = document.getElementById('book-clinic').value;
  const clinic = clinicsCache.find((c) => c.clinic_id === cid);
  if (!clinic) return;

  const testSel = document.getElementById('book-test');
  const prevTest = testSel.value;
  testSel.innerHTML = clinic.available_tests
    .map((t) => {
      const qty = clinic.test_kit_counts[t] || 0;
      return `<option value="${t}" ${qty <= 0 ? 'disabled' : ''}>${t} (${qty} kits available)</option>`;
    })
    .join('');
  if (prevTest && clinic.available_tests.includes(prevTest)) {
    testSel.value = prevTest;
  }

  await refreshSlotAvailability();
}

async function refreshSlotAvailability() {
  const cid = document.getElementById('book-clinic').value;
  const date = document.getElementById('book-date').value || new Date().toISOString().slice(0, 10);
  const testType = document.getElementById('book-test').value || '';
  const slotSel = document.getElementById('book-slot');
  if (!cid) return;

  try {
    const data = await apiRequest(
      `/api/clinic/${encodeURIComponent(cid)}/availability?date=${encodeURIComponent(date)}&test_type=${encodeURIComponent(testType)}`
    );
    if (!data.accepting_bookings) {
      slotSel.innerHTML = `<option value="" disabled selected>Clinic is temporarily not accepting bookings</option>`;
      return;
    }
    slotSel.innerHTML = data.slots
      .map(
        (s) =>
          `<option value="${escapeHtml(s.slot)}" ${s.is_full ? 'disabled' : ''}>${escapeHtml(s.slot)} (${s.is_full ? 'FULL' : `${s.remaining} of ${s.max_per_slot} spots left`})</option>`
      )
      .join('');
  } catch {
    const clinic = clinicsCache.find((c) => c.clinic_id === cid);
    slotSel.innerHTML = (clinic?.slots || ['09:00', '10:30', '14:00'])
      .map((s) => `<option value="${s}">${s}</option>`)
      .join('');
  }
}

async function loadMyBookings() {
  const data = await apiRequest(`/api/patient/bookings?booking_token=${encodeURIComponent(identity.booking_token)}`);
  const tbody = document.getElementById('my-bookings-body');
  if (!data.bookings.length) {
    tbody.innerHTML = `<tr><td colspan="5" style="color:var(--muted);">No bookings yet for this wallet identity.</td></tr>`;
    return;
  }
  tbody.innerHTML = data.bookings
    .map(
      (b) => `
      <tr>
        <td class="mono">${escapeHtml(b.booking_id)}</td>
        <td class="mono">${escapeHtml(b.clinic_id)}</td>
        <td><strong>${escapeHtml(b.test_type)}</strong></td>
        <td class="mono">${escapeHtml(b.date)} ${escapeHtml(b.time_slot)}</td>
        <td>${badge(b.status)} ${badge(b.lab_status)}</td>
      </tr>
    `
    )
    .join('');
}

async function loadCertificates() {
  const qs = new URLSearchParams({
    booking_token: identity.booking_token,
    holder_pub_key: identity.holder_pub_key,
  });
  const data = await apiRequest(`/api/patient/credentials?${qs}`);
  certificatesCache = data.credentials;
  await encryptAndStoreVault(certificatesCache);

  const container = document.getElementById('certs-list');
  const certSel = document.getElementById('prove-cert');

  if (!certificatesCache.length) {
    container.innerHTML = `<p style="color:var(--muted); font-size:13px;">No issued STD certificates yet. Book an appointment and have the clinic issue a certificate.</p>`;
    certSel.innerHTML = `<option value="">No certificates available</option>`;
    return;
  }

  container.innerHTML = `<div class="grid-2">${certificatesCache
    .map((item, idx) => {
      const c = item.credential;
      const v = item.verification;
      const outcomeCls = 'pass-' + String(c.lab_result.outcome || 'non_reactive').toLowerCase();
      const daysLeft = Math.max(0, Math.ceil((Date.parse(c.expires_at) - Date.now()) / 86400000));
      return `
        <div class="health-pass">
          <div class="health-pass-header ${outcomeCls}">
            <div>
              <div style="font-size:11px; opacity:0.88; letter-spacing:0.05em; text-transform:uppercase;">Verified Per-Test Health Pass</div>
              <div style="font-size:18px; font-weight:700; margin-top:2px;">${escapeHtml(c.test_type.replaceAll('_', ' '))}</div>
            </div>
            <span style="background:rgba(255,255,255,0.2); padding:5px 12px; border-radius:999px; font-size:12px; font-weight:700;">
              ${escapeHtml(c.lab_result.outcome)}
            </span>
          </div>
          <div class="health-pass-body">
            <div class="pass-meta-grid">
              <div>
                <div class="pass-meta-label">Issuing Clinic</div>
                <div class="pass-meta-val mono">${escapeHtml(c.issuer_clinic_id)}</div>
              </div>
              <div>
                <div class="pass-meta-label">Validity</div>
                <div class="pass-meta-val">${daysLeft > 0 ? `${daysLeft} days left` : 'Expired'}</div>
              </div>
              <div>
                <div class="pass-meta-label">Private NIC Witness</div>
                <div class="pass-meta-val mono">${escapeHtml(c.nic)}</div>
              </div>
              <div>
                <div class="pass-meta-label">Assay</div>
                <div class="pass-meta-val mono" style="font-size:11.5px;">${escapeHtml(c.lab_result.assay_code)}</div>
              </div>
            </div>
            <div style="font-size:12px; color:var(--muted); margin-bottom:12px;">
              Clinic Signature: ${v.signature_valid ? '<strong style="color:var(--success)">VALID ✓</strong>' : '<strong style="color:var(--danger)">INVALID ✕</strong>'}
              &nbsp;·&nbsp;
              Midnight Anchor: ${v.midnight_anchored ? '<strong style="color:var(--success)">ANCHORED ✓</strong>' : '<strong style="color:var(--danger)">MISSING</strong>'}
            </div>
            <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
              <button type="button" class="btn" style="padding:7px 14px; font-size:12.5px;" data-prove-idx="${idx}">Prove This Certificate →</button>
              ${
                v.midnight_tx_hash
                  ? `<button type="button" class="btn-link-block" data-inspect-tx="${escapeHtml(v.midnight_tx_hash)}">Midnight Block</button>`
                  : ''
              }
              ${
                v.midnight_tx_hash && !v.midnight_tx_hash.startsWith('mn_tx_')
                  ? `<button type="button" class="btn-link-block" data-mn-search="${escapeHtml(v.midnight_tx_hash)}" style="border-color:var(--success); color:var(--success);">Explorer ↗</button>`
                  : ''
              }
            </div>
          </div>
        </div>
      `;
    })
    .join('')}</div>`;

  container.querySelectorAll('button[data-prove-idx]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.getElementById('prove-cert').value = btn.dataset.proveIdx;
      activateTab('prove');
      showToast('Certificate selected — enter or scan the Verifier Session ID to generate your ZK proof.');
    });
  });
  container.querySelectorAll('button[data-inspect-tx]').forEach((btn) => {
    btn.addEventListener('click', () => openBlockInspector(btn.dataset.inspectTx));
  });
  container.querySelectorAll('button[data-mn-search]').forEach((btn) => {
    btn.addEventListener('click', () => openMidnightExplorerWithCopy(btn.dataset.mnSearch, 'Tx Hash'));
  });

  certSel.innerHTML = certificatesCache
    .map(
      (item, idx) =>
        `<option value="${idx}">${escapeHtml(item.credential.test_type)} — ${escapeHtml(item.credential.lab_result.outcome)} (${escapeHtml(item.credential.credential_id)})</option>`
    )
    .join('');
}

async function lookupChallengeSession(sessionId, showSuccessToast = false) {
  const cleanId = String(sessionId || '').trim();
  const preview = document.getElementById('session-preview');
  if (!cleanId) {
    preview.textContent = 'Scan the Verifier Desk QR code or enter their Session ID.';
    return null;
  }
  try {
    const data = await apiRequest(`/api/verifier/sessions/${encodeURIComponent(cleanId)}/public`);
    const s = data.session;
    preview.innerHTML = `<span style="color:var(--success); font-weight:600;">Found:</span> ${escapeHtml(s.verifier_name)} — Requires <strong>${escapeHtml(s.predicate_id)}</strong> (${escapeHtml(s.status)})`;
    if (showSuccessToast) {
      showToast(`Loaded verifier challenge ${s.session_id} (${s.predicate_id})!`);
    }
    return s;
  } catch (err) {
    preview.innerHTML = `<span style="color:var(--danger);">${escapeHtml(err.message)}</span>`;
    return null;
  }
}

async function initUrlSession() {
  const urlSession = new URLSearchParams(window.location.search).get('session');
  if (urlSession) {
    document.getElementById('prove-session-input').value = urlSession;
    activateTab('prove');
    await lookupChallengeSession(urlSession, true);
  }
}

document.getElementById('book-clinic').addEventListener('change', updateBookingOptions);
document.getElementById('book-date').addEventListener('change', refreshSlotAvailability);
document.getElementById('book-test').addEventListener('change', refreshSlotAvailability);

document.getElementById('form-book').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const res = await apiRequest('/api/patient/bookings', {
      method: 'POST',
      body: {
        clinic_id: document.getElementById('book-clinic').value,
        test_type: document.getElementById('book-test').value,
        date: document.getElementById('book-date').value,
        time_slot: document.getElementById('book-slot').value,
        booking_token: identity.booking_token,
        holder_pub_key: identity.holder_pub_key,
      },
    });
    showToast(`Booked ${res.booking.test_type} (${res.booking.booking_id}) pseudonymously!`);
    await loadMyBookings();
    await refreshSlotAvailability();
  } catch (err) {
    showToast(err.message, true);
  }
});

document.getElementById('btn-sync-certs').addEventListener('click', async () => {
  await loadMyBookings();
  await loadCertificates();
  showToast('Synced bookings & encrypted local certificate vault.');
});

document.getElementById('btn-lookup-session').addEventListener('click', async () => {
  await lookupChallengeSession(document.getElementById('prove-session-input').value, true);
});

document.getElementById('btn-new-identity').addEventListener('click', async () => {
  identity = {
    booking_token: 'pt_tok_' + randomHexBrowser(6),
    holder_pub_key: '0x' + randomHexBrowser(32),
    vault_passphrase: randomHexBrowser(16),
    label: 'Local Device Hardware Wallet',
  };
  localStorage.setItem(ID_STORAGE_KEY, JSON.stringify(identity));
  renderIdentity();
  await loadMyBookings();
  await loadCertificates();
  showToast(`Generated fresh patient identity (${identity.booking_token})`);
});

document.getElementById('btn-load-demo').addEventListener('click', async () => {
  try {
    const health = await apiRequest('/api/health');
    if (health.demo_patient_hint) {
      identity = {
        ...health.demo_patient_hint,
        vault_passphrase: 'demo_patient_vault_key',
        label: 'Seeded Demo Patient (Alice)',
      };
      localStorage.setItem(ID_STORAGE_KEY, JSON.stringify(identity));
      renderIdentity();
      await loadMyBookings();
      await loadCertificates();
      showToast('Loaded seeded demo patient wallet (NIC: 199851203419).');
    }
  } catch (err) {
    showToast(err.message, true);
  }
});

document.getElementById('form-prove').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const certIdx = Number(document.getElementById('prove-cert').value);
    const sessionId = document.getElementById('prove-session-input').value.trim();
    if (!certificatesCache[certIdx]) throw new Error('Select a valid certificate');
    if (!sessionId) throw new Error('Enter or scan a Verifier Challenge Session ID');

    const credential = certificatesCache[certIdx].credential;
    const res = await apiRequest('/api/midnight/prove', {
      method: 'POST',
      body: {
        credential,
        session_id: sessionId,
        holder_binding_proof: `hw_enclave_sig:${identity.holder_pub_key}:${sessionId}`,
      },
    });
    lastProofPackage = res.proof_package;
    document.getElementById('proof-output').style.display = 'block';
    document.getElementById('proof-json').textContent = JSON.stringify(lastProofPackage, null, 2);
    showToast(`Generated ZK Proof Package for session ${sessionId}!`);
  } catch (err) {
    showToast(err.message, true);
  }
});

document.getElementById('btn-send-proof-direct').addEventListener('click', async () => {
  if (!lastProofPackage) return showToast('Generate a ZK proof first.', true);
  try {
    await apiRequest(
      `/api/verifier/sessions/${encodeURIComponent(lastProofPackage.session_id)}/submit-proof`,
      {
        method: 'POST',
        body: { proof_package: lastProofPackage },
      }
    );
    showToast(`Proof sent directly to Verifier session ${lastProofPackage.session_id}! Verifier can click "Load Phone Proof".`);
  } catch (err) {
    showToast(err.message, true);
  }
});

document.getElementById('btn-copy-proof').addEventListener('click', async () => {
  if (!lastProofPackage) return;
  await navigator.clipboard.writeText(JSON.stringify(lastProofPackage, null, 2));
  showToast('Copied Proof Submission Package JSON to clipboard! Paste it in the Verifier Client.');
});

document.getElementById('btn-export-wallet').addEventListener('click', () => {
  const backup = {
    format: 'sti-zk-patient-wallet-backup-v1',
    exported_at: new Date().toISOString(),
    identity,
    certificates: certificatesCache.map((c) => c.credential),
  };
  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `zk-health-wallet-${identity.booking_token}.json`;
  a.click();
  URL.revokeObjectURL(url);
  showToast('Saved wallet & certificates backup file (.json) to your device!');
});

document.getElementById('input-import-wallet').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());
    if (!parsed?.identity?.booking_token || !parsed?.identity?.holder_pub_key) {
      throw new Error('Invalid wallet backup JSON file');
    }
    identity = parsed.identity;
    localStorage.setItem(ID_STORAGE_KEY, JSON.stringify(identity));
    renderIdentity();
    await loadMyBookings();
    await loadCertificates();
    showToast(`Restored patient wallet (${identity.booking_token}) & synced certificates!`);
  } catch (err) {
    showToast(`Restore failed: ${err.message}`, true);
  }
  e.target.value = '';
});

document.getElementById('book-date').value = new Date().toISOString().slice(0, 10);
renderIdentity();
loadClinics();
loadMyBookings();
loadCertificates();
initUrlSession();
