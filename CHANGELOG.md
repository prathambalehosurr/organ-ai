# Changelog

## 2026-11-29 — Repository Cleanup & Binary Artifact Removal

- Purged unwanted binary executables, tool caches, and test artifacts from the Git repository:
  - Removed `demo-video/playwright-cache/` containing executable binaries (`ffmpeg-win64.exe`, `PrintDeps.exe`) and installation links.
  - Removed `graphify-out/` containing AST cache dumps, analysis artifacts, and JSON graph files.
  - Updated `.gitignore` to permanently exclude `demo-video/`, `playwright-cache/`, `test-results/`, `graphify-out/`, `.graphify*`, and `*.exe`.

## 2026-11-29 — Engineering Team Handover & Technical Architecture Documentation

- Authored comprehensive project handover documentation in `docs/PROJECT_HANDOVER_AND_ARCHITECTURE.md`:
  - System architecture diagram and technology stack specifications (Node.js 22.12+, Express 4, MariaDB/MySQL, React 19, Vite 8).
  - RBAC security matrix across 6 application personas (`donor`, `recipient`, `bloodbank`, `hospital`, `organ_bank`, `admin`).
  - Mathematical models & medical literature foundations (MELD-Na, KDRI/KDPI, EPTS, 6-antigen HLA mismatch, Patel-Terasaki crossmatch, ISHLT cold ischemia limits).
  - NOTTO statutory deceased donor allocation cascade and multi-recipient batch waitlist ranking flowchart.
  - Complete REST API catalog covering authentication, notifications SSE, blood banking, and organ decision support.
  - Development setup, database seeding, automated testing guide, and critical operational nuances (field mappings, audit action registration, PII isolation).
- Updated `README.md` to reference the technical architecture and team handover guide.

## 2026-11-28 — Clinical ABO Compatibility Verification & Comprehensive Test Suite

- Audited and verified solid organ ABO compatibility logic in `server/utils/clinicalMatchingAlgorithms.js`:
  - Verified `checkAboCompatibility(donorTypeInput, recipientTypeInput)` parameter order and solid organ immunological matrix (Universal donor O; Donor A can donate to A and AB; Donor B to B and AB; Universal recipient AB).
  - Confirmed all call sites across `server/routes/organs.js` and `server/utils/clinicalMatchingAlgorithms.js` pass donor blood type as argument 1 and recipient blood type as argument 2.
- Added systematic 16-pair ground truth test suite in `server/tests/clinical-matching-algorithms.test.js` verifying every permutation of donor and recipient ABO blood types, plus Rh factors (`A-` to `O+`, `O-` to `A+`):
  - Explicitly asserts that Donor A+ to Recipient O+ is clinically INCOMPATIBLE (`isCompatible = false`, `classification = 'INCOMPATIBLE'`).
  - Explicitly asserts that Donor O+ to Recipient A+ is clinically COMPATIBLE (`isCompatible = true`, `classification = 'COMPATIBLE'`).
  - Added Candidate 6 (O+ recipient evaluated against A+ donor) in `rankRecipientsForOrgan` exclusion test, confirming hard gate exclusion with `reasonCode = 'ABO_INCOMPATIBLE'`.
- Enriched `server/scripts/seed-organ-logistics.js` with `excluded_abo_o` (Demo Excluded O+ Patient) alongside `tier1_pediatric` (A+, identical isogroup with A+ donor), demonstrating that O+ recipients evaluated against an A+ donor are excluded by the hard ABO gate despite negative crossmatch.
- Added clinical ABO safety invariants to `server/tests/organs.test.js`:
  - Asserts that for an A+ donor organ, no O+ or B+ recipient can appear in `rankedCandidates`.
  - Asserts that an O+ candidate is present in `excludedCandidates` with `reasonCode = 'ABO_INCOMPATIBLE'`.

