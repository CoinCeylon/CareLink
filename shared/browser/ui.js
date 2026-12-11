import {
  IS_MULTI_PORT_DEV,
  walletState,
  connectMidnightWallet,
  connectCardano1AMWallet,
  connect1AMBoth,
  autoReconnect1AMIfPreviouslyConnected,
  isCardanoPublishingEnabled,
  setCardanoPublishingEnabled,
  formatWalletError,
  fetchBlockByTx,
  fetchAllBlocks,
  shortHash,
} from './wallets.js';

export function showToast(message, isError = false) {
  const existing = document.querySelector('.toast');
  if (existing) existing.remove();
  const el = document.createElement('div');
  el.className = `toast ${isError ? 'error' : ''}`;
  const icon = isError ? '✕' : '✓';
  el.innerHTML = `<span style="font-weight:700; margin-right:8px;">${icon}</span>${escapeHtml(message)}`;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 5500);
}

export async function withButtonLoading(btn, loadingText, fn) {
  if (!btn) return fn();
  const originalHtml = btn.innerHTML;
  btn.classList.add('is-loading');
  btn.disabled = true;
  btn.innerHTML = `<span class="spinner-inline"></span>${escapeHtml(loadingText)}`;
  try {
    return await fn();
  } finally {
    btn.classList.remove('is-loading');
    btn.disabled = false;
    btn.innerHTML = originalHtml;
  }
}

export function badge(text) {
  const cls = 'badge-' + String(text || '').toLowerCase();
  return `<span class="badge ${cls}">${escapeHtml(text)}</span>`;
}

export function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export function renderUserBadgeInTopbar(user, onSignOut) {
  const bar = document.querySelector('.wallet-bar');
  if (!bar) return;
  const existing = document.getElementById('auth-user-pill');
  if (existing) existing.remove();
  if (!user) return;

  const pill = document.createElement('button');
  pill.id = 'auth-user-pill';
  pill.className = 'wallet-pill';
  pill.style.borderColor = 'rgba(185, 28, 28, 0.28)';
  pill.style.color = 'var(--danger)';
  pill.title = `Signed in as ${user.display_name} (${user.username}) — click to sign out`;
  pill.innerHTML = `<span>${escapeHtml(user.username)} · Sign Out</span>`;
  pill.addEventListener('click', onSignOut);
  bar.appendChild(pill);
}

