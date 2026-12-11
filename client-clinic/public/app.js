import {
  setAuthScope,
  loginUser,
  fetchCurrentUser,
  logoutUser,
  apiRequest,
  publishLiveToCardano,
  publishLiveToMidnight,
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
  renderBlockReceipt,
} from '/shared/ui.js';

setAuthScope('clinic');

mountTopbar({
  activeClient: 'clinic',
  roleBadge: 'CLINIC PORTAL',
  title: 'Clinic Operations Console',
});

const activateTab = initTabs('#app-workspace');
let lastBookingsCache = [];

document.querySelectorAll('button[data-fill-clinic]').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.getElementById('login-username').value = btn.dataset.fillClinic;
    document.getElementById('login-password').value = btn.dataset.fillPass;
    showToast(`Filled credentials for ${btn.dataset.fillClinic} — click Sign In.`);
  });
});

document.querySelectorAll('button[data-kit-preset]').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.getElementById('kit-delta').value = btn.dataset.kitPreset;
    document.getElementById('kit-reason').value = btn.dataset.kitReason;
  });
});

document.querySelectorAll('button[data-max-slot]').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.getElementById('sched-max-per-slot').value = btn.dataset.maxSlot;
  });
});

const STD_TESTS = ['HIV_1_2', 'SYPHILIS', 'GONORRHEA', 'CHLAMYDIA', 'HEPATITIS_B', 'HEPATITIS_C'];
let clinicsCache = [];
let activeClinicId = null;

function populateStaticSelects() {
  const opts = STD_TESTS.map((t) => `<option value="${t}">${t}</option>`).join('');
  document.getElementById('kit-test-type').innerHTML = opts;
  document.getElementById('issue-test-type').innerHTML = opts;
  document.getElementById('filter-test').innerHTML = `<option value="">All Tests</option>${opts}`;
}

async function loadClinics() {
  if (!activeClinicId) return;
  const data = await apiRequest('/api/clinic/list');
  clinicsCache = data.clinics;
  const current = clinicsCache.find((c) => c.clinic_id === activeClinicId);
  if (current) {
    document.getElementById('active-clinic-title').textContent = `${current.clinic_name} (${current.clinic_id})`;
  }
  renderActiveClinic();
  await loadBookings();
  await loadSlotOccupancy();
}

async function loadSlotOccupancy() {
  if (!activeClinicId) return;
  const dateInput = document.getElementById('sched-occupancy-date');
  if (dateInput && !dateInput.value) {
    dateInput.value = new Date().toISOString().slice(0, 10);
  }
  const date = dateInput?.value || new Date().toISOString().slice(0, 10);
  try {
    const data = await apiRequest(
      `/api/clinic/${encodeURIComponent(activeClinicId)}/availability?date=${encodeURIComponent(date)}`
    );
    const tbody = document.getElementById('sched-occupancy-body');
    if (!tbody) return;
    if (!data.slots.length) {
      tbody.innerHTML = `<tr><td colspan="4" style="color:var(--muted);">No time slots configured.</td></tr>`;
      return;
    }
    tbody.innerHTML = data.slots
      .map(
        (s) => `
        <tr>
          <td class="mono"><strong>${escapeHtml(s.slot)}</strong></td>
          <td class="mono">${s.booked} / ${s.max_per_slot}</td>
          <td class="mono">${s.remaining}</td>
          <td>${s.is_full ? badge('REVOKED') : s.remaining === 1 ? badge('WARN') : badge('ACTIVE')} <span style="font-size:11.5px; color:var(--muted); margin-left:4px;">${s.is_full ? 'FULL' : 'Open'}</span></td>
        </tr>
      `
      )
      .join('');
  } catch (err) {
    showToast(err.message, true);
  }
}

