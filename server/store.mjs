import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { STD_TEST_TYPES, TEST_METADATA } from '../shared/constants.mjs';
import {
  generateEd25519Keypair,
  randomHex,
  sha256Hex,
  hashPassword,
  signCanonical,
  stripSignature,
  computeNicCommitment,
  computeCredentialCommitment,
} from '../shared/crypto.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, 'data');
const STATE_FILE = path.join(DATA_DIR, 'ledger-state.json');

function emptyDiseaseCounts() {
  return Object.fromEntries(STD_TEST_TYPES.map((t) => [t, 0]));
}

export function createInitialSeedState() {
  const now = new Date().toISOString();
  const authorityKeys = generateEd25519Keypair();
  const proverKeys = generateEd25519Keypair();

  // Seed 2 realistic clinics
  const clinic1Keys = generateEd25519Keypair();
  const clinic2Keys = generateEd25519Keypair();

  const clinic1Id = 'clinic_lk_014';
  const clinic2Id = 'clinic_lk_022';

  const clinicRegistry = {
    [clinic1Id]: {
      clinic_id: clinic1Id,
      clinic_name: 'Kurunegala Central Sexual Health Clinic',
      issuer_pub_key: clinic1Keys.publicKeyHex,
      issuer_pub_key_pem: clinic1Keys.publicKeyPem,
      status: 'ACTIVE',
      registered_at: '2026-12-01T08:00:00Z',
      updated_at: now,
      key_history: [
        {
          issuer_pub_key: clinic1Keys.publicKeyHex,
          status: 'ACTIVE',
          changed_at: '2026-12-01T08:00:00Z',
          reason: 'Initial onboarding',
        },
      ],
    },
    [clinic2Id]: {
      clinic_id: clinic2Id,
      clinic_name: 'Colombo National STD/AIDS Control Clinic',
      issuer_pub_key: clinic2Keys.publicKeyHex,
      issuer_pub_key_pem: clinic2Keys.publicKeyPem,
      status: 'ACTIVE',
      registered_at: '2026-12-02T09:30:00Z',
      updated_at: now,
      key_history: [
        {
          issuer_pub_key: clinic2Keys.publicKeyHex,
          status: 'ACTIVE',
          changed_at: '2026-12-02T09:30:00Z',
          reason: 'Initial onboarding',
        },
      ],
    },
  };

  // Seed Cardano numeric-only eUTXO datums (zero PII)
  const clinicDatums = {
    [clinic1Id]: {
      clinic_id: clinic1Id,
      clinic_name: 'Kurunegala Central Sexual Health Clinic',
      updated_at: now,
      available_tests: ['HIV_1_2', 'SYPHILIS', 'CHLAMYDIA', 'GONORRHEA'],
      test_kit_counts: {
        HIV_1_2: 48,
        SYPHILIS: 32,
        CHLAMYDIA: 25,
        GONORRHEA: 19,
        HEPATITIS_B: 8,
        HEPATITIS_C: 6,
      },
      positive_counts_by_disease: {
        HIV_1_2: 3,
        SYPHILIS: 7,
        CHLAMYDIA: 12,
        GONORRHEA: 5,
        HEPATITIS_B: 2,
        HEPATITIS_C: 1,
      },
      totals: {
        certificates_issued: 214,
        proofs_verified: 168,
      },
      utxo_ref: `tx_${randomHex(8)}#0`,
    },
    [clinic2Id]: {
      clinic_id: clinic2Id,
      clinic_name: 'Colombo National STD/AIDS Control Clinic',
      updated_at: now,
      available_tests: ['HIV_1_2', 'SYPHILIS', 'GONORRHEA', 'CHLAMYDIA', 'HEPATITIS_B', 'HEPATITIS_C'],
      test_kit_counts: {
        HIV_1_2: 120,
        SYPHILIS: 85,
        GONORRHEA: 64,
        CHLAMYDIA: 70,
        HEPATITIS_B: 42,
        HEPATITIS_C: 9,
      },
      positive_counts_by_disease: {
        HIV_1_2: 11,
        SYPHILIS: 19,
        GONORRHEA: 14,
        CHLAMYDIA: 23,
        HEPATITIS_B: 6,
        HEPATITIS_C: 4,
      },
      totals: {
        certificates_issued: 512,
        proofs_verified: 390,
      },
      utxo_ref: `tx_${randomHex(8)}#0`,
    },
  };

  // Seed one sample demo patient certificate so evaluators can also test verification immediately
  const demoHolderKeys = generateEd25519Keypair();
  const demoNic = '199851203419';
  const demoSalt = randomHex(16);
  const demoIssuedAt = now;
  const demoExpiresAt = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString();
  const demoCred = {
    credential_id: 'std_cred_7f3a91c2',
    test_type: 'HIV_1_2',
    issuer_clinic_id: clinic1Id,
    issuer_pub_key: clinic1Keys.publicKeyHex,
    sample_collected_at: new Date(Date.now() - 4 * 60 * 60 * 1000).toISOString(),
    issued_at: demoIssuedAt,
    expires_at: demoExpiresAt,
    credential_nonce: randomHex(8),
    nic: demoNic,
    nic_salt: demoSalt,
    nic_commitment: computeNicCommitment(demoNic, demoSalt),
    holder_pub_key: demoHolderKeys.publicKeyHex,
    lab_result: {
      outcome: 'NON_REACTIVE',
      assay_code: TEST_METADATA.HIV_1_2.assayCode,
      window_period_cleared: true,
    },
  };
  demoCred.signature = signCanonical(stripSignature(demoCred), clinic1Keys.privateKeyPem);
  const demoCommitment = computeCredentialCommitment(demoCred);

  const state = {
    meta: {
      version: '1.0.0',
      seeded_at: now,
      authority_pub_key: authorityKeys.publicKeyHex,
      prover_pub_key: proverKeys.publicKeyHex,
    },
    // AUTHENTICATION & MULTI-TENANT ACCESS CONTROL (scrypt salted hashes)
    auth: {
      users: {
        admin: {
          username: 'admin',
          password_hash: hashPassword('Admin@2026'),
          role: 'AUTHORITY',
          clinic_id: null,
          display_name: 'National Health Governance Admin',
          created_at: now,
        },
        [clinic1Id]: {
          username: clinic1Id,
          password_hash: hashPassword('Clinic@014'),
          role: 'CLINIC',
          clinic_id: clinic1Id,
          display_name: 'Kurunegala Central Clinic Staff',
          created_at: now,
        },
        [clinic2Id]: {
          username: clinic2Id,
          password_hash: hashPassword('Clinic@022'),
          role: 'CLINIC',
          clinic_id: clinic2Id,
          display_name: 'Colombo National Clinic Staff',
          created_at: now,
        },
      },
      sessions: {},
    },
    // Private server-side signing keys (never returned in public APIs)
    secrets: {
      authority_priv_pem: authorityKeys.privateKeyPem,
      prover_priv_pem: proverKeys.privateKeyPem,
      prover_pub_pem: proverKeys.publicKeyPem,
      clinic_priv_keys: {
        [clinic1Id]: clinic1Keys.privateKeyPem,
        [clinic2Id]: clinic2Keys.privateKeyPem,
      },
    },
    // MIDNIGHT LEDGER: Commitments, clinic trust registry, revocations, nullifiers — ZERO RAW NICs
    midnight: {
      network: process.env.MIDNIGHT_NETWORK || 'preprod',
      publication_mode: 'LOCAL_LEDGER_SIMULATOR',
      contract_address: 'mn_contract_' + sha256Hex('sti_credential.compact').slice(0, 32),
      clinic_registry: clinicRegistry,
      credential_commitments: {
        [demoCommitment]: {
          commitment: demoCommitment,
          credential_id_hash: '0x' + sha256Hex(demoCred.credential_id),
          issuer_clinic_id: clinic1Id,
          issuer_pub_key: clinic1Keys.publicKeyHex,
          anchored_at: demoIssuedAt,
          tx_hash: 'mn_tx_seed_cred_001',
        },
      },
      revoked_credentials: {},
      spent_nullifiers: {},
      blocks: [
        {
          chain: 'MIDNIGHT',
          network: process.env.MIDNIGHT_NETWORK || 'preprod',
          publication_mode: 'LOCAL_LEDGER_SIMULATOR',
          block_height: 1,
          prev_block_hash: '0x' + '0'.repeat(64),
          block_hash: '0x' + sha256Hex('mn_genesis_1'),
          tx_hash: 'mn_tx_seed_gov_001',
          action: 'CLINIC_REGISTERED',
          circuit: 'sti_credential.compact::setClinicStatus',
          wallet_mode: 'SEED',
          signer_address: authorityKeys.publicKeyHex,
          timestamp: '2026-12-01T08:00:00Z',
          payload: { clinic_id: clinic1Id, issuer_pub_key: clinic1Keys.publicKeyHex, status: 'ACTIVE' },
          privacy_audit: { raw_nic_on_chain: false, patient_pii_on_chain: false },
        },
        {
          chain: 'MIDNIGHT',
          network: process.env.MIDNIGHT_NETWORK || 'preprod',
          publication_mode: 'LOCAL_LEDGER_SIMULATOR',
          block_height: 2,
          prev_block_hash: '0x' + sha256Hex('mn_genesis_1'),
          block_hash: '0x' + sha256Hex('mn_genesis_2'),
          tx_hash: 'mn_tx_seed_gov_002',
          action: 'CLINIC_REGISTERED',
          circuit: 'sti_credential.compact::setClinicStatus',
          wallet_mode: 'SEED',
          signer_address: authorityKeys.publicKeyHex,
          timestamp: '2026-12-02T09:30:00Z',
          payload: { clinic_id: clinic2Id, issuer_pub_key: clinic2Keys.publicKeyHex, status: 'ACTIVE' },
          privacy_audit: { raw_nic_on_chain: false, patient_pii_on_chain: false },
        },
        {
          chain: 'MIDNIGHT',
          network: process.env.MIDNIGHT_NETWORK || 'preprod',
          publication_mode: 'LOCAL_LEDGER_SIMULATOR',
          block_height: 3,
          prev_block_hash: '0x' + sha256Hex('mn_genesis_2'),
          block_hash: '0x' + sha256Hex('mn_genesis_3'),
          tx_hash: 'mn_tx_seed_cred_001',
          action: 'ANCHOR_CREDENTIAL_COMMITMENT',
          circuit: 'sti_credential.compact::anchorCredentialCommitment',
          wallet_mode: 'SEED',
          signer_address: clinic1Keys.publicKeyHex,
          timestamp: demoIssuedAt,
          payload: {
            commitment: demoCommitment,
            credential_id_hash: '0x' + sha256Hex(demoCred.credential_id),
            issuer_clinic_id: clinic1Id,
          },
          privacy_audit: { raw_nic_on_chain: false, patient_pii_on_chain: false },
        },
      ],
      governance_audit_log: [
        {
          event_id: 'gov_' + randomHex(6),
          action: 'CLINIC_REGISTERED',
          clinic_id: clinic1Id,
          issuer_pub_key: clinic1Keys.publicKeyHex,
          operator: 'authority_multisig_01',
          mfa_verified: true,
          timestamp: '2026-12-01T08:00:00Z',
          tx_hash: 'mn_tx_seed_gov_001',
        },
        {
          event_id: 'gov_' + randomHex(6),
          action: 'CLINIC_REGISTERED',
          clinic_id: clinic2Id,
          issuer_pub_key: clinic2Keys.publicKeyHex,
          operator: 'authority_multisig_01',
          mfa_verified: true,
          timestamp: '2026-12-02T09:30:00Z',
          tx_hash: 'mn_tx_seed_gov_002',
        },
      ],
    },
    // CARDANO LEDGER: Public numeric counters & clinic operational datums — ZERO PII
    cardano: {
      network: process.env.CARDANO_NETWORK || 'preprod',
      publication_mode: 'LOCAL_LEDGER_SIMULATOR',
      validator_address: 'addr_test1wq' + sha256Hex('clinic_telemetry.ak').slice(0, 48),
      clinic_datums: clinicDatums,
      blocks: [
        {
          chain: 'CARDANO',
          network: process.env.CARDANO_NETWORK || 'preprod',
          publication_mode: 'LOCAL_LEDGER_SIMULATOR',
          block_height: 1,
          slot: 78100001,
          prev_block_hash: '0x' + '0'.repeat(64),
          block_hash: '0x' + sha256Hex('ada_genesis_1'),
          tx_hash: 'ada_tx_seed_001',
          action: 'INIT_CLINIC_DATUM',
          redeemer: 'InitClinicDatum',
          wallet_mode: 'SEED',
          signer_address: 'addr_test1wq_seed_authority',
          timestamp: '2026-12-01T08:05:00Z',
          utxo_ref: clinicDatums[clinic1Id].utxo_ref,
          inline_datum: clinicDatums[clinic1Id],
          privacy_audit: { raw_nic_on_chain: false, patient_pii_on_chain: false },
        },
        {
          chain: 'CARDANO',
          network: process.env.CARDANO_NETWORK || 'preprod',
          publication_mode: 'LOCAL_LEDGER_SIMULATOR',
          block_height: 2,
          slot: 78100042,
          prev_block_hash: '0x' + sha256Hex('ada_genesis_1'),
          block_hash: '0x' + sha256Hex('ada_genesis_2'),
          tx_hash: 'ada_tx_seed_002',
          action: 'INIT_CLINIC_DATUM',
          redeemer: 'InitClinicDatum',
          wallet_mode: 'SEED',
          signer_address: 'addr_test1wq_seed_authority',
          timestamp: '2026-12-02T09:35:00Z',
          utxo_ref: clinicDatums[clinic2Id].utxo_ref,
          inline_datum: clinicDatums[clinic2Id],
          privacy_audit: { raw_nic_on_chain: false, patient_pii_on_chain: false },
        },
      ],
      tx_history: [
        {
          tx_hash: 'ada_tx_seed_001',
          clinic_id: clinic1Id,
          action: 'INIT_CLINIC_DATUM',
          wallet_mode: 'SEED',
          timestamp: '2026-12-01T08:05:00Z',
        },
        {
          tx_hash: 'ada_tx_seed_002',
          clinic_id: clinic2Id,
          action: 'INIT_CLINIC_DATUM',
          wallet_mode: 'SEED',
          timestamp: '2026-12-02T09:35:00Z',
        },
      ],
    },
    // OFF-CHAIN CLINIC & SESSION STATE
    offchain: {
      clinics_config: {
        [clinic1Id]: {
          clinic_id: clinic1Id,
          clinic_name: 'Kurunegala Central Sexual Health Clinic',
          location: 'Kurunegala, Sri Lanka',
          hours: 'Mon–Sat 08:00 – 16:30',
          accepting_bookings: true,
          max_bookings_per_slot: 3,
          slots: ['08:30', '09:30', '10:30', '11:30', '13:30', '14:30', '15:30'],
          daily_capacity: {
            HIV_1_2: 30,
            SYPHILIS: 25,
            CHLAMYDIA: 20,
            GONORRHEA: 20,
            HEPATITIS_B: 15,
            HEPATITIS_C: 15,
          },
        },
        [clinic2Id]: {
          clinic_id: clinic2Id,
          clinic_name: 'Colombo National STD/AIDS Control Clinic',
          location: 'Colombo 10, Sri Lanka',
          hours: 'Mon–Fri 08:00 – 17:00',
          accepting_bookings: true,
          max_bookings_per_slot: 4,
          slots: ['08:00', '09:00', '10:00', '11:00', '13:00', '14:00', '15:00', '16:00'],
          daily_capacity: {
            HIV_1_2: 60,
            SYPHILIS: 50,
            GONORRHEA: 40,
            CHLAMYDIA: 40,
            HEPATITIS_B: 30,
            HEPATITIS_C: 30,
          },
        },
      },
      bookings: [
        {
          booking_id: 'bk_demo_001',
          booking_token: 'pt_tok_demo_alice',
          clinic_id: clinic1Id,
          test_type: 'HIV_1_2',
          date: now.slice(0, 10),
          time_slot: '10:30',
          status: 'COMPLETED',
          lab_status: 'CERTIFICATE_ISSUED',
          nic_verified_at_checkin: true,
          holder_pub_key: demoHolderKeys.publicKeyHex,
          credential_id: demoCred.credential_id,
          created_at: new Date(Date.now() - 6 * 60 * 60 * 1000).toISOString(),
          updated_at: now,
        },
      ],
      // Encrypted/delivered patient credentials indexed by booking_token & holder_pub_key
      patient_credentials: [
        {
          booking_token: 'pt_tok_demo_alice',
          holder_pub_key: demoHolderKeys.publicKeyHex,
          credential: demoCred,
        },
      ],
      verifier_sessions: {},
      demo_patient_hint: {
        booking_token: 'pt_tok_demo_alice',
        holder_pub_key: demoHolderKeys.publicKeyHex,
        nic: demoNic,
      },
    },
  };

  return state;
}

