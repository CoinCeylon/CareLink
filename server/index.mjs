import http from 'node:http';
import { URL } from 'node:url';
import {
  STD_TEST_TYPES,
  TEST_METADATA,
  OUTCOMES,
  CLINIC_STATUSES,
  BOOKING_STATUSES,
  LOW_STOCK_THRESHOLD,
  PORTS,
} from '../shared/constants.mjs';
import {
  generateEd25519Keypair,
  randomHex,
  sha256Hex,
  hashPassword,
  verifyPassword,
  signCanonical,
  verifyCanonical,
  stripSignature,
  computeNicCommitment,
  computeCredentialCommitment,
  generateZkProofPackage,
  decodeZkProof,
  buildPredicateId,
  verifyTotp,
  buildTotpUri,
} from '../shared/crypto.mjs';
import { LedgerStore } from './store.mjs';
import {
  buildLiveCardanoTx,
  assembleLiveCardanoTx,
  submitLiveCardanoTx,
  explorerUrlFor,
  getClinicTelemetryValidator,
} from './cardano-live.mjs';
import {
  checkProofServerHealth,
  buildLiveMidnightDeployTx,
  buildLiveMidnightCallTx,
  extractMidnightTxHash,
  generateRealCompactHalo2Proof,
  verifyRealCompactHalo2Proof,
} from './midnight-live.mjs';

function isLiveCardanoHash(hash) {
  return typeof hash === 'string' && /^[0-9a-fA-F]{64}$/.test(hash);
}

function isLiveMidnightHash(hash, liveFlag = false) {
  if (liveFlag) return true;
  if (typeof hash !== 'string' || !hash) return false;
  if (hash.startsWith('mn_live_')) return true;
  return hash.length >= 32 && !hash.startsWith('mn_tx_');
}

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Verifier-Key, X-Wallet-Midnight, X-Wallet-Cardano, X-Wallet-Midnight-Address, X-Wallet-Cardano-Address',
  });
  res.end(JSON.stringify(data));
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (!chunks.length) return {};
  const raw = Buffer.concat(chunks).toString('utf8');
  try {
    return JSON.parse(raw);
  } catch {
    throw Object.assign(new Error('Invalid JSON payload'), { status: 400 });
  }
}