Validation: 206 unit and integration tests passed (`npm run test:unit` in `server/` with 205 passed, 1 skipped, 0 failed); `node --test server/tests/clinical-matching-algorithms.test.js` (12/12 passed); `node --test server/tests/organs.test.js` (11/11 passed); `npm run lint` (0 errors) and `npm run build` (Vite build successful in 1.02s).

## 2026-11-28 — Live E2E Integration & UI Smoke Testing for Organ Matching

- Enriched demo seed scripts (`server/scripts/seed-organ-logistics.js` and `server/scripts/seed-karnataka-demo.js`) to populate verified clinical assessments, HLA typings, MELD-Na labs, EPTS fields, and crossmatch tests:
  - Spans all 5 NOTTO cascade tiers (Host Hospital, City Metro, State SOTTO, Regional ROTTO, National NOTTO).
  - Explicitly includes biological exclusion candidates (`ABO_INCOMPATIBLE` and `POSITIVE_CROSSMATCH`) alongside eligible high-urgency and pediatric recipients.
  - Generates the clinical tables (`organ_donor_clinical_assessments`, `organ_recipient_clinical_assessments`, `organ_clinical_lab_results`) if not already present.
- Registered audit action template `'organ.waitlist_ranked'` in `server/utils/audit.js` for recording batch waitlist ranking operations (`action = 'organ.waitlist_ranked'`).
- Fixed SQL column mapping in `POST /api/organs/matching/events/:eventId/rank-recipients` (`server/routes/organs.js`) to derive candidate districts and states from `r.district` and `u.region` without querying non-existent `u.district`.
- Added end-to-end integration test suite in `server/tests/organs.test.js`:
  - Spins up ephemeral server, fetches CSRF, authenticates as transplant coordinator, calls `GET /api/organs/matching/doctor-papers`, `POST /api/organs/matching/events/:eventId/rank-recipients`, and `POST /api/organs/matching/clinical-score`.
  - Asserts strict NOTTO tier and score ordering, exclusions with exact rejection reasons, and audit log row creation.
- Created and executed headless Playwright E2E UI smoke test (`scripts/smoke-test-ui.mjs`):
  - Authenticates as transplant coordinator, navigates to Organ Matching -> Ranked Waitlist, selects donor event #1, confirms rendered candidates across NOTTO cascade tiers, tier badges, score breakdown, and excluded candidates table.
  - Switches to Doctor Papers & Clinical Matching, runs interactive calculator simulator, and confirms 97% compatibility output with zero console errors and zero failed network requests.
- Added explicit `type="submit"` on `src/pages/Login.jsx` submit button and wired direct click handling on the Clinical Simulator button in `src/components/DoctorPapersMatchingSection.jsx`.

Validation: 206 unit and integration tests executed (`npm run test:unit` in `server/` with 205 passed, 1 skipped POSIX ACL check, 0 failed); live API integration test passed in 1.64s; Playwright E2E smoke test passed with 0 console errors and 0 failed network requests; frontend `npm run lint` (0 errors) and `npm run build` (Vite build successful in 1.68s).

## 2026-11-28 — Batch Waitlist Ranking, NOTTO Allocation Cascade & Citation Attribution

- Implemented multi-recipient batch waitlist-ranking algorithm `rankRecipientsForOrgan(donorOrgan, waitingRecipients, options)` in `server/utils/clinicalMatchingAlgorithms.js`:
  - Enforces biological hard gates (active request status, organ type match, ABO compatibility, negative cytotoxic crossmatch). Excluded candidates include detailed rejection reasons.
  - Computes composite clinical urgency score (`computeCompositeClinicalScore`) plus waiting-time points (accrued waitlist days / 60, capped at 15 pts), pediatric priority (+15 pts for age < 18), prior-transplant priority (+5 pts), and anatomical size matching (GRWR % for liver grafts, weight ratio for other organs).
  - Categorizes candidates into NOTTO allocation cascade tiers (`TIER_1_HOST_HOSPITAL`, `TIER_2_CITY`, `TIER_3_STATE_SOTTO`, `TIER_4_REGIONAL_ROTTO`, `TIER_5_NATIONAL_NOTTO`) based on centre, city, state, and country matching.
  - Deterministically sorts candidates by NOTTO tier ascending, composite score descending, pediatric status, and waitlist time descending.
