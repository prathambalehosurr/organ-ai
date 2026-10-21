# Changelog

## 2026-10-21 — Organ AI Demo Launchers

- Rebrand the visible app, login/sidebar logo, browser/PWA metadata, and generated certificates, donor cards and reports as Organ AI.
- Add Windows and macOS launchers that pin the API to `obbs_demo`, refuse occupied service ports, and never install, migrate, seed or import databases.
- Add a demo-only API entrypoint that verifies its resolved and connected database before listening and skips automatic startup expiry/reminder writes.
- Document per-platform dependencies, local environment setup and a manual demo-database transfer procedure.

Validation: lint and build passed; Node syntax and static launcher/configuration assertions passed. The Bash parser was unavailable on Windows, so the macOS script was not executed. No databases or running services were started or changed.

## 2026-10-21 — Isolated Karnataka Demo Dataset

- Add a target-pinned, marker-based synthetic data seeder and matching cleanup command for `obbs_demo`; both refuse production and never target `obbs`.
- Include role-based demo accounts, reconciled per-bag blood stock, workflow examples, campaign and appeal scenarios, notifications, audit entries, and informational organ records without enabling clinical matching or logistics.
- Document the dry-run/apply commands, private local credential file, and guarded cleanup.

Validation: MySQL preflight confirmed `obbs_demo` was absent while application configuration remained on `obbs`. Dry run and seed passed; 19 accounts' local credentials matched stored hashes without printing them, API health connected to `obbs_demo`, and rerun was an idempotent no-op. Stock, references, appointment/donation consistency, no-target appeal effects, and disabled organ/logistics checks passed. No emails or live Geoapify requests were made.

## 2026-10-21 — Demo Dashboard and Workflow Verification

- Document a process-local PowerShell setup for browsing `obbs_demo` while keeping SMTP and Geoapify disabled.
- Verify seeded donor, recipient, hospital and manager dashboard sections, low-stock display, recipient blood/organ requests, donor pledge, hospital workflow views and manager audit activity without performing workflow writes.

Validation: lint/build passed; unit 72/72, API 75/75 and browser/security 15/15 passed. API and browser suites used the same confirmed-absent disposable `obbs_test_demo_e2e_20261021_01` database serially and removed it after each run. Four demo roles loaded 21 dashboard sections with no page or API errors; only expected login audit entries were added. The demo's 49 available bags still reconcile with stock, organ evaluation/matching and transport remain disabled, and no email or live Geoapify call occurred.

## 2026-10-21 — Logistics Browser Verification

- Keep the Leaflet transport map mounted while route data changes; replace only its road or clearly labelled straight-line overlay.
- Add browser verification for the route refresh from cached road data to the unavailable-provider fallback without map runtime errors or workflow changes.

Validation: existing-config MySQL and read-only API health checks passed. API tests passed (75/75) and browser checks passed (15/15) against disposable `obbs_test_*` databases. Lint and build passed. SMTP and live Geoapify were not used; `obbs` was not modified. Clinical evaluation and organ matching remain disabled.

## 2026-10-20 — SMTP Safety and Logistics Verification

- Validate SMTP host, port and complete authentication settings; require STARTTLS or implicit TLS, set connection timeouts, and keep provider errors out of client responses/logs.
- Add mocked SMTP delivery, authentication, timeout, TLS and test-recipient checks; prevent a declined delivery from being marked sent.
- Serve valid cached routes when Geoapify is unavailable and exercise authenticated route retrieval, geometry display and straight-line-only fallback in browser checks.

Validation: lint/build passed; 72/72 unit, 75/75 API and 15/15 browser checks passed using disposable databases. SMTP is not configured, so no email was sent. Live Geoapify routing was separately verified against fictional test-centre coordinates; automated tests remain offline.

## 2026-10-20 — Live Geoapify Routing Verification

- Validate Geoapify route geometry as a LineString or MultiLineString with valid geographic coordinates; malformed successful responses remain unavailable with no road metrics.
- Expand mocked route and matrix coverage for invalid credentials, rate limits, provider failures, timeouts, malformed data and missing coordinates.

Validation: one controlled live Routing API request between the verified fictional Bengaluru North and South transplant centres returned road distance, duration and MultiLineString geometry. Lint/build passed; 68/68 unit tests, 75/75 API tests and 12/12 browser security checks passed. The key remains server-side and its value was absent from the production bundle. Automated tests use mocked provider responses and no live network.

