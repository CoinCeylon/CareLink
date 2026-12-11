// Shared Browser Wallet Adapter for 1AM Wallet (Both Midnight DApp Connector v4 + Cardano CIP-30)

export const IS_MULTI_PORT_DEV = ['3001', '3002', '3003', '3004', '3005'].includes(
  window.location.port
);

export const API_BASE =
  window.API_BASE ||
  (IS_MULTI_PORT_DEV
    ? `http://${window.location.hostname || '127.0.0.1'}:4000`
    : window.location.origin);

const STORAGE_KEY = 'sti_zk_wallet_state_v2';
const CHAIN_MODE_KEY = 'sti_zk_cardano_publish_enabled_v1';

let activeAuthScope = 'default';

export function setAuthScope(scope) {
  activeAuthScope = scope || 'default';
}

export function getAuthToken() {
  try {
    return localStorage.getItem(`sti_auth_token_${activeAuthScope}`) || '';
  } catch {
    return '';
  }
}

export function setAuthToken(token) {
  try {
    if (token) {
      localStorage.setItem(`sti_auth_token_${activeAuthScope}`, token);
    } else {
      localStorage.removeItem(`sti_auth_token_${activeAuthScope}`);
    }
  } catch {
    // ignore
  }
}

export async function loginUser({ username, password, expectedRole }) {
  const data = await apiRequest('/api/auth/login', {
    method: 'POST',
    body: { username, password, expected_role: expectedRole },
  });
  setAuthToken(data.token);
  return data.user;
}

export async function fetchCurrentUser() {
  if (!getAuthToken()) return null;
  try {
    const data = await apiRequest('/api/auth/me');
    return data.user;
  } catch {
    setAuthToken('');
    return null;
  }
}

export async function logoutUser() {
  try {
    if (getAuthToken()) {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    }
  } catch {
    // ignore
  }
  setAuthToken('');
}

// Cardano publishing for clinic catalog & kit telemetry: ON by default when 1AM Cardano is connected
export function isCardanoPublishingEnabled() {
  try {
    return localStorage.getItem(CHAIN_MODE_KEY) !== 'false';
  } catch {
    return true;
  }
}

export function setCardanoPublishingEnabled(enabled) {
  try {
    localStorage.setItem(CHAIN_MODE_KEY, enabled ? 'true' : 'false');
  } catch {
    // ignore
  }
}

export const walletState = {
  midnight: {
    connected: false,
    mode: 'PROTOTYPE', // 'LIVE' | 'PROTOTYPE'
    walletKey: null,
    walletName: '1AM Midnight (Prototype)',
    networkId: 'preprod',
    address: 'mn_shield-addr_test1demo9x8k4q7p2v0r6n5w3m',
    api: null,
  },
  cardano: {
    connected: false,
    mode: 'PROTOTYPE', // 'LIVE' | 'PROTOTYPE'
    walletKey: null,
    walletName: '1AM Cardano (Prototype)',
    networkId: 0,
    address: 'addr_test1qzdemo7x9k2p4m8v5n3r6w1t0y2u8s4a6d',
    api: null,
  },
};

export function formatWalletError(err) {
  if (!err) return 'Unknown wallet error';
  if (typeof err === 'string') return err;
  if (err.message) return err.message;
  if (err.info) return err.code !== undefined ? `[code ${err.code}] ${err.info}` : String(err.info);
  if (err.reason) return String(err.reason);
  if (err.type) return `${err.type}${err.code !== undefined ? ` (code ${err.code})` : ''}`;
  try {
    const json = JSON.stringify(err);
    if (json && json !== '{}') return json;
  } catch {
    // ignore
  }
  return String(err);
}

function isUserRejection(err) {
  const msg = formatWalletError(err).toLowerCase();
  return (
    err?.code === -3 ||
    msg.includes('reject') ||
    msg.includes('declin') ||
    msg.includes('cancel') ||
    msg.includes('denied') ||
    msg.includes('user refused')
  );
}

