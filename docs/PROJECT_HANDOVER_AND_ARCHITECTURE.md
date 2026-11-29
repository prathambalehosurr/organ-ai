# Organ AI — Comprehensive Project Handover & Technical Architecture

> **Project Name:** Organ AI (Online Blood Banking & Clinical Organ Matching System)  
> **Platform Version:** 1.0.0 (Production-Ready Demo & Staging Architecture)  
> **Target Region:** Karnataka, India (with all 31 districts, regional ROTTO Southern, and NOTTO National cascade)  
> **Primary Technology Stack:** Node.js 22.12+, Express 4, MariaDB / MySQL (PostgreSQL compatibility in progress), React 19, Vite 8  
> **Bilingual Framework:** Full dynamic English (en) and Kannada (kn) localization  

---

## 1. Executive Summary & Purpose

Organ AI is an integrated healthcare web application designed to bridge critical gaps in blood banking and solid organ allocation. It unifies blood donors, organ donors, recipients, blood banks, transplant hospitals, organ banks, and health authority managers under a single, secure, role-based platform.

### Core Value Propositions:
1. **Clinical Organ Decision Support:** Mathematical and clinical implementation of peer-reviewed organ allocation models (MELD-Na, KDRI/KDPI, EPTS, 6-antigen HLA matching, Patel-Terasaki CDC crossmatching, ISHLT cold ischemia thresholds).
2. **Statutory Indian Allocation Cascade:** Fully automated implementation of the Transplantation of Human Organs and Tissues Act (THOTA 1994, 2014) and NOTTO allocation hierarchy:
   $$\text{Host Retrieval Hospital (Tier 1)} \longrightarrow \text{City Metro (Tier 2)} \longrightarrow \text{State SOTTO (Tier 3)} \longrightarrow \text{Regional ROTTO (Tier 4)} \longrightarrow \text{National NOTTO (Tier 5)}$$
3. **Comprehensive Blood Banking:** End-to-end management of blood units, donor screening, urgent appeals, inter-bank transfers, expiry tracking, and standard 450 mL bag classification.
4. **Security & Regulatory Safeguards:** HttpOnly cookie sessions, signed CSRF protection, comprehensive database audit trails, strict PII isolation from routing engines, and clear statutory disclaimers ensuring no unverified algorithmic allocations occur without licensed transplant clinician review.

---

## 2. System Architecture & High-Level Topology

```mermaid
flowchart TD
    subgraph ClientLayer ["Client Layer (React 19 + Vite 8)"]
        UI_Donor["Donor Dashboard"]
        UI_Recipient["Recipient Dashboard"]
        UI_Bank["Blood Bank Dashboard"]
        UI_Hospital["Transplant Workspace"]
        UI_Admin["Manager Dashboard"]
    end

    subgraph Gateway ["HTTP Gateway & Middleware"]
        ViteProxy["Vite Dev Proxy (:5173 / :5174)"]
        CorsHelmet["Helmet + CORS + Cookies"]
        CsrfGuard["Signed CSRF Validation"]
        RateLimiter["IP & Route Rate Limiters"]
        AuthRBAC["Session & RBAC Middleware"]
    end

    subgraph ServiceLayer ["Express 4 Backend Service Layer (:5000 / :5001)"]
        AuthService["Auth & Session Manager"]
        MatchingEngine["Clinical Matching Engine & NOTTO Allocator"]
        LogisticsEngine["Logistics & Geoapify Routing Service"]
        AuditService["Tamper-Evident Audit Trail"]
        NotificationSSE["Server-Sent Events (SSE) Bus"]
        EmailOutbox["Asynchronous Email Outbox"]
    end

    subgraph DataLayer ["Data & External Providers"]
        MariaDB[("MariaDB / MySQL (:3306)")]
        GeoapifyAPI["Geoapify Routing & Route Matrix API"]
        SMTPGateway["External SMTP Mailer (Optional)"]
    end

    UI_Donor & UI_Recipient & UI_Bank & UI_Hospital & UI_Admin --> ViteProxy
    ViteProxy --> CorsHelmet
    CorsHelmet --> CsrfGuard --> RateLimiter --> AuthRBAC
    AuthRBAC --> AuthService & MatchingEngine & LogisticsEngine & AuditService & NotificationSSE
    MatchingEngine --> MariaDB
    LogisticsEngine --> GeoapifyAPI & MariaDB
    AuditService --> MariaDB
    NotificationSSE --> ClientLayer
    EmailOutbox --> SMTPGateway
```

---

## 3. Technology Stack & Runtime Dependencies