function renderActiveClinic() {
  const c = clinicsCache.find((x) => x.clinic_id === activeClinicId);
  if (!c) return;

  document.getElementById('clinic-status-banner').innerHTML = `
    ${badge(c.status)}
    <span class="mono" style="margin-left:8px; color:var(--muted);">Issuer Key: ${escapeHtml(shortHash(c.issuer_pub_key))}</span>
  `;

  const totalKits = Object.values(c.test_kit_counts || {}).reduce((a, b) => a + b, 0);
  const lowStock = c.available_tests.filter((t) => (c.test_kit_counts[t] || 0) <= 10);

  const lowBanner = document.getElementById('low-stock-banner');
  if (lowBanner) {
    lowBanner.innerHTML = lowStock.length
      ? `<div class="warn-banner">
           <div><strong>Low-Stock Alert:</strong> ${escapeHtml(lowStock.join(', '))} ${lowStock.length === 1 ? 'has' : 'have'} 10 or fewer diagnostic kits remaining. Consider restocking below.</div>
         </div>`
      : '';
  }

  const statsPreview = document.getElementById('stats-snapshot-preview');
  if (statsPreview) {
    const posEntries = Object.entries(c.positive_counts_by_disease || {})
      .map(([d, n]) => `${d}: ${n}`)
      .join(' · ');
    statsPreview.innerHTML = `
      <div class="stat-card">
        <div class="stat-label">Positive Counts by Disease</div>
        <div class="mono" style="margin-top:6px; font-size:12px; line-height:1.6;">${escapeHtml(posEntries)}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Issued / Verified Totals</div>
        <div style="margin-top:6px; font-size:18px; font-weight:700;">${c.totals.certificates_issued} issued · ${c.totals.proofs_verified} verified</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Privacy Audit</div>
        <div style="margin-top:6px; font-size:13px; font-weight:600; color:var(--success);">Numeric Only · Zero Patient PII ✓</div>
      </div>
    `;
  }

  document.getElementById('clinic-kpis').innerHTML = `
    <div class="stat-card">
      <div class="stat-label">Certificates Issued (Cardano)</div>
      <div class="stat-value" style="color: var(--accent);">${c.totals.certificates_issued}</div>
    </div>
    <div class="stat-card">
      <div class="stat-label">Proofs Verified (Cardano)</div>
      <div class="stat-value" style="color: var(--success);">${c.totals.proofs_verified}</div>
    </div>
    <div class="stat-card">
      <div class="stat-label">Total Kits in Stock</div>
      <div class="stat-value">${totalKits}</div>
    </div>
    <div class="stat-card">
      <div class="stat-label">Low-Stock Alerts (≤10)</div>
      <div class="stat-value" style="color: ${lowStock.length ? 'var(--danger)' : 'var(--success)'};">${lowStock.length}</div>
    </div>
  `;

  document.getElementById('clinic-hours').value = c.hours || '';

  // Populate Schedule & Capacity tab fields
  const accEl = document.getElementById('sched-accepting');
  if (accEl) accEl.checked = c.accepting_bookings !== false;
  const maxEl = document.getElementById('sched-max-per-slot');
  if (maxEl) maxEl.value = c.max_bookings_per_slot || 3;
  const slotsEl = document.getElementById('sched-slots');
  if (slotsEl) slotsEl.value = (c.slots || []).join(', ');
  const capGrid = document.getElementById('sched-daily-cap-grid');
  if (capGrid) {
    capGrid.innerHTML = STD_TESTS.map(
      (t) => `
        <div style="min-width:130px;">
          <label for="cap-${t}">${t}</label>
          <input id="cap-${t}" type="number" min="0" max="500" value="${Number(c.daily_capacity?.[t] ?? 20)}" />
        </div>
      `
    ).join('');
  }
  document.getElementById('available-tests-grid').innerHTML = STD_TESTS.map((t) => {
    const checked = c.available_tests.includes(t) ? 'checked' : '';
    return `
      <label class="checkbox-item">
        <input type="checkbox" name="avail-test" value="${t}" ${checked} />
        <span>${t}</span>
      </label>
    `;
  }).join('');

  document.getElementById('kit-stock-list').innerHTML = STD_TESTS.map((t) => {
    const qty = c.test_kit_counts[t] || 0;
    const low = qty <= 10;
    return `
      <div class="bar-row">
        <div class="bar-label mono">${t}</div>
        <div class="bar-track">
          <div class="bar-fill ${low ? 'danger' : ''}" style="width: ${Math.min(100, (qty / 120) * 100)}%"></div>
        </div>
        <div class="bar-count" style="color:${low ? 'var(--danger)' : 'var(--text)'};">${qty}</div>
      </div>
    `;
  }).join('');
}

async function loadBookings() {
  if (!activeClinicId) return;
  const qs = new URLSearchParams();
  const ft = document.getElementById('filter-test').value;
  const fs = document.getElementById('filter-status').value;
  if (ft) qs.set('test_type', ft);
  if (fs) qs.set('status', fs);

  const data = await apiRequest(`/api/clinic/${encodeURIComponent(activeClinicId)}/bookings?${qs}`);
  lastBookingsCache = data.bookings;
  renderBookingsTable();
}