function persistWalletMeta() {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        midnight: {
          connected: walletState.midnight.connected,
          mode: walletState.midnight.mode,
          walletKey: walletState.midnight.walletKey,
          walletName: walletState.midnight.walletName,
          networkId: walletState.midnight.networkId,
          address: walletState.midnight.address,
        },
        cardano: {
          connected: walletState.cardano.connected,
          mode: walletState.cardano.mode,
          walletKey: walletState.cardano.walletKey,
          walletName: walletState.cardano.walletName,
          networkId: walletState.cardano.networkId,
          address: walletState.cardano.address,
        },
      })
    );
  } catch {
    // ignore storage errors
  }
}

export function detectMidnightWallets() {
  const mn = window.midnight;
  if (!mn || typeof mn !== 'object') return [];
  const entries = Object.entries(mn).filter(
    ([, val]) => val && typeof val === 'object' && (typeof val.connect === 'function' || typeof val.enable === 'function')
  );
  // Prioritize 1AM by key or provider.name (v4 wallets may inject under UUID keys!)
  entries.sort(([ka, va], [kb, vb]) => {
    const score = (k, v) => {
      const label = `${k} ${v?.name || ''} ${v?.rdns || ''}`.toLowerCase();
      if (label.includes('1am')) return 0;
      if (label.includes('1md')) return 1;
      if (label.includes('lace')) return 2;
      return 10;
    };
    return score(ka, va) - score(kb, vb);
  });
  return entries.map(([key, provider]) => ({
    key,
    name: provider.name || key,
    apiVersion: provider.apiVersion || 'dapp-connector',
    provider,
  }));
}

export function detectCardanoWallets() {
  const cardano = window.cardano;
  if (!cardano || typeof cardano !== 'object') return [];
  const entries = Object.entries(cardano).filter(
    ([, val]) => val && typeof val === 'object' && typeof val.enable === 'function'
  );
  // 1AM injects window.cardano['1am'] (with alias window.cardano.app)
  entries.sort(([ka, va], [kb, vb]) => {
    const score = (k, v) => {
      const label = `${k} ${v?.name || ''}`.toLowerCase();
      if (k.toLowerCase() === '1am' || label.includes('1am')) return 0;
      if (k.toLowerCase() === 'app') return 1;
      if (k.toLowerCase() === 'lace') return 2;
      return 10;
    };
    return score(ka, va) - score(kb, vb);
  });
  return entries.map(([key, provider]) => ({
    key,
    name: provider.name || (key.toLowerCase() === '1am' || key === 'app' ? '1AM' : key),
    apiVersion: provider.apiVersion || 'cip-30',
    provider,
  }));
}

async function extractMidnightDetails(api) {
  const details = {
    address: 'mn_shield_1am_connected',
    coinPublicKey: null,
    encryptionPublicKey: null,
    configuration: null,
  };
  if (!api || typeof api !== 'object') return details;
  try {
    if (typeof api.getShieldedAddresses === 'function') {
      const addrs = await api.getShieldedAddresses();
      if (typeof addrs === 'string') {
        details.address = addrs;
      } else if (addrs && typeof addrs === 'object') {
        details.address = addrs.shieldedAddress || addrs[0] || details.address;
        details.coinPublicKey = addrs.shieldedCoinPublicKey || addrs.coinPublicKey || null;
        details.encryptionPublicKey =
          addrs.shieldedEncryptionPublicKey || addrs.encryptionPublicKey || null;
      }
    }
  } catch (e) {
    console.warn('[1AM Midnight] getShieldedAddresses warning:', e);
  }
  try {
    if (typeof api.getConfiguration === 'function') {
      details.configuration = await api.getConfiguration();
    }
  } catch (e) {
    console.warn('[1AM Midnight] getConfiguration warning:', e);
  }
  try {
    if (!details.coinPublicKey && typeof api.state === 'function') {
      const st = await api.state();
      details.address = st?.address || st?.shieldedAddress || details.address;
      details.coinPublicKey = st?.coinPublicKey || null;
      details.encryptionPublicKey = st?.encryptionPublicKey || null;
    }
  } catch {
    // ignore
  }
  return details;
}