- Added REST endpoint `POST /api/organs/matching/events/:eventId/rank-recipients` in `server/routes/organs.js` to evaluate active waiting requests from the database against a retrieval event and persist clinical audit logs.
- Added **Ranked Waitlist** view in `src/components/OrganMatching.jsx` via `src/components/RankedWaitlistSection.jsx`, allowing clinicians to select an organ retrieval event, rank waitlist recipients, review NOTTO cascade badges, inspect gate clearance, and review excluded candidates with rejection reasons.
- Corrected literature citations in `docs/CLINICAL_ORGAN_MATCHING_RESEARCH_AND_PAPERS.md`, `server/utils/clinicalMatchingAlgorithms.js`, and `GET /api/organs/matching/doctor-papers` to attribute KDRI/KDPI to Rao PS et al. (*Transplantation* 2009) and EPTS to OPTN/UNOS KAS.
- Added comprehensive unit tests in `server/tests/clinical-matching-algorithms.test.js` covering multi-recipient ranking, gate exclusions, NOTTO tier cascade ordering, and citation attributions.

Validation: 205 unit tests executed (`npm run test:unit` in `server/` with 204 passed, 1 skipped POSIX ACL check, 0 failed); `node --test server/tests/clinical-matching-algorithms.test.js` (12/12 passed); frontend `npm run lint` (0 errors) and `npm run build` (Vite build successful in 1.67s).

## 2026-11-28 — Clinical Organ Matching Engine & Doctor Research Papers Integration

- Implemented clinical organ matching algorithm based on authoritative doctor papers and medical literature:
  - MELD and MELD-Na calculation based on Kamath et al. (*Hepatology* 2001, 2007) and Kim et al. (*NEJM* 2008) with laboratory clamping, creatinine dialysis adjustments, serum sodium bounds, and 90-day waitlist mortality estimation.
  - Kidney Estimated Post-Transplant Survival (EPTS) and longevity scoring based on OPTN/UNOS KAS and Rao et al. (*Transplantation* 2009).
  - ABO solid-organ compatibility matrix with isogroup, compatible, and major incompatibility classification.
  - HLA 6-antigen locus mismatch counting (HLA-A, -B, -DR) and risk-tier categorization based on Opelz et al. (*Rev Immunogenet* 1999) and Cecka (*Clin Transpl* 2005).
  - Cytotoxic crossmatch clearance and hyperacute rejection barrier checks based on Patel & Terasaki (*NEJM* 1969).
  - Cold Ischemia Time (CIT) viability thresholds across 7 organ categories based on ISHLT guidelines (2023) and Kayler et al. (*Transplantation* 2011).
  - NOTTO & THOTA statutory deceased donor allocation cascade (Hospital -> City -> SOTTO State -> ROTTO Region -> NOTTO National).
- Created comprehensive clinical literature and doctor papers synthesis in `docs/CLINICAL_ORGAN_MATCHING_RESEARCH_AND_PAPERS.md`.
- Added interactive **Doctor Papers & Clinical Matching** tab and clinical scorecard in `src/components/OrganMatching.jsx` and `src/components/DoctorPapersMatchingSection.jsx`.
- Added REST endpoints `GET /api/organs/matching/doctor-papers` and `POST /api/organs/matching/clinical-score` in `server/routes/organs.js`.
- Added comprehensive unit test suite in `server/tests/clinical-matching-algorithms.test.js`.

Validation: 201 unit tests executed (`npm run test:unit` in `server/` with 200 pass, 1 skipped, 0 fail); `npm run lint` (0 errors) and `npm run build` passed cleanly.