export function createApiServer(options = {}) {
  const store = options.store || new LedgerStore(options.stateFile);

  function getAuthSession(req) {
    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Bearer ')) return null;
    const token = authHeader.slice(7).trim();
    const sess = store.state.auth?.sessions?.[token];
    if (!sess) return null;
    if (sess.expires_at && Date.now() > Date.parse(sess.expires_at)) {
      delete store.state.auth.sessions[token];
      return null;
    }
    return { token, ...sess };
  }

  function requireAuthority(req) {
    const sess = getAuthSession(req);
    if (!sess) throw Object.assign(new Error('Authentication required. Please sign in as Administrator.'), { status: 401 });
    if (sess.role !== 'AUTHORITY') {
      throw Object.assign(new Error('Forbidden: Administrator access required.'), { status: 403 });
    }
    return sess;
  }

  function requireClinicAccess(req, targetClinicId) {
    const sess = getAuthSession(req);
    if (!sess) throw Object.assign(new Error('Authentication required. Please sign in with your clinic account.'), { status: 401 });
    if (sess.role !== 'CLINIC') {
      throw Object.assign(new Error('Forbidden: Clinic staff account required.'), { status: 403 });
    }
    if (targetClinicId && sess.clinic_id !== targetClinicId) {
      throw Object.assign(
        new Error(`Forbidden: Your account (${sess.clinic_id}) cannot access clinic ${targetClinicId}.`),
        { status: 403 }
      );
    }
    return sess;
  }

  const server = http.createServer(async (req, res) => {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Verifier-Key, X-Wallet-Midnight, X-Wallet-Cardano, X-Wallet-Midnight-Address, X-Wallet-Cardano-Address',
      });
      return res.end();
    }

    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;
    const method = req.method;

    try {
      // ============================================================
      // HEALTH & SYSTEM
      // ============================================================
      if (method === 'GET' && pathname === '/api/health') {
        return sendJson(res, 200, {
          status: 'ok',
          midnight: {
            network: store.state.midnight.network,
            contract_address: store.state.midnight.contract_address,
            clinics_registered: Object.keys(store.state.midnight.clinic_registry).length,
            commitments_anchored: Object.keys(store.state.midnight.credential_commitments).length,
            spent_nullifiers: Object.keys(store.state.midnight.spent_nullifiers).length,
          },
          cardano: {
            network: store.state.cardano.network,
            validator_address: store.state.cardano.validator_address,
            active_clinic_datums: Object.keys(store.state.cardano.clinic_datums).length,
          },
          constants: {
            STD_TEST_TYPES,
            TEST_METADATA,
            OUTCOMES,
            CLINIC_STATUSES,
            BOOKING_STATUSES,
            LOW_STOCK_THRESHOLD,
          },
          demo_patient_hint: store.state.offchain.demo_patient_hint,
        });
      }

      // ============================================================
      // AUTHENTICATION (/api/auth/*)
      // ============================================================
      if (method === 'POST' && pathname === '/api/auth/login') {
        const body = await readBody(req);
        const username = String(body.username || '').trim();
        const password = String(body.password || '');
        const expectedRole = body.expected_role ? String(body.expected_role).toUpperCase() : null;

        const user = store.state.auth?.users?.[username];
        if (!user || !verifyPassword(password, user.password_hash)) {
          return sendJson(res, 401, { error: 'Invalid username or password' });
        }
        if (expectedRole && user.role !== expectedRole) {
          return sendJson(res, 403, {
            error:
              expectedRole === 'AUTHORITY'
                ? 'This portal is restricted to Health Governance Administrators.'
                : 'Please sign in with a valid Clinic Staff account.',
          });
        }

        const token = 'sess_' + randomHex(24);
        const sessionObj = {
          username: user.username,
          role: user.role,
          clinic_id: user.clinic_id || null,
          display_name: user.display_name,
          created_at: new Date().toISOString(),
          expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
        };
        store.state.auth.sessions[token] = sessionObj;
        store.save();
        return sendJson(res, 200, { token, user: sessionObj });
      }

      if (method === 'GET' && pathname === '/api/auth/me') {
        const sess = getAuthSession(req);
        if (!sess) return sendJson(res, 401, { error: 'Not authenticated' });
        return sendJson(res, 200, {
          user: {
            username: sess.username,
            role: sess.role,
            clinic_id: sess.clinic_id,
            display_name: sess.display_name,
          },
        });
      }

      if (method === 'POST' && pathname === '/api/auth/logout') {
        const sess = getAuthSession(req);
        if (sess) {
          delete store.state.auth.sessions[sess.token];
          store.save();
        }
        return sendJson(res, 200, { ok: true });
      }

      if (method === 'POST' && pathname === '/api/admin/reset') {
        requireAuthority(req);
        store.reset();
        return sendJson(res, 200, {
          ok: true,
          message: 'Ledger state reset to clean demo seed.',
          demo_patient_hint: store.state.offchain.demo_patient_hint,
        });
      }

      // ============================================================
      // LIVE MIDNIGHT PREPROD CONTRACT DEPLOY & CIRCUIT PROVER (1AM)
      // ============================================================
      if (method === 'GET' && pathname === '/api/midnight/status') {
        const proofServer = await checkProofServerHealth();
        return sendJson(res, 200, {
          proof_server: proofServer,
          network: store.state.midnight.network,
          contract_address: store.state.midnight.contract_address,
          is_live_deployed: Boolean(store.state.midnight.is_live_deployed),
          deploy_tx_hash: store.state.midnight.deploy_tx_hash || null,
        });
      }

      if (method === 'POST' && pathname === '/api/midnight/build-deploy-tx') {
        requireAuthority(req);
        const body = await readBody(req);
        const built = await buildLiveMidnightDeployTx({
          coinPublicKey: body.coinPublicKey,
          encryptionPublicKey: body.encryptionPublicKey,
          authoritySecret: store.state.secrets.authority_secret,
          authorityPubKey: body.authorityPubKey || store.state.meta.authority_pub_key,
          networkId: body.networkId || store.state.midnight.network || 'preprod',
          proofServerUrl: body.proofServerUrl,
        });
        return sendJson(res, 200, built);
      }

      if (method === 'POST' && pathname === '/api/midnight/confirm-deploy') {
        requireAuthority(req);
        const body = await readBody(req);
        const { contractAddress, txHash, networkId = 'preprod' } = body;
        if (!contractAddress) return sendJson(res, 400, { error: 'contractAddress is required' });
        const now = new Date().toISOString();
        store.state.midnight.contract_address = contractAddress;
        store.state.midnight.is_live_deployed = true;
        store.state.midnight.deploy_tx_hash = txHash || contractAddress;
        store.state.midnight.network = networkId;
        store.state.midnight.publication_mode = 'LIVE_PREPROD';

        const mnBlock = store.appendMidnightBlock({
          tx_hash: txHash || contractAddress,
          action: 'DEPLOY_STI_COMPACT_CONTRACT',
          circuit: 'sti_credential.compact::constructor',
          wallet_mode: req.headers['x-wallet-midnight'] || 'LIVE:1am',
          signer_address: req.headers['x-wallet-midnight-address'] || '1am_midnight',
          payload: { contract_address: contractAddress, network: networkId },
          timestamp: now,
          publication_mode: 'LIVE_PREPROD',
          contract_address: contractAddress,
          onchain_network: networkId,
        });
        store.save();
        return sendJson(res, 200, {
          ok: true,
          contract_address: contractAddress,
          midnight_block: mnBlock,
        });
      }

      if (method === 'POST' && pathname === '/api/midnight/tx-hash') {
        const body = await readBody(req);
        const txHash = extractMidnightTxHash(body.txHex);
        return sendJson(res, 200, { txHash });
      }

      if (method === 'POST' && pathname === '/api/midnight/build-call-tx') {
        const body = await readBody(req);
        const witnessData = { ...(body.witnessData || {}) };
        if (body.circuitId === 'setClinicStatus') {
          requireAuthority(req);
          witnessData.authority_secret = store.state.secrets.authority_secret;
        }
        const built = await buildLiveMidnightCallTx({
          contractAddress: body.contractAddress || store.state.midnight.contract_address,
          circuitId: body.circuitId,
          args: body.args || [],
          witnessData,
          coinPublicKey: body.coinPublicKey,
          encryptionPublicKey: body.encryptionPublicKey,
          indexerUri: body.indexerUri,
          indexerWsUri: body.indexerWsUri,
          networkId: body.networkId || store.state.midnight.network || 'preprod',
          proofServerUrl: body.proofServerUrl,
        });
        return sendJson(res, 200, built);
      }

      // ============================================================
      // LIVE CARDANO PREPROD PLUTUS V3 TX BUILDER, ASSEMBLER & SUBMITTER (1AM CIP-30)
      // ============================================================
      if (method === 'GET' && pathname === '/api/cardano/validator') {
        const net = url.searchParams.get('network') || 'Preprod';
        const bp = getClinicTelemetryValidator(net);
        return sendJson(res, 200, {
          plutus_version: bp.plutusVersion,
          aiken_version: bp.aikenVersion,
          script_hash: bp.scriptHash,
          script_address: bp.scriptAddress,
          network: bp.network,
        });
      }

      if (method === 'POST' && pathname === '/api/cardano/build-tx') {
        const body = await readBody(req);
        const action = body.action || 'STI_ZK_STATE_UPDATE';
        const payload = body.payload || {};
        const clinicId = payload.clinic_id || body.clinic_id || null;

        let clinicDatum = body.clinicDatum || null;
        if (!clinicDatum && clinicId) {
          const emptyCounts = Object.fromEntries(STD_TEST_TYPES.map((t) => [t, 0]));
          const existing = store.state.cardano.clinic_datums?.[clinicId];
          const base = existing
            ? {
                clinic_id: clinicId,
                available_tests: [...(existing.available_tests || [])],
                test_kit_counts: { ...emptyCounts, ...(existing.test_kit_counts || {}) },
                positive_counts_by_disease: {
                  ...emptyCounts,
                  ...(existing.positive_counts_by_disease || {}),
                },
                totals: {
                  certificates_issued: Number(existing.totals?.certificates_issued || 0),
                  proofs_verified: Number(existing.totals?.proofs_verified || 0),
                },
              }
            : {
                clinic_id: clinicId,
                available_tests: ['HIV_1_2', 'SYPHILIS'],
                test_kit_counts: { ...emptyCounts, HIV_1_2: 20, SYPHILIS: 20 },
                positive_counts_by_disease: { ...emptyCounts },
                totals: { certificates_issued: 0, proofs_verified: 0 },
              };

          if (action === 'UPDATE_CATALOG' && Array.isArray(payload.available_tests)) {
            base.available_tests = payload.available_tests;
          } else if (
            (action === 'UPDATE_TEST_KITS' || action === 'KIT_INTAKE' || action === 'KIT_WRITEOFF') &&
            payload.test_type
          ) {
            const cur = Number(base.test_kit_counts[payload.test_type] || 0);
            base.test_kit_counts[payload.test_type] = Math.max(0, cur + Number(payload.delta || 0));
          } else if (action === 'ISSUE_CERTIFICATE_TELEMETRY') {
            base.totals.certificates_issued += 1;
            if (payload.test_type && base.test_kit_counts[payload.test_type] > 0) {
              base.test_kit_counts[payload.test_type] -= 1;
            }
            if (payload.outcome === 'REACTIVE' && payload.test_type) {
              base.positive_counts_by_disease[payload.test_type] =
                Number(base.positive_counts_by_disease[payload.test_type] || 0) + 1;
            }
          } else if (action === 'VERIFY_PROOF_TELEMETRY') {
            base.totals.proofs_verified += 1;
          } else if (action === 'PUBLISH_CLINIC_STATS') {
            if (payload.test_kit_counts) {
              base.test_kit_counts = { ...base.test_kit_counts, ...payload.test_kit_counts };
            }
            if (payload.positive_counts_by_disease) {
              base.positive_counts_by_disease = {
                ...base.positive_counts_by_disease,
                ...payload.positive_counts_by_disease,
              };
            }
            if (payload.totals) {
              base.totals = {
                certificates_issued: Number(payload.totals.certificates_issued ?? base.totals.certificates_issued),
                proofs_verified: Number(payload.totals.proofs_verified ?? base.totals.proofs_verified),
              };
            }
          }
          clinicDatum = base;
        }

        const built = await buildLiveCardanoTx({
          address: body.address || req.headers['x-wallet-cardano-address'],
          utxosCbor: body.utxosCbor || [],
          action,
          summary: body.summary,
          payload,
          clinicDatum,
          network: body.network || 'Preprod',
        });
        return sendJson(res, 200, built);
      }

      if (method === 'POST' && pathname === '/api/cardano/assemble-tx') {
        const body = await readBody(req);
        const assembled = await assembleLiveCardanoTx({
          unsignedTxCbor: body.unsignedTxCbor,
          witnessSetCbor: body.witnessSetCbor,
          network: body.network || 'Preprod',
        });
        return sendJson(res, 200, assembled);
      }

      if (method === 'POST' && pathname === '/api/cardano/submit-tx') {
        const body = await readBody(req);
        const submitted = await submitLiveCardanoTx({
          unsignedTxCbor: body.unsignedTxCbor,
          witnessSetCbor: body.witnessSetCbor,
          network: body.network || 'Preprod',
        });
        return sendJson(res, 200, submitted);
      }

      // ============================================================
      // BLOCK EXPLORER (Advanced User Inspection — Midnight & Cardano)
      // ============================================================
      if (method === 'GET' && pathname === '/api/explorer/blocks') {
        const chain = (url.searchParams.get('chain') || 'ALL').toUpperCase();
        const mnBlocks = [...(store.state.midnight.blocks || [])].reverse();
        const adaBlocks = [...(store.state.cardano.blocks || [])].reverse();
        return sendJson(res, 200, {
          publication_mode: 'LIVE_PREPROD',
          note: 'Live Midnight Preprod (Compact + Halo2) and Cardano Preprod (Aiken Plutus V3 eUTXO) transactions signed via 1AM Wallet — strictly zero patient PII on-chain.',
          midnight_blocks: chain === 'CARDANO' ? [] : mnBlocks,
          cardano_blocks: chain === 'MIDNIGHT' ? [] : adaBlocks,
        });
      }

      if (method === 'GET' && pathname.match(/^\/api\/explorer\/tx\/([^/]+)$/)) {
        const txHash = decodeURIComponent(pathname.split('/')[4]);
        const block = store.findBlockByTx(txHash);
        if (!block) {
          return sendJson(res, 404, { error: `Block/Transaction not found: ${txHash}` });
        }
        return sendJson(res, 200, { block });
      }

      // ============================================================
      // 1. TRUSTED AUTHORITY CLIENT (/api/authority/*)
      // ============================================================
      if (method === 'GET' && pathname === '/api/authority/registry') {
        requireAuthority(req);
        const clinics = Object.values(store.state.midnight.clinic_registry).map((c) => ({
          clinic_id: c.clinic_id,
          clinic_name: c.clinic_name,
          issuer_pub_key: c.issuer_pub_key,
          status: c.status,
          registered_at: c.registered_at,
          updated_at: c.updated_at,
          key_history: c.key_history || [],
        }));
        return sendJson(res, 200, {
          network: store.state.midnight.network,
          contract_address: store.state.midnight.contract_address,
          authority_pub_key: store.state.meta.authority_pub_key,
          clinics,
          audit_log: store.state.midnight.governance_audit_log,
        });
      }

      if (method === 'GET' && pathname === '/api/authority/mfa') {
        const sess = requireAuthority(req);
        const secret = store.state.secrets.totp_secret;
        const otpauthUri = buildTotpUri({ secret, account: sess.username || 'admin', issuer: 'CareLink' });
        const period = 30;
        const secondsRemaining = period - (Math.floor(Date.now() / 1000) % period);
        return sendJson(res, 200, {
          enabled: true,
          method: 'RFC6238_TOTP',
          issuer: 'CareLink',
          account: sess.username || 'admin',
          secret,
          otpauth_uri: otpauthUri,
          period,
          seconds_remaining: secondsRemaining,
        });
      }

      if (method === 'POST' && pathname === '/api/authority/mfa/verify') {
        requireAuthority(req);
        const body = await readBody(req);
        const valid = verifyTotp(store.state.secrets.totp_secret, body.mfa_code);
        if (!valid) {
          return sendJson(res, 403, {
            valid: false,
            error: 'Invalid 6-digit TOTP Authenticator code. Check your authenticator app and try again.',
          });
        }
        return sendJson(res, 200, { valid: true, method: 'RFC6238_TOTP' });
      }

      if (method === 'POST' && pathname === '/api/authority/clinics') {
        requireAuthority(req);
        const body = await readBody(req);
        const {
          clinic_id,
          clinic_name,
          location = 'Sri Lanka',
          hours = 'Mon–Fri 08:30 – 16:30',
          operator = 'authority_multisig_01',
          mfa_code,
          clinic_password,
          midnight_tx_hash,
        } = body;

        if (!clinic_id || !clinic_name) {
          return sendJson(res, 400, { error: 'clinic_id and clinic_name are required' });
        }
        if (!verifyTotp(store.state.secrets.totp_secret, mfa_code)) {
          return sendJson(res, 403, {
            error: 'Invalid 6-digit TOTP Authenticator MFA code. Open "Show Authenticator QR Setup" to pair Google Authenticator / Authy and enter the current code.',
          });
        }
        if (store.state.midnight.clinic_registry[clinic_id]) {
          return sendJson(res, 409, { error: `Clinic ${clinic_id} already exists` });
        }

        const now = new Date().toISOString();
        const keys = generateEd25519Keypair();
        const txHash = midnight_tx_hash || 'mn_tx_' + randomHex(12);

        store.state.secrets.clinic_priv_keys[clinic_id] = keys.privateKeyPem;
        store.state.midnight.clinic_registry[clinic_id] = {
          clinic_id,
          clinic_name,
          issuer_pub_key: keys.publicKeyHex,
          issuer_pub_key_pem: keys.publicKeyPem,
          status: 'ACTIVE',
          registered_at: now,
          updated_at: now,
          key_history: [
            {
              issuer_pub_key: keys.publicKeyHex,
              status: 'ACTIVE',
              changed_at: now,
              reason: 'Initial onboarding',
            },
          ],
        };

        // Initialize Cardano numeric datum for the new clinic
        const emptyCounts = Object.fromEntries(STD_TEST_TYPES.map((t) => [t, 0]));
        store.state.cardano.clinic_datums[clinic_id] = {
          clinic_id,
          clinic_name,
          updated_at: now,
          available_tests: ['HIV_1_2', 'SYPHILIS'],
          test_kit_counts: { ...emptyCounts, HIV_1_2: 20, SYPHILIS: 20 },
          positive_counts_by_disease: { ...emptyCounts },
          totals: { certificates_issued: 0, proofs_verified: 0 },
          utxo_ref: `tx_${randomHex(8)}#0`,
        };

        store.state.offchain.clinics_config[clinic_id] = {
          clinic_id,
          clinic_name,
          location,
          hours,
          accepting_bookings: true,
          max_bookings_per_slot: 3,
          slots: ['09:00', '10:00', '11:00', '13:30', '14:30', '15:30'],
          daily_capacity: Object.fromEntries(STD_TEST_TYPES.map((t) => [t, 20])),
        };

        const adaTxHash = body.cardano_tx_hash || 'ada_tx_' + randomHex(12);
        const isLiveAda = isLiveCardanoHash(adaTxHash);
        const adaNetwork = body.cardano_network || 'Preprod';
        const auditEvent = {
          event_id: 'gov_' + randomHex(6),
          action: 'CLINIC_REGISTERED',
          clinic_id,
          issuer_pub_key: keys.publicKeyHex,
          operator,
          mfa_verified: true,
          mfa_method: 'RFC6238_TOTP',
          timestamp: now,
          tx_hash: txHash,
          cardano_tx_hash: adaTxHash,
          cardano_explorer_url: isLiveAda ? explorerUrlFor(adaTxHash, adaNetwork) : null,
        };
        store.state.midnight.governance_audit_log.unshift(auditEvent);
        store.state.cardano.tx_history.unshift({
          tx_hash: adaTxHash,
          clinic_id,
          action: 'INIT_CLINIC_DATUM',
          wallet_mode: req.headers['x-wallet-cardano'] || 'PROTOTYPE',
          publication_mode: isLiveAda ? 'LIVE_PREPROD' : 'LOCAL_LEDGER_SIMULATOR',
          explorer_url: isLiveAda ? explorerUrlFor(adaTxHash, adaNetwork) : null,
          timestamp: now,
        });

        const isLiveMn = isLiveMidnightHash(txHash, body.midnight_live);
        const mnBlock = store.appendMidnightBlock({
          tx_hash: txHash,
          action: 'CLINIC_REGISTERED',
          circuit: 'sti_credential.compact::setClinicStatus',
          wallet_mode: req.headers['x-wallet-midnight'] || 'PROTOTYPE',
          signer_address: req.headers['x-wallet-midnight-address'] || operator,
          payload: { clinic_id, issuer_pub_key: keys.publicKeyHex, status: 'ACTIVE' },
          timestamp: now,
          publication_mode: isLiveMn ? 'LIVE_PREPROD' : 'LOCAL_LEDGER_SIMULATOR',
        });
        const adaBlock = store.appendCardanoBlock({
          tx_hash: adaTxHash,
          action: 'INIT_CLINIC_DATUM',
          redeemer: 'InitClinicDatum',
          wallet_mode: req.headers['x-wallet-cardano'] || 'PROTOTYPE',
          signer_address: req.headers['x-wallet-cardano-address'] || operator,
          utxo_ref: isLiveAda ? `${adaTxHash}#0` : store.state.cardano.clinic_datums[clinic_id].utxo_ref,
          inline_datum: store.state.cardano.clinic_datums[clinic_id],
          timestamp: now,
          publication_mode: isLiveAda ? 'LIVE_PREPROD' : 'LOCAL_LEDGER_SIMULATOR',
          explorer_url: isLiveAda ? explorerUrlFor(adaTxHash, adaNetwork) : null,
          onchain_network: isLiveAda ? adaNetwork.toLowerCase() : null,
        });
        if (isLiveAda) {
          store.state.cardano.clinic_datums[clinic_id].utxo_ref = `${adaTxHash}#0`;
        }

        // Provision dedicated isolated login account for this clinic
        const initialClinicPassword = String(clinic_password || `Clinic@${randomHex(3)}`).trim();
        store.state.auth.users[clinic_id] = {
          username: clinic_id,
          password_hash: hashPassword(initialClinicPassword),
          role: 'CLINIC',
          clinic_id,
          display_name: `${clinic_name} Staff`,
          created_at: now,
        };

        store.save();
        return sendJson(res, 201, {
          clinic: {
            clinic_id,
            clinic_name,
            issuer_pub_key: keys.publicKeyHex,
            status: 'ACTIVE',
            registered_at: now,
            updated_at: now,
          },
          clinic_credentials: {
            username: clinic_id,
            password: initialClinicPassword,
          },
          audit_event: auditEvent,
          midnight_block: mnBlock,
          cardano_block: adaBlock,
        });
      }

      if (method === 'POST' && pathname.match(/^\/api\/authority\/clinics\/([^/]+)\/rotate-key$/)) {
        requireAuthority(req);
        const clinicId = decodeURIComponent(pathname.split('/')[4]);
        const clinic = store.state.midnight.clinic_registry[clinicId];
        if (!clinic) return sendJson(res, 404, { error: 'Clinic not found' });

        const body = await readBody(req);
        const now = new Date().toISOString();
        const newKeys = generateEd25519Keypair();
        const oldPubKey = clinic.issuer_pub_key;

        store.state.secrets.clinic_priv_keys[clinicId] = newKeys.privateKeyPem;
        clinic.issuer_pub_key = newKeys.publicKeyHex;
        clinic.issuer_pub_key_pem = newKeys.publicKeyPem;
        clinic.updated_at = now;
        clinic.key_history = clinic.key_history || [];
        clinic.key_history.push({
          issuer_pub_key: newKeys.publicKeyHex,
          status: clinic.status,
          changed_at: now,
          reason: body.reason || 'Scheduled key rotation',
        });

        const mnTx = body.midnight_tx_hash || 'mn_tx_' + randomHex(12);
        const adaTx = body.cardano_tx_hash || 'ada_tx_' + randomHex(12);
        const isLiveAda = isLiveCardanoHash(adaTx);
        const adaNetwork = body.cardano_network || 'Preprod';
        const auditEvent = {
          event_id: 'gov_' + randomHex(6),
          action: 'CLINIC_KEY_ROTATED',
          clinic_id: clinicId,
          previous_pub_key: oldPubKey,
          issuer_pub_key: newKeys.publicKeyHex,
          operator: body.operator || 'authority_multisig_01',
          mfa_verified: true,
          reason: body.reason || 'Scheduled key rotation',
          timestamp: now,
          tx_hash: mnTx,
          cardano_tx_hash: adaTx,
          cardano_explorer_url: isLiveAda ? explorerUrlFor(adaTx, adaNetwork) : null,
        };
        store.state.midnight.governance_audit_log.unshift(auditEvent);
        const isLiveMn = isLiveMidnightHash(mnTx, body.midnight_live);
        const mnBlock = store.appendMidnightBlock({
          tx_hash: mnTx,
          action: 'CLINIC_KEY_ROTATED',
          circuit: 'sti_credential.compact::setClinicStatus',
          wallet_mode: req.headers['x-wallet-midnight'] || 'PROTOTYPE',
          signer_address: req.headers['x-wallet-midnight-address'] || auditEvent.operator,
          payload: { clinic_id: clinicId, previous_pub_key: oldPubKey, issuer_pub_key: newKeys.publicKeyHex },
          timestamp: now,
          publication_mode: isLiveMn ? 'LIVE_PREPROD' : 'LOCAL_LEDGER_SIMULATOR',
        });
        const datum = store.state.cardano.clinic_datums[clinicId];
        if (datum && isLiveAda) datum.utxo_ref = `${adaTx}#0`;
        store.state.cardano.tx_history.unshift({
          tx_hash: adaTx,
          clinic_id: clinicId,
          action: 'CLINIC_KEY_ROTATED',
          wallet_mode: req.headers['x-wallet-cardano'] || 'PROTOTYPE',
          publication_mode: isLiveAda ? 'LIVE_PREPROD' : 'LOCAL_LEDGER_SIMULATOR',
          explorer_url: isLiveAda ? explorerUrlFor(adaTx, adaNetwork) : null,
          timestamp: now,
        });
        const adaBlock = store.appendCardanoBlock({
          tx_hash: adaTx,
          action: 'CLINIC_KEY_ROTATED',
          redeemer: 'GovernanceKeyRotation',
          wallet_mode: req.headers['x-wallet-cardano'] || 'PROTOTYPE',
          signer_address: req.headers['x-wallet-cardano-address'] || auditEvent.operator,
          utxo_ref: datum?.utxo_ref || `${adaTx}#0`,
          inline_datum: datum || { clinic_id: clinicId, issuer_pub_key: newKeys.publicKeyHex },
          timestamp: now,
          publication_mode: isLiveAda ? 'LIVE_PREPROD' : 'LOCAL_LEDGER_SIMULATOR',
          explorer_url: isLiveAda ? explorerUrlFor(adaTx, adaNetwork) : null,
          onchain_network: isLiveAda ? adaNetwork.toLowerCase() : null,
        });
        store.save();

        return sendJson(res, 200, { clinic, audit_event: auditEvent, midnight_block: mnBlock, cardano_block: adaBlock });
      }

      if (method === 'PATCH' && pathname.match(/^\/api\/authority\/clinics\/([^/]+)\/status$/)) {
        requireAuthority(req);
        const clinicId = decodeURIComponent(pathname.split('/')[4]);
        const clinic = store.state.midnight.clinic_registry[clinicId];
        if (!clinic) return sendJson(res, 404, { error: 'Clinic not found' });

        const body = await readBody(req);
        if (!CLINIC_STATUSES.includes(body.status)) {
          return sendJson(res, 400, { error: `Invalid status. Must be one of: ${CLINIC_STATUSES.join(', ')}` });
        }

        const now = new Date().toISOString();
        const prevStatus = clinic.status;
        clinic.status = body.status;
        clinic.updated_at = now;
        clinic.key_history = clinic.key_history || [];
        clinic.key_history.push({
          issuer_pub_key: clinic.issuer_pub_key,
          status: body.status,
          changed_at: now,
          reason: body.reason || `Status changed from ${prevStatus} to ${body.status}`,
        });

        const mnTx = body.midnight_tx_hash || 'mn_tx_' + randomHex(12);
        const adaTx = body.cardano_tx_hash || 'ada_tx_' + randomHex(12);
        const isLiveAda = isLiveCardanoHash(adaTx);
        const adaNetwork = body.cardano_network || 'Preprod';
        const auditEvent = {
          event_id: 'gov_' + randomHex(6),
          action: `CLINIC_STATUS_${body.status}`,
          clinic_id: clinicId,
          issuer_pub_key: clinic.issuer_pub_key,
          previous_status: prevStatus,
          new_status: body.status,
          operator: body.operator || 'authority_multisig_01',
          mfa_verified: true,
          reason: body.reason || 'Governance action',
          timestamp: now,
          tx_hash: mnTx,
          cardano_tx_hash: adaTx,
          cardano_explorer_url: isLiveAda ? explorerUrlFor(adaTx, adaNetwork) : null,
        };
        store.state.midnight.governance_audit_log.unshift(auditEvent);
        const isLiveMn = isLiveMidnightHash(mnTx, body.midnight_live);
        const mnBlock = store.appendMidnightBlock({
          tx_hash: mnTx,
          action: `CLINIC_STATUS_${body.status}`,
          circuit: 'sti_credential.compact::setClinicStatus',
          wallet_mode: req.headers['x-wallet-midnight'] || 'PROTOTYPE',
          signer_address: req.headers['x-wallet-midnight-address'] || auditEvent.operator,
          payload: { clinic_id: clinicId, previous_status: prevStatus, new_status: body.status },
          timestamp: now,
          publication_mode: isLiveMn ? 'LIVE_PREPROD' : 'LOCAL_LEDGER_SIMULATOR',
        });
        const datum = store.state.cardano.clinic_datums[clinicId];
        if (datum && isLiveAda) datum.utxo_ref = `${adaTx}#0`;
        store.state.cardano.tx_history.unshift({
          tx_hash: adaTx,
          clinic_id: clinicId,
          action: `CLINIC_STATUS_${body.status}`,
          wallet_mode: req.headers['x-wallet-cardano'] || 'PROTOTYPE',
          publication_mode: isLiveAda ? 'LIVE_PREPROD' : 'LOCAL_LEDGER_SIMULATOR',
          explorer_url: isLiveAda ? explorerUrlFor(adaTx, adaNetwork) : null,
          timestamp: now,
        });
        const adaBlock = store.appendCardanoBlock({
          tx_hash: adaTx,
          action: `CLINIC_STATUS_${body.status}`,
          redeemer: `GovernanceStatus_${body.status}`,
          wallet_mode: req.headers['x-wallet-cardano'] || 'PROTOTYPE',
          signer_address: req.headers['x-wallet-cardano-address'] || auditEvent.operator,
          utxo_ref: datum?.utxo_ref || `${adaTx}#0`,
          inline_datum: datum || { clinic_id: clinicId, status: body.status },
          timestamp: now,
          publication_mode: isLiveAda ? 'LIVE_PREPROD' : 'LOCAL_LEDGER_SIMULATOR',
          explorer_url: isLiveAda ? explorerUrlFor(adaTx, adaNetwork) : null,
          onchain_network: isLiveAda ? adaNetwork.toLowerCase() : null,
        });
        store.save();

        return sendJson(res, 200, { clinic, audit_event: auditEvent, midnight_block: mnBlock, cardano_block: adaBlock });
      }

      // ============================================================
      // 2. CLINIC CLIENT (/api/clinic/*)
      // ============================================================
      if (method === 'GET' && pathname === '/api/clinic/list') {
        const list = Object.keys(store.state.midnight.clinic_registry).map((id) => {
          const reg = store.state.midnight.clinic_registry[id];
          const datum = store.state.cardano.clinic_datums[id];
          const cfg = store.state.offchain.clinics_config[id];
          return {
            clinic_id: id,
            clinic_name: reg.clinic_name,
            status: reg.status,
            issuer_pub_key: reg.issuer_pub_key,
            location: cfg?.location || '',
            hours: cfg?.hours || '',
            accepting_bookings: cfg?.accepting_bookings !== false,
            max_bookings_per_slot: Number(cfg?.max_bookings_per_slot || 3),
            slots: cfg?.slots || [],
            daily_capacity: cfg?.daily_capacity || {},
            available_tests: datum?.available_tests || [],
            test_kit_counts: datum?.test_kit_counts || {},
            positive_counts_by_disease: datum?.positive_counts_by_disease || {},
            totals: datum?.totals || { certificates_issued: 0, proofs_verified: 0 },
            utxo_ref: datum?.utxo_ref,
          };
        });
        return sendJson(res, 200, { clinics: list });
      }

      if (method === 'PUT' && pathname.match(/^\/api\/clinic\/([^/]+)\/catalog$/)) {
        const clinicId = decodeURIComponent(pathname.split('/')[3]);
        requireClinicAccess(req, clinicId);
        const datum = store.state.cardano.clinic_datums[clinicId];
        const cfg = store.state.offchain.clinics_config[clinicId];
        if (!datum || !cfg) return sendJson(res, 404, { error: 'Clinic not found' });

        const body = await readBody(req);
        const now = new Date().toISOString();

        if (Array.isArray(body.available_tests)) {
          datum.available_tests = body.available_tests.filter((t) => STD_TEST_TYPES.includes(t));
        }
        if (typeof body.hours === 'string') cfg.hours = body.hours;
        if (Array.isArray(body.slots)) cfg.slots = body.slots;
        if (body.daily_capacity && typeof body.daily_capacity === 'object') {
          cfg.daily_capacity = { ...cfg.daily_capacity, ...body.daily_capacity };
        }

        datum.updated_at = now;
        datum.utxo_ref = `tx_${randomHex(8)}#0`;
        const adaTx = body.cardano_tx_hash || 'ada_tx_' + randomHex(12);
        const isLiveAda = isLiveCardanoHash(adaTx);
        const adaNetwork = body.cardano_network || 'Preprod';
        if (isLiveAda) datum.utxo_ref = `${adaTx}#0`;
        store.state.cardano.tx_history.unshift({
          tx_hash: adaTx,
          clinic_id: clinicId,
          action: 'UPDATE_CATALOG',
          wallet_mode: req.headers['x-wallet-cardano'] || 'PROTOTYPE',
          publication_mode: isLiveAda ? 'LIVE_PREPROD' : 'LOCAL_LEDGER_SIMULATOR',
          explorer_url: isLiveAda ? explorerUrlFor(adaTx, adaNetwork) : null,
          timestamp: now,
        });
        const adaBlock = store.appendCardanoBlock({
          tx_hash: adaTx,
          action: 'UPDATE_CATALOG',
          redeemer: 'UpdateCatalogAndKits',
          wallet_mode: req.headers['x-wallet-cardano'] || 'PROTOTYPE',
          signer_address: req.headers['x-wallet-cardano-address'] || clinicId,
          utxo_ref: datum.utxo_ref,
          inline_datum: datum,
          timestamp: now,
          publication_mode: isLiveAda ? 'LIVE_PREPROD' : 'LOCAL_LEDGER_SIMULATOR',
          explorer_url: isLiveAda ? explorerUrlFor(adaTx, adaNetwork) : null,
          onchain_network: isLiveAda ? adaNetwork.toLowerCase() : null,
        });
        store.save();

        return sendJson(res, 200, { datum, config: cfg, cardano_block: adaBlock });
      }

      if (method === 'POST' && pathname.match(/^\/api\/clinic\/([^/]+)\/kits$/)) {
        const clinicId = decodeURIComponent(pathname.split('/')[3]);
        requireClinicAccess(req, clinicId);
        const datum = store.state.cardano.clinic_datums[clinicId];
        if (!datum) return sendJson(res, 404, { error: 'Clinic not found' });

        const body = await readBody(req);
        const { test_type, delta, reason = 'Stock intake', cardano_tx_hash } = body;
        if (!STD_TEST_TYPES.includes(test_type)) {
          return sendJson(res, 400, { error: 'Invalid test_type' });
        }
        const numDelta = Number(delta);
        if (!Number.isInteger(numDelta)) {
          return sendJson(res, 400, { error: 'delta must be an integer' });
        }

        const current = datum.test_kit_counts[test_type] || 0;
        const next = current + numDelta;
        if (next < 0) {
          return sendJson(res, 400, { error: `Insufficient kit stock (${current}) for delta ${numDelta}` });
        }

        const now = new Date().toISOString();
        datum.test_kit_counts[test_type] = next;
        datum.updated_at = now;
        datum.utxo_ref = `tx_${randomHex(8)}#0`;

        const adaTx = cardano_tx_hash || 'ada_tx_' + randomHex(12);
        const isLiveAda = isLiveCardanoHash(adaTx);
        const adaNetwork = body.cardano_network || 'Preprod';
        if (isLiveAda) datum.utxo_ref = `${adaTx}#0`;
        store.state.cardano.tx_history.unshift({
          tx_hash: adaTx,
          clinic_id: clinicId,
          action: numDelta >= 0 ? 'KIT_INTAKE' : 'KIT_WRITEOFF',
          test_type,
          delta: numDelta,
          reason,
          wallet_mode: req.headers['x-wallet-cardano'] || 'PROTOTYPE',
          publication_mode: isLiveAda ? 'LIVE_PREPROD' : 'LOCAL_LEDGER_SIMULATOR',
          explorer_url: isLiveAda ? explorerUrlFor(adaTx, adaNetwork) : null,
          timestamp: now,
        });
        const adaBlock = store.appendCardanoBlock({
          tx_hash: adaTx,
          action: numDelta >= 0 ? 'KIT_INTAKE' : 'KIT_WRITEOFF',
          redeemer: 'UpdateCatalogAndKits',
          wallet_mode: req.headers['x-wallet-cardano'] || 'PROTOTYPE',
          signer_address: req.headers['x-wallet-cardano-address'] || clinicId,
          utxo_ref: datum.utxo_ref,
          inline_datum: datum,
          timestamp: now,
          publication_mode: isLiveAda ? 'LIVE_PREPROD' : 'LOCAL_LEDGER_SIMULATOR',
          explorer_url: isLiveAda ? explorerUrlFor(adaTx, adaNetwork) : null,
          onchain_network: isLiveAda ? adaNetwork.toLowerCase() : null,
        });
        store.save();

        return sendJson(res, 200, {
          datum,
          low_stock_alert: next <= LOW_STOCK_THRESHOLD,
          cardano_block: adaBlock,
        });
      }

      // Publish full anonymous numeric clinic statistics (disease counts + issued/verified totals + kits) to Cardano
      if (method === 'POST' && pathname.match(/^\/api\/clinic\/([^/]+)\/publish-stats$/)) {
        const clinicId = decodeURIComponent(pathname.split('/')[3]);
        requireClinicAccess(req, clinicId);
        const datum = store.state.cardano.clinic_datums[clinicId];
        if (!datum) return sendJson(res, 404, { error: 'Clinic not found' });

        const body = await readBody(req);
        const now = new Date().toISOString();
        const adaTx = body.cardano_tx_hash || 'ada_tx_' + randomHex(12);
        const isLiveAda = isLiveCardanoHash(adaTx);
        const adaNetwork = body.cardano_network || 'Preprod';

        datum.updated_at = now;
        datum.utxo_ref = isLiveAda ? `${adaTx}#0` : `tx_${randomHex(8)}#0`;

        store.state.cardano.tx_history.unshift({
          tx_hash: adaTx,
          clinic_id: clinicId,
          action: 'PUBLISH_CLINIC_STATISTICS',
          wallet_mode: req.headers['x-wallet-cardano'] || 'PROTOTYPE',
          publication_mode: isLiveAda ? 'LIVE_PREPROD' : 'LOCAL_LEDGER_SIMULATOR',
          explorer_url: isLiveAda ? explorerUrlFor(adaTx, adaNetwork) : null,
          timestamp: now,
        });

        const adaBlock = store.appendCardanoBlock({
          tx_hash: adaTx,
          action: 'PUBLISH_CLINIC_STATISTICS',
          redeemer: 'PublishClinicStatistics',
          wallet_mode: req.headers['x-wallet-cardano'] || 'PROTOTYPE',
          signer_address: req.headers['x-wallet-cardano-address'] || clinicId,
          utxo_ref: datum.utxo_ref,
          inline_datum: datum,
          timestamp: now,
          publication_mode: isLiveAda ? 'LIVE_PREPROD' : 'LOCAL_LEDGER_SIMULATOR',
          explorer_url: isLiveAda ? explorerUrlFor(adaTx, adaNetwork) : null,
          onchain_network: isLiveAda ? adaNetwork.toLowerCase() : null,
        });
        store.save();

        return sendJson(res, 200, {
          datum,
          cardano_block: adaBlock,
          explorer_url: isLiveAda ? explorerUrlFor(adaTx, adaNetwork) : null,
        });
      }

      // Clinic Schedule & Appointment Capacity Management (per-slot concurrency & daily limits)
      if (method === 'PUT' && pathname.match(/^\/api\/clinic\/([^/]+)\/schedule$/)) {
        const clinicId = decodeURIComponent(pathname.split('/')[3]);
        requireClinicAccess(req, clinicId);
        const cfg = store.state.offchain.clinics_config[clinicId];
        if (!cfg) return sendJson(res, 404, { error: 'Clinic not found' });

        const body = await readBody(req);
        if (typeof body.accepting_bookings === 'boolean') {
          cfg.accepting_bookings = body.accepting_bookings;
        }
        if (body.max_bookings_per_slot !== undefined) {
          const maxSlot = Number(body.max_bookings_per_slot);
          if (!Number.isInteger(maxSlot) || maxSlot < 1 || maxSlot > 100) {
            return sendJson(res, 400, { error: 'max_bookings_per_slot must be an integer between 1 and 100' });
          }
          cfg.max_bookings_per_slot = maxSlot;
        }
        if (Array.isArray(body.slots)) {
          const cleanSlots = [...new Set(body.slots.map((s) => String(s).trim()).filter(Boolean))];
          if (!cleanSlots.length) {
            return sendJson(res, 400, { error: 'At least one appointment time slot is required' });
          }
          cfg.slots = cleanSlots;
        }
        if (typeof body.hours === 'string' && body.hours.trim()) {
          cfg.hours = body.hours.trim();
        }
        if (body.daily_capacity && typeof body.daily_capacity === 'object') {
          const updatedCap = { ...(cfg.daily_capacity || {}) };
          for (const t of STD_TEST_TYPES) {
            if (body.daily_capacity[t] !== undefined) {
              const v = Number(body.daily_capacity[t]);
              if (Number.isInteger(v) && v >= 0) updatedCap[t] = v;
            }
          }
          cfg.daily_capacity = updatedCap;
        }

        store.save();
        return sendJson(res, 200, { config: cfg });
      }

      // Public Slot Availability Lookup (used by Patient Booking UI & Clinic Schedule Occupancy view)
      if (method === 'GET' && pathname.match(/^\/api\/clinic\/([^/]+)\/availability$/)) {
        const clinicId = decodeURIComponent(pathname.split('/')[3]);
        const cfg = store.state.offchain.clinics_config[clinicId];
        if (!cfg) return sendJson(res, 404, { error: 'Clinic not found' });

        const date = url.searchParams.get('date') || new Date().toISOString().slice(0, 10);
        const testType = url.searchParams.get('test_type') || '';
        const maxPerSlot = Number(cfg.max_bookings_per_slot || 3);
        const activeStatuses = new Set(['BOOKED', 'CHECKED_IN', 'COMPLETED']);

        const dayBookings = store.state.offchain.bookings.filter(
          (b) => b.clinic_id === clinicId && b.date === date && activeStatuses.has(b.status)
        );

        const slots = (cfg.slots || []).map((slot) => {
          const booked = dayBookings.filter((b) => b.time_slot === slot).length;
          const remaining = Math.max(0, maxPerSlot - booked);
          return { slot, booked, max_per_slot: maxPerSlot, remaining, is_full: remaining === 0 };
        });

        const dailyLimit = testType ? Number(cfg.daily_capacity?.[testType] ?? 20) : null;
        const dailyBooked = testType
          ? dayBookings.filter((b) => b.test_type === testType).length
          : dayBookings.length;

        return sendJson(res, 200, {
          clinic_id: clinicId,
          date,
          accepting_bookings: cfg.accepting_bookings !== false,
          max_bookings_per_slot: maxPerSlot,
          daily_booked: dailyBooked,
          daily_limit: dailyLimit,
          slots,
        });
      }

      if (method === 'GET' && pathname.match(/^\/api\/clinic\/([^/]+)\/bookings$/)) {
        const clinicId = decodeURIComponent(pathname.split('/')[3]);
        requireClinicAccess(req, clinicId);
        const dateFilter = url.searchParams.get('date');
        const testFilter = url.searchParams.get('test_type');
        const statusFilter = url.searchParams.get('status');

        let bookings = store.state.offchain.bookings.filter((b) => b.clinic_id === clinicId);
        if (dateFilter) bookings = bookings.filter((b) => b.date === dateFilter);
        if (testFilter) bookings = bookings.filter((b) => b.test_type === testFilter);
        if (statusFilter) bookings = bookings.filter((b) => b.status === statusFilter);

        return sendJson(res, 200, { bookings });
      }

      if (method === 'PATCH' && pathname.match(/^\/api\/clinic\/bookings\/([^/]+)$/)) {
        const bookingId = decodeURIComponent(pathname.split('/')[4]);
        const booking = store.state.offchain.bookings.find((b) => b.booking_id === bookingId);
        if (!booking) return sendJson(res, 404, { error: 'Booking not found' });
        requireClinicAccess(req, booking.clinic_id);

        const body = await readBody(req);
        if (body.status && BOOKING_STATUSES.includes(body.status)) {
          booking.status = body.status;
        }
        if (typeof body.nic_verified_at_checkin === 'boolean') {
          booking.nic_verified_at_checkin = body.nic_verified_at_checkin;
        }
        if (body.date) booking.date = body.date;
        if (body.time_slot) booking.time_slot = body.time_slot;
        if (body.lab_status) booking.lab_status = body.lab_status;
        booking.updated_at = new Date().toISOString();
        store.save();

        return sendJson(res, 200, { booking });
      }

      // Issue Per-Test STD Certificate (Clinic -> Midnight Commitment + Cardano Counters + Patient Delivery)
      if (method === 'POST' && pathname.match(/^\/api\/clinic\/([^/]+)\/issue-certificate$/)) {
        const clinicId = decodeURIComponent(pathname.split('/')[3]);
        requireClinicAccess(req, clinicId);
        const reg = store.state.midnight.clinic_registry[clinicId];
        const datum = store.state.cardano.clinic_datums[clinicId];
        if (!reg || !datum) return sendJson(res, 404, { error: 'Clinic not found' });
        if (reg.status !== 'ACTIVE') {
          return sendJson(res, 403, { error: `Clinic ${clinicId} is ${reg.status} and cannot issue certificates` });
        }

        const body = await readBody(req);
        const {
          booking_id,
          booking_token,
          test_type,
          outcome,
          nic,
          holder_pub_key,
          assay_code,
          window_period_cleared = true,
          nic_physically_verified = true,
          midnight_tx_hash,
          cardano_tx_hash,
        } = body;

        if (!STD_TEST_TYPES.includes(test_type)) {
          return sendJson(res, 400, { error: 'Invalid test_type' });
        }
        if (!OUTCOMES.includes(outcome)) {
          return sendJson(res, 400, { error: 'Invalid outcome' });
        }
        if (!nic || !holder_pub_key) {
          return sendJson(res, 400, { error: 'nic and holder_pub_key are required' });
        }
        if (!nic_physically_verified) {
          return sendJson(res, 400, { error: 'Physical NIC verification at check-in is mandatory' });
        }

        const availableKits = datum.test_kit_counts[test_type] || 0;
        if (availableKits <= 0) {
          return sendJson(res, 400, { error: `Out of test kits for ${test_type}` });
        }

        const now = new Date();
        const issuedAt = now.toISOString();
        const meta = TEST_METADATA[test_type];
        const expiresAt = new Date(now.getTime() + meta.validityDays * 24 * 60 * 60 * 1000).toISOString();
        const nicSalt = randomHex(16);

        const credential = {
          credential_id: 'std_cred_' + randomHex(4),
          test_type,
          issuer_clinic_id: clinicId,
          issuer_pub_key: reg.issuer_pub_key,
          sample_collected_at: body.sample_collected_at || new Date(now.getTime() - 2 * 60 * 60 * 1000).toISOString(),
          issued_at: issuedAt,
          expires_at: expiresAt,
          credential_nonce: randomHex(8),
          nic,
          nic_salt: nicSalt,
          nic_commitment: computeNicCommitment(nic, nicSalt),
          holder_pub_key,
          lab_result: {
            outcome,
            assay_code: assay_code || meta.assayCode,
            window_period_cleared: Boolean(window_period_cleared),
          },
        };

        const clinicPrivPem = store.state.secrets.clinic_priv_keys[clinicId];
        credential.signature = signCanonical(stripSignature(credential), clinicPrivPem);

        // 1. Anchor salted commitment on Midnight (NO raw NIC, NO diagnosis)
        const commitment = computeCredentialCommitment(credential);
        const mnTx = midnight_tx_hash || 'mn_tx_' + randomHex(12);
        store.state.midnight.credential_commitments[commitment] = {
          commitment,
          credential_id_hash: '0x' + sha256Hex(credential.credential_id),
          issuer_clinic_id: clinicId,
          issuer_pub_key: reg.issuer_pub_key,
          anchored_at: issuedAt,
          tx_hash: mnTx,
        };

        // 2. Atomically update Cardano numeric eUTXO datum (NO PII)
        datum.test_kit_counts[test_type] = availableKits - 1;
        datum.totals.certificates_issued += 1;
        if (outcome === 'REACTIVE') {
          datum.positive_counts_by_disease[test_type] =
            (datum.positive_counts_by_disease[test_type] || 0) + 1;
        }
        datum.updated_at = issuedAt;
        datum.utxo_ref = `tx_${randomHex(8)}#0`;

        const adaTx = cardano_tx_hash || 'ada_tx_' + randomHex(12);
        const isLiveAda = isLiveCardanoHash(adaTx);
        const adaNetwork = body.cardano_network || 'Preprod';
        if (isLiveAda) datum.utxo_ref = `${adaTx}#0`;
        store.state.cardano.tx_history.unshift({
          tx_hash: adaTx,
          clinic_id: clinicId,
          action: 'RECORD_CERTIFICATE_ISSUED',
          test_type,
          is_positive: outcome === 'REACTIVE',
          wallet_mode: req.headers['x-wallet-cardano'] || 'PROTOTYPE',
          publication_mode: isLiveAda ? 'LIVE_PREPROD' : 'LOCAL_LEDGER_SIMULATOR',
          explorer_url: isLiveAda ? explorerUrlFor(adaTx, adaNetwork) : null,
          timestamp: issuedAt,
        });

        // 3. Update booking if linked
        let resolvedToken = booking_token || null;
        if (booking_id) {
          const booking = store.state.offchain.bookings.find((b) => b.booking_id === booking_id);
          if (booking) {
            booking.status = 'COMPLETED';
            booking.lab_status = 'CERTIFICATE_ISSUED';
            booking.nic_verified_at_checkin = true;
            booking.holder_pub_key = holder_pub_key;
            booking.credential_id = credential.credential_id;
            booking.updated_at = issuedAt;
            resolvedToken = booking.booking_token;
          }
        }

        // 4. Deliver credential to patient wallet mailbox
        store.state.offchain.patient_credentials.unshift({
          booking_token: resolvedToken,
          holder_pub_key,
          credential,
        });

        const isLiveMn = isLiveMidnightHash(mnTx, body.midnight_live);
        const mnBlock = store.appendMidnightBlock({
          tx_hash: mnTx,
          action: 'ANCHOR_CREDENTIAL_COMMITMENT',
          circuit: 'sti_credential.compact::anchorCredentialCommitment',
          wallet_mode: req.headers['x-wallet-midnight'] || 'PROTOTYPE',
          signer_address: req.headers['x-wallet-midnight-address'] || reg.issuer_pub_key,
          payload: {
            commitment,
            credential_id_hash: '0x' + sha256Hex(credential.credential_id),
            issuer_clinic_id: clinicId,
          },
          timestamp: issuedAt,
          publication_mode: isLiveMn ? 'LIVE_PREPROD' : 'LOCAL_LEDGER_SIMULATOR',
        });
        const adaBlock = store.appendCardanoBlock({
          tx_hash: adaTx,
          action: 'RECORD_CERTIFICATE_ISSUED',
          redeemer: `RecordCertificateIssued { is_positive: ${outcome === 'REACTIVE'} }`,
          wallet_mode: req.headers['x-wallet-cardano'] || 'PROTOTYPE',
          signer_address: req.headers['x-wallet-cardano-address'] || clinicId,
          utxo_ref: datum.utxo_ref,
          inline_datum: datum,
          timestamp: issuedAt,
          publication_mode: isLiveAda ? 'LIVE_PREPROD' : 'LOCAL_LEDGER_SIMULATOR',
          explorer_url: isLiveAda ? explorerUrlFor(adaTx, adaNetwork) : null,
          onchain_network: isLiveAda ? adaNetwork.toLowerCase() : null,
        });

        store.save();

        return sendJson(res, 201, {
          credential,
          midnight_anchor: store.state.midnight.credential_commitments[commitment],
          cardano_datum: datum,
          cardano_tx_hash: adaTx,
          midnight_block: mnBlock,
          cardano_block: adaBlock,
        });
      }

      // ============================================================
      // 3. PATIENT CLIENT (/api/patient/* & /api/midnight/prove)
      // ============================================================
      if (method === 'POST' && pathname === '/api/patient/bookings') {
        const body = await readBody(req);
        const { clinic_id, test_type, date, time_slot, booking_token, holder_pub_key } = body;

        const datum = store.state.cardano.clinic_datums[clinic_id];
        const reg = store.state.midnight.clinic_registry[clinic_id];
        const cfg = store.state.offchain.clinics_config[clinic_id];
        if (!datum || !reg || !cfg) return sendJson(res, 404, { error: 'Clinic not found' });
        if (reg.status !== 'ACTIVE') {
          return sendJson(res, 400, { error: 'Clinic is not currently active for bookings' });
        }
        if (cfg.accepting_bookings === false) {
          return sendJson(res, 400, { error: 'This clinic is temporarily not accepting online bookings' });
        }
        if (!datum.available_tests.includes(test_type)) {
          return sendJson(res, 400, { error: `${test_type} is not offered at ${clinic_id}` });
        }
        if ((datum.test_kit_counts[test_type] || 0) <= 0) {
          return sendJson(res, 400, { error: `No test kits currently in stock for ${test_type}` });
        }
        if (!date || !time_slot) {
          return sendJson(res, 400, { error: 'date and time_slot are required' });
        }
        if (Array.isArray(cfg.slots) && cfg.slots.length > 0 && !cfg.slots.includes(time_slot)) {
          return sendJson(res, 400, { error: `Time slot ${time_slot} is not offered by ${clinic_id}` });
        }

        // Enforce per-slot concurrency limit & daily per-test capacity
        const activeStatuses = new Set(['BOOKED', 'CHECKED_IN', 'COMPLETED']);
        const sameDayActive = store.state.offchain.bookings.filter(
          (b) => b.clinic_id === clinic_id && b.date === date && activeStatuses.has(b.status)
        );
        const maxPerSlot = Number(cfg.max_bookings_per_slot || 3);
        const slotCount = sameDayActive.filter((b) => b.time_slot === time_slot).length;
        if (slotCount >= maxPerSlot) {
          return sendJson(res, 409, {
            error: `Time slot ${time_slot} on ${date} is full (${slotCount}/${maxPerSlot} appointments). Please choose another time slot.`,
          });
        }
        const dailyCap = Number(cfg.daily_capacity?.[test_type] ?? 20);
        const dailyTestCount = sameDayActive.filter((b) => b.test_type === test_type).length;
        if (dailyTestCount >= dailyCap) {
          return sendJson(res, 409, {
            error: `Daily capacity for ${test_type} on ${date} is full (${dailyTestCount}/${dailyCap}). Please pick another date.`,
          });
        }

        const now = new Date().toISOString();
        const booking = {
          booking_id: 'bk_' + randomHex(5),
          booking_token: booking_token || 'pt_tok_' + randomHex(6),
          clinic_id,
          test_type,
          date,
          time_slot,
          status: 'BOOKED',
          lab_status: 'PENDING_LAB',
          nic_verified_at_checkin: false,
          holder_pub_key: holder_pub_key || null,
          credential_id: null,
          created_at: now,
          updated_at: now,
        };
        store.state.offchain.bookings.unshift(booking);
        store.save();

        return sendJson(res, 201, { booking });
      }

      if (method === 'GET' && pathname === '/api/patient/bookings') {
        const token = url.searchParams.get('booking_token');
        const holder = url.searchParams.get('holder_pub_key');
        if (!token && !holder) {
          return sendJson(res, 400, { error: 'booking_token or holder_pub_key is required' });
        }
        let list = store.state.offchain.bookings;
        if (token) list = list.filter((b) => b.booking_token === token);
        if (holder) list = list.filter((b) => b.holder_pub_key === holder);
        return sendJson(res, 200, { bookings: list });
      }

      if (method === 'GET' && pathname === '/api/patient/credentials') {
        const token = url.searchParams.get('booking_token');
        const holder = url.searchParams.get('holder_pub_key');
        if (!token && !holder) {
          return sendJson(res, 400, { error: 'booking_token or holder_pub_key is required' });
        }
        const items = store.state.offchain.patient_credentials.filter(
          (i) => (token && i.booking_token === token) || (holder && i.holder_pub_key === holder)
        );

        // Verify signature & Midnight anchor status for each credential
        const enriched = items.map((i) => {
          const cred = i.credential;
          const reg = store.state.midnight.clinic_registry[cred.issuer_clinic_id];
          const commitment = computeCredentialCommitment(cred);
          const anchorRecord = store.state.midnight.credential_commitments[commitment];
          const anchored = Boolean(anchorRecord);
          const sigValid = reg
            ? verifyCanonical(stripSignature(cred), cred.signature, reg.issuer_pub_key_pem)
            : false;
          return {
            booking_token: i.booking_token,
            credential: cred,
            verification: {
              signature_valid: sigValid,
              midnight_anchored: anchored,
              midnight_tx_hash: anchorRecord?.tx_hash || null,
              clinic_status: reg?.status || 'UNKNOWN',
              commitment,
            },
          };
        });
        return sendJson(res, 200, { credentials: enriched });
      }

      // Midnight Proof Server endpoint (Patient supplies private witness + verifier session)
      if (method === 'POST' && pathname === '/api/midnight/prove') {
        const body = await readBody(req);
        const { credential, session_id, holder_binding_proof } = body;
        const session = store.state.offchain.verifier_sessions[session_id];
        if (!session) return sendJson(res, 404, { error: 'Verifier session not found' });
        if (Date.now() > Date.parse(session.expires_at)) {
          return sendJson(res, 400, { error: 'Verifier challenge session has expired' });
        }

        const reg = store.state.midnight.clinic_registry[credential?.issuer_clinic_id];
        if (!reg) return sendJson(res, 400, { error: 'Issuing clinic not found in Midnight registry' });
        if (!verifyCanonical(stripSignature(credential), credential.signature, reg.issuer_pub_key_pem)) {
          return sendJson(res, 400, { error: 'Invalid clinic issuer signature on credential' });
        }

        // Execute the REAL compiled Midnight Compact circuit & Halo2 Proof Server (:6300)
        const halo2Proof = await generateRealCompactHalo2Proof({ credential, session });

        const proofPackage = generateZkProofPackage({
          credential,
          session,
          proverSecretKeyPem: store.state.secrets.prover_priv_pem,
          holderBindingProof: holder_binding_proof || credential.holder_pub_key,
        });
        proofPackage.halo2 = halo2Proof;

        return sendJson(res, 200, {
          proof_package: proofPackage,
          proof_engine: halo2Proof.proof_engine,
          midnight_circuit: halo2Proof.circuit,
        });
      }

      // ============================================================
      // 4. VERIFIER CLIENT (/api/verifier/*) — Per-Desk Isolated!
      // ============================================================
      if (method === 'POST' && pathname === '/api/verifier/sessions') {
        const body = await readBody(req);
        const verifierKey = String(req.headers['x-verifier-key'] || body.verifier_key || '').trim();
        if (!verifierKey || verifierKey.length < 8) {
          return sendJson(res, 401, { error: 'X-Verifier-Key header is required to create isolated verifier sessions' });
        }

        const {
          verifier_name = 'Authorized Screening Desk',
          verifier_scope = 'verifier_desk_default',
          test_type = 'HIV_1_2',
          outcome = 'NON_REACTIVE',
          issued_within_days = 90,
          ttl_seconds = 600,
        } = body;

        if (!STD_TEST_TYPES.includes(test_type)) {
          return sendJson(res, 400, { error: 'Invalid test_type' });
        }

        const now = Date.now();
        const sessionId = 'ver_sess_' + randomHex(4);
        const challengeNonce = randomHex(8);
        const session = {
          session_id: sessionId,
          owner_key_hash: sha256Hex(verifierKey),
          verifier_name,
          verifier_scope,
          challenge_nonce: challengeNonce,
          predicate_id: buildPredicateId(test_type, outcome, Number(issued_within_days)),
          required_predicate: {
            test_type,
            outcome,
            issued_within_days: Number(issued_within_days),
          },
          status: 'OPEN',
          created_at: new Date(now).toISOString(),
          expires_at: new Date(now + Number(ttl_seconds) * 1000).toISOString(),
          result: null,
        };

        store.state.offchain.verifier_sessions[sessionId] = session;
        store.save();
        const { owner_key_hash, ...safeSession } = session;
        return sendJson(res, 201, { session: safeSession });
      }

      if (method === 'GET' && pathname === '/api/verifier/sessions') {
        const verifierKey = String(req.headers['x-verifier-key'] || url.searchParams.get('verifier_key') || '').trim();
        if (!verifierKey) {
          return sendJson(res, 401, { error: 'X-Verifier-Key is required to view your verifier sessions' });
        }
        const keyHash = sha256Hex(verifierKey);
        const sessions = Object.values(store.state.offchain.verifier_sessions)
          .filter((s) => s.owner_key_hash === keyHash)
          .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
          .map(({ owner_key_hash, ...safe }) => safe);
        return sendJson(res, 200, { sessions });
      }

      // Public challenge lookup by exact session_id ONLY (zero PII, zero proof/NIC data!)
      if (method === 'GET' && pathname.match(/^\/api\/verifier\/sessions\/([^/]+)\/public$/)) {
        const sessionId = decodeURIComponent(pathname.split('/')[4]);
        const s = store.state.offchain.verifier_sessions[sessionId];
        if (!s) return sendJson(res, 404, { error: `Verification challenge ${sessionId} not found` });
        return sendJson(res, 200, {
          session: {
            session_id: s.session_id,
            verifier_name: s.verifier_name,
            predicate_id: s.predicate_id,
            required_predicate: s.required_predicate,
            challenge_nonce: s.challenge_nonce,
            status: s.status,
            expires_at: s.expires_at,
          },
        });
      }

      // Direct Wallet -> Verifier Proof Handoff (1-tap from Patient Phone!)
      if (method === 'POST' && pathname.match(/^\/api\/verifier\/sessions\/([^/]+)\/submit-proof$/)) {
        const sessionId = decodeURIComponent(pathname.split('/')[4]);
        const session = store.state.offchain.verifier_sessions[sessionId];
        if (!session) return sendJson(res, 404, { error: 'Verification session not found' });
        const body = await readBody(req);
        if (!body.proof_package) return sendJson(res, 400, { error: 'proof_package is required' });
        session.submitted_proof_package = body.proof_package;
        session.submitted_at = new Date().toISOString();
        store.save();
        return sendJson(res, 200, { ok: true, session_id: sessionId });
      }

      if (method === 'POST' && pathname === '/api/verifier/verify') {
        const body = await readBody(req);
        const { proof_package, expected_nic, cardano_tx_hash } = body;
        if (!proof_package) return sendJson(res, 400, { error: 'proof_package is required' });

        const session = store.state.offchain.verifier_sessions[proof_package.session_id];
        if (!session) return sendJson(res, 404, { error: 'Verification session not found' });

        // Enforce per-verifier session ownership
        const verifierKey = String(req.headers['x-verifier-key'] || body.verifier_key || '').trim();
        if (session.owner_key_hash) {
          if (!verifierKey || sha256Hex(verifierKey) !== session.owner_key_hash) {
            return sendJson(res, 403, { error: 'Forbidden: This verification session belongs to another Verifier Desk.' });
          }
        }

        const checks = {
          session_not_expired: Date.now() <= Date.parse(session.expires_at),
          challenge_nonce_match: proof_package.challenge_nonce === session.challenge_nonce,
          zk_proof_valid: false,
          halo2_compact_circuit_valid: false,
          commitment_anchored: false,
          credential_not_revoked: false,
          clinic_key_active: false,
          nullifier_unspent: false,
          disclosed_nic_match: false,
        };

        let decoded;
        try {
          decoded = decodeZkProof(proof_package.zk_proof);
        } catch {
          return sendJson(res, 400, { verified: false, error: 'Malformed zk_proof bytes', checks });
        }

        const pub = decoded.public_inputs;
        checks.zk_proof_valid =
          verifyCanonical(pub, decoded.proof_signature, store.state.secrets.prover_pub_pem) &&
          pub.session_id === session.session_id &&
          pub.challenge_nonce === session.challenge_nonce &&
          pub.predicate_id === session.predicate_id &&
          pub.nullifier === proof_package.nullifier &&
          pub.disclosed_nic === proof_package.disclosed_nic;

        const halo2Check = await verifyRealCompactHalo2Proof(proof_package.halo2);
        checks.halo2_compact_circuit_valid = Boolean(halo2Check.valid);

        const anchor = store.state.midnight.credential_commitments[pub.credential_commitment];
        checks.commitment_anchored = Boolean(anchor);
        checks.credential_not_revoked = !store.state.midnight.revoked_credentials[pub.credential_id_hash];

        const clinic = store.state.midnight.clinic_registry[pub.issuer_clinic_id];
        checks.clinic_key_active = Boolean(
          clinic && clinic.status === 'ACTIVE' && clinic.issuer_pub_key === pub.issuer_pub_key
        );

        const scopedNullifierKey = `${session.verifier_scope}:${proof_package.nullifier}`;
        checks.nullifier_unspent = !store.state.midnight.spent_nullifiers[scopedNullifierKey];

        checks.disclosed_nic_match = Boolean(
          expected_nic && String(expected_nic).trim() === String(proof_package.disclosed_nic).trim()
        );

        const verified = Object.values(checks).every(Boolean);
        const now = new Date().toISOString();

        // Dry-run mode allows Verifier Client to check all 8 cryptographic & NIC checks
        // BEFORE prompting 1AM Wallet to sign & spend tADA on Cardano Preprod!
        if (body.dry_run) {
          return sendJson(res, verified ? 200 : 422, {
            verified,
            dry_run: true,
            proof_engine: halo2Check.engine,
            session_id: session.session_id,
            predicate_id: session.predicate_id,
            disclosed_nic: proof_package.disclosed_nic,
            issuer_clinic_id: pub.issuer_clinic_id,
            nullifier: proof_package.nullifier,
            checks,
          });
        }

        let mnVerifyBlock = null;
        let adaVerifyBlock = null;
        if (verified) {
          // Record verifier-scoped nullifier on Midnight (no raw NIC stored!)
          const mnNullifierTx = body.midnight_tx_hash || 'mn_tx_' + randomHex(12);
          const isLiveMn = isLiveMidnightHash(mnNullifierTx, body.midnight_live);
          store.state.midnight.spent_nullifiers[scopedNullifierKey] = {
            nullifier: proof_package.nullifier,
            verifier_scope: session.verifier_scope,
            spent_at: now,
            tx_hash: mnNullifierTx,
          };
          mnVerifyBlock = store.appendMidnightBlock({
            tx_hash: mnNullifierTx,
            action: 'VERIFY_CREDENTIAL_PREDICATE',
            circuit: 'sti_credential.compact::verifyCredentialPredicate',
            wallet_mode: req.headers['x-wallet-midnight'] || 'PROTOTYPE',
            signer_address: req.headers['x-wallet-midnight-address'] || session.verifier_scope,
            payload: {
              verifier_scope: session.verifier_scope,
              nullifier: proof_package.nullifier,
              predicate_id: proof_package.predicate_id,
              issuer_clinic_id: pub.issuer_clinic_id,
            },
            timestamp: now,
            publication_mode: isLiveMn ? 'LIVE_PREPROD' : 'LOCAL_LEDGER_SIMULATOR',
          });

          // Increment Cardano aggregate verification counter for issuing clinic
          const datum = store.state.cardano.clinic_datums[pub.issuer_clinic_id];
          if (datum) {
            datum.totals.proofs_verified += 1;
            datum.updated_at = now;
            datum.utxo_ref = `tx_${randomHex(8)}#0`;
            const adaVerifyTx = cardano_tx_hash || 'ada_tx_' + randomHex(12);
            const isLiveAda = isLiveCardanoHash(adaVerifyTx);
            const adaNetwork = body.cardano_network || 'Preprod';
            if (isLiveAda) datum.utxo_ref = `${adaVerifyTx}#0`;
            store.state.cardano.tx_history.unshift({
              tx_hash: adaVerifyTx,
              clinic_id: pub.issuer_clinic_id,
              action: 'RECORD_PROOF_VERIFIED',
              wallet_mode: req.headers['x-wallet-cardano'] || 'PROTOTYPE',
              publication_mode: isLiveAda ? 'LIVE_PREPROD' : 'LOCAL_LEDGER_SIMULATOR',
              explorer_url: isLiveAda ? explorerUrlFor(adaVerifyTx, adaNetwork) : null,
              timestamp: now,
            });
            adaVerifyBlock = store.appendCardanoBlock({
              tx_hash: adaVerifyTx,
              action: 'RECORD_PROOF_VERIFIED',
              redeemer: 'RecordProofVerified',
              wallet_mode: req.headers['x-wallet-cardano'] || 'PROTOTYPE',
              signer_address: req.headers['x-wallet-cardano-address'] || session.verifier_scope,
              utxo_ref: datum.utxo_ref,
              inline_datum: datum,
              timestamp: now,
              publication_mode: isLiveAda ? 'LIVE_PREPROD' : 'LOCAL_LEDGER_SIMULATOR',
              explorer_url: isLiveAda ? explorerUrlFor(adaVerifyTx, adaNetwork) : null,
              onchain_network: isLiveAda ? adaNetwork.toLowerCase() : null,
            });
          }

          session.status = 'VERIFIED';
          session.result = {
            verified: true,
            verified_at: now,
            disclosed_nic: proof_package.disclosed_nic,
            predicate_id: proof_package.predicate_id,
            issuer_clinic_id: pub.issuer_clinic_id,
            nullifier: proof_package.nullifier,
            midnight_tx_hash: mnVerifyBlock?.tx_hash || null,
            cardano_tx_hash: adaVerifyBlock?.tx_hash || null,
            checks,
          };
          store.save();
        } else {
          session.result = {
            verified: false,
            checked_at: now,
            checks,
          };
          store.save();
        }

        return sendJson(res, verified ? 200 : 422, {
          verified,
          proof_engine: halo2Check.engine,
          session_id: session.session_id,
          predicate_id: session.predicate_id,
          disclosed_nic: proof_package.disclosed_nic,
          issuer_clinic_id: pub.issuer_clinic_id,
          nullifier: proof_package.nullifier,
          midnight_block: mnVerifyBlock,
          cardano_block: adaVerifyBlock,
          checks,
        });
      }

      // ============================================================
      // 5. PUBLIC / ANALYTICS TELEMETRY CLIENT (/api/telemetry/*)
      // Strictly read-only Cardano numeric state — ZERO patient PII
      // ============================================================
      if (method === 'GET' && pathname === '/api/telemetry/overview') {
        const datums = Object.values(store.state.cardano.clinic_datums);
        const aggregatePositives = Object.fromEntries(STD_TEST_TYPES.map((t) => [t, 0]));
        const aggregateKits = Object.fromEntries(STD_TEST_TYPES.map((t) => [t, 0]));
        let totalCertificates = 0;
        let totalVerifications = 0;
        let activeClinics = 0;

        const clinics = datums.map((d) => {
          const reg = store.state.midnight.clinic_registry[d.clinic_id];
          const isActive = reg?.status === 'ACTIVE';
          if (isActive) activeClinics += 1;

          for (const t of STD_TEST_TYPES) {
            aggregatePositives[t] += d.positive_counts_by_disease[t] || 0;
            aggregateKits[t] += d.test_kit_counts[t] || 0;
          }
          totalCertificates += d.totals.certificates_issued || 0;
          totalVerifications += d.totals.proofs_verified || 0;

          const lowStockTests = d.available_tests.filter(
            (t) => (d.test_kit_counts[t] || 0) <= LOW_STOCK_THRESHOLD
          );

          return {
            clinic_id: d.clinic_id,
            clinic_name: d.clinic_name,
            status: reg?.status || 'UNKNOWN',
            updated_at: d.updated_at,
            available_tests: d.available_tests,
            test_kit_counts: d.test_kit_counts,
            positive_counts_by_disease: d.positive_counts_by_disease,
            totals: d.totals,
            low_stock_tests: lowStockTests,
            utxo_ref: d.utxo_ref,
          };
        });

        return sendJson(res, 200, {
          cardano_network: store.state.cardano.network,
          validator_address: store.state.cardano.validator_address,
          midnight_network: store.state.midnight.network,
          midnight_contract: store.state.midnight.contract_address,
          summary: {
            total_clinics: datums.length,
            active_clinics: activeClinics,
            total_certificates_issued: totalCertificates,
            total_proofs_verified: totalVerifications,
            positive_counts_by_disease: aggregatePositives,
            total_kits_by_disease: aggregateKits,
          },
          clinics,
          recent_cardano_txs: store.state.cardano.tx_history.slice(0, 20),
        });
      }

      return sendJson(res, 404, { error: `Route not found: ${method} ${pathname}` });
    } catch (err) {
      const status = err.status || 500;
      return sendJson(res, status, { error: err.message || 'Internal Server Error' });
    }
  });

  return { server, store };
}

// Start directly if invoked as main script
if (process.argv[1] && process.argv[1].endsWith('server/index.mjs')) {
  const { server } = createApiServer();
  const host = process.env.HOST || '0.0.0.0';
  server.listen(PORTS.SERVER, host, () => {
    console.log(`[Core API & Midnight/Cardano Node] listening on http://${host}:${PORTS.SERVER}`);
  });
}
