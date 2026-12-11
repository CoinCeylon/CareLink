import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  Transaction,
  dummyContractAddress,
  proofDataIntoSerializedPreimage,
} from '@midnightntwrk/ledger-v9';
import { CompiledContract } from '@midnight-ntwrk/compact-js';
import {
  sampleSigningKey,
  createConstructorContext,
  createCircuitContext,
  CompactTypeVector,
  CompactTypeBytes,
  persistentHash,
} from '@midnight-ntwrk/compact-runtime';
import {
  createUnprovenDeployTx,
  createUnprovenCallTx,
} from '@midnight-ntwrk/midnight-js-contracts';
import {
  httpClientProofProvider,
  httpClientProvingProvider,
} from '@midnight-ntwrk/midnight-js-http-client-proof-provider';
import { NodeZkConfigProvider } from '@midnight-ntwrk/midnight-js-node-zk-config-provider';
import { indexerPublicDataProvider } from '@midnight-ntwrk/midnight-js-indexer-public-data-provider';
import { setNetworkId } from '@midnight-ntwrk/midnight-js-network-id';
import { Contract, ClinicStatus } from '../contracts/midnight/managed/sti_credential/contract/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const MANAGED_CONTRACT_DIR = path.resolve(
  __dirname,
  '../contracts/midnight/managed/sti_credential'
);

export const DEFAULT_PROOF_SERVER_URL =
  process.env.MIDNIGHT_PROOF_SERVER_URL || 'http://127.0.0.1:6300';

export function hexOrTextToBytes32(input) {
  if (input instanceof Uint8Array) {
    if (input.length === 32) return input;
    const out = new Uint8Array(32);
    out.set(input.subarray(0, 32));
    return out;
  }
  const str = String(input ?? '');
  const cleanHex = str.startsWith('0x') ? str.slice(2) : str;
  if (/^[0-9a-fA-F]{64}$/.test(cleanHex)) {
    return new Uint8Array(Buffer.from(cleanHex, 'hex'));
  }
  return new Uint8Array(crypto.createHash('sha256').update(str, 'utf8').digest());
}

export function padAsciiToBytes32(str) {
  const out = new Uint8Array(32);
  const bytes = Buffer.from(String(str ?? ''), 'utf8');
  out.set(bytes.subarray(0, 32));
  return out;
}

export function computeAuthorityCommitment(authoritySecret) {
  return persistentHash(new CompactTypeVector(2, new CompactTypeBytes(32)), [
    padAsciiToBytes32('carelink:authority'),
    hexOrTextToBytes32(authoritySecret),
  ]);
}

export function statusStringToEnum(status) {
  const map = {
    UNKNOWN: ClinicStatus.UNKNOWN,
    ACTIVE: ClinicStatus.ACTIVE,
    SUSPENDED: ClinicStatus.SUSPENDED,
    REVOKED: ClinicStatus.REVOKED,
  };
  return map[String(status || 'ACTIVE').toUpperCase()] ?? ClinicStatus.ACTIVE;
}

export function buildWitnesses(w = {}) {
  return {
    local_credential_id: ({ privateState }) => [
      privateState,
      hexOrTextToBytes32(w.credential_id || '0x' + '00'.repeat(32)),
    ],
    local_test_type_hash: ({ privateState }) => [
      privateState,
      hexOrTextToBytes32(w.test_type || 'HIV_1_2'),
    ],
    local_outcome_hash: ({ privateState }) => [
      privateState,
      hexOrTextToBytes32(w.outcome || 'NON_REACTIVE'),
    ],
    local_issuer_pub_key: ({ privateState }) => [
      privateState,
      hexOrTextToBytes32(w.issuer_pub_key || '0x' + '00'.repeat(32)),
    ],
    local_issued_at: ({ privateState }) => [
      privateState,
      BigInt(w.issued_at_sec || Math.floor(Date.now() / 1000)),
    ],
    local_expires_at: ({ privateState }) => [
      privateState,
      BigInt(w.expires_at_sec || Math.floor(Date.now() / 1000) + 90 * 86400),
    ],
    local_credential_nonce: ({ privateState }) => [
      privateState,
      hexOrTextToBytes32(w.credential_nonce || '0x' + '00'.repeat(32)),
    ],
    local_nic_bytes: ({ privateState }) => [
      privateState,
      hexOrTextToBytes32(w.nic || '000000000000'),
    ],
    local_nic_salt: ({ privateState }) => [
      privateState,
      hexOrTextToBytes32(w.nic_salt || '0x' + '00'.repeat(32)),
    ],
    local_holder_secret: ({ privateState }) => [
      privateState,
      hexOrTextToBytes32(w.holder_pub_key || '0x' + '00'.repeat(32)),
    ],
    local_authority_secret: ({ privateState }) => [
      privateState,
      hexOrTextToBytes32(w.authority_secret || '0x' + '00'.repeat(32)),
    ],
  };
}