### Backend:
- **Runtime:** Node.js `>=22.12.0` (ESM native, `"type": "module"`)
- **Web Framework:** Express `4.21.2`
- **Database Adapters:**
  - `mysql2` `^3.12.0` (Active production/demo driver)
  - `pg` `^8.16.3` (Database abstraction layer supporting PostgreSQL migration)
- **Security:** `helmet` `8.1.0`, `bcryptjs` `^3.0.2`, `jsonwebtoken` `^9.0.2`, `@dr.pogodin/csurf` `1.18.1`, `cookie-parser` `1.4.7`
- **Rate Limiting:** `express-rate-limit` `8.7.1`
- **Email:** `nodemailer` `10.0.16`

### Frontend:
- **Framework:** React `^19.1.0` & `react-dom` `^19.1.0`
- **Build Tool:** Vite `^8.0.0` with `@vitejs/plugin-react` `^6.1.1`
- **Routing:** `react-router` `^7.6.0` (Client-side routing with lazy-loaded role dashboards)
- **Mapping:** `leaflet` `^1.9.4`
- **PDF & Assets:** `jspdf` `4.2.1`, `html-escaper` `3.0.3`, `file-saver` `2.0.5`
- **Linter & Verification:** `oxlint` `^1.0.0`, `playwright` `1.64.0`

---

## 4. Role-Based Access Control (RBAC) Matrix

The system enforces 6 distinct user roles stored in the `users` table:

| Role Identifier | Primary Persona | Accessible Sections & Capabilities |
|---|---|---|
| `donor` | Blood & Organ Donor | Book donations, view campaigns, appointment history, official Karnataka digital donor pledge card, urgent appeals. |
| `recipient` | Patient / Family | Request blood, track blood request status, submit organ waitlist requests, view medical council verifications. |
| `bloodbank` | Blood Centre / Transplant Hospital | Manage inventory, donor appointments, issue blood bags, inter-bank transfers, organ logistics review, waitlist ranking. |
| `hospital` | Organization Transplant Centre | Organization-scoped transplant workspace, private hospital requests, candidate explanations. |
| `organ_bank` | Organization Organ Recovery Facility | Organ inventory registration, retrieval event management, organ withdrawal controls. |
| `admin` | Blood Bank & Transplant Manager | System-wide statistics, organization approvals, organ registry, audit log inspection, broadcast notifications. |

---

## 5. Clinical Organ Matching Algorithms & Medical Literature

The clinical logic resides in `server/utils/clinicalMatchingAlgorithms.js` and is verified by doctor research papers:

### 5.1. MELD and MELD-Na (Liver Urgency)
- **Citations:** Kamath et al. (*Hepatology* 2001, 2007) and Kim et al. (*NEJM* 2008).
- **Formula:**
  $$\text{MELD} = 9.57 \times \ln(\text{Cr}) + 3.78 \times \ln(\text{Bili}) + 11.20 \times \ln(\text{INR}) + 6.43$$
  - Bound to range $[6, 40]$.
  - If dialyzed twice in prior 7 days or CVVHD $\ge 24\text{h}$, Serum Creatinine is clamped to $4.0\text{ mg/dL}$.
  - Laboratory lower bounds clamped to $1.0$.
  - **MELD-Na adjustment:**
    $$\text{MELD-Na} = \text{MELD} + 1.32 \times (137 - \text{Na}) - \left[0.025 \times \text{MELD} \times (137 - \text{Na})\right]$$
    with Serum Sodium bounded between $125\text{ mEq/L}$ and $137\text{ mEq/L}$.

### 5.2. KDRI/KDPI & EPTS (Kidney Longevity & Risk)
- **KDRI/KDPI Citation:** Rao PS, Schaubel DE, Wei G, et al. (*Transplantation* 2009). Models donor organ quality index from donor age, height, weight, ethnicity, hypertension, diabetes, cause of death, serum creatinine, HCV status, and DCD criteria.
- **EPTS Citation:** OPTN/UNOS Kidney Allocation System (KAS 2014). Predicts post-transplant longevity based on candidate age, dialysis vintage years, diabetes status, and prior solid organ transplants.

### 5.3. Solid Organ ABO Compatibility
- **Rules:**
  - Donor O: Universal donor (compatible with O, A, B, AB recipients).
  - Donor A: Compatible with A, AB recipients (incompatible with O, B).
  - Donor B: Compatible with B, AB recipients (incompatible with O, A).
  - Donor AB: Compatible with AB recipients only (incompatible with O, A, B).
  - **Critical Rule:** Recipient O can ONLY receive from Donor O.