## 2026-10-20 — Manual Test Follow-up

- Prevent a blood bank from completing a donation before its appointment date; disable the future-date donation check in the hospital dashboard.
- Correct API test fixtures to match current Indian phone and Kannada locale rules, repair organ security-test INSERT handling, and isolate API routing tests from external Geoapify calls.
- Add regressions for concurrent duplicate stock issue/transfer, no-recipient appeals, future appointment completion, date entry and hospital Stock navigation.

Validation: lint and production build passed; 67/67 unit tests, 75/75 API tests, and 12/12 browser security checks passed. API and browser checks used disposable test databases; local synthetic data was preserved. SMTP remains unconfigured and live Geoapify routing was not checked in this follow-up.

## 2026-10-20 — Geoapify Routing Demo Setup

- Route requests now use only `GEOAPIFY_API_KEY`; a Google Maps key is no longer passed to Geoapify.
- Added an idempotent `seed:organ-logistics` command for fictional Bengaluru retrieval and transplant centres, a sample request, and retrieval event. Credentials are stored in the private local demo credentials file.
- Added Geoapify routing checks to the backend unit suite and corrected routing setup documentation and map attribution.

Validation: `npm run lint`, `npm run build`, and `cd server && npm run test:unit` pass (67 tests). The local XAMPP schema migration and demo seed succeeded; 3 centres, 1 active event, and 1 request are present. Live Geoapify road routing and Route Matrix evaluations were verified with the fictional hospital coordinates.

## 2026-10-19 — Organ Logistics Decision Support

- Added separate transplant-centre profiles and manager-recorded retrieval events; local donor pledges and recipient requests do not establish an available organ or verified centre.
- Added a deterministic centre gate and logistics ordering with a 15-minute Google Routes cache. Missing or failed routing has no fabricated ETA or rank.
- Persisted evaluation snapshots, disabled rule-governance metadata, and append-only staff review decisions with audit events. Evaluations never alter organ-request workflow status.
- Added staff-only English/Kannada decision-support UI for centre profile submission and verification, retrieval events, evaluations, and review decisions.
- Added evidence register and setup/manual verification notes. No clinical compatibility, allocation priority, or preservation-window rules are active; all clinical results remain unverified pending specialist and authority approval.

Validation: `npm run lint`, `npm run build`, and `npm run test:unit` pass (57 tests). `npm run test:api` and `npm run test:security-ui` could not start because no local MySQL server is listening on port 3306; API behavior still needs verification with the dedicated test database.

## 2026-10-19 — Karnataka Blood Bank & Organ Donation Platform Transformation

- Transformed the platform to serve Karnataka, India, with full bilingual support in English and Kannada (ಕನ್ನಡ).
- Indian Mobile Validation: updated `shared/phone.js` and server validation to accept valid 10-digit Indian numbers (`6-9` prefix, optional `+91` or `0`), normalizing to `+91XXXXXXXXXX`.
- District Support: integrated all 31 Karnataka districts (Bagalkote, Ballari, Belagavi, Bengaluru Rural, Bengaluru Urban, Bidar, etc.).
- Doctor Registration: localized doctor credentials to Karnataka Medical Council (KMC) / National Medical Commission (NMC).
- Full Kannada Translation: created `src/locales/kn.js` (784 keys) and `server/locales/kn.js` (359 keys) covering 100% of UI and server notifications.
- Organ Donation Suite:
  - Additive database schema for `organ_pledges` and `organ_requests`.
  - Citizen organ pledging (corneas, kidneys, liver, heart, lungs, pancreas, tissues) with nominee/emergency contacts.
  - Official, printable and downloadable Karnataka Organ Donor Pledge Card with card ID and 108/104 helplines.
  - Recipient organ match request workflow and tracking on the Karnataka waitlist.
  - Manager Organ Registry dashboard for authorized healthcare coordination.
  - Fixed false error on organ request submission: registered missing audit actions (`organ.requested`, `organ.pledged`, `organ.revoked`, `organ.status_changed`) and categories in `server/utils/audit.js`.
  - Enhanced frontend submission flow in `src/components/OrganRequestSection.jsx` and `src/hooks.js` to cleanly differentiate submission success from list refresh failures.
  - Added official NOTTO call-to-action in `src/components/OrganPledgeSection.jsx` linking securely to `https://notto.abdm.gov.in` for statutory national registration.
  - Clarified donor card in `src/utils/organPledgeCard.js` to prominently state: "Hospital Donor Intent Registry Card — Informational Only; Not a Government Certificate", while displaying the official NOTTO registry URL.
  - Added bilingual English and Kannada localization for all NOTTO notices and card clarity banners.