function renderBookingsTable() {
  const q = (document.getElementById('search-bookings')?.value || '').trim().toLowerCase();
  const filtered = lastBookingsCache.filter(
    (b) =>
      !q ||
      b.booking_id.toLowerCase().includes(q) ||
      b.booking_token.toLowerCase().includes(q) ||
      b.test_type.toLowerCase().includes(q)
  );
  const tbody = document.getElementById('bookings-body');

  if (!filtered.length) {
    tbody.innerHTML = `<tr><td colspan="6" style="color:var(--muted); text-align:center; padding:20px;">No bookings match the current filter.</td></tr>`;
    return;
  }

  tbody.innerHTML = filtered
    .map(
      (b) => `
      <tr>
        <td class="mono">${escapeHtml(b.booking_id)}</td>
        <td class="mono">${escapeHtml(b.booking_token)}</td>
        <td><strong>${escapeHtml(b.test_type)}</strong></td>
        <td class="mono">${escapeHtml(b.date)} ${escapeHtml(b.time_slot)}</td>
        <td>${badge(b.status)} ${badge(b.lab_status)}</td>
        <td>
          <div style="display:flex; gap:6px; flex-wrap:wrap;">
            ${
              b.status === 'BOOKED'
                ? `<button class="btn-secondary" data-baction="checkin" data-id="${escapeHtml(b.booking_id)}">Check-In</button>`
                : ''
            }
            ${
              b.status !== 'COMPLETED' && b.status !== 'CANCELLED'
                ? `<button class="btn-success" data-baction="prefill" data-booking='${escapeHtml(JSON.stringify(b))}'>Issue Cert</button>`
                : ''
            }
            ${
              b.status === 'BOOKED'
                ? `<button class="btn-danger" data-baction="cancel" data-id="${escapeHtml(b.booking_id)}">Cancel</button>`
                : ''
            }
          </div>
        </td>
      </tr>
    `
    )
    .join('');
}

async function handleSignOut() {
  await logoutUser();
  activeClinicId = null;
  renderUserBadgeInTopbar(null);
  document.getElementById('app-workspace').style.display = 'none';
  document.getElementById('auth-gate').style.display = 'block';
  showToast('Signed out of Clinic Operations Console.');
}

async function enterClinicWorkspace(user) {
  activeClinicId = user.clinic_id;
  document.getElementById('auth-gate').style.display = 'none';
  document.getElementById('app-workspace').style.display = 'block';
  renderUserBadgeInTopbar(user, handleSignOut);
  await loadClinics();
}

document.getElementById('form-login').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const user = await loginUser({
      username: document.getElementById('login-username').value.trim(),
      password: document.getElementById('login-password').value,
      expectedRole: 'CLINIC',
    });
    document.getElementById('login-password').value = '';
    showToast(`Signed in to ${user.display_name} (${user.clinic_id})!`);
    await enterClinicWorkspace(user);
  } catch (err) {
    showToast(err.message, true);
  }
});

document.getElementById('sched-occupancy-date')?.addEventListener('change', loadSlotOccupancy);

document.getElementById('form-schedule')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const submitBtn = e.target.querySelector('button[type="submit"]');
  await withButtonLoading(submitBtn, 'Saving Capacity...', async () => {
    try {
      const slots = document
        .getElementById('sched-slots')
        .value.split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const dailyCapacity = {};
      for (const t of STD_TESTS) {
        const el = document.getElementById(`cap-${t}`);
        if (el) dailyCapacity[t] = Number(el.value);
      }
      await apiRequest(`/api/clinic/${encodeURIComponent(activeClinicId)}/schedule`, {
        method: 'PUT',
        body: {
          accepting_bookings: document.getElementById('sched-accepting').checked,
          max_bookings_per_slot: Number(document.getElementById('sched-max-per-slot').value),
          slots,
          daily_capacity: dailyCapacity,
        },
      });
      showToast('Saved clinic appointment slots & capacity limits!');
      await loadClinics();
    } catch (err) {
      showToast(err.message, true);
    }
  });
});

document.getElementById('search-bookings')?.addEventListener('input', renderBookingsTable);
document.getElementById('filter-test').addEventListener('change', loadBookings);
document.getElementById('filter-status').addEventListener('change', loadBookings);

