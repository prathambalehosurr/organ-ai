# Changelog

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