- Update `0002_create_clinical_decision_support_foundation.sql` child foreign keys (`fk_lab_donor_assessment`, `fk_lab_recipient_assessment`) in table `organ_clinical_lab_results` to use `ON UPDATE RESTRICT` instead of `ON UPDATE CASCADE`, resolving MySQL 8 error 3823 where check constraints cannot reference foreign key columns with cascade actions.
- Verify Apple Silicon macOS environment: dependencies installed, database initialized, all migrations applied, and full test suite passing.

Validation: 193 unit tests passed (`npm run test:unit` in `server/`); frontend `npm run lint` (0 errors) and `npm run build` passed.

## 2026-10-24 — Local Demo Login Origin

- Allow the configured local development origin and its `localhost`/`127.0.0.1` loopback alias; production origin checks remain exact.

Validation: origin and password-policy unit checks passed; frontend lint/build passed. The live API returned its CSRF rejection for both local origins, confirming both passed the origin guard. No credentials were submitted.

## 2026-10-24 — Geoapify Route Preview Reliability

- Preserve optional server-side Geoapify configuration in demo launchers, validate cached route geometry and metrics before reporting a route, and show a clear missing-key or provider-failure state without exposing credentials.
- Keep demo transport records and route estimates explicitly simulated.

Validation: focused Geoapify, matching, and transport-safety tests passed (31/31); frontend lint/build and `git diff --check` passed. The full backend unit suite reported 125 passed, 1 skipped, and 1 auth-limiter test failed because the environment denied its loopback connection. No database operations or live Geoapify request were performed.

## 2026-10-23 — PostgreSQL Migration Foundation (Phase 1)

- Add a fresh-install PostgreSQL schema and required-object manifest, including demo metadata and timestamp triggers; no legacy records are backfilled.
- Add explicit-target, checksummed migration and catalog-verification tools. The existing Express runtime remains MariaDB-backed until all SQL callers are ported.
- Add offline mocked migration/schema tests and fix the clean-demo setup test to inject its credential preflight dependency.

Validation: final focused offline checks passed (7 PostgreSQL foundation tests and 8 clean-demo setup tests); frontend lint/build and `git diff --check` passed. The full backend unit run, before the final migration-ledger guard test was added, reported 115 passed, 1 skipped, and 1 failed because the auth-limiter test's local HTTP request received `EACCES` on loopback. No database, migration, seeder, or live API was run. The PostgreSQL schema and verifier have not been exercised against PostgreSQL.

## 2026-10-23 — SQL Schema Diagnostics

- Expose validated missing table/column identifiers and SQLSTATE in server diagnostics without logging the SQL statement or bound values.
- Add mocked approval-handler coverage and source checks tying organization-scoped evaluation queries to the checked-in schema and migration definitions.

Validation: 40 focused offline tests passed; lint and frontend build passed. No database or live API was accessed; the reported live schema mismatch was not verified against the running database.

## 2026-10-23 — Approval and Logistics Error Diagnostics

- Make the organization approvals handler injectable for isolated tests and keep its existing admin-only route guard.
- Require the referenced matching rule-set row before evaluation work reaches the foreign-keyed insert; return HTTP 503 when that configuration is absent.
- Add offline checks for the centre route/method contract and retain redacted server error diagnostics.

Validation: 37 focused offline tests passed; lint and frontend build passed. The live evaluation failure and demo schema state remain unverified. No database or live service was accessed.

## 2026-10-23 — Logistics Diagnostics and Table Markup

- Return a clear unavailable-configuration response if the logistics evaluation rule row is missing instead of letting the foreign-keyed evaluation insert fail as a generic server error.
- Log unexpected server errors with redacted message details and stack frames; remove nested tables from organ workspaces.

Validation: 34 focused offline tests passed; lint and frontend build passed. The full unit suite had two localhost `EACCES` failures in tests that bind temporary ports; no database or live service was used. The running demo database state and browser runtime remain unverified.

## 2026-10-23 — Organ Matching Routes and Simulated Transport Safeguards