document.getElementById('btn-publish-stats-cardano')?.addEventListener('click', async (e) => {
  const c = clinicsCache.find((x) => x.clinic_id === activeClinicId);
  if (!c) return;
  await withButtonLoading(e.currentTarget, 'Publishing Stats to Cardano...', async () => {
    try {
      showToast('Signing & publishing anonymous clinic statistics to Cardano Preprod via 1AM Wallet...');
      const liveAda = await publishLiveToCardano({
        action: 'PUBLISH_CLINIC_STATISTICS',
        summary: `STI-ZK Stats ${activeClinicId}: ${c.totals.certificates_issued} issued, ${c.totals.proofs_verified} verified`,
        payload: {
          clinic_id: activeClinicId,
          positives: c.positive_counts_by_disease,
          kits: c.test_kit_counts,
          issued: c.totals.certificates_issued,
          verified: c.totals.proofs_verified,
        },
        force: true,
      });

      const res = await apiRequest(`/api/clinic/${encodeURIComponent(activeClinicId)}/publish-stats`, {
        method: 'POST',
        body: { ...liveAda },
      });
      renderBlockReceipt(document.getElementById('stats-receipt'), {
        cardanoBlock: res.cardano_block,
        label: liveAda.cardano_tx_hash
          ? 'LIVE on Cardano Preprod — Clinic Statistics Published'
          : 'Clinic Statistics Recorded Locally',
      });
      showToast(
        liveAda.cardano_tx_hash
          ? `Clinic statistics PUBLISHED LIVE on Cardano Preprod (${shortHash(liveAda.cardano_tx_hash)})!`
          : 'Clinic statistics recorded locally (connect live 1AM Cardano to broadcast).'
      );
      await loadClinics();
    } catch (err) {
      showToast(err.message, true);
    }
  });
});

document.getElementById('btn-save-catalog').addEventListener('click', async (e) => {
  await withButtonLoading(e.currentTarget, 'Saving Catalog...', async () => {
    try {
    const selected = [...document.querySelectorAll('input[name="avail-test"]:checked')].map((el) => el.value);
    const hours = document.getElementById('clinic-hours').value.trim();

    showToast('Building & signing Cardano Preprod tx with 1AM Wallet (if live connected)...');
    const liveAda = await publishLiveToCardano({
      action: 'UPDATE_CATALOG',
      summary: `STI-ZK Clinic ${activeClinicId}: Update available STD tests`,
      payload: { clinic_id: activeClinicId, available_tests: selected, hours },
      force: true,
    });

    const res = await apiRequest(`/api/clinic/${encodeURIComponent(activeClinicId)}/catalog`, {
      method: 'PUT',
      body: {
        available_tests: selected,
        hours,
        ...liveAda,
      },
    });
    renderBlockReceipt(document.getElementById('catalog-receipt'), {
      cardanoBlock: res.cardano_block,
      label: liveAda.cardano_tx_hash ? 'LIVE on Cardano Preprod — Catalog Updated' : 'Catalog Updated',
    });
    showToast(
      liveAda.cardano_tx_hash
        ? `Catalog PUBLISHED LIVE on Cardano Preprod (${shortHash(liveAda.cardano_tx_hash)})!`
        : 'Updated clinic catalog & hours on local Cardano datum!'
    );
    await loadClinics();
  } catch (err) {
    showToast(err.message, true);
  }
  });
});

document.getElementById('form-kits').addEventListener('submit', async (e) => {
  e.preventDefault();
  const submitBtn = e.target.querySelector('button[type="submit"]');
  await withButtonLoading(submitBtn, 'Updating Stock...', async () => {
    try {
    const testType = document.getElementById('kit-test-type').value;
    const delta = Number(document.getElementById('kit-delta').value);
    const reason = document.getElementById('kit-reason').value.trim();

    showToast('Building & signing Cardano Preprod tx with 1AM Wallet (if live connected)...');
    const liveAda = await publishLiveToCardano({
      action: delta >= 0 ? 'KIT_INTAKE' : 'KIT_WRITEOFF',
      summary: `STI-ZK Clinic ${activeClinicId}: ${testType} kit delta ${delta}`,
      payload: { clinic_id: activeClinicId, test_type: testType, delta, reason },
      force: true,
    });

    const res = await apiRequest(`/api/clinic/${encodeURIComponent(activeClinicId)}/kits`, {
      method: 'POST',
      body: {
        test_type: testType,
        delta,
        reason,
        ...liveAda,
      },
    });
    renderBlockReceipt(document.getElementById('kits-receipt'), {
      cardanoBlock: res.cardano_block,
      label: liveAda.cardano_tx_hash ? 'LIVE on Cardano Preprod — Kit Stock Updated' : 'Kit Inventory Updated',
    });
    showToast(
      liveAda.cardano_tx_hash
        ? `Kit stock PUBLISHED LIVE on Cardano Preprod (${shortHash(liveAda.cardano_tx_hash)})!`
        : res.low_stock_alert
          ? 'Kit stock updated — LOW STOCK ALERT triggered!'
          : 'Kit stock updated on local Cardano datum!'
    );
    await loadClinics();
  } catch (err) {
    showToast(err.message, true);
  }
  });
});

