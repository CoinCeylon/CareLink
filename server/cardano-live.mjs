import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  Lucid,
  Koios,
  Blockfrost,
  CML,
  Data,
  Constr,
  fromText,
  toText,
  addressFromHexOrBech32,
  applyDoubleCborEncoding,
  validatorToAddress,
  validatorToScriptHash,
  paymentCredentialOf,
} from '@lucid-evolution/lucid';
import { PROTOCOL_PARAMETERS_DEFAULT, coreToUtxo } from '@lucid-evolution/utils';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUTUS_BLUEPRINT_PATH = path.resolve(__dirname, '..', 'contracts', 'cardano', 'plutus.json');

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

let cachedBlueprint = null;

export function getClinicTelemetryValidator(network = 'Preprod') {
  const net = ['Preprod', 'Preview', 'Mainnet'].includes(network) ? network : 'Preprod';
  if (!cachedBlueprint) {
    if (!fs.existsSync(PLUTUS_BLUEPRINT_PATH)) {
      throw new Error(`Compiled Aiken blueprint not found at ${PLUTUS_BLUEPRINT_PATH}`);
    }
    const raw = JSON.parse(fs.readFileSync(PLUTUS_BLUEPRINT_PATH, 'utf8'));
    const entry = raw.validators?.find((v) => v.title === 'clinic_telemetry.clinic_telemetry.spend');
    if (!entry?.compiledCode) {
      throw new Error('clinic_telemetry.clinic_telemetry.spend validator missing in plutus.json');
    }
    const validator = {
      type: 'PlutusV3',
      script: applyDoubleCborEncoding(entry.compiledCode),
    };
    cachedBlueprint = {
      validator,
      scriptHash: validatorToScriptHash(validator),
      aikenVersion: raw.preamble?.compiler?.version || 'v1.1.7',
      plutusVersion: 'PlutusV3',
    };
  }
  return {
    ...cachedBlueprint,
    network: net,
    scriptAddress: validatorToAddress(net, cachedBlueprint.validator),
  };
}

function toNonNegBigInt(v) {
  const n = Number(v ?? 0);
  return BigInt(Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0);
}

function encodeDiseaseCounts(counts = {}) {
  return new Constr(0, [
    toNonNegBigInt(counts.HIV_1_2 ?? counts.hiv_1_2),
    toNonNegBigInt(counts.SYPHILIS ?? counts.syphilis),
    toNonNegBigInt(counts.GONORRHEA ?? counts.gonorrhea),
    toNonNegBigInt(counts.CHLAMYDIA ?? counts.chlamydia),
    toNonNegBigInt(counts.HEPATITIS_B ?? counts.hepatitis_b),
    toNonNegBigInt(counts.HEPATITIS_C ?? counts.hepatitis_c),
  ]);
}

function decodeDiseaseCounts(constr) {
  const f = constr?.fields || [];
  return {
    HIV_1_2: Number(f[0] ?? 0n),
    SYPHILIS: Number(f[1] ?? 0n),
    GONORRHEA: Number(f[2] ?? 0n),
    CHLAMYDIA: Number(f[3] ?? 0n),
    HEPATITIS_B: Number(f[4] ?? 0n),
    HEPATITIS_C: Number(f[5] ?? 0n),
  };
}

export function encodeClinicTelemetryDatum(datum) {
  const updatedSec =
    typeof datum.updated_at === 'number'
      ? BigInt(Math.trunc(datum.updated_at))
      : BigInt(Math.floor((Date.parse(datum.updated_at) || Date.now()) / 1000));

  const tests = Array.isArray(datum.available_tests)
    ? datum.available_tests.map((t) => fromText(String(t)))
    : [];

  return Data.to(
    new Constr(0, [
      fromText(String(datum.clinic_id)),
      String(datum.clinic_operator_vkh),
      updatedSec,
      tests,
      encodeDiseaseCounts(datum.test_kit_counts),
      encodeDiseaseCounts(datum.positive_counts_by_disease),
      new Constr(0, [
        toNonNegBigInt(datum.totals?.certificates_issued),
        toNonNegBigInt(datum.totals?.proofs_verified),
      ]),
    ])
  );
}

