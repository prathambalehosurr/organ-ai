# Security & Production-Readiness Audit Report

**Platform:** Karnataka Blood Bank & Organ Donation Platform  
**Branch:** `feature/karnataka-blood-organ-platform`  
**Date:** 2026-10-19  
**Auditor:** Antigravity Senior Engineering & Security Pair  
**Status:** Audit Completed & Remediated  

---

## 1. Executive Summary

A comprehensive security, authorization, regulatory compliance, and production-readiness audit was performed on the `feature/karnataka-blood-organ-platform` branch. 

All newly introduced endpoints, database models, migration scripts, dashboards, and donor pledge card generators were evaluated for:
1. **Authentication & Authorization:** Role-based access control (RBAC), token validation, session expiration, and prevention of Insecure Direct Object References (IDOR).
2. **Data Privacy & Medical Confidentiality:** Protection of patient names, doctor contact details, hospital notes, and organ request records.
3. **Regulatory Compliance (THOTA 1994):** Ensuring the platform and pledge cards clearly present voluntary donor intentions without falsely claiming government agency verification or automated clinical organ matching.
4. **Code Quality & Stability:** Static analysis, unit and regression tests, production Vite build, and runtime startup verification.

Four vulnerabilities/risks were identified and remediated. With the fixes applied and regression tests passing, the codebase is in a verified, hardened state.

---

## 2. Findings & Remediation Matrix

| ID | Severity | Category | Affected Endpoint / File | Description | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **SEC-01** | **Critical** | Runtime Availability | `server/routes/organs.js` | Module resolution and export mismatch (`HttpError`, `requireAuth`, `notifyUser`) caused Node.js syntax errors preventing server startup when loading organ routes. | **Fixed & Verified** |
| **SEC-02** | **High** | Broken Access Control (IDOR) / PII Leak | `GET /api/organs/requests` | If an authenticated user with role `donor` called the endpoint, a fallback `else` branch returned **all** confidential organ requests statewide with recipient personal information. | **Fixed & Verified** |
| **SEC-03** | **Medium** | Business Logic / Input Validation | `PUT /api/organs/requests/:id/status` | Arbitrary status jumping allowed transitioning directly from `pending` to `transplanted` or modifying terminal states; non-integer IDs were not sanitized with `parseId`. | **Fixed & Verified** |
| **SEC-04** | **Medium** | Regulatory Compliance (THOTA 1994) | `src/utils/organPledgeCard.js`, `OrganPledgeSection.jsx` | Pledge cards and UI headers displayed "Government of Karnataka · Jeevasarthakathe", falsely implying official statutory government agency issuance. | **Fixed & Verified** |
| **SEC-05** | **Low** | Internationalization | `src/locales/kn.js` | Missing Kannada translations for newly added legal disclaimers and updated card titles. | **Fixed & Verified** |

---

## 3. Detailed Findings & Fixes

### SEC-01: Module Resolution Failure in Organ Routes (Critical)
* **Vulnerability:** In `server/routes/organs.js`, imports referenced non-existent exports:
  * `HttpError` was imported from `../utils/validate.js` instead of `../utils/http.js`.
  * `requireAuth` was imported from `../middleware/auth.js` instead of `authenticate`.
  * `notifyUser` was imported from `../utils/notify.js` instead of `notify`.
  * Route handlers were not wrapped in `ah()` (async handler), risking unhandled rejections hanging Express 4.
* **Remediation:** 
  * Updated imports in `server/routes/organs.js` to import `authenticate`, `ah`, `HttpError`, `parseId`, and `notify`.
  * Applied `router.use(authenticate)` for uniform authentication across all organ endpoints.
  * Wrapped all async routes in `ah(...)`.
* **Verification:** Backend server boots cleanly on port 5000 with zero syntax errors (`task-99.log`).

### SEC-02: Information Disclosure & IDOR in Organ Requests (High)
* **Vulnerability:** `GET /api/organs/requests` previously branched:
  ```javascript
  if (req.user.role === 'recipient') {
      requests = await query('SELECT * FROM organ_requests WHERE recipient_id = ? ...', [req.user.id]);
  } else {
      requests = await query('SELECT r.*, u.name AS recipient_name ... FROM organ_requests r JOIN users u ...');
  }
  ```
  An authenticated donor executing `GET /api/organs/requests` fell into the `else` branch and received the entire statewide organ matching registry, exposing recipient patient names, doctor mobile numbers, hospital names, KMC registration numbers, and medical notes.
* **Remediation:** Restructured query authorization:
  ```javascript
  if (['admin', 'bloodbank'].includes(req.user.role)) {
      requests = await query('SELECT r.*, u.name AS recipient_name ... FROM organ_requests r JOIN users u ...');
  } else if (req.user.role === 'recipient' || req.user.role === 'donor') {
      requests = await query('SELECT * FROM organ_requests WHERE recipient_id = ? ...', [req.user.id]);
  } else {
      requests = [];
  }
  ```
  Donors and recipients are strictly sandboxed to their own records.
* **Verification:** Unit tests in `server/tests/organs.test.js` verify that `donor` role callers cannot query statewide requests.

### SEC-03: Arbitrary Status Transition & Parameter Validation (Medium)
* **Vulnerability:** `PUT /api/organs/requests/:id/status`:
  * Accepted `Number(req.params.id)` without validating against `NaN` or non-positive numbers.
  * Allowed transitions between arbitrary states (e.g. `rejected` -> `transplanted` or `pending` -> `transplanted`).
  * Allowed rejection without documenting a reason.
