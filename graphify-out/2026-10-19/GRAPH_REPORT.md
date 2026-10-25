# Graph Report - online-blood-banking-system  (2026-10-19)

## Corpus Check
- 124 files · ~129,804 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 6 file(s) not represented in the graph (top: (none) 2, .webmanifest 1, .example 1)

## Summary
- 750 nodes · 2729 edges · 40 communities (34 shown, 6 thin omitted)
- Extraction: 99% EXTRACTED · 1% INFERRED · 0% AMBIGUOUS · INFERRED: 21 edges (avg confidence: 0.89)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `5bdb1d8f`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- useI18n
- i18n.jsx
- rules.js
- validate.js
- rules.test.js
- package.json
- seed-history.js
- test-environment.js
- report.js
- appointments.js
- api.test.js
- app.js
- utils/stock.js
- server/package.json
- db.js
- translate
- security-rules.test.js
- Rule values
- migrate.js
- load.js
- Security & Production-Readiness Audit Report
- routes/auth.js
- public/sw.js
- Karnataka Blood Bank & Organ Donation Platform
- 2. Baseline Architecture Audit
- prepare-local.mjs
- Security Review — 2026-10-10
- 4. Phase-by-Phase Implementation Plan
- dependencies
- security-api.test.js
- Campaigns.jsx
- 2026-10-08
- scripts
- clean-test-data.js
- Project Workflow

## God Nodes (most connected - your core abstractions)
1. `useI18n()` - 102 edges
2. `api()` - 78 edges
3. `query()` - 52 edges
4. `Card()` - 49 edges
5. `Badge()` - 46 edges
6. `Alert()` - 44 edges
7. `Loading()` - 41 edges
8. `useApi()` - 38 edges
9. `react` - 37 edges
10. `Field()` - 36 edges

## Surprising Connections (you probably didn't know these)
- `Blood stock is confidential` --references--> `requireRole()`  [INFERRED]
  README.md → server/middleware/auth.js
- `SEC-01: Module Resolution Failure in Organ Routes (Critical)` --references--> `ah()`  [INFERRED]
  docs/SECURITY_AUDIT.md → server/utils/http.js
- `SEC-01: Module Resolution Failure in Organ Routes (Critical)` --references--> `notify()`  [INFERRED]
  docs/SECURITY_AUDIT.md → server/utils/notify.js
- `2. Findings & Remediation Matrix` --references--> `HttpError`  [INFERRED]
  docs/SECURITY_AUDIT.md → server/utils/http.js
- `SEC-01: Module Resolution Failure in Organ Routes (Critical)` --references--> `HttpError`  [INFERRED]
  docs/SECURITY_AUDIT.md → server/utils/http.js

## Import Cycles
- None detected.

## Communities (40 total, 6 thin omitted)

### Community 0 - "useI18n"
Cohesion: 0.08
Nodes (127): react, api(), csrfToken(), AuthContext, useAuth(), BloodBanks(), MyRequests(), confirmReceived() (+119 more)

### Community 1 - "i18n.jsx"
Cohesion: 0.06
Nodes (53): 2026-10-19 — Karnataka Blood Bank & Organ Donation Platform Transformation, react-dom, react-router, BASE, App(), Dashboard(), DASHBOARDS, ForgotPassword (+45 more)

### Community 2 - "rules.js"
Cohesion: 0.22
Nodes (13): router, campaignState(), router, shape(), selectAppealTargets(), addDays(), ageOn(), checkEligibility() (+5 more)

### Community 3 - "validate.js"
Cohesion: 0.15
Nodes (22): 2. Findings & Remediation Matrix, SEC-01: Module Resolution Failure in Organ Routes (Critical), router, DELIVERY_NOTICE, NEW_REQUEST_TITLE, NEXT_STEPS, NEW_REQUEST_TITLE, router (+14 more)

### Community 4 - "rules.test.js"
Cohesion: 0.09
Nodes (36): RFC-2606, RFC-6761, NORMAL, composeEmail(), escapeHtml(), RECIPIENT_ERRORS, sendPendingEmails(), startEmailOutbox() (+28 more)