### 5.4. HLA 6-Antigen Matching & Cytotoxic Crossmatching
- **HLA Citation:** Opelz et al. (*Rev Immunogenet* 1999) & Cecka (*Clin Transpl* 2005). Compares 6 loci: HLA-A (2), HLA-B (2), HLA-DR (2). Risk categorizations: Zero Mismatch (0-MM), Low Risk (1–2 MM), Moderate Risk (3–4 MM), High Risk (5–6 MM).
- **Crossmatch Citation:** Patel & Terasaki (*NEJM* 1969). CDC-XM and Flow-XM. Positive crossmatch is an absolute biological contraindication (causes hyperacute rejection).

### 5.5. Cold Ischemia Time (CIT) Limits
Enforced from ISHLT Guidelines (2023) and Kayler et al. (*Transplantation* 2011):
- Heart: Safe $\le 4\text{h}$, Max $6\text{h}$
- Lungs: Safe $\le 6\text{h}$, Max $8\text{h}$
- Liver: Safe $\le 8\text{h}$, Max $12\text{h}$
- Pancreas: Safe $\le 12\text{h}$, Max $18\text{h}$
- Kidneys: Safe $\le 18\text{h}$, Caution $\le 30\text{h}$, Max $36\text{h}$
- Corneas: Safe $\le 168\text{h}$ (7 days), Max 14 days
- Tissues: Preserved in tissue banks up to 90 days

---

## 6. Multi-Recipient Waitlist Ranking & NOTTO Cascade

Implemented in `rankRecipientsForOrgan(donorOrgan, waitingRecipients, options)`:

```mermaid
flowchart TD
    StartCandidate(["Waitlist Candidate"]) --> Gate1{"Gate 1: Organ Category Match?"}
    Gate1 -- No --> Reject1["Exclude: ORGAN_TYPE_MISMATCH"]
    Gate1 -- Yes --> Gate2{"Gate 2: Active Request Status?"}
    Gate2 -- No --> Reject2["Exclude: INACTIVE_REQUEST_STATUS"]
    Gate2 -- Yes --> Gate3{"Gate 3: ABO Compatible?"}
    Gate3 -- No --> Reject3["Exclude: ABO_INCOMPATIBLE"]
    Gate3 -- Yes --> Gate4{"Gate 4: Negative Crossmatch?"}
    Gate4 -- Positive --> Reject4["Exclude: POSITIVE_CROSSMATCH"]
    Gate4 -- Negative / Cleared --> TierEval["Assign NOTTO Cascade Tier (1 to 5)"]
    
    TierEval --> ScoreCalc["Compute Composite Score + Bonuses:
    - Clinical Urgency (MELD-Na / EPTS)
    - Pediatric Priority (+15 pts if age < 18)
    - Prior Transplant (+5 pts)
    - Waitlist Vintage (days / 60, max 15 pts)
    - Size Match (GRWR / Weight Ratio)"]
    
    ScoreCalc --> Sorter["Deterministic Sort Order:
    1. NOTTO Tier ASC (Host -> City -> State -> Regional -> National)
    2. Composite Score DESC
    3. Pediatric Priority DESC
    4. Waitlist Vintage DESC"]
    
    Sorter --> OutputCandidate(["Ranked Eligible Candidate"])
```

---

## 7. Database Architecture & Key Schemas

The database schema spans blood banking foundations and clinical organ matching extensions.

### Core Tables:
1. `users`: Credentials, RBAC roles, contact data, blood type, KMC doctor registration, verification status.
2. `blood_stock` & `blood_units`: Individual bag tracking with collection date, expiry date, status (`available`, `reserved`, `issued`, `discarded`), and 450 mL volume classification.
3. `blood_requests` & `inter_bank_requests`: Urgent/routine patient blood requests and cross-facility stock balancing.
4. `appointments` & `donations`: Donor booking, health screening questionnaires, and physical donation records.
5. `donor_appeals` & `campaigns`: Blood bank donor mobilization campaigns and emergency blood group appeals.
6. `organ_requests`: Citizen and hospital organ transplant waitlist requests with urgency status and clinical notes.
7. `organ_transplant_centres`: Verified hospital centres with geographic coordinates and authorized organ services.
8. `organ_retrieval_events`: Active deceased donor retrieval events with host centre and organ type.
9. `organ_donor_clinical_assessments`: Verified donor clinical assessments (DBD/DCD, age, biological sex, verified blood type, graft inspection notes).
10. `organ_recipient_clinical_assessments`: Verified recipient clinical records (dialysis status, severity variables, crossmatch clearance).
11. `organ_clinical_lab_results`: Structured lab panels (`IMMUNOLOGY`, `BIOCHEMISTRY`) storing HLA typings, serum creatinine, bilirubin, INR, sodium, and crossmatch tests.
12. `audit_log`: Append-only audit trail capturing user IDs, IP addresses, entity types, actions (e.g. `organ.waitlist_ranked`, `organ.clinical_score_calculated`), and JSON details.

---

## 8. REST API Reference