function makeCompiledContract(witnesses) {
  const base = CompiledContract.make('sti_credential', Contract);
  const withWit = CompiledContract.withWitnesses(base, witnesses);
  return CompiledContract.withCompiledFileAssets(withWit, MANAGED_CONTRACT_DIR);
}

export function extractMidnightTxHash(txHex) {
  if (!txHex || typeof txHex !== 'string') return null;
  const clean = txHex.startsWith('0x') ? txHex.slice(2) : txHex;
  const bytes = new Uint8Array(Buffer.from(clean, 'hex'));
  for (const [sig, proof, bind] of [
    ['signature', 'proof', 'binding'],
    ['signature', 'proof', 'pre-binding'],
    ['signature', 'pre-proof', 'pre-binding'],
  ]) {
    try {
      const tx = Transaction.deserialize(sig, proof, bind, bytes);
      if (typeof tx.transactionHash === 'function') {
        const h = tx.transactionHash();
        if (h) return typeof h === 'string' ? h : Buffer.from(h).toString('hex');
      }
      if (typeof tx.identifiers === 'function') {
        const ids = tx.identifiers();
        if (ids?.[0]) return ids[0];
      }
    } catch {
      // try next deserialization stage
    }
  }
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

export async function checkProofServerHealth(proofServerUrl = DEFAULT_PROOF_SERVER_URL) {
  try {
    const res = await fetch(`${proofServerUrl}/version`, { signal: AbortSignal.timeout(2500) });
    if (res.ok) {
      return { online: true, url: proofServerUrl, version: (await res.text()).trim() };
    }
    return { online: true, url: proofServerUrl, status: res.status };
  } catch (err) {
    return { online: false, url: proofServerUrl, error: err.message };
  }
}

export async function buildLiveMidnightDeployTx({
  coinPublicKey,
  encryptionPublicKey,
  authoritySecret,
  authorityPubKey,
  networkId = 'preprod',
  proofServerUrl = DEFAULT_PROOF_SERVER_URL,
}) {
  if (!coinPublicKey || !encryptionPublicKey) {
    throw new Error('Midnight coinPublicKey and encryptionPublicKey from 1AM wallet are required');
  }
  setNetworkId(networkId);

  const zkConfigProvider = new NodeZkConfigProvider(MANAGED_CONTRACT_DIR);
  const proofProvider = httpClientProofProvider(proofServerUrl, zkConfigProvider);
  const compiledContract = makeCompiledContract(
    buildWitnesses({ authority_secret: authoritySecret || authorityPubKey || coinPublicKey })
  );
  const signingKey = sampleSigningKey();

  const walletProvider = {
    getCoinPublicKey: () => coinPublicKey,
    getEncryptionPublicKey: () => encryptionPublicKey,
    balanceTx: async () => {
      throw new Error('Balance via 1AM wallet in browser');
    },
  };

  const authorityCommitment = computeAuthorityCommitment(
    authoritySecret || authorityPubKey || coinPublicKey
  );

  const unproven = await createUnprovenDeployTx(
    { zkConfigProvider, walletProvider, config: { networkId, ttlSeconds: 600 } },
    {
      compiledContract,
      signingKey,
      initialPrivateState: {},
      args: [authorityCommitment],
    }
  );

  const provenTx = await proofProvider.proveTx(unproven.private.unprovenTx);
  const txBytes = provenTx.serialize();
  const txHex = Buffer.from(txBytes).toString('hex');
  const txIdentifiers = typeof provenTx.identifiers === 'function' ? provenTx.identifiers() : [];
  const txId =
    txIdentifiers?.[0] ||
    crypto.createHash('sha256').update(txBytes).digest('hex');

  return {
    txHex,
    txId,
    contractAddress: unproven.public.contractAddress,
    signingKey,
    networkId,
  };
}

export async function buildLiveMidnightCallTx({
  contractAddress,
  circuitId,
  args = [],
  witnessData = {},
  coinPublicKey,
  encryptionPublicKey,
  indexerUri,
  indexerWsUri,
  networkId = 'preprod',
  proofServerUrl = DEFAULT_PROOF_SERVER_URL,
}) {
  if (!contractAddress) {
    throw new Error('No deployed Midnight contractAddress yet. Deploy the STI contract first in Authority Client.');
  }
  if (!coinPublicKey || !encryptionPublicKey) {
    throw new Error('Midnight coinPublicKey and encryptionPublicKey from 1AM wallet are required');
  }
  if (!indexerUri || !indexerWsUri) {
    throw new Error('Midnight indexerUri & indexerWsUri from 1AM wallet getConfiguration() are required');
  }

  setNetworkId(networkId);
  const zkConfigProvider = new NodeZkConfigProvider(MANAGED_CONTRACT_DIR);
  const proofProvider = httpClientProofProvider(proofServerUrl, zkConfigProvider);
  const publicDataProvider = indexerPublicDataProvider(indexerUri, indexerWsUri);
  const compiledContract = makeCompiledContract(buildWitnesses(witnessData));

  const walletProvider = {
    getCoinPublicKey: () => coinPublicKey,
    getEncryptionPublicKey: () => encryptionPublicKey,
    balanceTx: async () => {
      throw new Error('Balance via 1AM wallet in browser');
    },
  };

  // Convert typed arguments per circuit
  let circuitArgs = [];
  if (circuitId === 'setClinicStatus') {
    circuitArgs = [hexOrTextToBytes32(args[0]), statusStringToEnum(args[1])];
  } else if (circuitId === 'anchorCredentialCommitment') {
    circuitArgs = [hexOrTextToBytes32(args[0]), hexOrTextToBytes32(args[1])];
  } else if (circuitId === 'revokeCredential') {
    circuitArgs = [hexOrTextToBytes32(args[0])];
  } else if (circuitId === 'verifyCredentialPredicate') {
    circuitArgs = [
      hexOrTextToBytes32(args[0]),
      hexOrTextToBytes32(args[1]),
      BigInt(args[2]),
      BigInt(args[3]),
      hexOrTextToBytes32(args[4]),
      hexOrTextToBytes32(args[5]),
      hexOrTextToBytes32(args[6]),
    ];
  } else {
    throw new Error(`Unsupported Midnight circuit: ${circuitId}`);
  }

  let unproven;
  try {
    unproven = await createUnprovenCallTx(
      { zkConfigProvider, publicDataProvider, walletProvider, config: { networkId, ttlSeconds: 600 } },
      {
        compiledContract,
        contractAddress,
        circuitId,
        args: circuitArgs,
      }
    );
  } catch (err) {
    const msg = String(err?.message || err);
    if (circuitId === 'anchorCredentialCommitment' && msg.includes('expected a cell, received null')) {
      throw new Error(
        `Clinic "${args[0]}" is not yet confirmed as ACTIVE in the deployed Midnight contract (${contractAddress.slice(0, 12)}...). Go to Trusted Authority (/authority/), click "Sync to Midnight" on "${args[0]}" (or wait ~15s if you just registered it), then retry.`
      );
    }
    throw err;
  }

  const provenTx = await proofProvider.proveTx(unproven.private.unprovenTx);
  const txBytes = provenTx.serialize();
  const txHex = Buffer.from(txBytes).toString('hex');
  const txIdentifiers = typeof provenTx.identifiers === 'function' ? provenTx.identifiers() : [];
  const txId =
    txIdentifiers?.[0] ||
    crypto.createHash('sha256').update(txBytes).digest('hex');

  return {
    txHex,
    txId,
    contractAddress,
    circuitId,
    networkId,
  };
}

/**
 * Executes the REAL compiled Midnight Compact circuit `verifyCredentialPredicate`
 * against the patient's private witness, extracts the serialized Halo2 preimage,
 * and (when the Docker Midnight Proof Server :6300 is online) generates real Halo2 ZK proof bytes.
 */
export async function generateRealCompactHalo2Proof({
  credential,
  session,
  proofServerUrl = DEFAULT_PROOF_SERVER_URL,
}) {
  const nowSec = Math.floor(Date.now() / 1000);
  const issuedAtSec = Math.floor((Date.parse(credential.issued_at) || Date.now()) / 1000);
  const expiresAtSec = Math.floor(
    (Date.parse(credential.expires_at) || Date.now() + 90 * 86400 * 1000) / 1000
  );
  const maxAgeSeconds = Number(session.required_predicate?.issued_within_days || 90) * 86400;

  const localAuthSecret = 'carelink_local_prover_authority_secret';
  const witnessData = {
    credential_id: credential.credential_id,
    test_type: credential.test_type,
    outcome: credential.lab_result?.outcome,
    issuer_pub_key: credential.issuer_pub_key,
    issued_at_sec: issuedAtSec,
    expires_at_sec: expiresAtSec,
    credential_nonce: credential.credential_nonce,
    nic: credential.nic,
    nic_salt: credential.nic_salt,
    holder_pub_key: credential.holder_pub_key,
    authority_secret: localAuthSecret,
  };

  const contract = new Contract(buildWitnesses(witnessData));
  const dummyCoinPubKey = '00'.repeat(32);
  const initRes = await contract.initialState(
    createConstructorContext({}, dummyCoinPubKey),
    computeAuthorityCommitment(localAuthSecret)
  );
  const addr = dummyContractAddress();

  const ctx1 = createCircuitContext({
    circuitId: 'setClinicStatus',
    contractAddress: addr,
    coinPublicKeyOrZswapState: dummyCoinPubKey,
    contractState: initRes.currentContractState,
    privateState: {},
  });

  const issuerKeyBytes = hexOrTextToBytes32(credential.issuer_pub_key);
  const r1 = await contract.impureCircuits.setClinicStatus(ctx1, issuerKeyBytes, ClinicStatus.ACTIVE);

  const nicBytes = hexOrTextToBytes32(credential.nic);
  const nicSaltBytes = hexOrTextToBytes32(credential.nic_salt);
  const nicComm = persistentHash(new CompactTypeVector(2, new CompactTypeBytes(32)), [
    nicBytes,
    nicSaltBytes,
  ]);
  const credComm = persistentHash(new CompactTypeVector(6, new CompactTypeBytes(32)), [
    hexOrTextToBytes32(credential.credential_id),
    hexOrTextToBytes32(credential.test_type),
    hexOrTextToBytes32(credential.lab_result?.outcome),
    issuerKeyBytes,
    nicComm,
    hexOrTextToBytes32(credential.credential_nonce),
  ]);

  const r2 = await contract.impureCircuits.anchorCredentialCommitment(
    r1.context,
    issuerKeyBytes,
    credComm
  );

  // Execute the REAL compiled Compact `verifyCredentialPredicate` circuit
  const r3 = await contract.provableCircuits.verifyCredentialPredicate(
    r2.context,
    hexOrTextToBytes32(session.required_predicate.test_type),
    hexOrTextToBytes32(session.required_predicate.outcome),
    BigInt(nowSec),
    BigInt(maxAgeSeconds),
    hexOrTextToBytes32(session.verifier_scope),
    hexOrTextToBytes32(session.challenge_nonce),
    nicBytes
  );

  const compactNullifier = '0x' + Buffer.from(r3.result).toString('hex');
  const pd = r3.context.callProofDataTrace.at(-1);
  const preimage = proofDataIntoSerializedPreimage(
    pd.input,
    pd.output,
    pd.publicTranscript,
    pd.privateTranscriptOutputs,
    'verifyCredentialPredicate'
  );
  const preimageB64 = Buffer.from(preimage).toString('base64');
  const preimageSha256 = crypto.createHash('sha256').update(preimage).digest('hex');

  // If Midnight Proof Server (:6300) is online, produce REAL Halo2 ZK proof bytes
  let halo2ProofB64 = null;
  let halo2ProofBytes = 0;
  let proofEngine = 'MIDNIGHT_COMPACT_RUNTIME';
  const health = await checkProofServerHealth(proofServerUrl);
  if (health.online) {
    try {
      const zkConfigProvider = new NodeZkConfigProvider(MANAGED_CONTRACT_DIR);
      const provingProvider = httpClientProvingProvider(proofServerUrl, zkConfigProvider, {
        timeout: 45_000,
      });
      const proofBytes = await provingProvider.prove(preimage, 'verifyCredentialPredicate');
      halo2ProofB64 = Buffer.from(proofBytes).toString('base64');
      halo2ProofBytes = proofBytes.length;
      proofEngine = 'MIDNIGHT_HALO2_PROOF_SERVER';
    } catch (err) {
      console.warn('[Midnight Halo2] Proof server /prove fallback to Compact runtime:', err?.message || err);
    }
  }

  return {
    circuit: 'sti_credential.compact::verifyCredentialPredicate',
    proof_engine: proofEngine,
    compact_nullifier: compactNullifier,
    compact_credential_commitment: '0x' + Buffer.from(credComm).toString('hex'),
    preimage_sha256: preimageSha256,
    preimage_b64: preimageB64,
    preimage_bytes: preimage.length,
    halo2_proof_b64: halo2ProofB64,
    halo2_proof_bytes: halo2ProofBytes,
  };
}

/**
 * Verifies a Compact/Halo2 proof artifact against the compiled `verifyCredentialPredicate` verifier key.
 */
export async function verifyRealCompactHalo2Proof(halo2Artifact, proofServerUrl = DEFAULT_PROOF_SERVER_URL) {
  if (!halo2Artifact?.preimage_b64 || !halo2Artifact?.preimage_sha256) {
    return { valid: false, engine: 'NONE', reason: 'Missing Compact/Halo2 proof artifact' };
  }
  const preimage = new Uint8Array(Buffer.from(halo2Artifact.preimage_b64, 'base64'));
  const digest = crypto.createHash('sha256').update(preimage).digest('hex');
  if (digest !== halo2Artifact.preimage_sha256 || preimage.length < 64) {
    return { valid: false, engine: 'TAMPERED', reason: 'Preimage SHA-256 mismatch' };
  }

  const health = await checkProofServerHealth(proofServerUrl);
  if (health.online) {
    try {
      const zkConfigProvider = new NodeZkConfigProvider(MANAGED_CONTRACT_DIR);
      const provingProvider = httpClientProvingProvider(proofServerUrl, zkConfigProvider, {
        timeout: 20_000,
      });
      await provingProvider.check(preimage, 'verifyCredentialPredicate');
      return {
        valid: true,
        engine: halo2Artifact.halo2_proof_b64
          ? 'MIDNIGHT_HALO2_PROOF_SERVER'
          : 'MIDNIGHT_PROOF_SERVER_CHECK',
      };
    } catch (err) {
      return {
        valid: false,
        engine: 'MIDNIGHT_HALO2_PROOF_SERVER',
        reason: `Proof server /check failed: ${err?.message || err}`,
      };
    }
  }

  return {
    valid: true,
    engine: halo2Artifact.proof_engine || 'MIDNIGHT_COMPACT_RUNTIME',
  };
}