### Community 5 - "package.json"
Cohesion: 0.13
Nodes (14): devDependencies, oxlint, playwright, vite, @vitejs/plugin-react, engines, node, name (+6 more)

### Community 6 - "seed-history.js"
Cohesion: 0.09
Nodes (30): bcryptjs, pool, email, BANKS, DONORS, PENDING_BANK, RECIPIENT, REQUEST_HOSPITAL (+22 more)

### Community 7 - "test-environment.js"
Cohesion: 0.29
Nodes (4): playwright, errors, testDatabaseName(), testEnvironment()

### Community 8 - "report.js"
Cohesion: 0.19
Nodes (13): BarChart(), HorizontalBars(), niceScale(), CHART_COLORS, SUPPLY_DAYS, TREND_CHARTS, drawBarChart(), drawCharts() (+5 more)

### Community 9 - "appointments.js"
Cohesion: 0.25
Nodes (7): SCREENING_LIMITS, readScreening(), readVolume(), router, SCREENING_FIELD_LABELS, TRANSITIONS, classifyCollection()

### Community 10 - "api.test.js"
Cohesion: 0.13
Nodes (24): ADMIN, api, approvedAppointment(), approvedRequestFromDonor2(), auditLog(), bags(), book(), changedCredential (+16 more)

### Community 11 - "app.js"
Cohesion: 0.17
Nodes (20): express, origins, authenticate, PUBLIC_USER_FIELDS, publicUser(), requireRole(), SESSION_COOKIE, setSession() (+12 more)

### Community 12 - "utils/stock.js"
Cohesion: 0.23
Nodes (18): router, UNIT_STATUSES, compatibleDonorTypes(), today(), addUnits(), ALREADY_OUT, checkLowStock(), compatibleInStock() (+10 more)

### Community 13 - "server/package.json"
Cohesion: 0.05
Nodes (39): cookie-parser, cors, csurf, dotenv, helmet, nodemailer, dependencies, bcryptjs (+31 more)

### Community 14 - "db.js"
Cohesion: 0.26
Nodes (10): mysql2, app, config, RULES, withTransaction(), runScheduledChecks(), router, sendEligibilityReminders() (+2 more)

### Community 15 - "translate"
Cohesion: 0.21
Nodes (14): file-saver, html-escaper, ApiError, I18nProvider(), translate(), current, getLang(), setLang() (+6 more)

### Community 16 - "security-rules.test.js"
Cohesion: 0.18
Nodes (3): express-rate-limit, sessionSecret(), authLimiter()

### Community 17 - "Rule values"
Cohesion: 0.12
Nodes (17): Audit log, Bag-by-bag stock and expiry (Recommendation 7), Blood donation campaigns, Blood stock is confidential, Collection volume (Recommendation 13), Delivery of approved requests, Donor card, badges and reminders (Recommendation 9), Donor health screening (+9 more)

### Community 18 - "migrate.js"
Cohesion: 0.21
Nodes (15): query(), backfillUnits(), COLUMNS, columnType(), createStatement(), ENUMS, INDEXES, indexExists() (+7 more)

### Community 19 - "load.js"
Cohesion: 0.27
Nodes (7): apiClient(), client, sorted, started, timed(), timings, virtualUser()

### Community 20 - "Security & Production-Readiness Audit Report"
Cohesion: 0.15
Nodes (12): 1. Executive Summary, 3. Detailed Findings & Fixes, 4.1 Automated Tests Executed, 4.2 Distinguishing Executed vs Reviewed Checks, 4. Verification & Testing Evidence, 5. Medical & Clinical Suitability Audit, 6. Release-Readiness Verdict, SEC-02: Information Disclosure & IDOR in Organ Requests (High) (+4 more)

### Community 21 - "routes/auth.js"
Cohesion: 0.13
Nodes (17): serialize-javascript, clearSession(), nowSeconds(), BLOCKED, REGISTRATION_NOTICE, router, SELF_REGISTER_ROLES, clients (+9 more)