const TAB_ICON_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/></svg>`;

export function initTabs(containerSelector = 'main') {
  const root = document.querySelector(containerSelector);
  if (!root) return () => {};
  const buttons = [...root.querySelectorAll('.tab-btn[data-tab]')];
  const panels = [...root.querySelectorAll('.tab-panel[data-panel]')];
  const sideTabContainer = document.getElementById('flux-side-tabs');
  let sideButtons = [];

  if (sideTabContainer && buttons.length > 0) {
    const labelEl = document.getElementById('flux-side-tabs-label');
    if (labelEl) labelEl.style.display = 'block';
    sideTabContainer.innerHTML = buttons
      .map((b, idx) => {
        const cleanLabel = b.textContent.replace(/\s+\d+$/, '').trim();
        return `<button type="button" class="flux-side-item ${b.classList.contains('active') ? 'active' : ''}" data-side-tab="${escapeHtml(b.dataset.tab)}">
          <span class="flux-side-item-left">${TAB_ICON_SVG}<span>${escapeHtml(cleanLabel)}</span></span>
          ${idx === 0 ? '<span class="flux-side-pill">●</span>' : ''}
        </button>`;
      })
      .join('');
    sideButtons = [...sideTabContainer.querySelectorAll('.flux-side-item[data-side-tab]')];
  }

  function activate(tabId) {
    buttons.forEach((b) => b.classList.toggle('active', b.dataset.tab === tabId));
    panels.forEach((p) => p.classList.toggle('active', p.dataset.panel === tabId));
    sideButtons.forEach((sb) => sb.classList.toggle('active', sb.dataset.sideTab === tabId));
  }

  buttons.forEach((b) => {
    b.addEventListener('click', () => activate(b.dataset.tab));
  });
  sideButtons.forEach((sb) => {
    sb.addEventListener('click', () => activate(sb.dataset.sideTab));
  });

  return activate;
}

export function mountTopbar({ activeClient, roleBadge, title }) {
  const host = window.location.hostname || '127.0.0.1';

  // Strictly separate the 3 domains:
  // 1. Administration (authority) — standalone, no links to Clinic or Public Services
  // 2. Clinic Operations (clinic) — standalone, no links to Administration or Public Services
  // 3. Public Services (patient, verifier, telemetry) — only links within Public Services
  let navItems = [];
  if (['patient', 'verifier', 'telemetry'].includes(activeClient)) {
    navItems = IS_MULTI_PORT_DEV
      ? [
          { id: 'patient', label: 'Patient Wallet', url: `http://${host}:3003` },
          { id: 'verifier', label: 'Verification Desk', url: `http://${host}:3004` },
          { id: 'telemetry', label: 'Public Telemetry', url: `http://${host}:3005` },
        ]
      : [
          { id: 'patient', label: 'Patient Wallet', url: '/patient/' },
          { id: 'verifier', label: 'Verification Desk', url: '/verifier/' },
          { id: 'telemetry', label: 'Public Telemetry', url: '/telemetry/' },
        ];
  }

  const portalIcons = {
    patient: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"/><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/></svg>`,
    verifier: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></svg>`,
    telemetry: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3v18h18"/><path d="m19 9-5 5-4-4-3 3"/></svg>`,
  };

  const bar = document.createElement('header');
  bar.className = 'topbar';
  bar.innerHTML = `
    <div class="brand">
      <span class="brand-badge">${escapeHtml(roleBadge)}</span>
      <h1>${escapeHtml(title)}</h1>
    </div>
    <nav class="nav-links">
      ${navItems
        .map(
          (n) =>
            `<a href="${n.url}" class="${n.id === activeClient ? 'active' : ''}">${n.label}</a>`
        )
        .join('')}
    </nav>
    <div class="wallet-bar">
      ${
        activeClient === 'patient' || activeClient === 'telemetry'
          ? ''
          : `<button id="btn-toggle-chain-mode" class="wallet-pill" title="Toggle Midnight-Only (1 signature) vs Midnight + Cardano Dual-Chain">
               <span id="label-chain-mode">Mode: Midnight Only</span>
             </button>`
      }
      <button id="btn-open-explorer" class="wallet-pill" title="Inspect Midnight & Cardano Blocks">
        <span>Block Explorer</span>
      </button>
      ${
        activeClient === 'patient'
          ? ''
          : `<button id="btn-connect-1am-all" class="wallet-pill" title="Connect 1AM Wallet">
               <span>Connect 1AM</span>
             </button>
             <button id="btn-connect-midnight" class="wallet-pill" title="1AM Midnight Status">
               <span class="dot proto" id="dot-midnight"></span>
               <span id="label-midnight">1AM Midnight</span>
             </button>
             <button id="btn-connect-cardano" class="wallet-pill" title="1AM Cardano Status">
               <span class="dot proto" id="dot-cardano"></span>
               <span id="label-cardano">1AM Cardano</span>
             </button>`
      }
    </div>
  `;

  // Build Flux Obsidian Sidebar + Rounded Liquid Canvas Shell around existing DOM
  const shell = document.createElement('div');
  shell.className = 'flux-shell';

  const sidebar = document.createElement('aside');
  sidebar.className = 'flux-sidebar';
  sidebar.innerHTML = `
    <div>
      <a class="flux-logo" href="${IS_MULTI_PORT_DEV ? '#' : '/'}" title="Portal Directory">
        <span class="flux-logo-mark">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
            <path d="M12 2v6m0 8v6M4.93 4.93l4.24 4.24m5.66 5.66 4.24 4.24M2 12h6m8 0h6"/>
          </svg>
        </span>
        <span class="flux-logo-text">
          <span class="flux-logo-name">CareLink</span>
          <span class="flux-logo-sub">Midnight · Cardano</span>
        </span>
      </a>

      ${
        navItems.length > 0
          ? `<div class="flux-side-section">Public Portals</div>
             <nav class="flux-side-nav" style="margin-bottom: 12px;">
               ${navItems
                 .map(
                   (n) =>
                     `<a href="${n.url}" class="flux-side-item ${n.id === activeClient ? 'active' : ''}">
                        <span class="flux-side-item-left">${portalIcons[n.id] || TAB_ICON_SVG}<span>${escapeHtml(n.label)}</span></span>
                        ${n.id === activeClient ? '<span class="flux-side-pill">Live</span>' : ''}
                      </a>`
                 )
                 .join('')}
             </nav>`
          : ''
      }

      <div id="flux-side-tabs-label" class="flux-side-section" style="display:none;">Workspace</div>
      <div id="flux-side-tabs" class="flux-side-nav"></div>
    </div>

    <div class="flux-lime-card">
      <div class="flux-lime-card-title">Zero-PII ZK Shield</div>
      <p class="flux-lime-card-desc">Salted Halo2 proofs on Midnight &amp; numeric-only telemetry on Cardano.</p>
      <button type="button" id="btn-sidebar-explorer" class="flux-lime-cta">Inspect Blocks ↗</button>
    </div>
  `;

  const canvas = document.createElement('div');
  canvas.className = 'flux-canvas';
  canvas.appendChild(bar);

  const existingNodes = [...document.body.children].filter((el) => el.tagName !== 'SCRIPT');
  existingNodes.forEach((node) => canvas.appendChild(node));

  shell.appendChild(sidebar);
  shell.appendChild(canvas);
  document.body.prepend(shell);

  document.getElementById('btn-sidebar-explorer')?.addEventListener('click', () => {
    openChainExplorerModal();
  });

  function renderWalletButtons() {
    const mnDot = document.getElementById('dot-midnight');
    const mnLabel = document.getElementById('label-midnight');
    const adaDot = document.getElementById('dot-cardano');
    const adaLabel = document.getElementById('label-cardano');

    const modeLabel = document.getElementById('label-chain-mode');
    if (modeLabel) {
      modeLabel.textContent = isCardanoPublishingEnabled()
        ? 'Cardano Telemetry: ON'
        : 'Cardano Telemetry: OFF';
    }
    if (walletState.midnight.connected && mnDot && mnLabel) {
      mnDot.className = `dot ${walletState.midnight.mode === 'LIVE' ? 'live' : 'proto'}`;
      mnLabel.textContent = `${walletState.midnight.mode === 'LIVE' ? '1AM MN Live' : '1AM MN Proto'}: ${shortHash(walletState.midnight.address, 6, 4)}`;
    }
    if (walletState.cardano.connected && adaDot && adaLabel) {
      adaDot.className = `dot ${walletState.cardano.mode === 'LIVE' ? 'live' : 'proto'}`;
      adaLabel.textContent = `${walletState.cardano.mode === 'LIVE' ? '1AM ADA Live' : '1AM ADA Proto'}: ${shortHash(walletState.cardano.address, 6, 4)}`;
    }
  }

  document.getElementById('btn-connect-1am-all')?.addEventListener('click', async () => {
    try {
      const { midnight, cardano, errors } = await connect1AMBoth();
      renderWalletButtons();
      if (errors.length > 0) {
        showToast(`1AM partial/error: ${errors.join(' | ')}`, true);
      } else if (midnight?.mode === 'LIVE' && cardano?.mode === 'LIVE') {
        showToast(`Connected live 1AM Wallet for Midnight (${midnight.networkId}) & Cardano!`);
      } else if (midnight?.mode === 'LIVE' || cardano?.mode === 'LIVE') {
        showToast(
          `1AM connected — Midnight: ${midnight?.mode || 'ERR'}, Cardano: ${cardano?.mode || 'ERR'}.`
        );
      } else {
        showToast('1AM browser extension not detected — using 1AM Prototype Mode for Midnight & Cardano.');
      }
    } catch (e) {
      console.error('[1AM Connect Both]', e);
      showToast(`1AM wallet error: ${formatWalletError(e)}`, true);
    }
  });

  document.getElementById('btn-connect-midnight')?.addEventListener('click', async () => {
    try {
      const st = await connectMidnightWallet();
      renderWalletButtons();
      showToast(
        st.mode === 'LIVE'
          ? `Connected live 1AM Midnight (${st.networkId}): ${st.walletName}`
          : 'No 1AM Midnight extension detected — using 1AM Prototype Midnight Mode.'
      );
    } catch (e) {
      console.error('[1AM Midnight]', e);
      showToast(`1AM Midnight error: ${formatWalletError(e)}`, true);
    }
  });

  document.getElementById('btn-connect-cardano')?.addEventListener('click', async () => {
    try {
      const st = await connectCardano1AMWallet();
      renderWalletButtons();
      showToast(
        st.mode === 'LIVE'
          ? `Connected live 1AM Cardano: ${st.walletName}`
          : 'No 1AM Cardano CIP-30 extension detected — using 1AM Prototype Cardano Mode.'
      );
    } catch (e) {
      console.error('[1AM Cardano]', e);
      showToast(`1AM Cardano error: ${formatWalletError(e)}`, true);
    }
  });

  document.getElementById('btn-toggle-chain-mode')?.addEventListener('click', () => {
    const next = !isCardanoPublishingEnabled();
    setCardanoPublishingEnabled(next);
    renderWalletButtons();
    showToast(
      next
        ? 'Cardano Telemetry Publishing ON (kit stock & catalog publish live to Cardano Preprod).'
        : 'Cardano Telemetry Publishing OFF (local emulation for kit stock & catalog).'
    );
  });

  document.getElementById('btn-open-explorer').addEventListener('click', () => {
    openChainExplorerModal();
  });

  renderWalletButtons();

  // Auto-reconnect 1AM Wallet across page navigations (/authority -> /clinic -> /verifier)
  setTimeout(async () => {
    const reconnected = await autoReconnect1AMIfPreviouslyConnected();
    if (reconnected.midnight || reconnected.cardano) {
      renderWalletButtons();
    }
  }, 150);
}

