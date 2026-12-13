<div align="center">

# CareLink

### Privacy-Preserving Sexual Health (STI/STD) Zero-Knowledge Credentials & Public Health Telemetry

[![Watch Demo](https://img.shields.io/badge/▶_Watch_Demo-YouTube-FF0000?style=for-the-badge&logo=youtube&logoColor=white)](https://youtu.be/whdjIqxpCj8)
[![Midnight](https://img.shields.io/badge/Midnight-Compact_0.36.1_%7C_Halo2_ZK-6366f1?style=for-the-badge)](#4-technical-overview)
[![Cardano](https://img.shields.io/badge/Cardano-Aiken_Plutus_V3_%2B_Lucid-0284c7?style=for-the-badge)](#4-technical-overview)
[![MFA](https://img.shields.io/badge/Admin_MFA-RFC_6238_TOTP-151619?style=for-the-badge)](#2-key-features)
[![Zero PII](https://img.shields.io/badge/On--Chain_PII-ZERO_RAW_NIC-22c55e?style=for-the-badge)](#4-technical-overview)
[![License](https://img.shields.io/badge/License-Apache_2.0-blue?style=for-the-badge)](./LICENSE)

*Prove a specific sexual health test result in seconds—without revealing your medical history, clinic visits, or storing your National ID on-chain—while giving public health authorities real-time, tamper-proof disease and test-kit telemetry.*

[Project Overview](#1-project-overview) ·
[Key Features](#2-key-features) ·
[Target Audience](#3-target-audience) ·
[Technical Overview](#4-technical-overview) ·
[Viability & Sustainability](#5-viability--sustainability) ·
[Setup Instructions](#6-setup-instructions) ·
[Demo Video](#7-demo-video)

</div>

---

## 1. Project Overview

### The Problem
Routine STI/STD testing and verification are trapped between **privacy, trust, and public health visibility**:

- **Stigma & Privacy Exposure:** Paper lab reports and centralized health portals reveal a patient's full testing panel, clinic visits, and National Identity Card (NIC) number—discouraging people from getting tested regularly.
- **Impersonation Fraud:** Purely anonymous test results are easily abused (*"Person A gets tested, Person B presents the negative result"*).
- **Blind Public Health Supply Chains:** Ministries of Health and regional clinics often lack real-time, tamper-proof tracking of diagnostic test-kit shortages and anonymized disease outbreaks.
- **Web3 Adoption Barriers:** Patients cannot be expected to install crypto browser extensions, manage seed phrases, or buy gas tokens just to book a clinic visit or prove a test result.

### Our Solution: CareLink
**CareLink** is a full-stack, **5-portal dual-chain healthcare platform** built on **Midnight Preprod** and **Cardano Preprod**:

- **Private Zero-Knowledge Credentials on Midnight:** Every completed test (`HIV_1_2`, `SYPHILIS`, `GONORRHEA`, `CHLAMYDIA`, `HEPATITIS_B`, `HEPATITIS_C`) produces an **independent per-test signed credential**. Patients generate real **Midnight Halo2 zero-knowledge proofs** proving only the exact predicate requested (e.g., `HIV_1_2 == NON_REACTIVE` within 90 days) while selectively disclosing their NIC off-chain to the verifier for physical ID matching—**with zero raw NICs or diagnoses ever stored on-chain**.
- **Public Numeric-Only Telemetry on Cardano (Plutus V3):** A compiled **Aiken Plutus V3 eUTXO validator** enforces tamper-proof, numeric-only disease tallies, clinic test-kit inventory counts, and aggregate issuance/verification counters on Cardano Preprod—**strictly zero patient PII**.
- **Zero-Friction Mobile Patient Experience:** Patients use a responsive PWA wallet with **zero crypto extensions and zero gas fees**, while Governance Authorities (protected by **RFC 6238 TOTP Authenticator MFA**) and Clinics sign live dual-chain transactions with **1AM Wallet**.

---

## 2. Key Features

- **Per-Test Selective Disclosure:** Proving `HIV_1_2 == NON_REACTIVE` never leaks any other test the patient has taken (e.g., a separate `SYPHILIS` result stays 100% hidden).
- **Open, Permissionless Verification:** No special verifier registration is required—anyone (from a consenting partner seeking peace of mind before an intimate interaction to a travel or clinical screening desk) can generate a single-use QR challenge and cryptographically verify a proof in seconds.
- **Anti-Impersonation & Zero-Fee Pre-Flight Rejection:** During verification, the presenter's physical NIC is matched against the selectively disclosed NIC inside the ZK proof. Mismatched NICs and replayed proofs are rejected immediately before spending any blockchain fee.
- **Verifier-Scoped Nullifier Replay Protection:** Prevents a proof from being reused while keeping a patient's proofs unlinkable across different verifiers.
- **Real Midnight Compact + Halo2 Proof Pipeline:** Executes compiled `sti_credential.compact` circuits (including an on-chain **ZK Authority Guard** on `setClinicStatus`) and generates/verifies real Halo2 proofs via the Docker Midnight Proof Server (`:6300`).
- **Live Cardano Plutus V3 eUTXO Enforcement:** Compiled Aiken validator (`clinic_telemetry.ak` → `plutus.json`) locks and spends live script UTxOs enforcing operator signatures, non-negative kit stock, and monotonically non-decreasing disease tallies.
- **Real RFC 6238 TOTP Admin MFA:** Built-in scannable `otpauth://` QR setup for Google Authenticator / Authy / Bitwarden—cryptographically verified before onboarding new clinics.
- **Pseudonymous Booking & Portable Wallet Backups:** Patients book clinic slots using rotating pseudonymous tokens (`pt_tok_...`) with zero NIC transmitted online, and can export/restore `.json` wallet backups across devices.
- **Isolated Role-Based Portals & Built-In Block Explorer:** Strict tenant isolation (`403` across clinics), a Liquid Bento UI across all 5 portals, and an integrated Block Explorer inspecting live Midnight & Cardano Preprod transactions with clickable **Cardanoscan ↗** and **Midnight Explorer ↗** links.

---

## 3. Target Audience

| Stakeholder | How They Benefit from CareLink |
| --- | --- |
| **Patients & Everyday Citizens** | Get tested without fear of data leaks or stigma; prove a specific negative result on any phone with zero crypto knowledge, zero gas fees, and full control over what is disclosed. |
| **Sexual Health Clinics & Hospitals** | Streamline appointment queues, enforce slot/daily capacities, automate kit-stock tracking with low-stock alerts, and issue tamper-proof digital credentials in one click. |
| **Ministries of Health & Epidemiologists** | Access real-time, cryptographically auditable disease positive counts and clinic kit stock levels across regions—without ever touching sensitive patient PII. |
| **Anyone Verifying Status (Partners, Individuals & Screening Desks)** | Permissionless, no-approval verification: consenting partners can privately confirm recent negative results before intimate interactions, and travel/visa or clinical trial desks can verify screening status via QR code with anti-impersonation NIC checks and instant revocation enforcement. |

---

## 4. Technical Overview

### Architecture & Dual-Chain Separation

```mermaid
flowchart LR
  subgraph Portals["5 Isolated CareLink Portals"]
    A["1. Trusted Authority<br/>(/authority · Admin + TOTP MFA)"]
    C["2. Clinic Operations<br/>(/clinic · Per-Clinic Isolated)"]
    P["3. Patient Mobile Wallet<br/>(/patient · Zero-Gas PWA)"]
    V["4. Verifier Desk<br/>(/verifier · QR & 9-Point Audit)"]
    T["5. Public Telemetry<br/>(/telemetry · Read-Only)"]
  end

  subgraph Core["Core API + Halo2 Prover"]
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

### How Midnight Is Integrated ([`sti_credential.compact`](./contracts/midnight/sti_credential.compact) & [`server/midnight-live.mjs`](./server/midnight-live.mjs))
- **Compiled Compact `0.36.1` Smart Contract (4 ZK Circuits):**
  1. `setClinicStatus(issuerPubKey, newStatus)` — Enforces an **on-chain ZK Authority Guard**: proves knowledge of private witness `local_authority_secret()` matching on-chain `authorityKey` via `persistentHash([pad(32, "carelink:authority"), authSecret]) == authorityKey` without revealing the secret.
  2. `anchorCredentialCommitment(issuerPubKey, credentialCommitment)` — Verifies the clinic is `ACTIVE` and anchors a salted 32-byte commitment (`H(nic || salt)` nested inside a 6-tuple commitment).
  3. `revokeCredential(credentialIdHash)` — Immediately invalidates compromised or erroneous credentials.
  4. `verifyCredentialPredicate(...)` — Proves commitment membership, non-revocation, `ACTIVE` clinic status, test type & outcome match, expiry, recency window, selective NIC binding, and verifier-scoped nullifier derivation:
     $$\text{nullifier} = H(\text{credNonce} \parallel \text{holderSecret} \parallel \text{verifierScope} \parallel \text{challengeNonce})$$
- **Live Halo2 Prover & 1AM Integration:** Executes compiled Compact circuits, generates real Halo2 proofs via `httpClientProvingProvider.prove(...)` on Docker `:6300`, verifies proofs via `/check`, and submits live transactions to **Midnight Preprod** through **1AM Wallet**.

### How Cardano Is Integrated ([`clinic_telemetry.ak`](./contracts/cardano/validators/clinic_telemetry.ak) → [`plutus.json`](./contracts/cardano/plutus.json) & [`server/cardano-live.mjs`](./server/cardano-live.mjs))
- **Compiled Aiken `v1.1.7` Plutus V3 Validator:**
  - **Script Hash:** `8388057921035a7a382209f27e927cda9d8f982cf934bdf29d1d36ba`
  - **Cardano Preprod Script Address:** `addr_test1wzpcspteyyp4573cygylyl5j0ndfmruc9nunf00jn5wndws6887xa`
- **On-Chain Enforced Invariants:** Continuing output must remain locked at the same Plutus V3 script address; operator `VerificationKeyHash` signature checked on clinic writes; kit counts must remain non-negative (`non_negative_counts`); disease positive counts are strictly monotonic (`monotonic_positive_counts`).
- **4 Plutus V3 Redeemers:** `UpdateCatalogAndKits`, `RecordCertificateIssued { is_positive }`, `RecordProofVerified`, and `SyncClinicStats`.
- **Live Lucid Evolution Builder:** Locks a Genesis inline-datum eUTXO (`LOCK_GENESIS_UTXO`) on first publish, then automatically spends & updates the script UTxO (`SPEND_VALIDATED_EUTXO`) on subsequent updates, alongside CIP-20 (`674`) & telemetry (`1967`) metadata with hard PII key stripping.

### Tech Stack Summary

| Layer | Technologies |
| --- | --- |
| **ZK & Privacy Chain** | Midnight Preprod, Compact `0.36.1`, Halo2 Proof Server (`midnightntwrk/proof-server`), `@midnight-ntwrk/midnight-js-*` |
| **Public Telemetry Chain** | Cardano Preprod, Aiken `v1.1.7` (Plutus V3), `@lucid-evolution/lucid`, CIP-20 (`674`) & `1967` Metadata |
| **Wallet & Auth** | 1AM Wallet (Midnight DApp Connector v4 + Cardano CIP-30), Pure Node.js RFC 6238 TOTP MFA, Salted `scrypt` RBAC |
| **Backend & Crypto** | Node.js 20+ (ESM), Native `node:crypto` (Ed25519, SHA-256, HMAC-SHA1) |
| **Frontend & Infra** | 5 Responsive Vanilla JS / PWA Portals (Liquid Bento UI), Docker & Docker Compose, Node Test Runner |

---

## 5. Viability & Sustainability

CareLink is designed from day one to transition smoothly from a hackathon prototype into a **real-world public health infrastructure**:

- **Zero-Barrier Patient Adoption:** Because patients never need wallets, seed phrases, or crypto tokens to book tests or prove results on their phones, clinics can roll out CareLink immediately alongside existing workflows without digital literacy barriers.
- **Sustainable Operating Model (B2G & B2B):**
  - **Public Health Grants & Ministry Sponsorship:** National STD/AIDS control programs and NGOs fund clinic onboarding and minimal `tADA`/`tDUST` operational sponsorships in exchange for real-time, tamper-proof epidemiological dashboards and kit-shortage alerts.
  - **Enterprise Verifier API Licensing:** While peer-to-peer personal verification remains **100% free and open**, high-volume institutional desks (travel/visa agencies, maritime/aviation employers, and clinical trial operators) can subscribe to managed verification APIs—making the network financially self-sustaining while keeping patient testing and personal checks free.
- **Regulatory Alignment by Architecture:** Because **zero raw NICs, names, or diagnoses** ever touch Midnight or Cardano, CareLink naturally aligns with **GDPR**, **HIPAA**, and national health-data protection laws—eliminating the breach liability of centralized medical databases.
- **Modular Roadmap Beyond the Hackathon:**
  - Native mobile app wrapping the Patient Wallet with **iOS Secure Enclave / Android Keystore** hardware key storage.
  - Multi-signature governance & FIDO2/YubiKey hardware keys for national health boards.
  - Expansion beyond STI/STD credentials to **vaccinations, blood-donor eligibility, and occupational health clearances** using the exact same selective-disclosure ZK architecture.

---

## 6. Setup Instructions

### Option A — One-Command Docker Setup (Recommended)

Runs **CareLink (`:8080`)** and the real **Midnight Halo2 Proof Server (`:6300`)** together:

```bash
# 1. Clone the repository
git clone https://github.com/pulinduone/unihack26.git
cd unihack26

# 2. Build and start the full stack (no .env or API keys required)
docker compose up -d --build
```

Open **`http://localhost:8080/`** in your browser.

> **Note:** If a standalone `midnight-proof-server` container is already using port `6300`, remove it once first: `docker rm -f midnight-proof-server`.

### Option B — Local Node.js Development & Testing

**Prerequisites:** Node.js v20+ and Docker (for the Midnight Proof Server).

```bash
# 1. Install dependencies
npm install

# 2. Start the Midnight Proof Server on :6300
docker run -d --name midnight-proof-server -p 6300:6300 midnightntwrk/proof-server:latest

# 3. Seed clean demo data & run automated end-to-end tests
npm run seed
npm test

# 4. Launch the unified server (:8080)
npm run start:prod
```

Open **`http://127.0.0.1:8080/`** (or run `npm start` for multi-port dev mode `:3001–:3005`).

### Connecting 1AM Wallet (Required for Live On-Chain Operations)
**1AM Wallet** is required on the **Trusted Authority**, **Clinic Operations**, and **Verification Desk** portals to sign and broadcast live transactions to **Midnight Preprod** and **Cardano Preprod** *(Patients and Public Telemetry viewers do not need a wallet)*:
1. Install and unlock the **1AM Wallet** browser extension, switch it to **Preprod**, and fund it with test **`tADA`** (Cardano) and **`tDUST`** (Midnight — if you hold `tNIGHT`, just ensure DUST generation is active in your wallet so `tDUST` is available for transaction fees).
2. Click **Connect 1AM** in the top-right bar until both status dots turn **green** (`1AM MN Live` & `1AM ADA Live`).
3. In **Trusted Authority** (`/authority/`) → **Contract & Audit Log**, confirm **Proof Server (`:6300`): ONLINE** and click **Deploy STI Contract Live to Midnight Preprod** once before onboarding or syncing clinics.

> **Before You Start Testing (Live Testnet Tip):** Because CareLink communicates directly with live **Midnight Preprod** and **Cardano Preprod** networks (real Halo2 proof generation and on-chain block confirmation), transient timing or wallet-sync errors can occasionally occur. If an operation fails, **please try retrying the action once first**; if the error persists, read the on-screen message, resolve the underlying cause (e.g., reconnecting 1AM Wallet, waiting ~15 seconds for block confirmation, or entering a fresh 6-digit TOTP code), and try again.

### Portal Directory & Default Demo Credentials

| Portal | URL (`:8080`) | Default Demo Login | What You Can Test |
| --- | --- | --- | --- |
| **Portal Directory** | `/` | *Open* | Role selection home |
| **1. Trusted Authority** | `/authority/` | `admin` / `Admin@2026` + TOTP QR | Scan Authenticator QR, deploy Midnight contract, onboard/rotate/suspend clinics |
| **2. Clinic Operations (Kurunegala)** | `/clinic/` | `clinic_lk_014` / `Clinic@014` | Manage bookings, update kit stock, check in NIC, issue per-test certificates |
| **2. Clinic Operations (Colombo)** | `/clinic/` | `clinic_lk_022` / `Clinic@022` | Demonstrates strict per-clinic isolation (`403` across clinics) |
| **3. Patient Health Wallet** | `/patient/` | *No login / No gas* | Book pseudonymously, sync passes, generate & send Halo2 ZK proofs |
| **4. Verification Desk** | `/verifier/` | *No login* | Create QR challenge, test wrong-NIC rejection, valid Halo2 verify & replay block |
| **5. Public Health Telemetry** | `/telemetry/` | *No login* | View live Cardano Plutus V3 disease tallies, kit stock & Zero-PII Block Explorer |

> **Tip for Local Testing (Verification QR & Admin MFA):**
> - **Verification QR:** When running locally on `localhost`, a phone camera cannot reach a `localhost` QR URL—simply **copy the challenge link** displayed beside the QR code and open it in **the same browser window/profile where the patient received their certificate** (it automatically pre-fills the Session ID for 1-tap proof handoff). Scanning the QR from a phone works once hosted on a LAN IP or public domain.
> - **Clinic Onboarding MFA:** If you plan to test onboarding a new clinic in **Trusted Authority** (`/authority/`), keep an authenticator app (such as Google Authenticator or Authy) handy to scan the **Authenticator QR Setup** once and enter the live 6-digit TOTP code.

> **Detailed Setup, Live Testing & Troubleshooting Guide:** For complete step-by-step instructions (including 1AM Wallet setup, TOTP QR pairing, and every positive/negative test case), see **[SETUP_AND_TESTING.md](./SETUP_AND_TESTING.md)**.

### Core End-to-End Workflow (At a Glance)

1. **Deploy & Onboard (`/authority/`):** Sign in (`admin` / `Admin@2026`), connect **1AM Wallet**, deploy `sti_credential.compact` live to Midnight Preprod, and sync or onboard a clinic (verified via real **RFC 6238 TOTP** Authenticator QR + on-chain ZK Authority Guard).
2. **Book Pseudonymously (`/patient/`):** Open the Patient Wallet (no wallet or login needed) and book an STD test using a rotating pseudonymous token (`pt_tok_...`)—zero NIC transmitted online.
3. **Check In & Issue Per-Test Certificates (`/clinic/`):** Sign in to **the same clinic the patient booked** (e.g., `clinic_lk_014` / `Clinic@014`, or your newly onboarded clinic's ID & password). **Refresh the clinic page** to load the new booking and **reconnect 1AM Wallet** (ensure both dots are green), then visually check the patient's physical NIC and issue independent per-test certificates (anchoring a salted commitment on Midnight Preprod and updating kit stock + anonymous counters on Cardano Plutus V3).
4. **Create Challenge & Verify Halo2 ZK Proof (`/verifier/` ↔ `/patient/`):** Generate a QR challenge on Verification Desk, **copy the challenge link and open it in the same browser window/profile where the patient received their certificate**, generate a real **Midnight Halo2 ZK proof** (`verifyCredentialPredicate`), and send it in 1 tap. Test **wrong-NIC rejection** (anti-impersonation), **valid 9-point verification**, and **replay protection** (spent nullifier blocked with zero fee spent).
5. **Audit Public Telemetry & Zero-PII Explorer (`/telemetry/`):** Inspect live Cardano Plutus V3 disease tallies, clinic kit stock, and open the **Block Explorer** (`Inspect Blocks ↗`) to confirm `Raw NIC On-Chain: FALSE (ZERO PII)` with direct Cardanoscan & Midnight Explorer links.

### Quick Test Verification
Run the automated end-to-end suite at any time:
```bash
npm test
```
This runs [`tests/e2e.test.mjs`](./tests/e2e.test.mjs) and verifies RBAC clinic isolation, RFC 6238 TOTP MFA rejection & acceptance, compiled Midnight Compact circuit execution, anti-impersonation NIC checks, nullifier replay protection, clinic suspension, and zero raw-NIC leakage across Midnight & Cardano.

---

## 7. Demo Video

Watch the full end-to-end live demonstration of **CareLink** (Governance + TOTP MFA, Clinic Per-Test Issuance, Patient Mobile Wallet, Halo2 ZK Proof Verification, Anti-Impersonation, Replay Protection, and Live Cardano Plutus V3 Telemetry):

<div align="center">

[![Watch CareLink Demo Video](https://img.youtube.com/vi/whdjIqxpCj8/maxresdefault.jpg)](https://youtu.be/whdjIqxpCj8)

### [▶ Watch the Full CareLink Demo on YouTube (https://youtu.be/whdjIqxpCj8)](https://youtu.be/whdjIqxpCj8)

</div>

---

<details>
<summary><strong>Repository Structure & Recompilation Commands</strong></summary>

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
│   ├── store.mjs                           # Persistent ledger state & hash-chained blocks
│   ├── cardano-live.mjs                    # Lucid Evolution + Plutus V3 eUTXO builder & 1AM CIP-30 publisher
│   └── midnight-live.mjs                   # Midnight JS SDK + Halo2 Proof Server (:6300) deploy, prove & check
├── shared/
│   ├── constants.mjs & crypto.mjs          # Ed25519 signing, salted commitments, nullifiers, RFC 6238 TOTP
│   └── browser/                            # Liquid Bento CSS, Obsidian sidebar shell, 1AM wallet adapter, Block Explorer
├── client-authority/                       # Portal 1: Trusted Authority (with TOTP QR Setup)
├── client-clinic/                          # Portal 2: Clinic Operations Console
├── client-patient/                         # Portal 3: Patient Health Wallet (PWA)
├── client-verifier/                        # Portal 4: Verification Desk
├── client-telemetry/                       # Portal 5: Public Health Telemetry Dashboard
├── tests/e2e.test.mjs                      # Full E2E automated test suite
├── Dockerfile & docker-compose.yml         # 1-command production stack (CareLink App + Midnight Proof Server)
└── .env.example                            # Environment variable template
```

- **Recompile Midnight Compact contract:** `compact compile contracts/midnight/sti_credential.compact contracts/midnight/managed/sti_credential`
- **Recompile Cardano Aiken validator:** `cd contracts/cardano && aiken build`

</details>

---

## License

This project is open-sourced under the **[Apache License 2.0](./LICENSE)**.