### Community 25 - "Karnataka Blood Bank & Organ Donation Platform"
Cohesion: 0.17
Nodes (12): Account and Data Security, Highlights, Home, login and registration pages, Installing as an app (PWA), Karnataka Blood Bank & Organ Donation Platform, Main API endpoints (Table 4.4), Manual setup, Pages after login (+4 more)

### Community 26 - "2. Baseline Architecture Audit"
Cohesion: 0.22
Nodes (8): 1. Executive Summary, 2.1 Frontend, 2.2 Backend & API, 2.3 Database Schema & Migrations, 2.4 Existing Tanzania & Swahili Footprint, 2. Baseline Architecture Audit, 3. Risks & Mitigation Strategy, Karnataka Blood Bank & Organ Donation Platform — Transformation Plan

### Community 27 - "prepare-local.mjs"
Cohesion: 0.29
Nodes (5): dependencies(), ensureEnvironment(), portOpen(), root, serverRoot

### Community 28 - "Security Review — 2026-10-10"
Cohesion: 0.33
Nodes (4): Additional Account Protections, Existing Local Installation, Security Review — 2026-10-10, Verification

### Community 29 - "4. Phase-by-Phase Implementation Plan"
Cohesion: 0.29
Nodes (7): 4. Phase-by-Phase Implementation Plan, Phase A: Repository Audit & Baseline (Completed), Phase B: Karnataka & India Regional Localization, Phase C: Bilingual English & Kannada (ಕನ್ನಡ), Phase D: Protect Existing Blood Bank Capabilities, Phase E: Organ Donation System Integration, Phase F: Final Verification & Documentation

### Community 30 - "dependencies"
Cohesion: 0.29
Nodes (7): dependencies, file-saver, html-escaper, jspdf, react, react-dom, react-router

### Community 31 - "security-api.test.js"
Cohesion: 0.38
Nodes (4): jsonwebtoken, testCredential(), client, manager

### Community 32 - "Campaigns.jsx"
Cohesion: 0.43
Nodes (6): jspdf, CAMPAIGN_STATE_LABELS, CampaignDate(), CampaignItem(), getLocale(), downloadMonthlyReport()

### Community 33 - "2026-10-08"
Cohesion: 0.33
Nodes (6): 2026-10-08, 2026-10-10 — Security Recommendations and Snyk Findings, Changelog, Project Documentation, Tanzanian Mobile Number Validation, Validation

### Community 34 - "scripts"
Cohesion: 0.33
Nodes (6): scripts, build, dev, lint, preview, test:security-ui

### Community 35 - "clean-test-data.js"
Cohesion: 0.40
Nodes (3): cleanTestData(), TEST_LOGIN_EMAILS, TEST_NAMES

### Community 36 - "Project Workflow"
Cohesion: 0.50
Nodes (3): Project Workflow, User Preferences, Verification

## Knowledge Gaps
- **3 isolated node(s):** `oxlint`, `RFC-2606`, `RFC-6761`
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 227 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **6 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `normalizePhone()` connect `rules.test.js` to `useI18n`, `validate.js`?**
  _High betweenness centrality (0.137) - this node is a cross-community bridge._
- **What connects `oxlint`, `RFC-2606`, `RFC-6761` to the rest of the system?**
  _3 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `useI18n` be split into smaller, more focused modules?**
  _Cohesion score 0.07806603773584905 - nodes in this community are weakly interconnected._
- **Why does `useI18n()` connect `useI18n` to `Campaigns.jsx`, `i18n.jsx`?**
  _High betweenness centrality (0.114) - this node is a cross-community bridge._
- **Should `i18n.jsx` be split into smaller, more focused modules?**
  _Cohesion score 0.06126126126126126 - nodes in this community are weakly interconnected._
- **Why does `requireRole()` connect `app.js` to `rules.js`, `validate.js`, `appointments.js`, `utils/stock.js`, `db.js`, `Rule values`?**
  _High betweenness centrality (0.089) - this node is a cross-community bridge._
- **Should `validate.js` be split into smaller, more focused modules?**
  _Cohesion score 0.14717741935483872 - nodes in this community are weakly interconnected._