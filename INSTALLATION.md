# OrganAI — macOS Installation & Developer Presentation Guide

This guide describes how to clone, install, configure, verify, and run the **OrganAI (Online Blood & Organ Banking System)** development environment on **Apple Silicon (M1/M2/M3/M4) macOS**.

All instructions are verified against the active codebase and database architecture.

---

## 1. Stack & Architecture Overview

* **Frontend**: React 19, React Router 7, Vite 8, Leaflet (interactive maps), Plain CSS design system.
* **Backend API**: Node.js (ESM), Express 4, `mysql2` (MariaDB/MySQL driver), `pg` (PostgreSQL client for runtime access tests), `bcryptjs`, JWT session auth.
* **Primary Database**: **MariaDB 10.4+** or **MySQL 8.0+** (database: `obbs`, UTF-8 `utf8mb4_unicode_ci`).
* **Node.js Engine**: **Node.js >= 22.12.0** (required by `package.json` engines).
* **Package Manager**: Standard `npm` (lockfile version 3).

---

## 2. The XAMPP Decision: Is XAMPP Required on macOS?

> [!IMPORTANT]
> **No, XAMPP is NOT required on macOS.**
> 
> The backend connects via standard TCP (`127.0.0.1:3306`) using `mysql2`. In fact, **Homebrew MariaDB is strongly recommended over XAMPP on Apple Silicon Mac** for the following reasons:
> 1. **Native ARM64 Execution**: Homebrew compiles MariaDB natively for Apple Silicon, avoiding Rosetta 2 emulation overhead.
> 2. **No Web Server Bloat**: XAMPP bundles Apache and PHP, which OrganAI does not use (the API runs directly on Node.js/Express).
> 3. **Command-Line Cleanliness**: Homebrew provides standard CLI tools (`mariadb`, `mariadb-dump`) directly in your `$PATH`.
>
> *When would XAMPP be useful?* Only if you prefer a graphical control panel and phpMyAdmin web interface instead of CLI or GUI clients like TablePlus/DBeaver.

---

## 3. Prerequisites for Apple Silicon Mac

Install the following tools on your Mac:

1. **Xcode Command Line Tools**:
   ```bash
   xcode-select --install
   ```
2. **Homebrew** (macOS package manager):
   ```bash
   /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
   ```
3. **Node.js (>= 22.12)**:
   ```bash
   brew install node@22
   brew link node@22 --force --overwrite
   node -v  # Verify: must output v22.12.0 or higher
   ```
4. **MariaDB Server**:
   ```bash
   brew install mariadb
   brew services start mariadb
   ```
   *Verify MariaDB is listening:*
   ```bash
   mariadb -u root -e "SELECT VERSION();"
   ```

---

## 4. Repository Setup & Dependency Installation

Clone the repository to your Mac workspace:

```bash
git clone <your-github-repo-url> organ-ai
cd organ-ai
```

### Install Frontend & Root Dependencies
```bash
# In the repository root:
npm install
```

### Install Backend Dependencies
```bash
# In the server directory:
cd server
npm install
cd ..
```

---

## 5. Local Environment Configuration

OrganAI separates server and frontend configurations.

### A. Backend Configuration (`server/.env`)
Copy the template in `server/`:
```bash
cp server/.env.example server/.env
```

Edit `server/.env` with your preferred editor:
```env
PORT=5000
NODE_ENV=development
HOST=127.0.0.1

# MariaDB connection settings
DB_DRIVER=mariadb
DB_HOST=127.0.0.1
DB_PORT=3306
DB_USER=root
DB_PASSWORD=
DB_NAME=obbs

# Secret key for JWT sessions (generate a 32+ character random string)
JWT_SECRET=development-session-secret-at-least-32-bytes-long

# Initial platform administrator created by create-admin
ADMIN_NAME=System Administrator
ADMIN_EMAIL=manager@obbs.local
ADMIN_PASSWORD=SetYourAdminPasswordHere123!

# Client origin permitted by CORS
CLIENT_ORIGIN=http://localhost:5173

# Optional: Geoapify API key for live road routing (leave blank for local mock fallback)
GEOAPIFY_API_KEY=
```

> [!CAUTION]
> Never commit `server/.env`, `.local/`, or database dump files (`*.sql`, `*.dump`). They are protected by `.gitignore`.

---

## 6. Database Initialization & Migration

You have two choices for setting up the local database on your Mac:

### Option A: Clean Schema & Seed (Recommended for macOS setup)
Run the built-in database initializer and migration runners:

```bash
cd server

# 1. Create the database and initial schema tables:
npm run db:init

# 2. Apply additive organ, organization, and matching migrations:
npm run db:migrate

# 3. Apply the clinical decision support foundation tables (tables 1-3):
mariadb -u root obbs < ../database/migrations/0002_create_clinical_decision_support_foundation.sql

# 4. Create your initial System Administrator:
npm run create-admin

# 5. (Optional) Seed the Karnataka regional demonstration dataset:
npm run seed:karnataka-demo

# 6. Seed verified transplant hospitals and Geoapify routing centres:
npm run seed:organ-logistics

cd ..
```

### Option B: Export / Import from Existing Windows MariaDB
If you wish to transfer the exact state from your Windows PC:
1. **On Windows (PowerShell in XAMPP/MariaDB)**:
   ```powershell
   mysqldump -u root -p obbs --single-transaction --routines --triggers > obbs_transfer.sql
   ```
