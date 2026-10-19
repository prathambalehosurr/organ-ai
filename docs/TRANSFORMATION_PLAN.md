# Karnataka Blood Bank & Organ Donation Platform — Transformation Plan

## 1. Executive Summary

This plan outlines the systematic transformation of the Online Blood Banking System from a Tanzania-centric system into a production-oriented **Karnataka Blood Bank & Organ Donation Platform**, serving Karnataka, India, with full bilingual support in **English** and **Kannada (ಕನ್ನಡ)**.

The transformation preserves all existing data, database tables, user accounts, security controls, role-based workflows, and architectural principles while extending capabilities to include Indian regional localization and comprehensive organ donation pledging and coordination.

---

## 2. Baseline Architecture Audit

### 2.1 Frontend
- **Framework & Tooling:** React 19, React Router 7, Vite 8.
- **Styling & Assets:** Vanilla CSS with design token variables (`src/index.css`), Lucide icons, Chart.js for trends, jsPDF + html2canvas for card and report generation.
- **State & I18n:** React Context (`src/i18n.jsx`), local storage language persistence (`src/lang.js`), SSE for real-time notifications (`src/notifications.jsx`).
- **Pages & Roles:**
  - Public: Home, Login, Register, Forgot Password, Reset Password.
  - Donor: DonorDashboard (appointments, donation history, eligibility, badges, donor card).
  - Recipient: RecipientDashboard (request blood, track status, delivery timeline).
  - Blood Bank / Manager: BloodBankDashboard, ManagerDashboard (inventory, bags, appeals, campaigns, audit log, PDF reports).

### 2.2 Backend & API
- **Framework:** Express 5, Node.js v22+.
- **Database:** MySQL 8 / MariaDB using `mysql2` connection pooling.
- **Security:** HttpOnly cookies, JWT session tracking with session versions, CSRF protection, rate limiting (`express-rate-limit`), Helmet headers, input validation and sanitized audit logs.
- **Routes:** `/api/auth`, `/api/users`, `/api/appointments`, `/api/donations`, `/api/stock`, `/api/requests`, `/api/transfers`, `/api/campaigns`, `/api/notifications`, `/api/reports`, `/api/audit`.

### 2.3 Database Schema & Migrations
- **Tables:** `users`, `appointments`, `donations`, `blood_stock`, `blood_requests`, `inter_bank_requests`, `blood_units`, `notifications`, `deferrals`, `donor_appeals`, `campaigns`, `appeal_recipients`, `password_resets`, `audit_log`.
- **Migration Engine:** `server/scripts/migrate.js` applies non-destructive schema additions idempotently.

### 2.4 Existing Tanzania & Swahili Footprint
- **Phone Validation:** `shared/phone.js` enforces `+255` format (06XXXXXXXX, 07XXXXXXXX) across client and server.
- **Regions:** 31 Tanzanian regions in `src/constants.js` (Arusha, Dar es Salaam, Dodoma, etc.).
- **Medical Registration:** Doctor registration references the Medical Council of Tanganyika (`doctor_reg_no`).
- **Branding & Copy:** "Blood banking for Tanzania", "Huduma ya benki ya damu kwa Tanzania", Dar es Salaam demo seeds.
- **Locales:** `src/locales/sw.js` and `server/locales/sw.js` map English keys to Swahili.

---

## 3. Risks & Mitigation Strategy

| Risk | Impact | Mitigation Strategy |
| :--- | :--- | :--- |
| **Existing User Data Incompatibility** | Legacy phone numbers or region entries failing validation on profile update. | Update validation to accept valid Indian numbers while permitting existing legacy numbers to be read without crashing; allow district selection to update gracefully. |
| **Language Preference Conflict** | `users.language` enum currently restricts to `('en', 'sw')`. | Expand enum to include `kn`; run safe migration to remap any legacy `sw` user preference to `en`, preserving user accounts. |
| **Kannada Font & UI Breakage** | Kannada complex script causing text clipping or layout overflow in buttons and tables. | Verify font rendering with system sans-serif font stack (Nirmala UI, Tunga, Kedage, sans-serif), test dynamic text wrapping and button padding. |
| **Destructive Database Changes** | Data loss if modifying existing tables or foreign keys. | Strictly additive migrations using `IF NOT EXISTS` and `information_schema` inspection in `migrate.js`. Back up data before migration. |
| **Security & OWASP Regressions** | Input injection or XSS in new organ donation forms and certificates. | Strictly sanitize all text fields, validate ENUMs, use parameterized SQL queries, escape certificate downloads. |

---

## 4. Phase-by-Phase Implementation Plan