export async function connectMidnightWallet(preferredNetworkId) {
  const detected = detectMidnightWallets();
  if (detected.length > 0) {
    const chosen = detected[0];
    let api = null;
    let connectedNetwork = preferredNetworkId || 'preprod';

    if (typeof chosen.provider.connect === 'function') {
      // Midnight DApp Connector v4 accepts 'preprod', 'preview', 'mainnet', 'undeployed'
      const candidates = preferredNetworkId
        ? [preferredNetworkId]
        : ['preprod', 'preview', 'mainnet', 'undeployed'];
      let lastErr = null;
      for (const netId of candidates) {
        try {
          api = await chosen.provider.connect(netId);
          connectedNetwork = netId;
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
          console.warn(`[1AM Midnight] connect('${netId}') failed:`, err);
          if (isUserRejection(err)) {
            throw new Error(`Midnight connection rejected: ${formatWalletError(err)}`);
          }
        }
      }
      if (!api && lastErr) {
        throw new Error(`Midnight connect failed: ${formatWalletError(lastErr)}`);
      }
    } else {
      try {
        api = await chosen.provider.enable();
      } catch (err) {
        console.error('[1AM Midnight] enable() failed:', err);
        throw new Error(`Midnight enable failed: ${formatWalletError(err)}`);
      }
    }

    const details = await extractMidnightDetails(api);
    walletState.midnight = {
      connected: true,
      mode: 'LIVE',
      walletKey: chosen.key,
      walletName: `${chosen.name} (Midnight Live)`,
      networkId: connectedNetwork,
      address: details.address,
      coinPublicKey: details.coinPublicKey,
      encryptionPublicKey: details.encryptionPublicKey,
      configuration: details.configuration,
      api,
    };
    persistWalletMeta();
    return walletState.midnight;
  }

  // Fallback to Prototype Mode when 1AM Midnight extension is not installed
  walletState.midnight = {
    connected: true,
    mode: 'PROTOTYPE',
    walletKey: '1am-midnight-sim',
    walletName: '1AM Midnight (Prototype Mode)',
    networkId: preferredNetworkId || 'preprod',
    address: 'mn_shield-addr_test1demo9x8k4q7p2v0r6n5w3m',
    api: null,
  };
  persistWalletMeta();
  return walletState.midnight;
}

export async function connectCardano1AMWallet() {
  const detected = detectCardanoWallets();
  const oneAm = detected[0];

  if (oneAm) {
    let api;
    try {
      api = await oneAm.provider.enable();
    } catch (err) {
      console.error('[1AM Cardano] enable() failed:', err);
      throw new Error(`Cardano CIP-30 connect failed: ${formatWalletError(err)}`);
    }

    let networkId = 0;
    let address = 'addr_test1_1am_connected';
    try {
      if (typeof api.getNetworkId === 'function') networkId = await api.getNetworkId();
      if (typeof api.getChangeAddress === 'function') {
        const ch = await api.getChangeAddress();
        if (ch) address = ch;
      } else if (typeof api.getUsedAddresses === 'function') {
        const used = await api.getUsedAddresses();
        if (used && used[0]) address = used[0];
      }
    } catch (err) {
      console.warn('[1AM Cardano] address/network lookup warning:', err);
    }

    walletState.cardano = {
      connected: true,
      mode: 'LIVE',
      walletKey: oneAm.key,
      walletName: `${oneAm.name} (Cardano Live)`,
      networkId,
      address,
      api,
    };
    persistWalletMeta();
    return walletState.cardano;
  }

  // Fallback to Prototype Mode when 1AM Cardano CIP-30 extension is not installed
  walletState.cardano = {
    connected: true,
    mode: 'PROTOTYPE',
    walletKey: '1am-cardano-sim',
    walletName: '1AM Cardano (Prototype Mode)',
    networkId: 0,
    address: 'addr_test1qzdemo7x9k2p4m8v5n3r6w1t0y2u8s4a6d',
    api: null,
  };
  persistWalletMeta();
  return walletState.cardano;
}