2. **Transfer `obbs_transfer.sql` to your Mac** (via AirDrop, USB, or secure scp; do not commit it).
3. **On Mac**:
   ```bash
   mariadb -u root -e "CREATE DATABASE IF NOT EXISTS obbs CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"
   mariadb -u root obbs < obbs_transfer.sql
   rm obbs_transfer.sql
   ```

---

## 7. Starting the Application

For development and demonstration, run the backend API and frontend Vite server in two separate terminal windows:

### Terminal 1: Backend API
```bash
cd server
npm run dev
# Server runs at http://127.0.0.1:5000
```

### Terminal 2: Frontend Web App
```bash
# In the repository root:
npm run dev
# Vite runs at http://localhost:5173
```

Open your browser to `http://localhost:5173`.

---

## 8. Verification & Test Suite

Verify that your macOS environment meets all project contracts:

```bash
# Frontend linting and production build verification:
npm run lint
npm run build

# Backend unit test suite (190+ tests exercising rules, security, clinical engine):
cd server
npm run test:unit
```
All tests should pass (`192 passed, 0 failed, 1 skipped`).

---

## 9. Presentation Demonstration Checklist

Follow this workflow to demonstrate OrganAI's end-to-end capabilities:

* [ ] **1. System Administrator Access**:
  * Log in with your admin account (`manager@demo.local` or the credentials configured in `ADMIN_EMAIL`).
  * Verify access to **System Administration**, **Organization Approvals**, **Users**, and **Reports**.
* [ ] **2. Role-Segregated Dashboards**:
  * **Blood Bank Manager**: Log in as `bank.bengaluru@demo.local`. Verify stock management and blood request processing. Note that organ registration and organ request creation are hidden.
  * **Donor**: Log in as `donor.o.neg@demo.local`. Verify donation history and organ pledge recording.
  * **Recipient**: Log in as `recipient.one@demo.local`. Verify blood requests and transplant request history.
* [ ] **3. Organ Logistics Review**:
  * Navigate to `/dashboard/organ-matching` (**Organ logistics review**).
  * View registered transplant centres and pre-verified hospital GPS coordinates.
  * Trigger an automated logistics evaluation. Observe that Geoapify road routing calculates driving distance and ETA.
* [ ] **4. Clinical Decision Support Prototype**:
  * Under `/dashboard/organ-matching`, select the **Clinical Assessments** subtab.
  * Select an organ request to record recipient clinical data (HLA typing, dialysis history, crossmatch).
  * Select a retrieval event to record donor assessment (donor type, graft inspection, laboratory results).
  * Verify dual-custody verification: a record creator cannot self-verify their own assessment unless peer-reviewed.
  * Re-run matching evaluation to observe that the engine outputs `NEEDS_CLINICAL_REVIEW` and explicit clinical reason codes, maintaining total separation between road transport logistics and clinical eligibility.
* [ ] **5. Safety & Disclaimers**:
  * Verify that statutory disclaimers are prominent, `prototype-disabled-v1` ruleset remains unverified, and no clinical organ allocation is simulated as real-world binding policy.

---

## 10. Troubleshooting on macOS

| Issue | Cause | Solution |
| :--- | :--- | :--- |
| `ECONNREFUSED 127.0.0.1:3306` | MariaDB service is stopped. | Run `brew services restart mariadb`. Check status with `brew services list`. |
| `Access denied for user 'root'@'localhost'` | MariaDB has a root password set. | Add your password to `DB_PASSWORD` in `server/.env`. |
| `Table 'obbs.organizations' doesn't exist` | Missing schema migration. | Run `cd server && npm run db:migrate`. |
| `Table 'obbs.organ_donor_clinical_assessments' doesn't exist` | Clinical migration 0002 not applied. | Run `mariadb -u root obbs < database/migrations/0002_create_clinical_decision_support_foundation.sql`. |
| `CORS Error` in browser console | Frontend port mismatch. | Verify `CLIENT_ORIGIN=http://localhost:5173` in `server/.env` matches the Vite dev server port. |
| Port 5000 in use by AirPlay | macOS AirPlay Receiver uses port 5000 by default. | Disable AirPlay Receiver in **System Settings > General > AirDrop & Handoff > AirPlay Receiver**, or change `PORT=5001` in `server/.env` and `src/api.js`. |

---

## 11. Ready-to-Paste Antigravity macOS Follow-Up Prompt

When you open this repository on your Mac inside Antigravity, paste the following prompt to resume immediately:

```markdown
I have cloned the OrganAI repository onto my Apple Silicon Mac from our previous session.

Please inspect the local macOS environment:
1. Verify Node.js version, package dependencies, and database connection.
2. Confirm that MariaDB database `obbs` is available, schema migrations are applied, and all unit tests pass with `npm run test:unit` in `server/`.
3. Check frontend integrity with `npm run lint` and `npm run build`.
4. Review existing open tasks in preparation for tomorrow's presentation:
   - Verify the 9-account test roster.
   - Confirm role-based visibility and that bloodbank cannot register organs or alter request statuses.
   - Maintain the prototype-disabled-v1 safety gate on the clinical matching engine.
Do not introduce breaking changes or refactor existing working routes. Report any environment-specific defects and propose minimal, targeted fixes.
```