- Non-destructive Database Migrations: safe `users.language` migration supporting `kn` and remapping legacy `sw` preferences to `en`.

- Donor Dashboard Blank-Page Resilience:
  - Fixed blank-page crash caused by lazy-loaded dynamic imports failing when external dependencies (`html-escaper`, `file-saver`) were discovered during Vite runtime optimization.
  - Added resilient retry helper `safeLazy` in `src/App.jsx` to gracefully recover from 504 Outdated Optimize Dep chunk invalidations and transient network errors.
  - Implemented `ErrorBoundary` in `src/components/ui.jsx` and wrapped post-login dashboard routes in `src/components/Layout.jsx` to prevent unhandled component errors from crashing the page.
  - Defensive `(FileSaver?.saveAs || FileSaver)` calls in `src/utils/organPledgeCard.js`, `src/utils/donorCard.js`, and `src/utils/certificate.js`.
  - Updated `scripts/check-security-ui.mjs` test credentials to use valid Karnataka district and Indian mobile number format.

Validation: 52 unit, translation, security, and compliance tests passed; 10 browser UI security checks passed; frontend oxlint passed with 0 warnings and 0 errors across 113 files; production Vite build passed (`vite v8.3.2`). All existing user data and database records preserved.

## 2026-10-10 — Security Recommendations and Snyk Findings

- Resolve all 41 Snyk code findings without ignoring them or excluding application source.
- Upgrade vulnerable PDF dependencies and use patched mail/rate-limit libraries.
- Move browser sessions to HttpOnly cookies with signed-cookie CSRF protection.
- Add server logout, session-version revocation, strict JWT algorithms/claims and stream expiry.
- Add authentication rate limits, security headers and no-store private API responses.
- Enforce bcrypt byte limits and stronger manager passwords; remove public password fallbacks.
- Generate private demo/test credentials and refuse production demo seeding.
- Validate notification IDs, safely serialize events and protect certificate/card downloads.
- Reject malformed input types and encode validated phone links while retaining valid local formats.
- Remove confidential email/reset-link logging and require production SMTP TLS.
- Add isolated API/load/browser test environments and safe Windows setup with locked dependencies.
- Upgrade the local session schema and rotate 44 published demo passwords; preserve the custom
  manager password, all record counts and stock totals.
- Document configuration changes and validation in [SECURITY.md](docs/SECURITY.md).

Validation: Snyk Code reported zero findings and zero ignores; both Snyk dependency scans
and npm audits were clean. All 38 unit checks, 72 API checks and 10 browser checks passed,
as did lint/build. The 400-request load check had zero failures. Tests used disposable
databases and never sent live email. Snyk Secrets remains disabled (HTTP 403).

## 2026-10-08

### Project Documentation

- Added the maintainer's GitHub profile to the README.
- Recorded documentation and commit attribution preferences for future updates.

### Tanzanian Mobile Number Validation

Registration and profile forms previously accepted invalid numbers such as `00000000`.
Doctor phone checks allowed arbitrary country codes, and courier phone numbers were not
validated. These fields now use the same rules in React and the Express API.

- Accept local mobile numbers with exactly 10 digits starting with `06` or `07`.
- Accept international equivalents starting with `+2556` or `+2557`.
- Allow spaces and hyphens, and save accepted numbers in canonical `+255` format.
- Reject invalid prefixes, country codes, lengths and non-string values before saving.
- Show validation messages in English or Swahili.
- Keep existing records intact; normalization applies to new registrations and updates.

Examples: `0612345678` becomes `+255612345678`, and `0712 345 678` becomes
`+255712345678`. This validates the format; it does not verify phone ownership.

### Validation

- 28 unit tests passed, including accepted formats and malformed inputs.
- 64 API tests passed, including registration for all three roles, profile updates,
  doctors' numbers and courier dispatches.
- Production build and lint passed.
- 120 browser phone checks passed across all four forms at desktop (1440 px) and
  mobile (390 px) widths, with no JavaScript errors.