// Connect sequentially so 1AM browser extension popups do not collide!
export async function connect1AMBoth(preferredNetworkId) {
  const result = { midnight: null, cardano: null, errors: [] };

  try {
    result.midnight = await connectMidnightWallet(preferredNetworkId);
  } catch (err) {
    result.errors.push(formatWalletError(err));
  }

  try {
    result.cardano = await connectCardano1AMWallet();
  } catch (err) {
    result.errors.push(formatWalletError(err));
  }

  return result;
}

export async function apiRequest(path, options = {}) {
  const token = getAuthToken();
  const headers = {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    'X-Wallet-Midnight': `${walletState.midnight.mode}:${walletState.midnight.walletKey || 'none'}`,
    'X-Wallet-Cardano': `${walletState.cardano.mode}:${walletState.cardano.walletKey || 'none'}`,
    'X-Wallet-Midnight-Address': walletState.midnight.address || '',
    'X-Wallet-Cardano-Address': walletState.cardano.address || '',
    ...(options.headers || {}),
  };
  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
    body: options.body && typeof options.body !== 'string' ? JSON.stringify(options.body) : options.body,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export async function fetchBlockByTx(txHash) {
  return apiRequest(`/api/explorer/tx/${encodeURIComponent(txHash)}`);
}

export async function fetchAllBlocks(chain = 'ALL') {
  return apiRequest(`/api/explorer/blocks?chain=${encodeURIComponent(chain)}`);
}

export function getSavedWalletPreference() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
  } catch {
    return null;
  }
}

export async function autoReconnect1AMIfPreviouslyConnected() {
  const saved = getSavedWalletPreference();
  if (!saved) return { midnight: false, cardano: false };
  const result = { midnight: false, cardano: false };

  if (saved.midnight?.connected && saved.midnight?.mode === 'LIVE' && detectMidnightWallets().length > 0) {
    try {
      await connectMidnightWallet(saved.midnight.networkId || 'preprod');
      result.midnight = true;
    } catch (e) {
      console.warn('[1AM Auto-Reconnect Midnight]', e);
    }
  }
  if (saved.cardano?.connected && saved.cardano?.mode === 'LIVE' && detectCardanoWallets().length > 0) {
    try {
      await connectCardano1AMWallet();
      result.cardano = true;
    } catch (e) {
      console.warn('[1AM Auto-Reconnect Cardano]', e);
    }
  }
  return result;
}

/**
 * Builds using 1AM Wallet's real UTxOs (CIP-30 getUtxos), signs via 1AM signTx,
 * assembles the signed CBOR, and submits directly via 1AM submitTx (with Koios fallback).
 * Auto-connects 1AM Cardano if the extension is installed so writes never silently emulate!
 */