function closeActiveModal() {
  const existing = document.getElementById('block-inspector-modal');
  if (existing) existing.remove();
}

export function openMidnightExplorerWithCopy(value, label = 'Hash') {
  if (value && navigator.clipboard) {
    navigator.clipboard.writeText(value).catch(() => {});
  }
  showToast(`Copied Midnight ${label} (${shortHash(value, 10, 6)}) — paste it in the Midnight Explorer search bar!`);
  window.open('https://preprod.midnightexplorer.com/', '_blank', 'noopener');
}

export async function openBlockInspector(txHash) {
  if (!txHash) return showToast('No transaction hash available for this record.', true);
  try {
    const { block } = await fetchBlockByTx(txHash);
    closeActiveModal();

    const isCardano = block.chain === 'CARDANO';
    const isLivePublic =
      block.publication_mode === 'LIVE_PREPROD' ||
      block.publication_mode === 'LIVE_TESTNET' ||
      block.publication_mode === 'LIVE_MAINNET' ||
      Boolean(block.explorer_url);
    const cexplorerUrl =
      isCardano && block.tx_hash
        ? `https://${block.network === 'mainnet' ? '' : 'preprod.'}cexplorer.io/tx/${block.tx_hash}`
        : null;
    const mnTxUrl =
      !isCardano && block.tx_hash && !block.tx_hash.startsWith('mn_tx_')
        ? `https://preprod.midnightexplorer.com/transactions/${encodeURIComponent(block.tx_hash)}`
        : null;
    const mnContractUrl =
      !isCardano && block.contract_address && !block.contract_address.startsWith('mn_contract_')
        ? `https://preprod.midnightexplorer.com/contracts/${encodeURIComponent(block.contract_address)}`
        : null;
    const pubBanner = isLivePublic
      ? `<div class="stat-card" style="border-color: var(--success); margin-bottom: 14px;">
           <strong style="color:var(--success);">PUBLISHED ON LIVE PUBLIC ${escapeHtml(block.chain)} (${escapeHtml(block.network).toUpperCase()})</strong>
           <div style="font-size:12px; color:var(--muted); margin-top:6px; display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
             <span>Signed with your 1AM Wallet and submitted live to ${escapeHtml(block.chain)} ${escapeHtml(block.network)}.</span>
             ${
               isCardano && block.explorer_url
                 ? `<a href="${escapeHtml(block.explorer_url)}" target="_blank" rel="noopener" class="btn-link-block" style="border-color:var(--success); color:var(--success);">Open on Cardanoscan ↗</a>`
                 : ''
             }
             ${
               isCardano && cexplorerUrl
                 ? `<a href="${escapeHtml(cexplorerUrl)}" target="_blank" rel="noopener" class="btn-link-block">Open on Cexplorer ↗</a>`
                 : ''
             }
             ${
               !isCardano
                 ? `<button type="button" id="btn-copy-modal-tx" class="btn-link-block" style="border-color:var(--success); color:var(--success);">Copy Tx &amp; Open Midnight Explorer ↗</button>
                    ${
                      block.contract_address && !block.contract_address.startsWith('mn_contract_')
                        ? `<button type="button" id="btn-copy-modal-contract" class="btn-link-block">Copy Contract &amp; Open Explorer ↗</button>`
                        : ''
                    }`
                 : ''
             }
           </div>
         </div>`
      : `<div class="stat-card" style="border-color: var(--warn); margin-bottom: 14px;">
           <strong style="color:var(--warn);">LOCAL EMULATOR BLOCK (NOT YET BROADCAST TO PUBLIC ${escapeHtml(block.chain)} ${escapeHtml(block.network).toUpperCase()})</strong>
           <div style="font-size:12px; color:var(--muted); margin-top:4px;">
             Connect your live <strong>1AM Wallet</strong> (and click <strong>Deploy STI Contract Live to Midnight Preprod</strong> in Authority Client first) so transactions broadcast live to Preprod instead of the local emulator.
           </div>
         </div>`;

    const backdrop = document.createElement('div');
    backdrop.id = 'block-inspector-modal';
    backdrop.className = 'modal-backdrop';
    backdrop.innerHTML = `
      <div class="modal-panel">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px;">
          <h2 style="margin:0;">${escapeHtml(block.chain)} Block #${block.block_height} Inspector</h2>
          <button id="btn-close-modal" class="btn-secondary">Close</button>
        </div>
        ${pubBanner}
        <div class="grid-2" style="margin-bottom: 14px;">
          <div class="stat-card">
            <div class="stat-label">Block Header &amp; Hash Chain</div>
            <div class="mono" style="margin-top:6px; font-size:12px; line-height:1.8; word-break:break-all;">
              <div><strong>Chain:</strong> ${escapeHtml(block.chain)} (${escapeHtml(block.network)})</div>
              <div><strong>Height:</strong> #${block.block_height}${isCardano ? ` | <strong>Slot:</strong> ${block.slot}` : ''}</div>
              <div><strong>Tx Hash:</strong> ${escapeHtml(block.tx_hash)}</div>
              <div><strong>Block Hash:</strong> ${escapeHtml(shortHash(block.block_hash, 14, 10))}</div>
              <div><strong>Prev Block Hash:</strong> ${escapeHtml(shortHash(block.prev_block_hash, 14, 10))}</div>
              <div><strong>Timestamp:</strong> ${new Date(block.timestamp).toLocaleString()}</div>
            </div>
          </div>
          <div class="stat-card">
            <div class="stat-label">Execution, Signer &amp; Privacy Audit</div>
            <div class="mono" style="margin-top:6px; font-size:12px; line-height:1.8; word-break:break-all;">
              <div><strong>Action:</strong> ${escapeHtml(block.action)}</div>
              <div><strong>${isCardano ? 'Aiken Redeemer' : 'Compact Circuit'}:</strong> ${escapeHtml(block.redeemer || block.circuit)}</div>
              <div><strong>Wallet Mode:</strong> ${escapeHtml(block.wallet_mode)}</div>
              <div><strong>Signer Address:</strong> ${escapeHtml(shortHash(block.signer_address, 14, 10))}</div>
              ${isCardano ? `<div><strong>eUTXO Ref:</strong> ${escapeHtml(block.utxo_ref)}</div>` : ''}
              <div><strong>Raw NIC On-Chain:</strong> <span style="color:var(--success); font-weight:700;">FALSE (ZERO PII)</span></div>
            </div>
          </div>
        </div>
        <h3 style="margin-top:0;">${isCardano ? 'Cardano Inline Datum (Numeric-Only eUTXO)' : 'Midnight Ledger State Diff (Zero-PII Commitment)'}</h3>
        <pre class="json-box">${escapeHtml(JSON.stringify(isCardano ? block.inline_datum : block.payload, null, 2))}</pre>
      </div>
    `;
    document.body.appendChild(backdrop);
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) closeActiveModal();
    });
    document.getElementById('btn-close-modal').addEventListener('click', closeActiveModal);
    document.getElementById('btn-copy-modal-tx')?.addEventListener('click', () => {
      openMidnightExplorerWithCopy(block.tx_hash, 'Tx Hash');
    });
    document.getElementById('btn-copy-modal-contract')?.addEventListener('click', () => {
      openMidnightExplorerWithCopy(block.contract_address, 'Contract Address');
    });
  } catch (err) {
    showToast(`Block lookup failed: ${err.message}`, true);
  }
}