export function decodeClinicTelemetryDatum(datumCborHex) {
  try {
    const parsed = Data.from(datumCborHex);
    if (!(parsed instanceof Constr) || parsed.index !== 0 || parsed.fields.length !== 7) {
      return null;
    }
    const [clinicIdHex, operatorVkh, updatedAt, testsList, kitsConstr, posConstr, totalsConstr] =
      parsed.fields;
    return {
      clinic_id: toText(clinicIdHex),
      clinic_operator_vkh: String(operatorVkh),
      updated_at: Number(updatedAt),
      available_tests: Array.isArray(testsList) ? testsList.map((h) => toText(h)) : [],
      test_kit_counts: decodeDiseaseCounts(kitsConstr),
      positive_counts_by_disease: decodeDiseaseCounts(posConstr),
      totals: {
        certificates_issued: Number(totalsConstr?.fields?.[0] ?? 0n),
        proofs_verified: Number(totalsConstr?.fields?.[1] ?? 0n),
      },
    };
  } catch {
    return null;
  }
}

export function encodeTelemetryRedeemer(redeemerName, { isPositive = false } = {}) {
  switch (redeemerName) {
    case 'UpdateCatalogAndKits':
      return Data.to(new Constr(0, []));
    case 'RecordCertificateIssued':
      return Data.to(new Constr(1, [new Constr(isPositive ? 1 : 0, [])]));
    case 'RecordProofVerified':
      return Data.to(new Constr(2, []));
    case 'SyncClinicStats':
    default:
      return Data.to(new Constr(3, []));
  }
}

function chooseRedeemerAndAlignDatum(action, onChainOld, candidateNew, payload = {}) {
  const sumObj = (o) => Object.values(o).reduce((a, b) => a + Number(b || 0), 0);

  // Guarantee monotonic invariants relative to the on-chain UTxO datum
  const alignedPositives = {};
  for (const k of ['HIV_1_2', 'SYPHILIS', 'GONORRHEA', 'CHLAMYDIA', 'HEPATITIS_B', 'HEPATITIS_C']) {
    alignedPositives[k] = Math.max(
      Number(onChainOld.positive_counts_by_disease[k] || 0),
      Number(candidateNew.positive_counts_by_disease?.[k] || 0)
    );
  }
  const alignedTotals = {
    certificates_issued: Math.max(
      Number(onChainOld.totals.certificates_issued || 0),
      Number(candidateNew.totals?.certificates_issued || 0)
    ),
    proofs_verified: Math.max(
      Number(onChainOld.totals.proofs_verified || 0),
      Number(candidateNew.totals?.proofs_verified || 0)
    ),
  };
  const nowSec = Math.floor(Date.now() / 1000);
  const alignedUpdatedAt = Math.max(Number(onChainOld.updated_at || 0), nowSec);

  const aligned = {
    ...candidateNew,
    clinic_id: onChainOld.clinic_id,
    clinic_operator_vkh: onChainOld.clinic_operator_vkh,
    updated_at: alignedUpdatedAt,
    positive_counts_by_disease: alignedPositives,
    totals: alignedTotals,
  };

  const issuedDelta = alignedTotals.certificates_issued - onChainOld.totals.certificates_issued;
  const verifiedDelta = alignedTotals.proofs_verified - onChainOld.totals.proofs_verified;
  const posDelta = sumObj(alignedPositives) - sumObj(onChainOld.positive_counts_by_disease);

  if (
    (action === 'UPDATE_CATALOG' ||
      action === 'UPDATE_TEST_KITS' ||
      action === 'KIT_INTAKE' ||
      action === 'KIT_WRITEOFF') &&
    issuedDelta === 0 &&
    verifiedDelta === 0
  ) {
    return { redeemerName: 'UpdateCatalogAndKits', isPositive: false, alignedDatum: aligned };
  }
  if (
    action === 'ISSUE_CERTIFICATE_TELEMETRY' &&
    issuedDelta === 1 &&
    verifiedDelta === 0 &&
    (posDelta === 0 || posDelta === 1)
  ) {
    return {
      redeemerName: 'RecordCertificateIssued',
      isPositive: posDelta === 1 || payload.outcome === 'REACTIVE',
      alignedDatum: aligned,
    };
  }
  if (action === 'VERIFY_PROOF_TELEMETRY' && verifiedDelta === 1 && issuedDelta === 0) {
    return { redeemerName: 'RecordProofVerified', isPositive: false, alignedDatum: aligned };
  }
  return { redeemerName: 'SyncClinicStats', isPositive: false, alignedDatum: aligned };
}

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