### Phase A: Repository Audit & Baseline (Completed)
- [x] Full repository audit (Frontend, Backend, DB, Security, Tests).
- [x] Verify baseline tests pass (`npm run lint`, `npm run build`, `npm run test:unit`).
- [x] Create feature branch `feature/karnataka-blood-organ-platform`.
- [x] Publish `docs/TRANSFORMATION_PLAN.md`.

### Phase B: Karnataka & India Regional Localization
- [ ] **Indian Mobile Phone Number System:**
  - Update `shared/phone.js` to accept 10-digit Indian mobile numbers beginning with 6–9.
  - Optional `+91` or `0` prefix, normalized to `+91XXXXXXXXXX`.
  - Update `PHONE_RULE` message for Indian mobile format.
  - Update backend validation in `server/utils/validate.js` and unit tests in `server/tests/rules.test.js`.
- [ ] **Karnataka Districts & Address Support:**
  - Replace Tanzanian regions with Karnataka's 31 districts: Bagalkote, Ballari, Belagavi, Bengaluru Rural, Bengaluru Urban, Bidar, Chamarajanagara, Chikkaballapura, Chikkamagaluru, Chitradurga, Dakshina Kannada, Davanagere, Dharwad, Gadag, Hassan, Haveri, Kalaburagi, Kodagu, Kolar, Koppal, Mandya, Mysuru, Raichur, Ramanagara, Shivamogga, Tumakuru, Udupi, Uttara Kannada, Vijayanagara, Vijayapura, Yadgir.
  - Add 6-digit Indian PIN code validation and support in address inputs.
- [ ] **Medical Council & Professional Registration:**
  - Update doctor registration field label and documentation to Karnataka Medical Council (KMC) / National Medical Commission (NMC).
- [ ] **Currency & Format Localization:**
  - Currency set to Indian Rupee (₹ / INR).
  - Date formats localized with `en-IN` / `kn-IN`.
- [ ] **Active Application Branding:**
  - Replace "Blood banking for Tanzania" with "Karnataka Blood Bank & Organ Donation Platform" / "ಕರ್ನಾಟಕ ರಕ್ತ ಮತ್ತು ಅಂಗಾಂಗ ದಾನ ವೇದಿಕೆ".
  - Update page titles, meta descriptions, manifests, and badges.

### Phase C: Bilingual English & Kannada (ಕನ್ನಡ)
- [ ] **Translation Architecture:**
  - Retain English-keyed dictionary architecture (`t('English text')`).
  - Create `src/locales/kn.js` for comprehensive frontend Kannada translations.
  - Create `server/locales/kn.js` for server notifications, status strings, and email templates.
- [ ] **Language Switching:**
  - Update `src/lang.js` and `src/i18n.jsx` to support `'en'` and `'kn'`.
  - Language toggle in UI displaying `English` and `ಕನ್ನಡ`.
  - Safe migration for `users.language` column to support `kn` and remap legacy `sw` to `en`.
- [ ] **Translation Completeness & Verification:**
  - Translate all navigation, registration forms, donation statuses, screening questions, notifications, and new organ donation interfaces.
  - Automated test verifying translation completeness and placeholder compatibility.

### Phase D: Protect Existing Blood Bank Capabilities
- [ ] Verify existing blood banking workflows:
  - Donor appointments, questionnaire screening, deferrals, blood unit tracking, inventory management, hospital blood requests, delivery tracking, and inter-bank transfers.
  - Run all unit tests to confirm zero regressions.

### Phase E: Organ Donation System Integration
- [ ] **Database Schema:**
  - Add `organ_pledges` table for citizen organ donation pledges (eyes/cornea, kidneys, liver, heart, lungs, pancreas, tissues) with emergency contact and nominee consent.
  - Add `organ_requests` table for hospital/recipient organ and tissue match coordination aligned with Jeevasarthakathe (SOTTO Karnataka) guidelines.
- [ ] **Backend Endpoints:**
  - Add `/api/organ-pledges` (create pledge, get my pledge, list pledges for managers/admin).
  - Add `/api/organ-requests` (create request, track status, hospital verification).
- [ ] **Frontend User Experience:**
  - Add Organ Donation Pledge section to Donor Dashboard.
  - Generate downloadable and printable **Karnataka Organ Donor Pledge Card** with official styling and donor ID.
  - Add Organ Request / Waitlist tab for hospitals and recipients.
  - Add Organ Registry tab in Manager Dashboard for authorized coordination.

### Phase F: Final Verification & Documentation
- [ ] Run linter: `npm run lint`.
- [ ] Run production build: `npm run build`.
- [ ] Run backend unit tests: `npm run test:unit`.
- [ ] Update `README.md` and `CHANGELOG.md`.
- [ ] Commit and push to GitHub remote branch.