export async function openChainExplorerModal() {
  try {
    const data = await fetchAllBlocks('ALL');
    closeActiveModal();
    const liveMnBlocks = (data.midnight_blocks || []).filter(
      (b) => b.publication_mode === 'LIVE_PREPROD' || b.publication_mode === 'LIVE_MAINNET' || b.publication_mode === 'LIVE_TESTNET'
    );
    const liveAdaBlocks = (data.cardano_blocks || []).filter(
      (b) =>
        Boolean(b.explorer_url) ||
        b.publication_mode === 'LIVE_PREPROD' ||
        b.publication_mode === 'LIVE_MAINNET' ||
        b.publication_mode === 'LIVE_TESTNET'
    );
    const backdrop = document.createElement('div');
    backdrop.id = 'block-inspector-modal';
    backdrop.className = 'modal-backdrop';
    backdrop.innerHTML = `
      <div class="modal-panel">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
          <h2 style="margin:0;">Advanced Block Explorer (Midnight + Cardano)</h2>
          <button id="btn-close-modal" class="btn-secondary">Close</button>
        </div>
        <p class="subtitle">${escapeHtml(data.note)}</p>
        <h3>Live Midnight Preprod Blocks (${liveMnBlocks.length})</h3>
        <div style="overflow-x:auto; margin-bottom:18px;">
          <table>
            <thead><tr><th>#</th><th>Action</th><th>Tx Hash</th><th>Wallet</th><th>Inspect</th></tr></thead>
            <tbody>
              ${
                liveMnBlocks.length
                  ? liveMnBlocks
                      .map((b) => `<tr>
                        <td class="mono">#${b.block_height}</td>
                        <td><strong>${escapeHtml(b.action)}</strong> ${badge('ACTIVE')}</td>
                        <td class="mono">${escapeHtml(shortHash(b.tx_hash, 10, 6))}</td>
                        <td class="mono">${escapeHtml(b.wallet_mode)}</td>
                        <td>
                          <div style="display:flex; gap:6px; flex-wrap:wrap;">
                            <button class="btn-link-block" data-inspect-tx="${escapeHtml(b.tx_hash)}">View Block</button>
                            <button type="button" class="btn-link-block" data-mn-search="${escapeHtml(b.tx_hash)}" style="border-color:var(--success); color:var(--success);">Copy &amp; Explorer ↗</button>
                          </div>
                        </td>
                      </tr>`)
                      .join('')
                  : `<tr><td colspan="5" style="color:var(--muted); text-align:center; padding:16px;">No live Midnight Preprod blocks published yet.</td></tr>`
              }
            </tbody>
          </table>
        </div>
        <h3>Live Cardano Plutus V3 Blocks (${liveAdaBlocks.length})</h3>
        <div style="overflow-x:auto;">
          <table>
            <thead><tr><th>#</th><th>Slot</th><th>Action</th><th>Tx Hash</th><th>Inspect</th></tr></thead>
            <tbody>
              ${
                liveAdaBlocks.length
                  ? liveAdaBlocks
                      .map((b) => `<tr>
                        <td class="mono">#${b.block_height}</td>
                        <td class="mono">${b.slot}</td>
                        <td><strong>${escapeHtml(b.action)}</strong> ${badge('ACTIVE')}</td>
                        <td class="mono">${escapeHtml(shortHash(b.tx_hash, 10, 6))}</td>
                        <td>
                          <div style="display:flex; gap:6px; flex-wrap:wrap;">
                            <button class="btn-link-block" data-inspect-tx="${escapeHtml(b.tx_hash)}">View Block</button>
                            ${b.explorer_url ? `<a href="${escapeHtml(b.explorer_url)}" target="_blank" rel="noopener" class="btn-link-block" style="text-decoration:none; border-color:var(--success); color:var(--success);">Cardanoscan ↗</a>` : ''}
                          </div>
                        </td>
                      </tr>`)
                      .join('')
                  : `<tr><td colspan="5" style="color:var(--muted); text-align:center; padding:16px;">No live Cardano Preprod blocks published yet.</td></tr>`
              }
            </tbody>
          </table>
        </div>
      </div>
    `;
    document.body.appendChild(backdrop);
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) closeActiveModal();
      const btn = e.target.closest('button[data-inspect-tx]');
      if (btn) openBlockInspector(btn.dataset.inspectTx);
      const mnBtn = e.target.closest('button[data-mn-search]');
      if (mnBtn) openMidnightExplorerWithCopy(mnBtn.dataset.mnSearch, 'Tx Hash');
    });
    document.getElementById('btn-close-modal').addEventListener('click', closeActiveModal);
    document.getElementById('btn-copy-modal-tx')?.addEventListener('click', () => {
      openMidnightExplorerWithCopy(block.tx_hash, 'Tx Hash');
    });
    document.getElementById('btn-copy-modal-contract')?.addEventListener('click', () => {
      openMidnightExplorerWithCopy(block.contract_address, 'Contract Address');
    });
  } catch (err) {
    showToast(`Explorer error: ${err.message}`, true);
  }
}

