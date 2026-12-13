# CareLink — Detailed Setup, Live Testing & Judge Walkthrough Guide

This guide walks step-by-step through installing, configuring, running, and testing **CareLink** end-to-end on **Midnight Preprod** and **Cardano Preprod (Plutus V3)**—from contract deployment to patient Halo2 ZK verification and Zero-PII public telemetry inspection.

> **Back to main overview:** [README.md](./README.md)

---

## 1. Prerequisites

| Requirement | Purpose |
| --- | --- |
| **Docker & Docker Compose** | Runs the CareLink gateway (`:8080`) and the official Midnight Halo2 Proof Server (`midnightntwrk/proof-server` on `:6300`). |
| **1AM Wallet Browser Extension** | Required on **Trusted Authority**, **Clinic Operations**, and **Verification Desk** portals to sign live Midnight Preprod & Cardano Preprod transactions. *(Patients & Telemetry viewers do not need a wallet.)* |
| **Preprod Test Funds** | **`tADA`** on Cardano Preprod (at least ~10 `tADA`) and **`tDUST`** on Midnight Preprod *(if you hold `tNIGHT`, ensure DUST generation is active in 1AM Wallet so `tDUST` is available for fees)*. |
| **Authenticator App (Optional)** | Google Authenticator, Authy, or Bitwarden on your phone if you want to test onboarding a new clinic with real RFC 6238 TOTP MFA. |
| **Node.js v20+ (Optional)** | Only needed if running outside Docker or executing `npm test` locally. |

> **No API keys or `.env` files are required.** CareLink uses keyless Koios Preprod + direct 1AM CIP-30 UTxOs out of the box.

---

## 2. Installation & Launch

### Option A — One-Command Docker Stack *(Recommended)*

```bash
# 1. Clone the repository
git clone https://github.com/pulinduone/unihack26.git
cd unihack26

# 2. Build and launch CareLink (:8080) + Midnight Halo2 Proof Server (:6300)
docker compose up -d --build

# 3. Verify both containers are up
docker ps
```

Verify the services are healthy:
- **Portal Directory:** `http://localhost:8080/`
- **API Health Check:** `http://localhost:8080/api/health`
- **Cardano Plutus V3 Validator Info:** `http://localhost:8080/api/cardano/validator`
- **Midnight Proof Server:** `http://localhost:6300/version`

> **Port `6300` already in use?** If you previously ran a standalone proof server container, remove it once first: `docker rm -f midnight-proof-server`, then run `docker compose up -d --build`.

### Option B — Local Node.js Setup (Without Docker for App)

```bash
# 1. Install dependencies
npm install

# 2. Start the Midnight Halo2 Proof Server on :6300
docker run -d --name midnight-proof-server -p 6300:6300 midnightntwrk/proof-server:latest

# 3. Seed clean demo data & run automated E2E tests
npm run seed
npm test

# 4. Start the unified single-port portal (:8080)
npm run start:prod
```

Open **`http://127.0.0.1:8080/`** (or use `npm start` for multi-port dev mode on `:3001–:3005`).

---

## 3. Connecting 1AM Wallet (Midnight + Cardano Preprod)

1. Unlock your **1AM Wallet** browser extension and confirm it is switched to **Preprod**.
2. On **Trusted Authority** (`/authority/`), **Clinic Operations** (`/clinic/`), or **Verification Desk** (`/verifier/`), click **Connect 1AM** in the top-right bar and approve the connection prompt.
3. Confirm both status dots turn **green**:
   - **`1AM MN Live`** (Midnight DApp Connector v4)
   - **`1AM ADA Live`** (Cardano CIP-30)

