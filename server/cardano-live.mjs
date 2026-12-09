import { Lucid, Koios, Blockfrost, CML, addressFromHexOrBech32 } from '@lucid-evolution/lucid';
import { PROTOCOL_PARAMETERS_DEFAULT, coreToUtxo } from '@lucid-evolution/utils';

const KOIOS_URLS = {
  Preprod: process.env.KOIOS_PREPROD_URL || 'https://preprod.koios.rest/api/v1',
  Preview: process.env.KOIOS_PREVIEW_URL || 'https://preview.koios.rest/api/v1',
  Mainnet: process.env.KOIOS_MAINNET_URL || 'https://api.koios.rest/api/v1',
};

const BLOCKFROST_URLS = {
  Preprod: 'https://cardano-preprod.blockfrost.io/api/v0',
  Preview: 'https://cardano-preview.blockfrost.io/api/v0',
  Mainnet: 'https://cardano-mainnet.blockfrost.io/api/v0',
};

export function explorerUrlFor(txHash, network = 'Preprod') {
  if (network === 'Mainnet') return `https://cardanoscan.io/transaction/${txHash}`;
  if (network === 'Preview') return `https://preview.cardanoscan.io/transaction/${txHash}`;
  return `https://preprod.cardanoscan.io/transaction/${txHash}`;
}

export function normalizeBech32Address(addressHexOrBech32) {
  if (!addressHexOrBech32 || typeof addressHexOrBech32 !== 'string') {
    throw new Error('Cardano wallet address is required');
  }
  const trimmed = addressHexOrBech32.trim();
  if (trimmed.startsWith('addr1') || trimmed.startsWith('addr_test1')) {
    return trimmed;
  }
  const cmlAddr = addressFromHexOrBech32(trimmed);
  return cmlAddr.to_bech32();
}

export function decodeCip30Utxos(utxosCbor = []) {
  const decoded = [];
  for (const hex of utxosCbor) {
    if (!hex || typeof hex !== 'string') continue;
    const cmlUtxo = CML.TransactionUnspentOutput.from_cbor_hex(hex);
    decoded.push(coreToUtxo(cmlUtxo));
  }
  return decoded;
}