export class LedgerStore {
  constructor(filePath = STATE_FILE) {
    this.filePath = filePath;
    this.state = null;
    this.load();
  }

  load() {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    if (fs.existsSync(this.filePath)) {
      const raw = fs.readFileSync(this.filePath, 'utf8');
      this.state = JSON.parse(raw);
      // Ensure auth table exists when loading an older ledger-state.json
      if (!this.state.auth || !this.state.auth.users) {
        const seed = createInitialSeedState();
        this.state.auth = seed.auth;
        // Also provision default accounts for any existing clinics
        for (const [cid, reg] of Object.entries(this.state.midnight?.clinic_registry || {})) {
          if (!this.state.auth.users[cid]) {
            this.state.auth.users[cid] = {
              username: cid,
              password_hash: hashPassword('Clinic@2026'),
              role: 'CLINIC',
              clinic_id: cid,
              display_name: `${reg.clinic_name} Staff`,
              created_at: new Date().toISOString(),
            };
          }
        }
        this.save();
      }
    } else {
      this.state = createInitialSeedState();
      this.save();
    }
  }

  save() {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    fs.writeFileSync(this.filePath, JSON.stringify(this.state, null, 2), 'utf8');
  }

  reset() {
    this.state = createInitialSeedState();
    this.save();
    return this.state;
  }