> **Before You Start Testing (Live Testnet Tip):** Because CareLink interacts directly with live **Midnight Preprod** and **Cardano Preprod** networks (real Halo2 proof generation and on-chain block confirmation), transient timing or wallet-sync hiccups can occasionally occur. If an error appears during an operation, **please try retrying the action once first**; if the issue persists, review the on-screen error message, resolve the indicated cause (see [Troubleshooting](#6-troubleshooting) below), and retry.

---

## 4. Complete 7-Phase End-to-End Testing Walkthrough

### Phase 1 — Deploy Midnight Contract & Onboard Clinic with TOTP MFA (`/authority/`)
1. Open **`http://localhost:8080/authority/`**.
2. Click **Fill Demo Admin Credentials** (`admin` / `Admin@2026`) and click **Sign In to Governance Console**.
3. Click **Connect 1AM** in the top bar (both dots green).
4. Open the **Contract & Audit Log** tab:
   - Confirm **Proof Server (`:6300`): ONLINE** is shown.
   - Click **Deploy STI Contract Live to Midnight Preprod** and approve in 1AM Wallet. *(Wait ~15–20 seconds for Midnight Preprod confirmation.)*
5. Open the **Clinic Registry** tab and click **Sync to Midnight** on `clinic_lk_014` (Kurunegala) if you want to use the pre-seeded clinic immediately—**or** onboard a brand-new clinic in step 6:
6. *(Optional — Test TOTP MFA & New Clinic Onboarding)* Open **Onboard New Clinic**:
   - Click **Show Authenticator QR Setup (Google Auth / Authy)** and scan the QR code with your phone's authenticator app.
   - Enter **Clinic ID:** `clinic_lk_035` · **Location:** `Kandy, Sri Lanka` · **Name:** `Kandy Teaching Hospital STD Clinic`.
   - *(Negative Test)* Try a fake code like `000000` → immediately rejected (`403 Forbidden`, zero wallet prompt).
   - Enter the **live 6-digit rolling code** from your authenticator app and click **Register Clinic On-Chain** → approve 1AM Wallet.
   - Midnight `setClinicStatus` verifies the ZK authority guard on-chain; Cardano locks the clinic's Genesis **Plutus V3 eUTXO** (`addr_test1wzpcspteyyp4573cygylyl5j0ndfmruc9nunf00jn5wndws6887xa`).

### Phase 2 — Clinic Catalog & Kit Inventory (`/clinic/`)
1. Open **`http://localhost:8080/clinic/`** and sign in (`clinic_lk_014` / `Clinic@014`, or your newly onboarded `clinic_lk_035`).
2. Click **Connect 1AM** in the top bar.
3. Open **Catalog, Kits & Cardano Stats**:
   - Select available STD tests and click **Save Clinic Catalog** (updates Cardano Plutus V3 eUTXO via `UpdateCatalogAndKits`).
   - Under **Test Kit Inventory Management**, add `+25` kits for `HIV_1_2` and click **Update Test Kit Count**.

### Phase 3 — Pseudonymous Patient Booking (`/patient/`)
1. Open **`http://localhost:8080/patient/`** in a separate browser tab or narrow mobile-sized window *(no wallet or login required)*.
2. Note your **Pseudonymous Booking Token** (`pt_tok_...`)—no raw NIC is transmitted during booking.
3. Open **Book a Test**, select your clinic, choose `HIV_1_2`, pick a date/slot, and click **Book Appointment Pseudonymously**.
4. *(Optional)* Click **Save Wallet Backup (`.json`)** on **My Certificates** to verify portable on-device backup & restore.

### Phase 4 — Physical NIC Check-In & Independent Per-Test Issuance (`/clinic/`)
1. Return to **Clinic Operations** (`/clinic/`) — ensure you are signed into **the same clinic account that the patient booked** (since each clinic workspace is strictly isolated). **Refresh the page** to load the newly booked appointment in **Appointments & Queue**, and click **Connect 1AM** again to confirm both Midnight and Cardano wallet dots are green before issuing a certificate.
2. Click **Check-In** on the new booking, then click **Issue Cert**.
3. Set **Outcome:** `NON_REACTIVE`, enter **Patient Physical NIC:** `199912345678`, keep the physical NIC check box ticked, and click **Sign & Issue Per-Test Certificate** → approve 1AM Wallet.
   - **Midnight Preprod:** Anchors only the salted credential commitment (zero raw NIC).
   - **Cardano Preprod (Plutus V3):** Atomically decrements `HIV_1_2` kit stock by `1` and increments `certificates_issued` by `1` via `RecordCertificateIssued`.
4. *(Selective Disclosure Test)* Issue a **second independent certificate** for the same patient (`199912345678`) with **Test:** `SYPHILIS` and **Outcome:** `REACTIVE`.
   - Cardano's anonymous `SYPHILIS` positive tally increments by `+1` with zero patient identity attached.

### Phase 5 — QR Challenge, Halo2 ZK Proof, Anti-Impersonation & Replay Protection (`/verifier/` & `/patient/`)
1. Open **`http://localhost:8080/verifier/`** and click **Connect 1AM**.
2. On **1. Create Challenge & QR**, click preset **HIV Negative (90d)** → click **Generate Challenge & QR Code**.
   - **Local Testing Tip:** Because a phone camera cannot reach a `localhost` QR URL, simply **copy the challenge link displayed beside the QR code and open it in the same browser window/profile where the patient received their certificate** (so their on-device wallet identity & certificates are loaded, with the Session ID automatically pre-filled).
3. In **Patient Health Wallet** (`/patient/`):
   - Open **My Certificates** → click **Sync Issued Certificates** (observe both Health Pass cards).
   - Switch to **Share & Prove (ZK)**, select the **`HIV_1_2`** certificate (notice `SYPHILIS` is never disclosed!), confirm the Session ID is filled, click **Generate ZK Proof Package**, and click **Send Proof Directly to Verifier Desk**.
4. Back on **Verification Desk** (`/verifier/`) → **3. Session History** → click **Load Phone Proof**:
   - **Test A — Anti-Impersonation (Wrong NIC):** Type `199900000000` and click **Verify** → immediately **REJECTED** (`disclosed_nic_match: FAIL`) with **zero blockchain fee spent** (no wallet popup).
   - **Test B — Valid Halo2 Verification:** Type the matching NIC `199912345678` and click **Verify** → all 9 checks **PASS** (including `halo2_compact_circuit_valid` on `MIDNIGHT_HALO2_PROOF_SERVER`), 1AM Wallet pops up to record the verifier-scoped nullifier on Midnight Preprod and increment `proofs_verified` on Cardano Plutus V3.
   - **Test C — Replay Protection (Nullifier Spent):** Click **Verify** a second time with the exact same proof → immediately **REJECTED** (`nullifier_unspent: FAIL`) with **zero blockchain fee spent**.

### Phase 6 — Clinic Suspension Enforcement (`/authority/` → `/verifier/`)
1. In **Trusted Authority** (`/authority/`) → **Clinic Registry**, click **Suspend** on the issuing clinic.
2. Create a new Verifier challenge, generate a fresh proof from that clinic's certificate, and submit → **REJECTED** (`clinic_key_active: FAIL`).

### Phase 7 — Public Health Telemetry & Zero-PII Block Explorer (`/telemetry/`)
1. Open **`http://localhost:8080/telemetry/`** *(read-only, no login or wallet required)*.
2. Inspect **Disease & Kit Trends**, **Clinic Directory & Stock**, and **On-Chain Activity** (only live Preprod transactions appear, with clickable **Cardanoscan ↗** links).
3. Click **Inspect Blocks ↗** (bottom-left lime card) or **View Block** on any transaction to verify **`Raw NIC On-Chain: FALSE (ZERO PII)`** and inspect the Cardano inline datum and Midnight state diff.

---

## 5. Automated Testing & Developer Commands

| Command | Description |
| --- | --- |
| `npm test` | Runs [`tests/e2e.test.mjs`](./tests/e2e.test.mjs) — verifies RBAC tenant isolation (`403` across clinics), RFC 6238 TOTP MFA rejection & acceptance, real compiled Midnight Compact circuit execution, anti-impersonation, nullifier replay protection, clinic suspension, and zero raw-NIC leakage. |
| `npm run seed` | Resets `server/data/ledger-state.json` to a clean demo seed (2 active clinics + pre-seeded demo patient `NIC: 199851203419`). |
| `docker compose up -d --build app` | Fast rebuild of the CareLink app container (~2 seconds, reuses cached layers with zero downloads). |
| `compact compile contracts/midnight/sti_credential.compact contracts/midnight/managed/sti_credential` | Recompiles the Midnight Compact smart contract & Halo2 keys after edits. |
| `cd contracts/cardano && aiken build` | Recompiles `clinic_telemetry.ak` into `contracts/cardano/plutus.json` (Plutus V3). |

---

## 6. Troubleshooting

> **General Retry Rule:** If an on-chain action returns an error, **try repeating the operation once first** to rule out brief Preprod network or wallet-sync delays. If the error persists, match the message below, resolve the issue, and retry the action.

| Issue | Resolution |
| --- | --- |
| **`Midnight coinPublicKey and encryptionPublicKey from 1AM wallet are required`** | Unlock 1AM Wallet, switch to **Midnight Preprod**, click **Connect 1AM**, and confirm the **1AM Midnight** dot is **green (`1AM MN Live`)** before retrying. |
| **Insufficient DUST / Midnight tx fails** | Ensure you have **`tDUST`** generated on Midnight Preprod (if holding `tNIGHT`, verify DUST generation is enabled inside 1AM Wallet). |
| **`Clinic "..." is not yet confirmed as ACTIVE in the deployed Midnight contract`** | Go to `/authority/` → click **Sync to Midnight** on that clinic, wait ~15–20 seconds for block confirmation, and retry. |
| **`Invalid 6-digit TOTP Authenticator MFA code`** | Click **Show Authenticator QR Setup** in `/authority/` → **Onboard New Clinic**, scan into Google Authenticator / Authy, and enter the fresh 6-digit code. |
| **Proof Server shows `OFFLINE`** | Run `docker ps` and `docker compose logs proof-server` to confirm port `6300` is running. |
| **No wallet popup on wrong NIC or replay test** | This is intentional! CareLink runs a pre-flight check (`dry_run`) and rejects invalid NICs or spent nullifiers before prompting 1AM Wallet so no gas fees are wasted. |
