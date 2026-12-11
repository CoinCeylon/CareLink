import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { createApiServer } from '../server/index.mjs';
import { LedgerStore } from '../server/store.mjs';
import { computeTotp } from '../shared/crypto.mjs';

let baseUrl;
let server;
let store;
let tempFile;

async function api(route, opts = {}) {
  const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  const res = await fetch(`${baseUrl}${route}`, {
    method: opts.method || 'GET',
    headers,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json();
  return { status: res.status, data };
}

test.before(async () => {
  tempFile = path.join(os.tmpdir(), `sti-zk-test-${Date.now()}.json`);
  store = new LedgerStore(tempFile);
  ({ server } = createApiServer({ store }));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  if (fs.existsSync(tempFile)) fs.unlinkSync(tempFile);
});

test('Full E2E flow across Authority, Clinic, Patient, Verifier, and Telemetry clients', async () => {
  const patientNic = '199912345678';
  const patientToken = 'pt_tok_e2e_test_01';
  const holderPubKey = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

  // 0. RBAC CHECK: Unauthenticated access to Authority & Clinic staff endpoints must fail with 401
  const unauthAdmin = await api('/api/authority/registry');
  assert.equal(unauthAdmin.status, 401);
  const unauthClinic = await api('/api/clinic/clinic_lk_014/bookings');
  assert.equal(unauthClinic.status, 401);

  // Login as Administrator
  const adminLogin = await api('/api/auth/login', {
    method: 'POST',
    body: { username: 'admin', password: 'Admin@2026', expected_role: 'AUTHORITY' },
  });
  assert.equal(adminLogin.status, 200);
  const adminToken = adminLogin.data.token;

  // 1. AUTHORITY: Onboard a new clinic with its own isolated clinic password & rotate its key
  // Invalid dummy MFA code MUST be rejected (403)
  const badMfaOnboard = await api('/api/authority/clinics', {
    method: 'POST',
    token: adminToken,
    body: {
      clinic_id: 'clinic_lk_099',
      clinic_name: 'Galle Southern Health Clinic',
      mfa_code: '000000',
    },
  });
  assert.equal(badMfaOnboard.status, 403);

  // Fetch admin TOTP secret & compute real RFC 6238 6-digit code
  const mfaSetup = await api('/api/authority/mfa', { token: adminToken });
  assert.equal(mfaSetup.status, 200);
  const liveTotpCode = computeTotp(mfaSetup.data.secret);

  const onboard = await api('/api/authority/clinics', {
    method: 'POST',
    token: adminToken,
    body: {
      clinic_id: 'clinic_lk_099',
      clinic_name: 'Galle Southern Health Clinic',
      location: 'Galle, Sri Lanka',
      operator: 'authority_multisig_02',
      mfa_code: liveTotpCode,
      clinic_password: 'Clinic@099',
    },
  });
  assert.equal(onboard.status, 201);
  assert.equal(onboard.data.audit_event.mfa_verified, true);
  assert.equal(onboard.data.audit_event.mfa_method, 'RFC6238_TOTP');
  assert.equal(onboard.data.clinic.status, 'ACTIVE');
  assert.equal(onboard.data.clinic_credentials.username, 'clinic_lk_099');
  const originalKey = onboard.data.clinic.issuer_pub_key;

  const rotated = await api('/api/authority/clinics/clinic_lk_099/rotate-key', {
    method: 'POST',
    token: adminToken,
    body: { reason: 'E2E key rotation test' },
  });
  assert.equal(rotated.status, 200);
  assert.notEqual(rotated.data.clinic.issuer_pub_key, originalKey);

  // Login as isolated clinic_lk_099 staff & verify strict tenant isolation
  const clinicLogin = await api('/api/auth/login', {
    method: 'POST',
    body: { username: 'clinic_lk_099', password: 'Clinic@099', expected_role: 'CLINIC' },
  });
  assert.equal(clinicLogin.status, 200);
  const clinicToken = clinicLogin.data.token;

  // Clinic 099 MUST get 403 Forbidden on another clinic (clinic_lk_014) and on Authority routes!
  const crossClinic = await api('/api/clinic/clinic_lk_014/bookings', { token: clinicToken });
  assert.equal(crossClinic.status, 403);
  const clinicToAdmin = await api('/api/authority/registry', { token: clinicToken });
  assert.equal(clinicToAdmin.status, 403);

  // 2. CLINIC: Update catalog & restock kits (authenticated as clinic_lk_099)
  const cat = await api('/api/clinic/clinic_lk_099/catalog', {
    method: 'PUT',
    token: clinicToken,
    body: {
      available_tests: ['HIV_1_2', 'SYPHILIS', 'CHLAMYDIA'],
      hours: 'Mon–Sat 08:00 – 16:00',
    },
  });
  assert.equal(cat.status, 200);
  assert.deepEqual(cat.data.datum.available_tests, ['HIV_1_2', 'SYPHILIS', 'CHLAMYDIA']);

  const kitIntake = await api('/api/clinic/clinic_lk_099/kits', {
    method: 'POST',
    token: clinicToken,
    body: { test_type: 'HIV_1_2', delta: 10, reason: 'Initial stock top-up' },
  });
  assert.equal(kitIntake.status, 200);
  assert.equal(kitIntake.data.datum.test_kit_counts.HIV_1_2, 30);

  // Clinic can publish anonymous numeric statistics snapshot to Cardano
  const pubStats = await api('/api/clinic/clinic_lk_099/publish-stats', {
    method: 'POST',
    token: clinicToken,
    body: {},
  });
  assert.equal(pubStats.status, 200);
  assert.equal(pubStats.data.cardano_block.action, 'PUBLISH_CLINIC_STATISTICS');

  // Clinic configures max 1 appointment per time slot
  const schedRes = await api('/api/clinic/clinic_lk_099/schedule', {
    method: 'PUT',
    token: clinicToken,
    body: {
      accepting_bookings: true,
      max_bookings_per_slot: 1,
      slots: ['09:00', '10:00', '11:00'],
      daily_capacity: { HIV_1_2: 10 },
    },
  });
  assert.equal(schedRes.status, 200);
  assert.equal(schedRes.data.config.max_bookings_per_slot, 1);

  // 3. PATIENT: Pseudonymous booking (no NIC sent, no login required)
  const bookHiv = await api('/api/patient/bookings', {
    method: 'POST',
    body: {
      clinic_id: 'clinic_lk_099',
      test_type: 'HIV_1_2',
      date: '2026-12-08',
      time_slot: '10:00',
      booking_token: patientToken,
      holder_pub_key: holderPubKey,
    },
  });
  assert.equal(bookHiv.status, 201);
  assert.equal(bookHiv.data.booking.status, 'BOOKED');

  // Second booking on the SAME slot must be rejected (409 Conflict) since max_bookings_per_slot == 1
  const overbook = await api('/api/patient/bookings', {
    method: 'POST',
    body: {
      clinic_id: 'clinic_lk_099',
      test_type: 'HIV_1_2',
      date: '2026-12-08',
      time_slot: '10:00',
      booking_token: 'pt_tok_second_patient',
      holder_pub_key: '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
    },
  });
  assert.equal(overbook.status, 409);

  // Availability endpoint must mark 10:00 as FULL
  const avail = await api('/api/clinic/clinic_lk_099/availability?date=2026-12-08&test_type=HIV_1_2');
  assert.equal(avail.status, 200);
  const slot10 = avail.data.slots.find((s) => s.slot === '10:00');
  assert.equal(slot10.is_full, true);
  assert.equal(slot10.remaining, 0);

  // 4. CLINIC: Check-in & issue TWO independent per-test certificates (HIV NON_REACTIVE, SYPHILIS REACTIVE)
  const issueHiv = await api('/api/clinic/clinic_lk_099/issue-certificate', {
    method: 'POST',
    token: clinicToken,
    body: {
      booking_id: bookHiv.data.booking.booking_id,
      booking_token: patientToken,
      test_type: 'HIV_1_2',
      outcome: 'NON_REACTIVE',
      nic: patientNic,
      holder_pub_key: holderPubKey,
      nic_physically_verified: true,
    },
  });
  assert.equal(issueHiv.status, 201);
  assert.equal(issueHiv.data.cardano_datum.test_kit_counts.HIV_1_2, 29);
  assert.equal(issueHiv.data.cardano_datum.totals.certificates_issued, 1);
  assert.equal(issueHiv.data.cardano_datum.positive_counts_by_disease.HIV_1_2, 0);

  const issueSyph = await api('/api/clinic/clinic_lk_099/issue-certificate', {
    method: 'POST',
    token: clinicToken,
    body: {
      booking_token: patientToken,
      test_type: 'SYPHILIS',
      outcome: 'REACTIVE',
      nic: patientNic,
      holder_pub_key: holderPubKey,
      nic_physically_verified: true,
    },
  });
  assert.equal(issueSyph.status, 201);
  assert.equal(issueSyph.data.cardano_datum.test_kit_counts.SYPHILIS, 19);
  assert.equal(issueSyph.data.cardano_datum.totals.certificates_issued, 2);
  assert.equal(issueSyph.data.cardano_datum.positive_counts_by_disease.SYPHILIS, 1);

  // 5. PRIVACY CHECK: Zero raw NIC anywhere in Midnight or Cardano ledger state!
  const midnightDump = JSON.stringify(store.state.midnight);
  const cardanoDump = JSON.stringify(store.state.cardano);
  assert.equal(midnightDump.includes(patientNic), false, 'Raw NIC must NEVER appear on Midnight');
  assert.equal(cardanoDump.includes(patientNic), false, 'Raw NIC must NEVER appear on Cardano');

  // 6. PATIENT: Enumeration without token must FAIL (400); with token returns only own credentials
  const unauthCreds = await api('/api/patient/credentials');
  assert.equal(unauthCreds.status, 400);
  const unauthBookings = await api('/api/patient/bookings');
  assert.equal(unauthBookings.status, 400);

  const patientCreds = await api(`/api/patient/credentials?booking_token=${patientToken}`);
  assert.equal(patientCreds.status, 200);
  assert.equal(patientCreds.data.credentials.length, 2);
  const hivCredItem = patientCreds.data.credentials.find((c) => c.credential.test_type === 'HIV_1_2');
  assert.equal(hivCredItem.verification.signature_valid, true);
  assert.equal(hivCredItem.verification.midnight_anchored, true);

  // 7. VERIFIER: Per-desk isolation! Unauthenticated list fails (401); Verifier A & B are strictly isolated
  const unauthSessions = await api('/api/verifier/sessions');
  assert.equal(unauthSessions.status, 401);

  const verifierKeyA = 'ver_key_airport_desk_0001';
  const verifierKeyB = 'ver_key_other_desk_0002';

  const sess = await api('/api/verifier/sessions', {
    method: 'POST',
    headers: { 'X-Verifier-Key': verifierKeyA },
    body: {
      verifier_name: 'Airport Health Desk',
      verifier_scope: 'verifier_airport_01',
      test_type: 'HIV_1_2',
      outcome: 'NON_REACTIVE',
      issued_within_days: 90,
    },
  });
  assert.equal(sess.status, 201);

  // Verifier B MUST see 0 of Verifier A's sessions!
  const bSessions = await api('/api/verifier/sessions', {
    headers: { 'X-Verifier-Key': verifierKeyB },
  });
  assert.equal(bSessions.status, 200);
  assert.equal(bSessions.data.sessions.length, 0);

  // Public lookup returns only challenge metadata (zero PII)
  const pubLookup = await api(`/api/verifier/sessions/${sess.data.session.session_id}/public`);
  assert.equal(pubLookup.status, 200);
  assert.equal(pubLookup.data.session.predicate_id, 'HIV_1_2_NON_REACTIVE_90D');

  // 8. PATIENT: Generate ZK proof package (selective NIC disclosure; SYPHILIS result stays private!)
  const proofRes = await api('/api/midnight/prove', {
    method: 'POST',
    body: {
      credential: hivCredItem.credential,
      session_id: sess.data.session.session_id,
    },
  });
  assert.equal(proofRes.status, 200);
  const proofPkg = proofRes.data.proof_package;
  assert.equal(proofPkg.disclosed_nic, patientNic);
  assert.equal(JSON.stringify(proofPkg).includes('SYPHILIS'), false);

  // 9. VERIFIER: Cross-verifier verify MUST fail with 403; wrong physical NIC must FAIL (422)
  const crossVerifier = await api('/api/verifier/verify', {
    method: 'POST',
    headers: { 'X-Verifier-Key': verifierKeyB },
    body: { proof_package: proofPkg, expected_nic: patientNic },
  });
  assert.equal(crossVerifier.status, 403);

  const wrongNicVerify = await api('/api/verifier/verify', {
    method: 'POST',
    headers: { 'X-Verifier-Key': verifierKeyA },
    body: {
      proof_package: proofPkg,
      expected_nic: '199900000000',
    },
  });
  assert.equal(wrongNicVerify.status, 422);
  assert.equal(wrongNicVerify.data.verified, false);
  assert.equal(wrongNicVerify.data.checks.disclosed_nic_match, false);

  // 10. VERIFIER: Matching physical NIC must PASS & increment Cardano proofs_verified
  const goodVerify = await api('/api/verifier/verify', {
    method: 'POST',
    headers: { 'X-Verifier-Key': verifierKeyA },
    body: {
      proof_package: proofPkg,
      expected_nic: patientNic,
    },
  });
  assert.equal(goodVerify.status, 200);
  assert.equal(goodVerify.data.verified, true);
  assert.equal(goodVerify.data.checks.nullifier_unspent, true);

  // 11. REPLAY PROTECTION: Re-submitting same proof package must FAIL (nullifier already spent)
  const replayVerify = await api('/api/verifier/verify', {
    method: 'POST',
    headers: { 'X-Verifier-Key': verifierKeyA },
    body: {
      proof_package: proofPkg,
      expected_nic: patientNic,
    },
  });
  assert.equal(replayVerify.status, 422);
  assert.equal(replayVerify.data.verified, false);
  assert.equal(replayVerify.data.checks.nullifier_unspent, false);

  // 12. AUTHORITY REVOCATION: Suspend clinic_lk_099 -> new proof from its credential must FAIL
  const suspend = await api('/api/authority/clinics/clinic_lk_099/status', {
    method: 'PATCH',
    token: adminToken,
    body: { status: 'SUSPENDED', reason: 'Audit hold' },
  });
  assert.equal(suspend.status, 200);

  const sess2 = await api('/api/verifier/sessions', {
    method: 'POST',
    headers: { 'X-Verifier-Key': verifierKeyB },
    body: {
      verifier_name: 'Second Desk',
      verifier_scope: 'verifier_desk_02',
      test_type: 'HIV_1_2',
      outcome: 'NON_REACTIVE',
      issued_within_days: 90,
    },
  });
  const proofRes2 = await api('/api/midnight/prove', {
    method: 'POST',
    body: {
      credential: hivCredItem.credential,
      session_id: sess2.data.session.session_id,
    },
  });
  const revokedVerify = await api('/api/verifier/verify', {
    method: 'POST',
    headers: { 'X-Verifier-Key': verifierKeyB },
    body: {
      proof_package: proofRes2.data.proof_package,
      expected_nic: patientNic,
    },
  });
  assert.equal(revokedVerify.status, 422);
  assert.equal(revokedVerify.data.verified, false);
  assert.equal(revokedVerify.data.checks.clinic_key_active, false);

  // 13. TELEMETRY CLIENT: Read-only Cardano numeric overview with zero PII
  const telemetry = await api('/api/telemetry/overview');
  assert.equal(telemetry.status, 200);
  assert.equal(JSON.stringify(telemetry.data).includes(patientNic), false);
  const galleDatum = telemetry.data.clinics.find((c) => c.clinic_id === 'clinic_lk_099');
  assert.equal(galleDatum.totals.certificates_issued, 2);
  assert.equal(galleDatum.totals.proofs_verified, 1);
  assert.equal(galleDatum.positive_counts_by_disease.SYPHILIS, 1);

  // 14. BLOCK EXPLORER: Verify Midnight & Cardano blocks are hash-chained & inspectable with zero PII
  const explorer = await api('/api/explorer/blocks');
  assert.equal(explorer.status, 200);
  assert.ok(explorer.data.midnight_blocks.length >= 6);
  assert.ok(explorer.data.cardano_blocks.length >= 6);
  assert.equal(JSON.stringify(explorer.data).includes(patientNic), false);

  const txLookup = await api(`/api/explorer/tx/${encodeURIComponent(issueHiv.data.cardano_block.tx_hash)}`);
  assert.equal(txLookup.status, 200);
  assert.equal(txLookup.data.block.chain, 'CARDANO');
  assert.equal(txLookup.data.block.action, 'RECORD_CERTIFICATE_ISSUED');
});