export function renderBlockReceipt(containerEl, { midnightBlock, cardanoBlock, label = 'Committed to Local Ledger' }) {
  if (!containerEl) return;
  const btns = [];
  if (midnightBlock?.tx_hash) {
    const isLiveMn = midnightBlock.publication_mode === 'LIVE_PREPROD';
    btns.push(
      `<button type="button" class="btn-link-block" data-inspect-tx="${escapeHtml(midnightBlock.tx_hash)}">${isLiveMn ? 'LIVE ' : ''}Midnight Block #${midnightBlock.block_height} (${escapeHtml(shortHash(midnightBlock.tx_hash, 8, 4))})</button>`
    );
    if (isLiveMn) {
      btns.push(
        `<button type="button" class="btn-link-block" data-mn-search="${escapeHtml(midnightBlock.tx_hash)}" style="border-color:var(--success); color:var(--success);">Copy Tx &amp; Open Midnight Explorer ↗</button>`
      );
      if (midnightBlock.contract_address && !midnightBlock.contract_address.startsWith('mn_contract_')) {
        btns.push(
          `<button type="button" class="btn-link-block" data-mn-contract="${escapeHtml(midnightBlock.contract_address)}">Copy Contract &amp; Explorer ↗</button>`
        );
      }
    }
  }
  if (cardanoBlock?.tx_hash) {
    const isLive = Boolean(cardanoBlock.explorer_url);
    btns.push(
      `<button type="button" class="btn-link-block" data-inspect-tx="${escapeHtml(cardanoBlock.tx_hash)}">${isLive ? 'LIVE ' : ''}Cardano Block #${cardanoBlock.block_height} (${escapeHtml(shortHash(cardanoBlock.tx_hash, 8, 4))})</button>`
    );
    if (cardanoBlock.explorer_url) {
      btns.push(
        `<a href="${escapeHtml(cardanoBlock.explorer_url)}" target="_blank" rel="noopener" class="btn-link-block" style="text-decoration:none; border-color:var(--success); color:var(--success);">Cardanoscan ↗</a>`
      );
    }
  }
  containerEl.innerHTML = `
    <div class="block-receipt">
      <span><strong>${escapeHtml(label)}</strong></span>
      <div style="display:flex; gap:8px; flex-wrap:wrap;">${btns.join('')}</div>
    </div>
  `;
  containerEl.querySelectorAll('button[data-inspect-tx]').forEach((btn) => {
    btn.addEventListener('click', () => openBlockInspector(btn.dataset.inspectTx));
  });
  containerEl.querySelectorAll('button[data-mn-search]').forEach((btn) => {
    btn.addEventListener('click', () => openMidnightExplorerWithCopy(btn.dataset.mnSearch, 'Tx Hash'));
  });
  containerEl.querySelectorAll('button[data-mn-contract]').forEach((btn) => {
    btn.addEventListener('click', () => openMidnightExplorerWithCopy(btn.dataset.mnContract, 'Contract Address'));
  });
}