* **Remediation:**
  * Added `parseId(req.params.id)` to strictly enforce positive integer IDs (throws 400 on invalid or non-numeric IDs).
  * Implemented `ALLOWED_STATUS_TRANSITIONS` state machine:
    * `pending` $\rightarrow$ `approved` \| `rejected`
    * `approved` $\rightarrow$ `matched` \| `rejected`
    * `matched` $\rightarrow$ `transplanted` \| `rejected`
    * `transplanted` and `rejected` are terminal states.
  * Enforced mandatory rejection reason when status is updated to `rejected`.
* **Verification:** Tested in `server/tests/organs.test.js` covering valid and invalid status transitions.

### SEC-04: Statutory Regulatory Compliance (THOTA 1994) (Medium)
* **Regulatory Context:** The *Transplantation of Human Organs and Tissues Act (THOTA), 1994* governs organ donation in India. Official waitlists and allocations are managed exclusively by NOTTO, ROTTO, and SOTTO (Jeevasarthakathe in Karnataka). A public platform must not falsely represent itself as the official government authority or issue cards claiming to be official government identity documents.
* **Vulnerability:**
  * Downloadable pledge card header displayed: `Government of Karnataka · Jeevasarthakathe`
  * Recipient dashboard stated: `Registered with Jeevasarthakathe (SOTTO Karnataka) organ waitlist and matching network.`
* **Remediation:**
  * Reframed branding to: `Karnataka Voluntary Organ Donor Registry (Jeevasarthakathe Aligned)`
  * Updated card title to: `VOLUNTARY ORGAN DONOR PLEDGE CARD` / `ಕರ್ನಾಟಕ ಸ್ವಯಂಪ್ರೇರಿತ ಅಂಗಾಂಗ ದಾನ ಪ್ರತಿಜ್ಞಾ ಕಾರ್ಡ್`
  * Added statutory notice on card:
    > *"Notice: Voluntary pledge expressing donor intent under THOTA 1994 principles. Not a statutory government certificate. Family consent required at time of donation."*
  * Added prominent disclaimer in donor pledge UI:
    > *"Disclaimer: This voluntary pledge card reflects personal donation intent in alignment with Jeevasarthakathe guidelines. It is not an official government-issued ID or statutory NOTTO registration. Legal consent must be reaffirmed by legal next of kin."*
  * Updated recipient dashboard copy to clarify internal coordination scope:
    > *"Internal hospital coordination registry for organ matching requests. Clinical allocation and legal authorization occur via NOTTO/SOTTO (Jeevasarthakathe) in accordance with the Transplantation of Human Organs Act (THOA)."*
* **Verification:** Verified via `server/tests/organs.test.js` regex checks against source files.

---

## 4. Verification & Testing Evidence

### 4.1 Automated Tests Executed

| Test Suite | Command | Details | Result |
| :--- | :--- | :--- | :--- |
| **Backend Unit Tests** | `npm run test:unit` (from `server/`) | 49 tests across `rules.test.js`, `security-rules.test.js`, `translation.test.js`, and `organs.test.js` | **49 Passed / 0 Failed** |
| **Frontend Linting** | `npm run lint` | oxlint running on 113 files across `src/`, `server/`, `shared/`, `scripts/` | **0 Errors, 0 Warnings** |
| **Frontend Production Build** | `npm run build` | Vite production compilation & bundling | **Built cleanly in 2.46s** |

### 4.2 Distinguishing Executed vs Reviewed Checks

* **Actually Executed in Environment:**
  * `npm run test:unit` executing 49 tests (Node test runner).
  * `npm run lint` executing oxlint static security analysis.
  * `npm run build` compiling client assets.
  * Node dev server restart verified via `task-99.log`.
  * Regex validation of migration statements for `organ_pledges` and `organ_requests` from `schema.sql`.
* **Reviewed via Static Code Trace (Not executed against live database):**
  * `npm run test:api`: Requires a live MySQL daemon running on localhost. In this environment, MySQL service was offline (`ECONNREFUSED 127.0.0.1:3306`), so full live database seeding and destruction was not run.
  * Live SMS/Email dispatch: Not executed because `SMTP_HOST` is unconfigured in development. Handled safely by mock/in-app logging.

---

## 5. Medical & Clinical Suitability Audit

1. **No Automated Clinical Allocation:** Confirmed that submitting an organ request creates a `pending` database record. There is no automated algorithmic matching, tissue typing, scoring, or automated organ dispatch.
2. **Clinical Verification Workflow:** Organ requests require attending doctor details (name, phone, KMC/NMC registration number). Status transitions are restricted to authenticated administrators and blood bank managers.
3. **No Clinical Guarantees:** All UI sections state clearly that the platform coordinates voluntary pledges and internal hospital requests without guaranteeing organ availability or clinical compatibility.

---

## 6. Release-Readiness Verdict

### **VERDICT: READY FOR STAGING DEPLOYMENT**

* **Blockers Remaining:** **None.**
* **Safe Next Steps for Production Deployment:**
  1. **Database Migration:** Ensure `node scripts/migrate.js` is executed on the staging/production database to apply `organ_pledges`, `organ_requests`, and the `users.language` ENUM update.
  2. **MySQL Service:** Start the production MySQL server instance and configure `.env` with strong credentials.
  3. **SMTP Configuration:** Configure `SMTP_HOST` in production `.env` for transactional emails.
  4. **Git Branching:** Merge `feature/karnataka-blood-organ-platform` into `main` after user review.