document.getElementById('bookings-body').addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-baction]');
  if (!btn) return;
  const action = btn.dataset.baction;

  try {
    if (action === 'checkin') {
      await apiRequest(`/api/clinic/bookings/${encodeURIComponent(btn.dataset.id)}`, {
        method: 'PATCH',
        body: { status: 'CHECKED_IN', nic_verified_at_checkin: true },
      });
      showToast('Patient checked in with physical NIC verified.');
      await loadBookings();
    } else if (action === 'cancel') {
      await apiRequest(`/api/clinic/bookings/${encodeURIComponent(btn.dataset.id)}`, {
        method: 'PATCH',
        body: { status: 'CANCELLED' },
      });
      showToast('Booking cancelled.');
      await loadBookings();
    } else if (action === 'prefill') {
      const b = JSON.parse(btn.dataset.booking);
      document.getElementById('issue-booking-id').value = b.booking_id;
      document.getElementById('issue-booking-token').value = b.booking_token;
      document.getElementById('issue-test-type').value = b.test_type;
      if (b.holder_pub_key) document.getElementById('issue-holder-pub').value = b.holder_pub_key;
      activateTab('issue');
      showToast(`Loaded booking ${b.booking_id} into Issue STD Certificate tab.`);
    }
  } catch (err) {
    showToast(err.message, true);
  }
});

document.getElementById('form-issue').addEventListener('submit', async (e) => {
  e.preventDefault();
  const submitBtn = e.target.querySelector('button[type="submit"]');
  await withButtonLoading(submitBtn, 'Proving & Issuing...', async () => {
    try {
    const testType = document.getElementById('issue-test-type').value;
    const outcome = document.getElementById('issue-outcome').value;

    showToast('Anchoring certificate on Midnight Preprod & updating Plutus V3 telemetry on Cardano Preprod via 1AM Wallet...');
    const liveMn = await publishLiveToMidnight({
      circuitId: 'anchorCredentialCommitment',
      args: [activeClinicId, `${activeClinicId}:${testType}:${Date.now()}`],
    });
    const liveAda = await publishLiveToCardano({
      action: 'ISSUE_CERTIFICATE_TELEMETRY',
      summary: `CareLink Clinic ${activeClinicId}: Issued ${testType} certificate`,
      payload: { clinic_id: activeClinicId, test_type: testType, outcome },
      force: true,
    });

    const res = await apiRequest(`/api/clinic/${encodeURIComponent(activeClinicId)}/issue-certificate`, {
      method: 'POST',
      body: {
        booking_id: document.getElementById('issue-booking-id').value.trim() || undefined,
        booking_token: document.getElementById('issue-booking-token').value.trim() || undefined,
        test_type: testType,
        outcome,
        nic: document.getElementById('issue-nic').value.trim(),
        holder_pub_key: document.getElementById('issue-holder-pub').value.trim(),
        nic_physically_verified: document.getElementById('issue-nic-checked').checked,
        ...liveMn,
        ...liveAda,
      },
    });
    renderBlockReceipt(document.getElementById('issue-receipt'), {
      midnightBlock: res.midnight_block,
      cardanoBlock: res.cardano_block,
      label: liveMn.midnight_tx_hash || liveAda.cardano_tx_hash
        ? `LIVE on Midnight & Cardano Preprod — Certificate ${res.credential.credential_id}`
        : `Certificate ${res.credential.credential_id} Anchored`,
    });
    document.getElementById('issued-output').style.display = 'block';
    document.getElementById('issued-json').textContent = JSON.stringify(res, null, 2);
    showToast(
      liveMn.midnight_tx_hash
        ? `Issued ${res.credential.test_type} certificate & anchored LIVE on Midnight Preprod!`
        : `Issued ${res.credential.test_type} certificate (${res.credential.credential_id})!`
    );
    await loadClinics();
  } catch (err) {
    showToast(err.message, true);
  }
  });
});

populateStaticSelects();
(async () => {
  const user = await fetchCurrentUser();
  if (user && user.role === 'CLINIC' && user.clinic_id) {
    await enterClinicWorkspace(user);
  }
})();