All write endpoints require signed CSRF tokens (`X-CSRF-Token`) and active session cookies.

### Authentication & Core:
- `GET /api/csrf-token` — Returns signed CSRF token for state-changing requests.
- `POST /api/auth/login` — Authenticates user, issues HttpOnly session cookie, returns profile.
- `POST /api/auth/logout` — Revokes session, bumps database session version.
- `GET /api/notifications/stream` — SSE connection for real-time dashboard events.

### Clinical Organ Matching & Waitlist:
- `GET /api/organs/matching/doctor-papers` — Returns curated medical citations and mathematical model formulas.
- `POST /api/organs/matching/clinical-score` — Evaluates a single donor-recipient pair and returns MELD-Na/EPTS, HLA mismatch, crossmatch status, and composite score.
- `POST /api/organs/matching/events/:eventId/rank-recipients` — Runs multi-recipient batch waitlist ranking against an active retrieval event. Returns `rankedCandidates` and `excludedCandidates`. Writes an `organ.waitlist_ranked` audit row.
- `GET /api/organs/matching/events` — Lists active organ retrieval events.
- `GET /api/organs/matching/centres` — Lists registered and verified transplant centres.
- `POST /api/organs/matching/requests/:id/evaluate` — Evaluates transport route and logistics feasibility for an organ request.

---

## 9. Local Setup, Development & Operations

### 9.1. Prerequisites
- **Node.js:** Version `22.12.0` or newer.
- **MySQL / MariaDB:** Listening on port `3306`. (XAMPP or standalone service).
- **Operating System:** Windows, macOS, or Linux.

### 9.2. Installation
```bash
# 1. Install root frontend dependencies
npm ci

# 2. Install backend server dependencies
cd server
npm ci
cd ..
```

### 9.3. Environment Configuration
Create `server/.env` based on `server/.env.example`:
```ini
PORT=5000
NODE_ENV=development
HOST=127.0.0.1
DB_HOST=localhost
DB_PORT=3306
DB_USER=root
DB_PASSWORD=
DB_NAME=obbs
JWT_SECRET=your_long_random_jwt_secret_key_here
CLIENT_ORIGIN=http://localhost:5173
GEOAPIFY_API_KEY=optional_geoapify_key
```

### 9.4. Database Seeding
```bash
# Seed Karnataka demo data (blood banks, donors, recipients)
node server/scripts/seed-karnataka-demo.js

# Seed multi-tier transplant logistics & clinical waitlist
node server/scripts/seed-organ-logistics.js
```

### 9.5. Starting the Application
```bash
# Option A: Start backend API (Terminal 1)
node server/index.js

# Start frontend Vite server (Terminal 2)
npm run dev

# Option B: Automated Windows demo launcher (launches on ports 5001 & 5174 with obbs_demo)
start.bat

# Option C: Automated macOS demo launcher
./start-mac.sh
```

---

## 10. Automated Testing & Verification Suite

The repository contains extensive automated test coverage across unit, integration, and security layers:

```bash
# 1. Backend unit tests (206 test cases)
npm --prefix server run test:unit

# 2. Focused clinical matching algorithm tests
node --test server/tests/clinical-matching-algorithms.test.js

# 3. Live API integration tests (CSRF, login, waitlist ranking, audit logging)
node --test server/tests/organs.test.js

# 4. Frontend static analysis (oxlint)
npm run lint

# 5. Production bundle compilation
npm run build

# 6. Automated Playwright UI smoke test
node scripts/smoke-test-ui.mjs
```

---

## 11. Important Handover Nuances & Best Practices

1. **Database Column Mapping:** In the `users` table, geographic district is stored in `region` (e.g. `u.region`), whereas in `organ_requests` it is stored in `district`. Do not query non-existent `u.district`.
2. **Audit Action Whitelisting:** Every action passed to `audit(req, action, ...)` must be registered in the `AUDIT_ACTIONS` dictionary in `server/utils/audit.js`. Unregistered actions throw a fatal runtime error to prevent untyped audit entries.
3. **SSE Connection Behavior:** `/api/notifications/stream` is a persistent Server-Sent Events stream. During browser page navigations or automated test runs (Playwright), browser tab aborts of SSE (`net::ERR_ABORTED`) are normal and expected; tests should handle or filter SSE connection resets.
4. **Credential Isolation:** Never commit `.env` or `.local/demo-credentials.json` to source control. Fictional demo credentials generated during seeding are isolated in `.local/demo-credentials.json`.
5. **No Algorithmic Auto-Allocation:** Per Indian THOTA statutory rules, this software provides **decision support and candidate prioritization only**. It never dispatches organs or issues binding allocations automatically; all outputs must be reviewed and countersigned by an authorized transplant coordinator.