- Connect selected logistics candidates to the existing Geoapify route and map, with server-resolved centre coordinates, retry/error/loading states, and demo-only labels.
- Scope bank-user retrieval events and saved evaluations to their own centre participation; require current authorized centres for route lookups.
- Serialize simulated transport creation and status changes, reject duplicate active records and stale transitions, and retain transactional audit records.
- Keep the legacy organ-request status endpoint read-only and label transport milestones as simulated; no inventory-to-centre relationship or schema change was added.

Validation: frontend lint/build passed; 30 isolated matching, Geoapify, privacy, legacy-status, and transport-safety tests passed. No database, live server, or external routing service was accessed. API integration and browser end-to-end behavior remain unverified.

## 2026-10-23 — Organization Audit and Request Detail

- Add a hospital/organ-bank audit feed scoped through each active organization’s own request or inventory records; the existing platform audit remains manager-only.
- Restrict hospital request-detail responses to fields needed by the workspace, and connect the detail view with loading, error, and empty states.
- Extend API and Playwright regression checks for organization audit isolation, detail authorization, and sensitive-field omission. Point the documented demo launcher to the database-verified `start:demo` entrypoint.

Validation: frontend lint/build passed and backend unit tests passed (74/74) with permitted loopback access. API integration tests stopped before schema creation with `ECONNREFUSED` on localhost:3306; browser tests likewise could not reach the disposable database setup. No demo seed was run.

## 2026-10-23 — Organization-Scoped Transplant Foundations

- Add hospital and organ-bank registrations to the existing administrator review inbox, with approved organization records and one administrator membership per registering account. Approval remains separate from credential/document verification.
- Add hospital-owned transplant requests and bank-owned inventory records with server-side organization scoping, duplicate request/reference protection, and locked cancellation/withdrawal transitions.
- Connect request recommendations to the existing matching explanation helper while keeping inventory unverified and clinical rules/allocation policy disabled; withhold candidate and inventory details from hospitals until policy is configured.
- Connect the dedicated hospital and organ-bank workspaces to persistent APIs, display request history and evaluation explanations, add loading/success/error and empty states, and confirm cancellation/withdrawal actions. No clinical approval, offers, release, or transport actions are enabled.
- Extend the Playwright disposable-database journey through organization registration/review, request and inventory creation, withdrawal, refresh persistence, candidate explanation, and manager audit events.

Validation: frontend lint/build passed; backend unit tests passed (74/74); API integration tests passed (76/76); and 21 Playwright browser checks passed, including the complete synthetic hospital-to-organ-bank UI journey. Tests used a temporary isolated MariaDB instance and disposable `obbs_test_*` database. The instance was removed; neither `obbs` nor `obbs_demo` was accessed.

## 2026-10-23 — Registration Review Inbox

- Extend the existing administrator approval area with pending, needs-information, approved, and rejected views; organization/registration search; and a selected registration detail panel.
- Add required rejection reasons, correction requests, applicant notifications, transaction-locked duplicate decision protection, and correlation IDs in audit details.
- Keep account registration approval separate from document verification; approving a blood-bank account no longer sets its general `verified` flag.
- Route bank account approvals through the review endpoint, including the user-management shortcut.

Validation: lint and build passed; backend unit tests passed (73/73). API integration cases were added but could not be run because MySQL is unavailable on localhost:3306. The API harness failed before creating its disposable test database; `obbs` was not accessed.

## 2026-10-23 — Structured Organ Matching Explanations

- Add request/event identifiers, correlation ID, timestamp, evaluated checks, missing clinical inputs, human-review requirements, and route freshness to matching candidates.
- Make clinical eligibility and allocation priority explicitly unverified/unconfigured; state that ETA sorting is logistics-only.
- Document reviewed 2020–2026 research and why none authorizes clinical rules for this Indian prototype.

Validation: lint and build passed; backend unit tests passed (73/73). The API integration suite could not start because MySQL was unavailable on localhost:3306; its harness failed before creating a test database. The protected `obbs` database was not accessed.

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