  ensureEmptyDiseaseCounts() {
    return emptyDiseaseCounts();
  }

  appendMidnightBlock({
    tx_hash,
    action,
    circuit,
    wallet_mode,
    signer_address,
    payload,
    timestamp,
    publication_mode = 'LOCAL_LEDGER_SIMULATOR',
    contract_address = null,
    onchain_network = null,
  }) {
    this.state.midnight.blocks = this.state.midnight.blocks || [];
    const blocks = this.state.midnight.blocks;
    const prev = blocks[blocks.length - 1];
    const blockHeight = prev ? prev.block_height + 1 : 1;
    const prevHash = prev ? prev.block_hash : '0x' + '0'.repeat(64);
    const ts = timestamp || new Date().toISOString();
    const blockHash =
      '0x' + sha256Hex({ chain: 'MIDNIGHT', blockHeight, prevHash, tx_hash, action, payload, ts });
    const block = {
      chain: 'MIDNIGHT',
      network: onchain_network || this.state.midnight.network,
      publication_mode,
      contract_address: contract_address || this.state.midnight.contract_address,
      block_height: blockHeight,
      prev_block_hash: prevHash,
      block_hash: blockHash,
      tx_hash,
      action,
      circuit,
      wallet_mode: wallet_mode || 'PROTOTYPE',
      signer_address: signer_address || '1am_midnight_local',
      timestamp: ts,
      payload,
      privacy_audit: { raw_nic_on_chain: false, patient_pii_on_chain: false },
    };
    blocks.push(block);
    return block;
  }

