# Privacy-Preserving STI/STD ZK Credential & Clinic Operations System (Midnight + Cardano)

## 1. System Overview & Architecture
Build a privacy-preserving **STI/STD testing, credential, and clinic management platform** combining **Midnight** (zero-knowledge credentials, selective disclosure, and scoped nullifiers) with **Cardano** (public/auditable numeric disease tallies, clinic test-kit inventory counts, and active clinic catalog state).

### Core Design Rules
1. **Per-Test STI/STD Certificates:** Each completed test (e.g., `HIV_1_2`, `SYPHILIS`, `GONORRHEA`, `CHLAMYDIA`, `HEPATITIS_B`, `HEPATITIS_C`) produces an independent signed credential so patients prove specific test statuses selectively without bundling unrelated results.
2. **Zero-Knowledge Predicates & Selective NIC Disclosure:**
   - Patients prove statements about a specific test (e.g., `outcome == "NON_REACTIVE"` and `current_time < expires_at`) using Midnight **Compact** circuits without revealing raw lab notes or storing raw NICs on-chain.
   - During verification, the **NIC** is selectively disclosed to the verifier inside the proof/session payload so the verifier can match it against the physical NIC or authenticated liveness check, preventing "Person A gets tested, Person B presents result" fraud.
   - Knowing someone's NIC **must not** allow an outsider to query or enumerate their medical records on Midnight or Cardano.
3. **Midnight vs. Cardano Separation:**
   - **Midnight:** Stores salted credential commitments/fingerprints, trusted clinic key registry references, revocation status, and verifier-scoped nullifiers; verifies ZK proofs with selective NIC disclosure.
   - **Cardano:** Stores **numeric counters and clinic operational state** in eUTXO datums—specifically positive case counts per disease (by number), test kit counts per clinic, available tests per clinic, and aggregate issuance/verification totals—with zero patient names, raw NICs, or patient-to-diagnosis links.

---

## 2. Connected Clients & Role Responsibilities

### 2.1 Trusted Authority Client (`client-authority/`)
Used by the governance operator / health board / registry administrator (protected by hardware MFA / multi-sig approval).
- **Clinic Onboarding & Key Registration:** Verify clinic authorization, assign `clinic_id`, and register the clinic's `issuer_pub_key` with status `ACTIVE` in the Trusted Clinic Registry.
- **Key Rotation & Revocation:** Rotate clinic signing keys or immediately mark compromised/suspended clinic keys as `SUSPENDED` or `REVOKED`.
- **Governance Audit Log:** Record immutable timestamps and operator approvals for all clinic registration, rotation, and revocation actions.

### 2.2 Clinic Client (`client-clinic/`)
Used by clinic receptionists, lab staff, and clinic managers.
- **Clinic Management & Catalog:**
  - Toggle **available STD tests** per clinic (`HIV_1_2`, `SYPHILIS`, `GONORRHEA`, `CHLAMYDIA`, `HEPATITIS_B`, `HEPATITIS_C`).
  - **Update test kit counts** per test type (new stock intake, automatic decrement upon test completion, expired/damaged kit write-offs, low-stock alerts).
  - Configure clinic hours, appointment slots, and daily capacity per test type.
- **Appointment & Booking Management:**
  - **View bookings** per clinic filtered by date, time slot, STD test type, and status (`BOOKED`, `CHECKED_IN`, `COMPLETED`, `CANCELLED`, `NO_SHOW`).
  - Confirm, reschedule, cancel, or check in patients.
- **Identity Check & Certificate Issuance:**
  - Visually verify the patient's physical NIC at check-in (photo, name, authenticity).
  - Enter lab outcome for the specific test, bind the patient's hardware `holder_pub_key` and `nic_commitment`, sign the **per-test certificate** with the clinic's active `issuer_priv_key`, post/batch the credential fingerprint on **Midnight**, and deliver the signed credential to the patient's wallet.
  - Atomically decrement `test_kit_counts[test_type]` and increment numeric Cardano counters (`certificates_issued` and, if reactive/positive, `positive_counts_by_disease[test_type]`).

### 2.3 Patient Client (`client-patient/`)
Mobile/client wallet app for booking, checking results, and generating ZK proofs.
- **Appointment Booking:**
  - Browse participating clinics, inspect **available STD tests** and open time slots, and book appointments using a pseudonymous booking token (avoiding routine raw NIC transmission during booking).
  - View, reschedule, or cancel bookings.
