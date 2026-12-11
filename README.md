<div align="center">

# CareLink — Privacy-Preserving STI/STD ZK Credential & Clinic Operations Suite

### Dual-Chain Healthcare Privacy Platform powered by **Midnight Preprod**, **Cardano Preprod**, and **1AM Wallet**

[![Midnight](https://img.shields.io/badge/Midnight-Compact_0.36.1_%7C_Preprod-6366f1?style=for-the-badge)](#4-technical-approach--cryptography)
[![Cardano](https://img.shields.io/badge/Cardano-Aiken_%2B_Lucid_Evolution-0284c7?style=for-the-badge)](#4-technical-approach--cryptography)
[![Wallet](https://img.shields.io/badge/Wallet-1AM_(Midnight_%2B_Cardano)-10b981?style=for-the-badge)](#6-connecting-1am-wallet--deploying-live)
[![Docker](https://img.shields.io/badge/Deploy-Docker_Compose_1--Command-f59e0b?style=for-the-badge)](#5-quick-start--setup)
[![Zero PII](https://img.shields.io/badge/On--Chain_PII-ZERO_RAW_NIC-22c55e?style=for-the-badge)](#3-system-architecture--privacy-guarantees)

*Proving sexual health status without exposing medical history — while giving public health authorities real-time, auditable disease and test-kit telemetry with zero patient PII on-chain.*

[Overview](#1-introduction--problem-statement) ·
[Architecture](#3-system-architecture--privacy-guarantees) ·
[Technical Approach](#4-technical-approach--cryptography) ·
[Quick Start](#5-quick-start--setup) ·
[Demo Walkthrough](#8-end-to-end-7-phase-demo-walkthrough) ·
[Testing](#10-testing-maintenance--troubleshooting)

</div>

---

## 1. Introduction & Problem Statement

Sexual health (STI/STD) testing and verification face four deeply conflicting real-world challenges:

1. **Stigma & Medical Privacy Leakage:** Paper certificates and centralized health portals expose full lab panels, clinic visits, and National Identity Card (NIC) numbers—discouraging routine testing.
2. **Impersonation Fraud:** Purely anonymous test results can be abused (*"Person A gets tested, Person B presents the result"*).
3. **Opaque Public Health Supply Chains:** Health ministries lack real-time, tamper-proof visibility into clinic test-kit shortages and anonymized disease trends.
4. **Mobile & UX Friction:** Requiring patients to hold crypto gas tokens or download heavy zero-knowledge prover keys on mobile phones breaks real-world adoption.

### Our Solution

This project delivers a complete, **5-client privacy-preserving STI/STD testing, verifiable credential, and clinic telemetry suite** using a **strict dual-chain architecture**:

- **Midnight Preprod (Private ZK Layer):** Anchors the Trusted Clinic Registry, salted per-test credential commitments, revocation sets, and verifier-scoped nullifiers—enabling **zero-knowledge predicate proofs with selective NIC disclosure**.
- **Cardano Preprod (Public Auditable Telemetry Layer):** Publishes **numeric-only** disease positive tallies, clinic test-kit inventory counts, available test catalogs, and aggregate issuance/verification totals via **Lucid Evolution** (CIP-20 `674` & telemetry `1967` metadata) backed by a **Plutus V3 Aiken** validator specification.
- **1AM Wallet + Mobile-Ready PWA:** Governance authorities, clinics, and verifiers sign live transactions using **1AM Wallet** (Midnight DApp Connector + Cardano CIP-30), while patients book pseudonymously, store portable `.json` wallet backups, and submit 1-tap QR proofs from any mobile browser without needing a browser extension or gas fees.

---

## 2. Key Features at a Glance

| Capability | Description |
| --- | --- |
| **Per-Test Selective Disclosure** | Every test (`HIV_1_2`, `SYPHILIS`, `GONORRHEA`, `CHLAMYDIA`, `HEPATITIS_B`, `HEPATITIS_C`) produces an independent signed credential. Proving `HIV_1_2 == NON_REACTIVE` reveals nothing about any other test. |
| **Anti-Impersonation without On-Chain PII** | Raw NICs are never stored on Midnight or Cardano. During verification, the NIC is selectively disclosed off-chain inside the ZK proof package so the verifier matches it against the holder's physical ID. |
| **Verifier-Scoped Nullifiers** | Prevents replay attacks within a session while keeping proofs unlinkable across different verifiers. |
| **Live Dual-Chain Signing (1AM Wallet)** | Supports one-click Midnight Compact contract deployment (via Docker Proof Server `:6300`) and live Cardano Preprod telemetry transactions, with graceful Prototype Mode fallback for mobile/offline testing. |
| **Isolated Role-Based Access Control** | Salted `scrypt` authentication with Bearer tokens isolates each clinic (`403` across clinics) from governance administration and open patient/verifier portals. |
| **Built-In Advanced Block Explorer** | Accessible from every portal's top bar to inspect Midnight & Cardano block headers, hash chains, inline datums, privacy audits, and Cardanoscan links. |

---

## 3. System Architecture & Privacy Guarantees

```mermaid
flowchart LR
  subgraph Clients["5 Connected Clients"]
    A["1. Trusted Authority<br/>(/authority)"]
    C["2. Clinic Operations<br/>(/clinic)"]
    P["3. Patient Mobile Wallet<br/>(/patient)"]
    V["4. Verifier Desk<br/>(/verifier)"]
    T["5. Public Telemetry<br/>(/telemetry)"]
  end

  subgraph Core["Core Server + ZK Prover"]
    API["Node.js API & Gateway<br/>(server/prod.mjs)"]
    PS["Midnight Proof Server<br/>(Docker :6300)"]
  end

  subgraph Chains["Live Preprod Blockchains (1AM Wallet)"]
    MN["Midnight Preprod<br/>sti_credential.compact<br/>(Registry, Commitments, Nullifiers)"]
    ADA["Cardano Preprod<br/>Metadata 674/1967 + Aiken Spec<br/>(Numeric Tallies & Kit Stock)"]
  end

  A --> API
  C --> API
  P <-->|"QR Challenge & 1-Tap Proof"| V
  P --> API
  V --> API
  T --> API
  API <--> PS
  API -->|"1AM balanceUnsealedTx + submitTx"| MN
  API -->|"1AM signTx + submitTx"| ADA
```

### Strict 4-Layer Privacy Separation

| Layer | Stored / Published Data | Raw NIC / Patient PII? |
| --- | --- | --- |
| **Midnight Preprod** | Trusted Clinic Registry (`issuer_pub_key`, `ACTIVE` / `SUSPENDED` / `REVOKED`), salted credential commitments (`H(nic \|\| salt)`), revocation set, verifier-scoped nullifiers | **NEVER** |
| **Cardano Preprod** | Numeric `positive_counts_by_disease`, `test_kit_counts`, `available_tests`, aggregate `certificates_issued` & `proofs_verified` (hard PII key stripping enforced before signing) | **NEVER** |
| **Patient Phone / Browser** | Per-test signed STD certificates, private witness salt, holder keypair, portable `.json` backup | **On-device only** |
| **Direct Patient → Verifier** | ZK Proof Package with selectively disclosed `disclosed_nic` matched visually against physical NIC | **Session-only (off-chain)** |

---

## 4. Technical Approach & Cryptography

### 4.1 Midnight Compact ZK Smart Contract ([`sti_credential.compact`](./contracts/midnight/sti_credential.compact))

Compiled with **Compact `0.36.1`** into Halo2 prover/verifier keys and JS bindings, the contract exposes **4 zero-knowledge circuits** over public ledger state (`clinicRegistry`, `credentialCommitments`, `revokedCredentials`, `spentNullifiers`, `totalCommitments`, `totalVerifications`):

1. **`setClinicStatus(issuerPubKey, newStatus)`** — Authority-controlled clinic onboarding, key rotation, suspension, and revocation.
2. **`anchorCredentialCommitment(issuerPubKey, credentialCommitment)`** — Verifies the issuing clinic is `ACTIVE` and anchors a salted 32-byte commitment on-chain.
3. **`revokeCredential(credentialIdHash)`** — Immediately invalidates a compromised or erroneous certificate.
4. **`verifyCredentialPredicate(...)`** — Evaluates private witnesses supplied by the holder without revealing them on-chain:
   - **Salted Identity Binding:** Binds the selectively disclosed NIC to the private witness NIC and recomputes:
     $$\text{nicCommitment} = H(\text{nicBytes} \parallel \text{nicSalt})$$
   - **Credential Integrity:** Recomputes the 6-tuple credential commitment `H(credId, testTypeHash, outcomeHash, issuerPubKey, nicCommitment, credNonce)` and proves membership in `credentialCommitments` and non-membership in `revokedCredentials`.
   - **Trust & Predicate Checks:** Confirms the issuing clinic is `ACTIVE`, `test_type` and `outcome` match the verifier's required predicate, the certificate is unexpired (`currentTimestamp < expiresAt`), and it falls within the recency window (`currentTimestamp - issuedAt <= maxAgeSeconds`).
   - **Replay Protection & Unlinkability:** Derives and spends a verifier-scoped nullifier:
     $$\text{nullifier} = H(\text{credNonce} \parallel \text{holderSecret} \parallel \text{verifierScope} \parallel \text{challengeNonce})$$

### 4.2 Cardano Plutus V3 Validator & Live Telemetry ([`clinic_telemetry.ak`](./contracts/cardano/validators/clinic_telemetry.ak))

- **On-Chain Invariants (Aiken / Plutus V3):** `ClinicTelemetryDatum` stores only `clinic_id`, `clinic_operator_vkh`, `updated_at`, `available_tests`, `test_kit_counts`, `positive_counts_by_disease`, and `totals`. The validator enforces:
  - Operator signature verification (`tx.extra_signatories` contains `clinic_operator_vkh`).
  - Non-negative kit inventory counts (`non_negative_counts`).
  - Monotonically non-decreasing disease positive tallies (`monotonic_positive_counts`).
  - Exact `+1` increments on `RecordCertificateIssued` and `RecordProofVerified`.
- **Live Preprod Publishing ([`server/cardano-live.mjs`](./server/cardano-live.mjs)):** Builds unsigned Cardano transactions with **Lucid Evolution**, strips any forbidden PII keys (`nic`, `patient_name`, `private_key`, etc.) prior to serialization, and publishes CIP-20 (`674`) + structured telemetry (`1967`) metadata signed via **1AM Wallet (CIP-30)**.

### 4.3 Hybrid On-Chain / Off-Chain Design & Security

- **Why Bookings & Delivery Stay Off-Chain:** Appointment bookings use pseudonymous booking tokens (`pt_tok_...`), keeping scheduling metadata off public ledgers and preventing timing correlation.
- **Zero-Friction Mobile Proving:** Offloading heavy Halo2 key material (~44 MB) from mobile browsers to the local/gateway proof pipeline lets patients generate and present proofs on any smartphone without holding `tDUST`.
- **8-Point Cryptographic Verification:** Every verifier check validates: (1) ZK proof signature & envelope integrity, (2) Midnight commitment anchor, (3) non-revocation, (4) `ACTIVE` clinic registry status, (5) test type & outcome predicate, (6) expiry & recency window, (7) unspent verifier-scoped nullifier, and (8) physical NIC match against `disclosed_nic`.

### 4.4 Tech Stack

| Layer | Technologies |
| --- | --- |
| **ZK & Privacy Chain** | Midnight Preprod, Compact `0.36.1`, Halo2 Proof Server (`midnightntwrk/proof-server`), `@midnight-ntwrk/midnight-js-*` |
| **Public Telemetry Chain** | Cardano Preprod, Aiken (Plutus V3), `@lucid-evolution/lucid`, CIP-20 (`674`) & Telemetry (`1967`) Metadata |
| **Wallet Integration** | 1AM Wallet (Midnight DApp Connector v4 + Cardano CIP-30) |
| **Backend & Crypto** | Node.js 20+ (ESM), Native `node:crypto` (Ed25519, SHA-256, salted `scrypt`), Persistent Hash-Chained Ledger Store |
| **Frontend Clients** | 5 Vanilla JS / Responsive PWA Portals + Unified Shared UI & Built-In Block Explorer |
| **Infrastructure & QA** | Docker & Docker Compose, Automated Node Test Runner (`tests/e2e.test.mjs`) |

---

## 5. Quick Start & Setup

### Prerequisites

- **Docker & Docker Compose** *(required for the Midnight Proof Server and recommended for 1-command launch)*
- **Node.js v20+** *(only needed for local development without Docker)*
- *(Optional for live blockchain signing)* **1AM Wallet** browser extension switched to **Preprod** with test `tADA` and `tDUST`

### Option A — One-Command Production Stack (Recommended)

Runs the unified single-port web application + Core API (`:8080`) alongside the real `midnightntwrk/proof-server` (`:6300`):

```bash
# 1. (Optional) Copy environment template if configuring a Blockfrost API key or custom port
cp .env.example .env

# 2. Build and start the full stack
docker compose up -d --build
```

Open **`http://localhost:8080/`** in your browser.

> **Note:** If you previously started a standalone `midnight-proof-server` container on port `6300`, stop it first with `docker rm -f midnight-proof-server`.

### Option B — Local Node.js Development

```bash
# 1. Install dependencies (Lucid Evolution + Midnight JS SDK)
npm install

# 2. Start the Midnight Proof Server on :6300
docker run -d --name midnight-proof-server -p 6300:6300 midnightntwrk/proof-server:latest

# 3. Seed clean demo data & run automated end-to-end tests
npm run seed
npm test

# 4. Launch either single-port (:8080) or multi-port dev mode (:3001–:3005 + API :4000)
npm run start:prod   # Unified portal at http://127.0.0.1:8080
# OR
npm start            # Multi-port dev mode (also prints LAN URLs for mobile testing)
```

### Environment Variables (`.env.example`)

| Variable | Default | Description |
| --- | --- | --- |
| `HOST` | `0.0.0.0` | Server bind address |
| `PORT` | `8080` | Unified gateway port |
| `MIDNIGHT_PROOF_SERVER_URL` | `http://localhost:6300` | Midnight Halo2 Proof Server endpoint (`http://proof-server:6300` in Docker) |
| `MIDNIGHT_NETWORK` | `preprod` | Target Midnight network (`preprod` / `preview` / `mainnet`) |
| `CARDANO_NETWORK` | `preprod` | Target Cardano network (`preprod` / `preview` / `mainnet`) |
| `BLOCKFROST_API_KEY` | *(empty)* | Optional Blockfrost key for live Cardano UTxO queries |

---

## 6. Connecting 1AM Wallet & Deploying Live

Every client includes a unified **1AM Wallet** bar in the top-right corner:

1. Unlock the **1AM Wallet** browser extension on **Preprod** (funded with test `tADA` and `tDUST`).
2. Click **Connect 1AM (Both)** (or connect **1AM Midnight** and **1AM Cardano** individually):
   - **1AM Midnight (`window.midnight`):** Connects via Midnight DApp Connector v4 → status dot turns green (`1AM MN Live`).
   - **1AM Cardano (`window.cardano['1am']`):** Connects via CIP-30 → status dot turns green (`1AM ADA Live`).
   - **Mobile / No Extension Mode:** Automatically falls back to **Prototype Mode (`Proto`)** so patients and evaluators can test the entire flow without extensions or gas fees.

### One-Time Live Midnight Contract Deployment

1. Open **Trusted Authority** (`/authority/`) and sign in.
2. Confirm **Proof Server (`:6300`): ONLINE** is green.
3. Click **Deploy STI Contract Live to Midnight Preprod** and approve in **1AM Wallet**.
4. Subsequent clinic registrations and certificate anchors will generate real Halo2 proofs via `:6300`, balance via `1AM.balanceUnsealedTransaction()`, and submit live to **Midnight Preprod**.

---

## 7. Connected Portals & Default Demo Credentials

### Client URLs

| # | Portal | Single-Port (`:8080`) | Multi-Port Dev (`npm start`) | Core Responsibilities |
| --- | --- | --- | --- | --- |
| **1** | **Trusted Authority** | `/authority/` | `http://127.0.0.1:3001` | Deploy Midnight contract, onboard clinics, rotate/suspend/revoke keys, inspect governance audit log. |
| **2** | **Clinic Operations** | `/clinic/` | `http://127.0.0.1:3002` | Manage available STD tests, kit stock (low-stock alerts `<= 10`), check in bookings, sign & issue per-test certificates. |
| **3** | **Patient Mobile Wallet** | `/patient/` | `http://127.0.0.1:3003` | Mobile-ready PWA for pseudonymous booking, `.json` wallet backup/restore, certificate sync, and 1-tap ZK proof handoff. |
| **4** | **Verifier Desk** | `/verifier/` | `http://127.0.0.1:3004` | Issue single-use `challenge_nonce` + QR code, load phone proofs in 1 click, run 8-point cryptographic & NIC-match verification. |
| **5** | **Public Telemetry** | `/telemetry/` | `http://127.0.0.1:3005` | Read-only Cardano epidemiological dashboard: disease tallies, clinic kit stock, UTxO refs & tx history (zero PII). |
| — | **Block Explorer** | Topbar button | Topbar button | Inspect Midnight & Cardano blocks, hash chains, inline datums, zero-PII audits, and explorer links. |

### Role-Based Access Control (Demo Seed Credentials)

| Portal | Username | Default Password | Access Scope |
| --- | --- | --- | --- |
| **Health Governance Administration** (`/authority/`) | `admin` | `Admin@2026` | Full governance: contract deploy, clinic lifecycle, demo state reset. |
| **Clinic Operations — Kurunegala** (`/clinic/`) | `clinic_lk_014` | `Clinic@014` | Strictly isolated to `clinic_lk_014` (`403` on other clinics). |
| **Clinic Operations — Colombo** (`/clinic/`) | `clinic_lk_022` | `Clinic@022` | Strictly isolated to `clinic_lk_022` (`403` on other clinics). |
| **Newly Onboarded Clinics** (`/clinic/`) | `<clinic_id>` | Set during onboarding | Auto-provisioned by Admin upon onboarding (displayed once in receipt). |
| **Public Services** (`/patient/`, `/verifier/`, `/telemetry/`) | *No login required* | — | Open access for patients, verification desks, and public telemetry. |

---

## 8. End-to-End 7-Phase Demo Walkthrough

### Phase 1 — Authority Onboarding (`/authority/`)
1. Sign in (`admin` / `Admin@2026`), connect **1AM Wallet**, and *(optional)* deploy the Midnight contract live.
2. Onboard a new clinic: **Clinic ID:** `clinic_lk_035` · **Location:** `Kandy, Sri Lanka` · **Name:** `Kandy Teaching Hospital STD Clinic`.
3. Click **Register Clinic on Midnight + Cardano**, approve in 1AM Wallet, and inspect the live transaction via **Cardanoscan ↗** or **LIVE Cardano Block**.
4. *(Optional)* Test **Rotate Key** on `clinic_lk_035` to verify on-chain key rotation.

### Phase 2 — Clinic Catalog & Kit Inventory (`/clinic/`)
1. Sign in to `clinic_lk_035` (or `clinic_lk_014`).
2. Toggle `HIV_1_2`, `SYPHILIS`, and `CHLAMYDIA`, then click **Update Clinic Catalog on Cardano**.
3. Under **Test Kit Inventory**, add `+25` kits for `HIV_1_2` and publish to Cardano.

### Phase 3 — Pseudonymous Patient Booking (`/patient/`)
1. Open `/patient/` on desktop or mobile. Observe the **Pseudonymous Booking Token** (`pt_tok_...`) — *no raw NIC is ever sent during booking*.
2. Book `HIV_1_2` at `clinic_lk_035` for an open time slot.
3. *(Tip)* Click **Save Wallet Backup (`.json`)** to test portable on-device backup & restore.

### Phase 4 — Physical NIC Check-In & Independent Per-Test Issuance (`/clinic/`)
1. Return to **Clinic Operations**, click **Check-In** on the booking, then **Issue Cert**.
2. Set **Outcome:** `NON_REACTIVE`, **Patient Physical NIC:** `199912345678`, and click **Sign & Issue Per-Test Certificate**:
   - Cardano `HIV_1_2` kit stock decrements by `1`; `certificates_issued` increments by `1`; Midnight anchors only the salted commitment.
3. Issue a **second independent certificate** for the same patient with **Test:** `SYPHILIS` and **Outcome:** `REACTIVE`:
   - Cardano's numeric `SYPHILIS` positive tally increments by `1` with zero patient identity attached.

### Phase 5 — QR Challenge, Anti-Impersonation & Replay Protection (`/verifier/` & `/patient/`)
1. In **Verifier Desk** (`/verifier/`), create a challenge for `HIV_1_2` / `NON_REACTIVE` / `90` days — a scannable **Challenge QR Code** appears.
2. In **Patient Wallet** (`/patient/`), scan the QR (or refresh open sessions), click **Sync Issued Certificates**, select the `HIV_1_2` certificate, generate the **Midnight ZK Proof Package**, and tap **Send Proof Directly to Verifier Desk**.
   - Notice the separate `SYPHILIS` certificate is **never** disclosed.
3. Back on **Verifier Desk**, click **Load Phone Proof**:
   - **Anti-Impersonation Test:** Enter a mismatched physical NIC (`199900000000`) → **REJECTED** (`disclosed nic match: FAIL`).
   - **Valid Verification:** Enter the matching physical NIC (`199912345678`) → all 8 checks **PASS**, incrementing Cardano `proofs_verified`.
   - **Replay Protection Test:** Click **Verify** a second time with the same proof → **REJECTED** (`nullifier unspent: FAIL`).

### Phase 6 — Clinic Suspension Enforcement (`/authority/` → `/verifier/`)
1. In **Trusted Authority**, click **Suspend** on `clinic_lk_035`.
2. Create a new verifier challenge, generate a fresh proof from `clinic_lk_035`'s certificate, and submit → **REJECTED** (`clinic key active: FAIL`).

### Phase 7 — Public Telemetry & Block Explorer (`/telemetry/`)
1. Open **Public Telemetry** (`/telemetry/`) to inspect live disease tallies, clinic kit inventory, low-stock alerts, and clickable **View Block** modals — confirming **zero patient PII** anywhere on-chain.

---

## 9. Repository Structure

```text
├── contracts/
│   ├── midnight/
│   │   ├── sti_credential.compact          # Midnight Compact smart contract (4 ZK circuits)
│   │   └── managed/sti_credential/         # Pre-compiled Halo2 prover/verifier keys & JS bindings
│   └── cardano/
│       ├── aiken.toml                      # Plutus V3 Aiken project manifest
│       └── validators/clinic_telemetry.ak  # Numeric-only eUTXO telemetry validator
├── server/
│   ├── index.mjs                           # Core REST API (Authority, Clinic, Patient, Verifier, Telemetry, Explorer)
│   ├── prod.mjs                            # Single-port production gateway (:8080)
│   ├── store.mjs                           # Persistent JSON ledger state & hash-chained blocks
│   ├── cardano-live.mjs                    # Lucid Evolution + 1AM CIP-30 live Cardano Preprod publisher
│   └── midnight-live.mjs                   # Midnight JS SDK + Docker Proof Server live deploy & circuit prover
├── shared/
│   ├── constants.mjs & crypto.mjs          # Ed25519 signing, salted commitments, nullifiers, ZK envelopes
│   └── browser/                            # Unified 1AM wallet adapter, Block Explorer modal, responsive CSS
├── client-authority/                       # Client 1: Trusted Authority Portal
├── client-clinic/                          # Client 2: Clinic Operations Portal
├── client-patient/                         # Client 3: Patient Mobile Wallet (PWA)
├── client-verifier/                        # Client 4: Verifier Desk
├── client-telemetry/                       # Client 5: Public Analytics Telemetry Dashboard
├── tests/
│   └── e2e.test.mjs                        # Automated full-suite E2E, RBAC & zero-PII tests
├── scripts/
│   ├── seed.mjs                            # Clean demo data seeder
│   └── start-all.mjs                       # Multi-port local dev launcher
├── Dockerfile & docker-compose.yml         # 1-command production stack (App + Midnight Proof Server)
└── .env.example                            # Environment variable template
```

---

## 10. Testing, Maintenance & Troubleshooting

### Useful Commands

| Command | Description |
| --- | --- |
| `npm test` | Runs [`tests/e2e.test.mjs`](./tests/e2e.test.mjs) — verifies all 5 clients, RBAC clinic isolation, zero-NIC leakage on Midnight/Cardano, anti-impersonation, nullifier replay protection, clinic suspension, and Block Explorer APIs. |
| `npm run seed` | Resets `server/data/ledger-state.json` to a clean demo seed (2 active clinics + 1 pre-seeded demo patient with `NIC: 199851203419`). |
| `compact compile contracts/midnight/sti_credential.compact contracts/midnight/managed/sti_credential` | Recompiles the Midnight Compact contract & Halo2 keys after editing `.compact` source. |

### Troubleshooting

- **1AM Wallet doesn't prompt or displays `Proto`:** Ensure the 1AM extension is unlocked, switched to **Preprod**, and click **Connect 1AM (Both)** on the active tab until both dots turn green (`Live`).
- **Proof Server shows `OFFLINE`:** Run `docker ps` and inspect `docker compose logs proof-server` to verify port `6300` is reachable.
- **Port `6300` already in use during `docker compose up`:** Remove any standalone container first with `docker rm -f midnight-proof-server`.