  appendCardanoBlock({
    tx_hash,
    action,
    redeemer,
    wallet_mode,
    signer_address,
    utxo_ref,
    inline_datum,
    timestamp,
    publication_mode = 'LOCAL_LEDGER_SIMULATOR',
    explorer_url = null,
    onchain_network = null,
  }) {
    this.state.cardano.blocks = this.state.cardano.blocks || [];
    const blocks = this.state.cardano.blocks;
    const prev = blocks[blocks.length - 1];
    const blockHeight = prev ? prev.block_height + 1 : 1;
    const slot = prev ? (prev.slot || 78100000) + 20 : 78100001;
    const prevHash = prev ? prev.block_hash : '0x' + '0'.repeat(64);
    const ts = timestamp || new Date().toISOString();
    const datumSnapshot = JSON.parse(JSON.stringify(inline_datum));
    const blockHash =
      '0x' + sha256Hex({ chain: 'CARDANO', blockHeight, slot, prevHash, tx_hash, action, utxo_ref, ts });
    const block = {
      chain: 'CARDANO',
      network: onchain_network || this.state.cardano.network,
      publication_mode,
      explorer_url,
      block_height: blockHeight,
      slot,
      prev_block_hash: prevHash,
      block_hash: blockHash,
      tx_hash,
      action,
      redeemer,
      wallet_mode: wallet_mode || 'PROTOTYPE',
      signer_address: signer_address || '1am_cardano_local',
      timestamp: ts,
      utxo_ref,
      inline_datum: datumSnapshot,
      privacy_audit: { raw_nic_on_chain: false, patient_pii_on_chain: false },
    };
    blocks.push(block);
    return block;
  }

  findBlockByTx(txHash) {
    const mnBlocks = this.state.midnight.blocks || [];
    const adaBlocks = this.state.cardano.blocks || [];
    return (
      mnBlocks.find((b) => b.tx_hash === txHash || b.block_hash === txHash) ||
      adaBlocks.find((b) => b.tx_hash === txHash || b.block_hash === txHash || b.utxo_ref === txHash) ||
      null
    );
  }
}