async function findExistingClinicScriptUtxo(lucid, scriptAddress, clinicId, signerVkh, action) {
  try {
    const scriptUtxos = await lucid.utxosAt(scriptAddress);
    const matches = [];
    for (const u of scriptUtxos) {
      if (!u.datum) continue;
      const decoded = decodeClinicTelemetryDatum(u.datum);
      if (!decoded || decoded.clinic_id !== clinicId) continue;
      // RecordProofVerified doesn't require clinic_operator_vkh signature; other redeemers do
      if (action !== 'VERIFY_PROOF_TELEMETRY' && decoded.clinic_operator_vkh !== signerVkh) {
        continue;
      }
      matches.push({ utxo: u, decoded });
    }
    if (!matches.length) return null;
    matches.sort((a, b) => b.decoded.updated_at - a.decoded.updated_at);
    return matches[0];
  } catch (err) {
    console.warn('[Cardano PlutusV3] Script UTxO lookup skipped:', err?.message || err);
    return null;
  }
}

export async function buildLiveCardanoTx({
  address,
  utxosCbor = [],
  action,
  summary,
  payload = {},
  clinicDatum = null,
  network = 'Preprod',
}) {
  const bech32 = normalizeBech32Address(address);
  const resolvedNet =
    ['Preprod', 'Preview', 'Mainnet'].includes(network)
      ? network
      : bech32.startsWith('addr1')
        ? 'Mainnet'
        : 'Preprod';

  const signerVkh = paymentCredentialOf(bech32).hash;

  // Prefer real UTxOs directly from 1AM Wallet CIP-30 getUtxos() — avoids Koios indexing lag
  let utxos = [];
  if (Array.isArray(utxosCbor) && utxosCbor.length > 0) {
    utxos = decodeCip30Utxos(utxosCbor);
  }

  let lucid;
  let hasLiveProvider = false;
  try {
    // Use live Koios/Blockfrost provider so Plutus V3 cost models & script UTxOs are live
    lucid = await getNetworkProviderLucid(resolvedNet);
    hasLiveProvider = true;
    if (utxos.length === 0) {
      utxos = await lucid.utxosAt(bech32);
    }
  } catch (err) {
    console.warn('[Cardano PlutusV3] Live provider init fallback to direct wallet:', err?.message || err);
    lucid = await Lucid(makeDirectWalletProvider(utxos), resolvedNet);
  }

  if (!utxos || utxos.length === 0) {
    throw new Error(
      `No UTxOs found in your 1AM Cardano wallet (${bech32}). Make sure your 1AM wallet has tADA on ${resolvedNet}.`
    );
  }

  lucid.selectWallet.fromAddress(bech32, utxos);

  const msgChunks = chunkCardanoString(summary || `CareLink: ${action}`, 60);
  const cip20 = {
    msg: Array.isArray(msgChunks) ? msgChunks : [msgChunks],
  };

  const bp = getClinicTelemetryValidator(resolvedNet);
  const targetClinicId = clinicDatum?.clinic_id || payload?.clinic_id || null;

  const telemetryMeta = sanitizeMetadataForCardano({
    app: 'CareLink-Midnight-Cardano',
    v: '2-plutus-v3',
    validator: bp.scriptHash,
    action,
    ts: new Date().toISOString(),
    ...payload,
  });

  // Real Plutus V3 eUTXO Enforcement when operating on a clinic telemetry datum
  if (targetClinicId && clinicDatum) {
    const baseDatum = {
      clinic_id: targetClinicId,
      clinic_operator_vkh: signerVkh,
      updated_at: Math.floor(Date.now() / 1000),
      available_tests: clinicDatum.available_tests || ['HIV_1_2', 'SYPHILIS'],
      test_kit_counts: clinicDatum.test_kit_counts || {},
      positive_counts_by_disease: clinicDatum.positive_counts_by_disease || {},
      totals: clinicDatum.totals || { certificates_issued: 0, proofs_verified: 0 },
    };

    const existing = hasLiveProvider
      ? await findExistingClinicScriptUtxo(lucid, bp.scriptAddress, targetClinicId, signerVkh, action)
      : null;

    if (existing) {
      const { redeemerName, isPositive, alignedDatum } = chooseRedeemerAndAlignDatum(
        action,
        existing.decoded,
        baseDatum,
        payload
      );
      const encodedNewDatum = encodeClinicTelemetryDatum(alignedDatum);
      const encodedRedeemer = encodeTelemetryRedeemer(redeemerName, { isPositive });
      const lockedLovelace =
        existing.utxo.assets.lovelace >= 2_000_000n ? existing.utxo.assets.lovelace : 2_000_000n;

      const txBuilder = lucid
        .newTx()
        .collectFrom([existing.utxo], encodedRedeemer)
        .attach.SpendingValidator(bp.validator)
        .pay.ToContract(
          bp.scriptAddress,
          { kind: 'inline', value: encodedNewDatum },
          { lovelace: lockedLovelace }
        )
        .attachMetadata(674, cip20)
        .attachMetadata(1967, telemetryMeta);

      if (redeemerName !== 'RecordProofVerified') {
        txBuilder.addSignerKey(signerVkh);
      }

      const tx = await txBuilder.complete();
      const txHash = tx.toHash();
      return {
        unsignedTxCbor: tx.toCBOR(),
        txHash,
        bech32Address: bech32,
        network: resolvedNet,
        metadata: { 674: cip20, 1967: telemetryMeta },
        plutus: {
          enabled: true,
          version: 'PlutusV3',
          mode: 'SPEND_VALIDATED_EUTXO',
          scriptHash: bp.scriptHash,
          scriptAddress: bp.scriptAddress,
          redeemer: redeemerName,
          spentUtxoRef: `${existing.utxo.txHash}#${existing.utxo.outputIndex}`,
          outputUtxoRef: `${txHash}#0`,
          inlineDatum: alignedDatum,
        },
      };
    }

    // Genesis lock: create the clinic's Plutus V3 eUTXO at the compiled Aiken script address
    const encodedDatum = encodeClinicTelemetryDatum(baseDatum);
    const tx = await lucid
      .newTx()
      .pay.ToContract(
        bp.scriptAddress,
        { kind: 'inline', value: encodedDatum },
        { lovelace: 2_000_000n }
      )
      .attachMetadata(674, cip20)
      .attachMetadata(1967, telemetryMeta)
      .complete();

    const txHash = tx.toHash();
    return {
      unsignedTxCbor: tx.toCBOR(),
      txHash,
      bech32Address: bech32,
      network: resolvedNet,
      metadata: { 674: cip20, 1967: telemetryMeta },
      plutus: {
        enabled: true,
        version: 'PlutusV3',
        mode: 'LOCK_GENESIS_UTXO',
        scriptHash: bp.scriptHash,
        scriptAddress: bp.scriptAddress,
        redeemer: 'GenesisInlineDatumLock',
        spentUtxoRef: null,
        outputUtxoRef: `${txHash}#0`,
        inlineDatum: baseDatum,
      },
    };
  }

  // Non-clinic metadata-only fallback (e.g. generic governance notices without a clinic datum)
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
    plutus: {
      enabled: false,
      version: 'PlutusV3',
      mode: 'METADATA_ONLY',
      scriptHash: bp.scriptHash,
      scriptAddress: bp.scriptAddress,
    },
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