- **Test Results & Certificates:**
  - Track lab status (`PENDING_LAB`, `RESULT_READY`, `CERTIFICATE_ISSUED`).
  - Receive, verify (signature + Midnight fingerprint), and store **per-test STD certificates** in encrypted local wallet storage.
  - View clean certificate summaries in the UI while keeping witness secrets encrypted on-device.
- **ZK Proof Generation & Verification:**
  - Select the requested STD certificate in response to a verifier's challenge.
  - Use hardware-backed keys (`iOS Secure Enclave` / `Android Keystore`) and the prover / proof server to generate a ZK proof proving the predicate, clinic key trust status, expiry, holder binding, and verifier-scoped nullifier—while selectively disclosing `nic` to the verifier.

### 2.4 Verifier Client (`client-verifier/`)
Used by authorized verifiers (clinics, trials, employers/travel screening, intake desks).
- Generate a single-use, short-lived `challenge_nonce` and specify the required predicate (e.g., `test_type == "HIV_1_2"` AND `outcome == "NON_REACTIVE"` AND `issued_within_days <= 90`).
- Perform identity confirmation (in-person visual NIC check or approved remote liveness/ID check).
- Receive the proof package directly from the patient wallet, verify:
  1. ZK proof validity & predicate satisfaction.
  2. Clinic `issuer_pub_key` was `ACTIVE` in the Trusted Clinic Registry.
  3. `challenge_nonce` matches the active session and `nullifier` has not been spent for this verifier scope.
  4. Selectively disclosed `nic` matches the verified physical/session NIC.

### 2.5 Public / Analytics Telemetry Client (`client-telemetry/`)
Read-only dashboard consuming Cardano state and aggregate metrics (never individual patient data):
- **Positive counts per disease** (numeric counts per STD category).
- **Test kit counts per clinic** (real-time/synced kit stock per STD test at each clinic).
- **Available test catalog & aggregate counters** (active clinics, total tests/certificates issued, total verifications).

---

## 3. Data Models

### 3.1 Trusted Clinic Registry Record
```json
{
  "clinic_id": "clinic_lk_014",
  "clinic_name": "Kurunegala Central Sexual Health Clinic",
  "issuer_pub_key": "0x8f91c2...e41b",
  "status": "ACTIVE",
  "registered_at": "2026-12-01T08:00:00Z",
  "updated_at": "2026-12-07T10:00:00Z"
}
```

### 3.2 Per-Test STD Credential Payload (Private Witness in Patient Wallet)
```json
{
  "credential_id": "std_cred_7f3a91c2",
  "test_type": "HIV_1_2",
  "issuer_clinic_id": "clinic_lk_014",
  "issuer_pub_key": "0x8f91c2...e41b",
  "sample_collected_at": "2026-12-07T09:00:00Z",
  "issued_at": "2026-12-07T14:30:00Z",
  "expires_at": "2027-03-07T14:30:00Z",
  "credential_nonce": "9c4e10b27a61d805",
  "nic": "199851203419",
  "nic_commitment": "poseidon_hash_of_nic_and_salt",
  "holder_pub_key": "hardware_backed_public_key",
  "lab_result": {
    "outcome": "NON_REACTIVE",
    "assay_code": "AG_AB_COMBO_4TH_GEN",
    "window_period_cleared": true
  },
  "signature": "clinic_signature_over_canonical_credential"
}
```
### 3.3 Proof Submission Package (Wallet -> Verifier Direct Session)
```json
{
  "session_id": "ver_sess_5512a",
  "challenge_nonce": "d41e9a80b32f1190",
  "disclosed_nic": "199851203419",
  "nullifier": "0x3b7a...90f1",
  "predicate_id": "HIV_1_2_NON_REACTIVE_90D",
  "zk_proof": "base64_or_hex_midnight_proof_bytes"
}
```

### 3.4 Cardano Clinic & Epidemiological State Datum
```json
{
  "clinic_id": "clinic_lk_014",
  "updated_at": "2026-12-07T14:30:00Z",
  "available_tests": ["HIV_1_2", "SYPHILIS", "CHLAMYDIA", "GONORRHEA"],
  "test_kit_counts": {
    "HIV_1_2": 48,
    "SYPHILIS": 32,
    "CHLAMYDIA": 25,
    "GONORRHEA": 19
  },
  "positive_counts_by_disease": {
    "HIV_1_2": 3,
    "SYPHILIS": 7,
    "CHLAMYDIA": 12,
    "GONORRHEA": 5,
    "HEPATITIS_B": 2,
    "HEPATITIS_C": 1
  },
  "totals": {
    "certificates_issued": 214,
    "proofs_verified": 168
  }
}
```