export async function publishLiveToCardano({ action, summary, payload = {}, force = false }) {
  if (!force && !isCardanoPublishingEnabled()) {
    return {};
  }
  if ((!walletState.cardano.connected || !walletState.cardano.api) && detectCardanoWallets().length > 0) {
    await connectCardano1AMWallet();
  }
  if (!walletState.cardano.connected || walletState.cardano.mode !== 'LIVE' || !walletState.cardano.api) {
    return {};
  }

  const api = walletState.cardano.api;
  const network = walletState.cardano.networkId === 1 ? 'Mainnet' : 'Preprod';

  // 1. Fetch real UTxOs directly from 1AM Wallet (avoids HD empty change-address issues!)
  let utxosCbor = [];
  try {
    if (typeof api.getUtxos === 'function') {
      const raw = await api.getUtxos();
      if (Array.isArray(raw)) utxosCbor = raw;
    }
  } catch (err) {
    console.warn('[1AM Cardano] getUtxos() warning:', err);
  }

  // 2. Build valid Conway-era unsigned Cardano tx CBOR on local server
  const built = await apiRequest('/api/cardano/build-tx', {
    method: 'POST',
    body: {
      address: walletState.cardano.address,
      utxosCbor,
      action,
      summary,
      payload,
      network,
    },
  });

  // 3. Prompt user's 1AM Wallet to sign the real Cardano transaction
  let witnessSetCbor;
  try {
    witnessSetCbor = await api.signTx(built.unsignedTxCbor, true);
  } catch (err) {
    throw new Error(`1AM Cardano signTx failed: ${formatWalletError(err)}`);
  }

  // 4. Assemble signed tx CBOR
  const assembled = await apiRequest('/api/cardano/assemble-tx', {
    method: 'POST',
    body: {
      unsignedTxCbor: built.unsignedTxCbor,
      witnessSetCbor,
      network: built.network,
    },
  });

  // 5. Submit directly via 1AM Wallet's own Cardano node (CIP-30 submitTx), fallback to Koios
  let txHash = assembled.txHash;
  if (typeof api.submitTx === 'function') {
    try {
      txHash = await api.submitTx(assembled.signedTxCbor);
    } catch (walletSubmitErr) {
      console.warn('[1AM Cardano] wallet submitTx failed, falling back to Koios:', walletSubmitErr);
      const fallback = await apiRequest('/api/cardano/submit-tx', {
        method: 'POST',
        body: {
          unsignedTxCbor: built.unsignedTxCbor,
          witnessSetCbor,
          network: built.network,
        },
      });
      txHash = fallback.txHash;
    }
  } else {
    const submitted = await apiRequest('/api/cardano/submit-tx', {
      method: 'POST',
      body: {
        unsignedTxCbor: built.unsignedTxCbor,
        witnessSetCbor,
        network: built.network,
      },
    });
    txHash = submitted.txHash;
  }

  return {
    cardano_tx_hash: txHash,
    cardano_network: built.network,
    plutus: built.plutus || null,
    explorer_url:
      built.network === 'Mainnet'
        ? `https://cardanoscan.io/transaction/${txHash}`
        : `https://preprod.cardanoscan.io/transaction/${txHash}`,
  };
}

/**
 * Deploys the compiled sti_credential.compact contract LIVE to Midnight Preprod
 * using the local Docker Midnight Proof Server + 1AM Midnight Wallet (balanceUnsealedTransaction + submitTransaction).
 */
export async function deployLiveMidnightContract() {
  if (!walletState.midnight.connected || walletState.midnight.mode !== 'LIVE' || !walletState.midnight.api) {
    throw new Error('Connect your live 1AM Midnight wallet first.');
  }
  const api = walletState.midnight.api;
  const built = await apiRequest('/api/midnight/build-deploy-tx', {
    method: 'POST',
    body: {
      coinPublicKey: walletState.midnight.coinPublicKey,
      encryptionPublicKey: walletState.midnight.encryptionPublicKey,
      networkId: walletState.midnight.networkId || 'preprod',
    },
  });

  let balancedTx;
  try {
    const res = await api.balanceUnsealedTransaction(built.txHex);
    balancedTx = res?.tx || res;
  } catch (err) {
    throw new Error(`1AM Midnight balanceUnsealedTransaction failed: ${formatWalletError(err)}`);
  }

  // Compute the EXACT final on-chain Midnight transactionHash AFTER 1AM balances & seals the tx
  let finalTxHash = built.txId || built.contractAddress;
  if (typeof balancedTx === 'string') {
    try {
      const hRes = await apiRequest('/api/midnight/tx-hash', {
        method: 'POST',
        body: { txHex: balancedTx },
      });
      if (hRes?.txHash) finalTxHash = hRes.txHash;
    } catch {
      // keep fallback
    }
  }

  let txHash;
  try {
    const sub = await api.submitTransaction(balancedTx);
    txHash =
      (typeof sub === 'string' && sub) ||
      sub?.txHash ||
      sub?.txId ||
      finalTxHash;
  } catch (err) {
    throw new Error(`1AM Midnight submitTransaction failed: ${formatWalletError(err)}`);
  }

  const confirmed = await apiRequest('/api/midnight/confirm-deploy', {
    method: 'POST',
    body: {
      contractAddress: built.contractAddress,
      txHash,
      networkId: built.networkId,
    },
  });

  return {
    contractAddress: built.contractAddress,
    txHash,
    midnight_block: confirmed.midnight_block,
  };
}