export function chunkCardanoString(str, maxBytes = 60) {
  const s = String(str ?? '');
  if (Buffer.byteLength(s, 'utf8') <= maxBytes) return s;
  const chunks = [];
  let current = '';
  for (const ch of s) {
    if (Buffer.byteLength(current + ch, 'utf8') > maxBytes) {
      chunks.push(current);
      current = ch;
    } else {
      current += ch;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

const FORBIDDEN_PII_KEYS = new Set([
  'nic',
  'nic_salt',
  'disclosed_nic',
  'patient_name',
  'private_key',
  'privateKeyPem',
  'signature',
]);

export function sanitizeMetadataForCardano(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return Number.isFinite(value) ? Math.trunc(value) : 0;
  if (typeof value === 'bigint') return Number(value);
  if (typeof value === 'string') return chunkCardanoString(value, 60);
  if (Array.isArray(value)) return value.slice(0, 32).map(sanitizeMetadataForCardano);
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (FORBIDDEN_PII_KEYS.has(k)) continue;
      if (v === undefined || v === null) continue;
      out[k.slice(0, 60)] = sanitizeMetadataForCardano(v);
    }
    return out;
  }
  return String(value).slice(0, 60);
}

function makeDirectWalletProvider(utxos = []) {
  return {
    getProtocolParameters: async () => PROTOCOL_PARAMETERS_DEFAULT,
    getUtxos: async () => utxos,
    getUtxosWithUnit: async () => [],
    getUtxoByUnit: async () => {
      throw new Error('Not used in direct wallet mode');
    },
    getUtxosByOutRef: async () => [],
    getDelegation: async () => ({ poolId: null, rewards: 0n }),
    getDatum: async () => {
      throw new Error('Not used in direct wallet mode');
    },
    awaitTx: async () => true,
    submitTx: async () => {
      throw new Error('Submit via 1AM wallet CIP-30 submitTx');
    },
  };
}

export async function getNetworkProviderLucid(network = 'Preprod') {
  const net = ['Preprod', 'Preview', 'Mainnet'].includes(network) ? network : 'Preprod';
  const bfKey = process.env.BLOCKFROST_API_KEY;
  const provider = bfKey
    ? new Blockfrost(BLOCKFROST_URLS[net], bfKey)
    : new Koios(KOIOS_URLS[net]);
  return Lucid(provider, net);
}

export async function buildLiveCardanoTx({
  address,
  utxosCbor = [],
  action,
  summary,
  payload = {},
  network = 'Preprod',
}) {
  const bech32 = normalizeBech32Address(address);
  const resolvedNet =
    ['Preprod', 'Preview', 'Mainnet'].includes(network)
      ? network
      : bech32.startsWith('addr1')
        ? 'Mainnet'
        : 'Preprod';

  // Prefer real UTxOs directly from 1AM Wallet CIP-30 getUtxos() — works on Preprod/Preview/Mainnet with zero Koios lag!
  let utxos = [];
  if (Array.isArray(utxosCbor) && utxosCbor.length > 0) {
    utxos = decodeCip30Utxos(utxosCbor);
  }

  let lucid;
  if (utxos.length > 0) {
    lucid = await Lucid(makeDirectWalletProvider(utxos), resolvedNet);
  } else {
    // Fallback: query Koios/Blockfrost if wallet didn't pass UTxOs
    lucid = await getNetworkProviderLucid(resolvedNet);
    utxos = await lucid.utxosAt(bech32);
  }

  if (!utxos || utxos.length === 0) {
    throw new Error(
      `No UTxOs found in your 1AM Cardano wallet (${bech32}). Make sure your 1AM wallet has tADA on ${resolvedNet}.`
    );
  }

  lucid.selectWallet.fromAddress(bech32, utxos);

  const msgChunks = chunkCardanoString(summary || `STI-ZK: ${action}`, 60);
  const cip20 = {
    msg: Array.isArray(msgChunks) ? msgChunks : [msgChunks],
  };

  const telemetryMeta = sanitizeMetadataForCardano({
    app: 'STI-ZK-Midnight-Cardano',
    v: '1',
    action,
    ts: new Date().toISOString(),
    ...payload,
  });

  const tx = await lucid
    .newTx()
    .pay.ToAddress(bech32, { lovelace: 1_500_000n })
    .attachMetadata(674, cip20)
    .attachMetadata(1967, telemetryMeta)
    .complete();

  return {
    unsignedTxCbor: tx.toCBOR(),
    txHash: tx.toHash(),
    bech32Address: bech32,
    network: resolvedNet,
    metadata: { 674: cip20, 1967: telemetryMeta },
  };
}

export async function assembleLiveCardanoTx({
  unsignedTxCbor,
  witnessSetCbor,
  network = 'Preprod',
}) {
  if (!unsignedTxCbor || !witnessSetCbor) {
    throw new Error('unsignedTxCbor and witnessSetCbor are required');
  }
  const resolvedNet = ['Preprod', 'Preview', 'Mainnet'].includes(network) ? network : 'Preprod';
  const tx = CML.Transaction.from_cbor_hex(unsignedTxCbor);
  const wsBuilder = CML.TransactionWitnessSetBuilder.new();
  wsBuilder.add_existing(tx.witness_set());
  wsBuilder.add_existing(CML.TransactionWitnessSet.from_cbor_hex(witnessSetCbor));
  const signedTx = CML.Transaction.new(
    tx.body(),
    wsBuilder.build(),
    tx.is_valid(),
    tx.auxiliary_data()
  );
  const txHash = CML.hash_transaction(tx.body()).to_hex();
  return {
    signedTxCbor: signedTx.to_cbor_hex(),
    txHash,
    network: resolvedNet,
    explorerUrl: explorerUrlFor(txHash, resolvedNet),
  };
}

export async function submitLiveCardanoTx({
  unsignedTxCbor,
  witnessSetCbor,
  network = 'Preprod',
}) {
  const assembled = await assembleLiveCardanoTx({ unsignedTxCbor, witnessSetCbor, network });
  const lucid = await getNetworkProviderLucid(assembled.network);
  const txHash = await lucid.config().provider.submitTx(assembled.signedTxCbor);
  return {
    txHash: txHash || assembled.txHash,
    network: assembled.network,
    explorerUrl: explorerUrlFor(txHash || assembled.txHash, assembled.network),
  };
}
