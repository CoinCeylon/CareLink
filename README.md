<div align="center">

# CareLink — Privacy-Preserving STI/STD ZK Credential & Clinic Operations Suite

### Dual-Chain Healthcare Privacy Platform powered by **Midnight Preprod**, **Cardano Preprod (Plutus V3)**, and **1AM Wallet**

[![Midnight](https://img.shields.io/badge/Midnight-Compact_0.36.1_%7C_Halo2_ZK-6366f1?style=for-the-badge)](#4-technical-approach--cryptography)
[![Cardano](https://img.shields.io/badge/Cardano-Aiken_Plutus_V3_%2B_Lucid-0284c7?style=for-the-badge)](#4-technical-approach--cryptography)
[![MFA](https://img.shields.io/badge/Admin_MFA-RFC_6238_TOTP_QR-151619?style=for-the-badge)](#7-step-by-step-live-demo-walkthrough)
[![Wallet](https://img.shields.io/badge/Wallet-1AM_(Midnight_%2B_Cardano)-10b981?style=for-the-badge)](#6-connecting-1am-wallet-optional-for-live-preprod)
[![Zero PII](https://img.shields.io/badge/On--Chain_PII-ZERO_RAW_NIC-22c55e?style=for-the-badge)](#3-system-architecture--privacy-guarantees)

*Proving sexual health status with real Midnight Halo2 zero-knowledge proofs without exposing medical history — while enforcing public, numeric-only disease & test-kit telemetry on Cardano Plutus V3 with zero patient PII on-chain.*

[Quick Start](#5-quick-start--setup) ·
[Demo Walkthrough](#7-step-by-step-live-demo-walkthrough) ·
[Architecture](#3-system-architecture--privacy-guarantees) ·
[Technical Approach](#4-technical-approach--cryptography) ·
[Portals & Logins](#8-portals-urls--demo-credentials) ·
[Testing](#10-testing--troubleshooting)

</div>

---

## 1. Introduction & Problem Statement

Sexual health (STI/STD) testing and verification suffer from four conflicting real-world challenges:

1. **Stigma & Medical Privacy Leakage:** Paper certificates and centralized health databases expose full lab panels, clinic visits, and National Identity Card (NIC) numbers—discouraging routine testing.
2. **Impersonation Fraud:** Purely anonymous test results can be abused (*"Person A gets tested, Person B presents the result"*).
3. **Opaque Public Health Supply Chains:** Health ministries lack real-time, tamper-proof visibility into clinic test-kit shortages and anonymized epidemiological trends.
4. **Adoption Friction:** Patients should never need a crypto browser extension or gas tokens just to book a clinic appointment or prove a test result on their phone.

### How CareLink Solves This

**CareLink** separates private patient credentials from public health statistics across two blockchains:

- **Midnight Preprod (Private ZK Layer):** Runs our compiled Compact smart contract (`sti_credential.compact`) with a **ZK on-chain authority guard**, salted credential commitments, revocations, verifier-scoped nullifiers, and **real Halo2 proof generation & verification** via the Midnight Proof Server (`:6300`).
- **Cardano Preprod (Public Auditable Telemetry Layer):** Enforces **numeric-only** disease tallies, clinic test-kit inventory, and aggregate counters using our compiled **Aiken Plutus V3 eUTXO validator** (`clinic_telemetry.ak` → `plutus.json`) plus CIP-20 (`674`) & telemetry (`1967`) metadata via **Lucid Evolution**.
- **Zero-Friction Patient UX + Isolated Portals:** Administrators (protected by **RFC 6238 TOTP Authenticator MFA** + salted `scrypt` login) and Clinics sign live transactions with **1AM Wallet**, while patients use a mobile-ready PWA with zero crypto extensions or gas fees.

---

## 2. Key Highlights

| Feature | Implementation |
| --- | --- |
| **Real Midnight Halo2 ZK Proofs** | Executes compiled `sti_credential.compact::verifyCredentialPredicate` and generates/verifies Halo2 ZK proofs through `midnightntwrk/proof-server` (`:6300`). |
| **On-Chain ZK Authority Guard** | `setClinicStatus` enforces `persistentHash([pad(32, "carelink:authority"), local_authority_secret()]) == authorityKey` inside the ZK circuit—unauthorized callers are cryptographically rejected on-chain. |
| **Live Cardano Plutus V3 eUTXO Validator** | Compiled Aiken `v1.1.7` Plutus V3 validator (`addr_test1wzpcspteyyp4573cygylyl5j0ndfmruc9nunf00jn5wndws6887xa`) locks & spends real script UTxOs enforcing non-negative kit stock, monotonic positive counts, and operator signatures. |
| **Real RFC 6238 TOTP Admin MFA** | Pure Node.js HMAC-SHA1 TOTP with scannable `otpauth://` QR setup for Google Authenticator / Authy / Bitwarden—verified before any on-chain clinic onboarding transaction. |
| **Per-Test Selective Disclosure & Anti-Impersonation** | Each test (`HIV_1_2`, `SYPHILIS`, `GONORRHEA`, `CHLAMYDIA`, `HEPATITIS_B`, `HEPATITIS_C`) is an independent credential. Proving `HIV_1_2 == NON_REACTIVE` reveals nothing about other tests, while selectively disclosing NIC off-chain for physical ID matching. |
| **Built-In Block Explorer & Liquid Bento UI** | Modern Obsidian, Electric-Lime & Lavender UI across all 5 portals with a one-click Block Explorer inspecting live Midnight & Cardano blocks, inline datums, and zero-PII audits. |

---

## 3. System Architecture & Privacy Guarantees

```mermaid
flowchart LR
  subgraph Clients["5 CareLink Portals"]
    A["1. Trusted Authority<br/>(/authority · Admin + TOTP MFA)"]
    C["2. Clinic Operations<br/>(/clinic · Per-Clinic Isolated)"]
    P["3. Patient Mobile Wallet<br/>(/patient · Zero-Gas PWA)"]
    V["4. Verifier Desk<br/>(/verifier · QR & 9-Point Audit)"]
    T["5. Public Telemetry<br/>(/telemetry · Read-Only)"]
  end

  subgraph Core["Core Server + Halo2 Prover"]
    API["CareLink Node.js Gateway<br/>(server/prod.mjs :8080)"]
    PS["Midnight Proof Server<br/>(Docker :6300)"]
  end

  subgraph Chains["Live Preprod Blockchains (1AM Wallet)"]
    MN["Midnight Preprod<br/>sti_credential.compact<br/>(ZK Authority Guard, Commitments, Nullifiers)"]
    ADA["Cardano Preprod<br/>Aiken Plutus V3 eUTXO (plutus.json)<br/>(Numeric Tallies & Kit Inventory)"]
  end

  A --> API
  C --> API
  P <-->|"QR Challenge & 1-Tap Proof"| V
  P --> API
  V --> API
  T --> API
  API <--> PS
  API -->|"1AM balanceUnsealedTx + submitTx"| MN
  API -->|"Lucid PlutusV3 + 1AM signTx/submitTx"| ADA
```

### Strict 4-Layer Privacy Separation

| Layer | Stored / Published Data | Raw NIC / Patient PII? |
| --- | --- | --- |
| **Midnight Preprod** | `authorityKey` commitment, Trusted Clinic Registry (`ACTIVE`/`SUSPENDED`/`REVOKED`), salted credential commitments (`H(nic \|\| salt)`), revocations, verifier-scoped nullifiers | **NEVER** |
| **Cardano Preprod (Plutus V3)** | Inline `ClinicTelemetryDatum` with numeric `positive_counts_by_disease`, `test_kit_counts`, `available_tests`, aggregate `certificates_issued` & `proofs_verified` (plus hard PII key stripping on metadata) | **NEVER** |
| **Patient Phone / Browser** | Per-test signed STD certificates, private witness salt, holder keypair, portable `.json` backup | **On-device only** |
| **Direct Patient → Verifier** | ZK Proof Package (`halo2` + `disclosed_nic`) matched visually against physical NIC | **Session-only (off-chain)** |

---

## 4. Technical Approach & Cryptography

### 4.1 Midnight Compact ZK Smart Contract ([`sti_credential.compact`](./contracts/midnight/sti_credential.compact))
Compiled with **Compact `0.36.1`** into Halo2 prover/verifier keys (`contracts/midnight/managed/sti_credential/`):
- **`setClinicStatus(issuerPubKey, newStatus)`:** Proves knowledge of private witness `local_authority_secret()` matching on-chain `authorityKey` (`persistentHash([pad(32, "carelink:authority"), authSecret]) == authorityKey`) before mutating `clinicRegistry`.
- **`anchorCredentialCommitment(issuerPubKey, credentialCommitment)`:** Verifies issuing clinic is `ACTIVE` and anchors the 32-byte salted commitment.
- **`revokeCredential(credentialIdHash)`:** Immediately revokes a credential commitment hash.
- **`verifyCredentialPredicate(...)`:** Evaluates private holder witnesses without revealing them on-chain:
  - Binds selectively disclosed NIC to salted commitment: $\text{nicCommitment} = H(\text{nicBytes} \parallel \text{nicSalt})$.
  - Proves commitment membership, non-revocation, `ACTIVE` clinic status, test type & outcome match, expiry, and recency window.
  - Derives and spends a verifier-scoped nullifier for replay protection and cross-verifier unlinkability:
    $$\text{nullifier} = H(\text{credNonce} \parallel \text{holderSecret} \parallel \text{verifierScope} \parallel \text{challengeNonce})$$
- **Live Prover Integration ([`server/midnight-live.mjs`](./server/midnight-live.mjs)):** Executes the compiled Compact contract, extracts the serialized proof preimage (`proofDataIntoSerializedPreimage`), generates real Halo2 proof bytes via `httpClientProvingProvider.prove(...)` on `:6300`, and verifies them via `httpClientProvingProvider.check(...)`.

### 4.2 Cardano Plutus V3 Aiken Validator ([`clinic_telemetry.ak`](./contracts/cardano/validators/clinic_telemetry.ak) → [`plutus.json`](./contracts/cardano/plutus.json))
- **Compiled Script Hash:** `8388057921035a7a382209f27e927cda9d8f982cf934bdf29d1d36ba`
- **Cardano Preprod Script Address:** `addr_test1wzpcspteyyp4573cygylyl5j0ndfmruc9nunf00jn5wndws6887xa`
- **On-Chain Enforced Invariants:**
  - Continuing output must stay locked at the **same Plutus V3 script address**.
  - Operator signature check (`tx.extra_signatories` contains `clinic_operator_vkh`).
  - Non-negative kit inventory (`non_negative_counts`) and monotonically non-decreasing positive counts (`monotonic_positive_counts`).
  - Supports 4 redeemers: `UpdateCatalogAndKits`, `RecordCertificateIssued { is_positive }`, `RecordProofVerified`, and `SyncClinicStats`.
- **Live Transaction Builder ([`server/cardano-live.mjs`](./server/cardano-live.mjs)):** Locks a Genesis inline-datum UTxO (`LOCK_GENESIS_UTXO`) on first publish, then automatically spends & updates the script UTxO (`SPEND_VALIDATED_EUTXO`) on subsequent updates via Lucid Evolution + 1AM CIP-30.

### 4.3 Security & Access Control
- **Admin TOTP MFA:** Pure Node.js RFC 6238 HMAC-SHA1 TOTP ([`shared/crypto.mjs`](./shared/crypto.mjs)) with ±30s clock-skew window, enforced on clinic onboarding and pre-checked before wallet prompts.
- **Tenant-Isolated RBAC:** Salted `scrypt` passwords + Bearer session tokens isolate Governance (`AUTHORITY`) from each Clinic (`403 Forbidden` across clinics) and isolate each Verifier Desk via `X-Verifier-Key`.

---

## 5. Quick Start & Setup

### Option A — One-Command Docker Setup (Recommended)

Runs **CareLink (`:8080`)** and the real **Midnight Halo2 Proof Server (`:6300`)** together:

```bash
# 1. Clone the repository
git clone https://github.com/pulinduone/unihack26.git
cd unihack26

# 2. (Optional) Copy environment template if adding a Blockfrost API key
cp .env.example .env

# 3. Build and launch both services
docker compose up -d --build
```

Open **`http://localhost:8080/`** in your browser.

> **Tip:** If you already have a standalone `midnight-proof-server` container on port `6300`, remove it once first: `docker rm -f midnight-proof-server`.  
> **Rebuilding after code edits:** Run `docker compose up -d --build app` (reuses cached Node/npm layers—takes ~2 seconds with zero downloads).

### Option B — Local Node.js Setup (Without Docker for App)

**Prerequisites:** Node.js v20+ (and Docker if you want the live Halo2 Proof Server on `:6300`).

```bash
# 1. Install dependencies
npm install

# 2. (Recommended) Start the Midnight Proof Server on :6300
docker run -d --name midnight-proof-server -p 6300:6300 midnightntwrk/proof-server:latest

# 3. Seed clean demo data & run automated E2E tests
npm run seed
npm test

# 4. Start the unified single-port server (:8080)
npm run start:prod
```

Open **`http://127.0.0.1:8080/`** (or run `npm start` for multi-port dev mode `:3001–:3005`).

### Optional: Testing QR Scanning with a Real Phone (Same Wi-Fi)
1. Find your PC's LAN IP (`hostname -I` on Linux / `ipconfig` on Windows, e.g., `192.168.1.42`).
2. Open **`http://192.168.1.42:8080/verifier/`** on your PC (using your LAN IP instead of `localhost` makes generated QR codes reachable by your phone).
3. Allow port `8080` through your firewall if needed (`sudo ufw allow 8080/tcp`).

---

## 6. Connecting 1AM Wallet (Optional for Live Preprod)

CareLink works in **two modes**:
- **Prototype Mode (Zero Setup):** Works immediately out of the box with no browser extension and no gas fees—ideal for quick evaluation.
- **Live Preprod Mode (Real Blockchain Transactions):**
  1. Install the **1AM Wallet** browser extension, unlock it, and switch it to **Preprod** (funded with test `tADA` and `tDUST`).
  2. Click **Connect 1AM** in the top-right bar until both status dots turn **green** (`1AM MN Live` & `1AM ADA Live`).
  3. **One-Time Live Midnight Deploy:** In **Trusted Authority** (`/authority/`) → **Contract & Audit Log**, confirm **Proof Server (`:6300`): ONLINE** and click **Deploy STI Contract Live to Midnight Preprod**.

---

## 7. Step-by-Step Live Demo Walkthrough

Follow these 7 quick phases to demonstrate every feature end-to-end:

### Phase 1 — Admin Login, TOTP Authenticator MFA & Clinic Onboarding (`/authority/`)
1. Open **`http://localhost:8080/authority/`**, click **Fill Demo Admin Credentials** (`admin` / `Admin@2026`), and sign in.
2. *(Optional for Live Mode)* Click **Connect 1AM** and deploy the Midnight contract under **Contract & Audit Log**.
3. Open **Onboard New Clinic** and click **Show Authenticator QR Setup (Google Auth / Authy)**:
   - Scan the QR code once with **Google Authenticator** (or Authy) on your phone.
4. Enter a new clinic: **Clinic ID:** `clinic_lk_035` · **Location:** `Kandy, Sri Lanka` · **Name:** `Kandy Teaching Hospital STD Clinic`.
5. *(Try a wrong 6-digit MFA code first to see immediate `403` rejection with zero wallet popup!)*
6. Enter the **live 6-digit code** from your Authenticator app and click **Register Clinic On-Chain**.
   - Midnight `setClinicStatus` verifies the ZK authority guard on-chain; Cardano locks the Genesis Plutus V3 eUTXO.

### Phase 2 — Clinic Catalog & Kit Inventory (`/clinic/`)
1. Open **`http://localhost:8080/clinic/`** and sign in (`clinic_lk_014` / `Clinic@014`, or your newly onboarded `clinic_lk_035`).
2. Go to **Catalog, Kits & Cardano Stats**, toggle available tests, add `+25` kits for `HIV_1_2`, and click **Publish Clinic Stats to Cardano Preprod**.

### Phase 3 — Pseudonymous Patient Booking (`/patient/`)
1. Open **`http://localhost:8080/patient/`** (on your phone or a second browser tab). Notice your **Pseudonymous Booking Token** (`pt_tok_...`)—no NIC is sent during booking.
2. Under **Book a Test**, book `HIV_1_2` at your clinic for an open time slot.
3. *(Optional)* Click **Save Wallet Backup (`.json`)** to test portable on-device backup & restore.

### Phase 4 — Physical NIC Check-In & Independent Per-Test Issuance (`/clinic/`)
1. Return to **Clinic Operations** → **Appointments & Queue** → click **Check-In**, then **Issue Cert**.
2. Set **Outcome:** `NON_REACTIVE`, **Patient Physical NIC:** `199912345678`, and click **Sign & Issue Per-Test Certificate**.
3. Issue a **second independent certificate** for the same patient (`SYPHILIS` / `REACTIVE`)—Cardano's anonymous `SYPHILIS` count increments by `+1` with zero patient identity attached.

### Phase 5 — QR Challenge, Halo2 ZK Proof, Anti-Impersonation & Replay Protection (`/verifier/` & `/patient/`)
1. In **Verification Desk** (`/verifier/`), click **HIV Negative (90d)** → **Generate Challenge & QR Code**.
2. In **Patient Wallet** (`/patient/`), click **Sync Issued Certificates**, select the `HIV_1_2` pass (notice `SYPHILIS` is never disclosed!), enter or scan the Session ID, click **Generate ZK Proof Package**, and tap **Send Proof Directly to Verifier Desk**.
3. Back on **Verification Desk** → **Session History** → click **Load Phone Proof**:
   - **Anti-Impersonation Check:** Enter wrong NIC (`199900000000`) → **REJECTED** (`disclosed_nic_match: FAIL`, zero fee spent).
   - **Valid Halo2 Verification:** Enter matching NIC (`199912345678`) → all 9 checks **PASS** (including `halo2_compact_circuit_valid` on `MIDNIGHT_HALO2_PROOF_SERVER`).
   - **Replay Protection Check:** Click **Verify** again with the same proof → **REJECTED** (`nullifier_unspent: FAIL`).

### Phase 6 — Clinic Suspension Enforcement (`/authority/` → `/verifier/`)
1. In **Trusted Authority**, click **Suspend** on the issuing clinic.
2. Generate a fresh proof from that clinic's certificate and submit it to Verifier Desk → **REJECTED** (`clinic_key_active: FAIL`).

### Phase 7 — Public Telemetry & Zero-PII Block Explorer (`/telemetry/`)
1. Open **Public Telemetry** (`/telemetry/`) to inspect live disease tallies, clinic kit inventory, and on-chain transactions.
2. Click **Inspect Blocks ↗** (in the lime sidebar card) or **View Block** on any transaction to verify **`Raw NIC On-Chain: FALSE (ZERO PII)`** and open live Cardanoscan / Midnight Explorer links.

---

## 8. Portals, URLs & Demo Credentials

| Portal | URL (`:8080`) | Default Demo Login | Scope |
| --- | --- | --- | --- |
| **Portal Directory** | `/` | *Open* | Role selection landing page |
| **1. Trusted Authority** | `/authority/` | `admin` / `Admin@2026` + TOTP QR | Deploy Midnight contract, onboard/rotate/suspend/revoke clinics |
| **2. Clinic Operations (Kurunegala)** | `/clinic/` | `clinic_lk_014` / `Clinic@014` | Isolated to `clinic_lk_014` bookings, kits & certificate issuance |
| **2. Clinic Operations (Colombo)** | `/clinic/` | `clinic_lk_022` / `Clinic@022` | Isolated to `clinic_lk_022` bookings, kits & certificate issuance |
| **3. Patient Health Wallet** | `/patient/` | *No login / No gas* | Pseudonymous booking, `.json` backup, Halo2 ZK proof handoff |
| **4. Verification Desk** | `/verifier/` | *No login* | QR challenge, 9-point cryptographic & physical NIC verification |
| **5. Public Health Telemetry** | `/telemetry/` | *No login* | Read-only Cardano numeric disease & kit inventory analytics |

---

## 9. Repository Structure

```text
├── contracts/
│   ├── midnight/
│   │   ├── sti_credential.compact          # Midnight Compact contract (4 ZK circuits + ZK authority guard)
│   │   └── managed/sti_credential/         # Compiled Halo2 prover/verifier keys & JS bindings
│   └── cardano/
│       ├── aiken.toml                      # Plutus V3 Aiken project manifest
│       ├── validators/clinic_telemetry.ak  # Numeric-only Plutus V3 eUTXO validator
│       └── plutus.json                     # Compiled CIP-57 Plutus V3 blueprint
├── server/
│   ├── index.mjs                           # Core REST API (Auth, TOTP MFA, Authority, Clinic, Patient, Verifier, Telemetry)
│   ├── prod.mjs                            # Single-port production gateway (:8080) & Portal Directory
│   ├── store.mjs                           # Persistent JSON ledger state & hash-chained blocks
│   ├── cardano-live.mjs                    # Lucid Evolution + Plutus V3 eUTXO builder & 1AM CIP-30 publisher
│   └── midnight-live.mjs                   # Midnight JS SDK + Halo2 Proof Server (:6300) deploy, prove & check
├── shared/
│   ├── constants.mjs & crypto.mjs          # Ed25519 signing, salted commitments, nullifiers, RFC 6238 TOTP
│   └── browser/                            # Flux Liquid Bento CSS, Obsidian sidebar shell, 1AM wallet adapter, Block Explorer
├── client-authority/                       # Portal 1: Trusted Authority (with TOTP QR Setup)
├── client-clinic/                          # Portal 2: Clinic Operations Console
├── client-patient/                         # Portal 3: Patient Health Wallet (PWA)
├── client-verifier/                        # Portal 4: Verification Desk
├── client-telemetry/                       # Portal 5: Public Health Telemetry Dashboard
├── tests/e2e.test.mjs                      # Automated E2E suite (RBAC, TOTP MFA, Halo2 Compact circuit, zero-PII)
├── Dockerfile & docker-compose.yml         # 1-command stack (CareLink App + Midnight Proof Server)
└── .env.example                            # Environment variable template
```

---

## 10. Testing & Troubleshooting

### Useful Commands

| Command | Purpose |
| --- | --- |
| `npm test` | Runs [`tests/e2e.test.mjs`](./tests/e2e.test.mjs) — verifies RBAC clinic isolation, RFC 6238 TOTP MFA rejection & acceptance, real Compact circuit execution, anti-impersonation, nullifier replay protection, clinic suspension, and zero-NIC leakage. |
| `npm run seed` | Resets `server/data/ledger-state.json` to a clean demo seed (2 active clinics + pre-seeded demo patient `NIC: 199851203419`). |
| `compact compile contracts/midnight/sti_credential.compact contracts/midnight/managed/sti_credential` | Recompiles the Midnight Compact contract & Halo2 keys after edits. |
| `cd contracts/cardano && aiken build` | Recompiles `clinic_telemetry.ak` into `plutus.json` (Plutus V3). |

### Common Troubleshooting
- **`Midnight coinPublicKey and encryptionPublicKey from 1AM wallet are required`:** Unlock 1AM Wallet, switch to **Midnight Preprod**, click **Connect 1AM**, and confirm the **1AM Midnight** dot is **green (`1AM MN Live`)** before deploying or calling a contract.
- **`Invalid 6-digit TOTP Authenticator MFA code`:** Click **Show Authenticator QR Setup** in `/authority/` → **Onboard New Clinic**, scan it into Google Authenticator / Authy, and enter the current rolling 6-digit code.
- **Proof Server shows `OFFLINE`:** Check `docker ps` and `docker compose logs proof-server` to ensure port `6300` is running.
- **Port `6300` already in use:** Stop any standalone proof server first with `docker rm -f midnight-proof-server`.