/**
 * Calls a compiled sti_credential.compact circuit LIVE on Midnight Preprod
 * Auto-connects 1AM Midnight if the extension is installed so writes never silently emulate!
 */
export async function publishLiveToMidnight({ circuitId, args = [], witnessData = {} }) {
  if ((!walletState.midnight.connected || !walletState.midnight.api) && detectMidnightWallets().length > 0) {
    await connectMidnightWallet();
  }
  if (!walletState.midnight.connected || walletState.midnight.mode !== 'LIVE' || !walletState.midnight.api) {
    return {};
  }
  const status = await apiRequest('/api/midnight/status');
  if (!status.is_live_deployed || !status.contract_address) {
    throw new Error(
      'Midnight contract is not deployed yet! Go to Trusted Authority (/authority/) and click "Deploy STI Contract Live to Midnight Preprod" first.'
    );
  }

  const api = walletState.midnight.api;
  const cfg = walletState.midnight.configuration || {};
  const built = await apiRequest('/api/midnight/build-call-tx', {
    method: 'POST',
    body: {
      contractAddress: status.contract_address,
      circuitId,
      args,
      witnessData,
      coinPublicKey: walletState.midnight.coinPublicKey,
      encryptionPublicKey: walletState.midnight.encryptionPublicKey,
      indexerUri: cfg.indexerUri,
      indexerWsUri: cfg.indexerWsUri,
      networkId: walletState.midnight.networkId || 'preprod',
    },
  });

  let balancedTx;
  try {
    const res = await api.balanceUnsealedTransaction(built.txHex);
    balancedTx = res?.tx || res;
  } catch (err) {
    throw new Error(`1AM Midnight balanceUnsealedTransaction failed: ${formatWalletError(err)}`);
  }

  // Compute the EXACT final on-chain Midnight transactionHash AFTER 1AM balances & seals the tx
  let finalTxHash = built.txId || `mn_live_${Date.now()}`;
  if (typeof balancedTx === 'string') {
    try {
      const hRes = await apiRequest('/api/midnight/tx-hash', {
        method: 'POST',
        body: { txHex: balancedTx },
      });
      if (hRes?.txHash) finalTxHash = hRes.txHash;
    } catch {
      // keep fallback
    }
  }

  let txHash;
  try {
    const sub = await api.submitTransaction(balancedTx);
    txHash =
      (typeof sub === 'string' && sub) ||
      sub?.txHash ||
      sub?.txId ||
      finalTxHash;
  } catch (err) {
    throw new Error(`1AM Midnight submitTransaction failed: ${formatWalletError(err)}`);
  }

  return {
    midnight_tx_hash: txHash,
    midnight_live: true,
  };
}

export function shortHash(val, head = 10, tail = 6) {
  if (!val || typeof val !== 'string') return '—';
  if (val.length <= head + tail + 3) return val;
  return `${val.slice(0, head)}…${val.slice(-tail)}`;
}
