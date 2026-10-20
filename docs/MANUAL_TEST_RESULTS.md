# Manual application test results

**Date:** 2026-10-20  
**Environment:** Local app at `http://localhost:5173`, API at `http://localhost:5000`, MySQL database `obbs`.

## Setup

The frontend initially loaded a cached page while the API was stopped. After starting the existing local frontend and API processes, `/api/health` returned `status: ok` and `database: connected`. Reloading the recipient page cleared an invalid-hook error from the stale view.

## Results

| Role / area | Result | Observations |
| --- | --- | --- |
| Recipient | Pass; synthetic request issued | Dashboard, bank directory/search, compatibility, request history, organ-request list/form, profile, notifications, and unread filter opened. Created a pending 1-unit O+ request for a fictional patient. Hospital-side simulated confirmation and issue succeeded; recipient delivery/receipt was not completed. Existing organ requests were inspected. |
| Retrieval Hospital | Pass; synthetic workflows recorded | Stock: added 2 O+ units. Donations: approved the synthetic donor appointment, entered passing fictional measurements and recorded a 450 mL donation. Blood request: approved and issued 1 O+ unit after recording that confirmation was simulated without an external call. Inter-bank: supplied 1 O+ unit to Transplant Centre North. Campaign: created a 1-unit test campaign with 0 donors registered. Appeal: send was blocked because there were no eligible donors. Organ logistics: evaluation controls were inspected; evaluation remained unavailable because clinical rules are disabled. |
| Transplant Centre North | Pass; transfer received | Signed in and submitted a request for 1 O+ unit from Retrieval Hospital. The supplying hospital approved it and the transfer record showed the issued bag and approved status. |
| Manager | Pass for viewing | Overview, statistics, stock, bank approvals, organ registry, organ logistics, users, activity, reports, and notification form opened in the first pass. The monthly PDF download completed. No manager-only decision was submitted. |
| Donor | Pass; synthetic appointment and pledge recorded | A fictional donor account was registered. Donor card, campaign, appointments, history, organ pledge, blood request and booking screens opened. Booked an appointment for 22 Oct 2026. The hospital then completed the synthetic donation workflow early on 20 Oct; this was an application defect fixed and regression-tested below. A local organ intent pledge was recorded with a synthetic contact; its card states it is not a government certificate or official NOTTO registration. |

## Test data and changes

Created one fictional donor account through the registration page: `manual.donor.20261020@example.invalid` (`Manual Test Donor`, O+, Bengaluru Urban). It and the synthetic records remain in the local database. The manager report and donor card were downloaded to the user's Downloads folder. The two O+ units added to Retrieval were reduced by one inter-bank transfer, increased by one recorded donation, then reduced by one request issue; Retrieval showed 1 O+ unit remaining and a low-stock alert. Transplant Centre North received the transferred unit. A pending recipient request was approved and issued but not marked delivered/received. The donor appointment was dated 22 Oct while the hospital's synthetic donation check was completed during this test on 20 Oct; treat the donation, readings, doctor-confirmation entry, contact, patient and hospital as test-only data, not real clinical events. Email is not configured. The campaign has no registered donors; the appeal was rejected by the app because there were no eligible donors, and no appeal record or donor notification was created. The local organ pledge is informational only; no official NOTTO registration or transplant allocation occurred.

## Not completed

Not completed: recipient confirmation of delivery/receipt, campaign donor registration and attendance, successful donor appeal (none were eligible), official NOTTO registration, transplant allocation, organ retrieval/transport, manager-only decisions, external doctor/hospital contact, and real donation-day screening. Organ logistics evaluation remained disabled because no approved organ-specific clinical rules are enabled. All created clinical and contact details were synthetic UI test values; the recorded confirmation explicitly says no external call was made.

## Related automated checks

## Follow-up investigation and fixes

The 24 failures from the earlier API run were individually classified from their assertions and shared setup dependencies. They all reproduced in the isolated API test database; none required weakening production validation:

| Failed check | Classification | Cause and resolution |
| --- | --- | --- |
| TC19, TC20 | Obsolete fixture | Doctor phone used a Tanzanian format and registration used a non-current council prefix. Updated fixture to valid Indian phone and KMC-style registration. |
| TC21–23 | Cascade | Transfer/stock/request setup failed after TC19–20, so transfer balances and notifications were downstream failures. Resolved by correcting the request fixture. |
| TC29–30 | Locale mismatch / cascade | Tests sent `sw` and expected Swahili although supported language is Kannada (`kn`); notification expectation then cascaded. Updated headers and Kannada text. |
| TC31–32 | Cascade | Recipient request was missing after the invalid doctor fixture; priority cases had no valid request to exercise. |
| TC42–46 | Cascade | Bag issue, transfer, expiry, discard and audit assertions depended on stock/request records that earlier failed setup never created. |
| TC47 | Locale mismatch | Audit summary expected Swahili. Updated to the supported Kannada translation. |
| TC52 | Cascade | Monthly totals were low because the earlier donation and issue setup failed. |
| TC53 | Locale mismatch | Language preference test used unsupported `sw`; updated to `kn`. |
| TC54 | Cascade | Mail preference test could not continue after TC53's unsupported preference caused its shared account setup to fail. |
| TC56–57 | Cascade | Delivery and courier checks lacked the recipient request created by invalid TC19 setup. |
| TC62 | Obsolete fixture | Request doctor number used Tanzanian format; updated to Indian format. |
| TC63–64 | Obsolete fixture | Registration/profile tests asserted Tanzania phone rules and Swahili errors against the current Karnataka/India app. Updated fixtures and expectations; production rules unchanged. |
| Organ matching security API check | Test fixture bug | INSERT results were incorrectly destructured as row arrays; corrected to use the insert result header. Its test environment now explicitly blanks the Geoapify key so it tests the unavailable-route behavior deterministically without external calls. |

The real application defect was separate: the blood-bank appointment transition accepted `completed` for an appointment dated in the future. The API now rejects it with HTTP 409 until the appointment date arrives, and the hospital dashboard disables the donation-day check for future appointments. Regression checks assert both behavior and no stock change on rejection. The date input itself accepts and retains a correctly formatted future date; a browser check now verifies it.

Inventory was reconciled from `blood_units` (one row per bag) against `blood_stock` and the transfer/request references. The three recorded synthetic units are: one opening/received unit issued to the fictional recipient request; one received unit transferred from Retrieval Hospital to Transplant Centre North; and one donation unit still available at Retrieval Hospital. This yields Retrieval Hospital 1 available O+ and Transplant Centre North 1 available O+ (2 available total; 1 issued). The request is still `preparing`, with no `received_confirmed_by` value; no receipt event was fabricated. Existing TC56 tests exercise allowed delivery transitions, role restrictions, confirmation by the recipient, and duplicate confirmation rejection. A concurrent regression check verifies competing one-unit requests and duplicate transfer approvals move each physical bag at most once.

The campaign feature passed both registration and notification checks with fictional eligible donors. The no-eligible-donor appeal check returns 422 and asserts no appeal, recipient rows, or appeal notifications were created; the eligible B- appeal reaches only the eligible in-region donor. Organ matching retains its existing safeguards: clinical evaluation remains disabled without approved organ-specific rules. Geoapify code has unit coverage for coordinate order, missing keys and provider failure; the API tests intentionally run without a key. The local `.env` has a Geoapify key configured, but this follow-up did not validate that credential or perform a live route request, so no live routing success is claimed.

SMTP configuration inspection found `SMTP_HOST`, `SMTP_USER`, `SMTP_PASSWORD`, and `SMTP_FROM` empty; `SMTP_PORT` is 587. Email delivery was not tested and is not configured. The remaining email check is to supply approved SMTP host, account, password and sender values, then send a controlled test message and verify receipt. The app's email queue/preferences and test/demo-address suppression are covered by automated tests only.

## Follow-up verification

- `npm run lint` — passed.
- `npm run build` — passed (`vite v8.3.2`).
- `npm run test:unit` — passed, 67/67. The first sandbox attempt could not bind a local auth-limiter test listener; rerun with local listener permission passed.
- `npm run test:api` — passed, 75/75, using a disposable `obbs_test_*` database. This includes all 24 previously failing checks and the new appointment-date, no-target appeal, and concurrent issue/transfer regression checks.
- `npm run test:security-ui` — passed, 12/12, using a disposable database. Covered login/session and CSRF behavior, donor appointment date entry, hospital Stock navigation, responsive donor views, safe downloads, and manager PDF export.
- Browser/security tests and API tests did not alter `obbs`; no cleanup or truncation was run against it. The original synthetic account and workflow records remain for review.

Software tests do not establish medical eligibility, clinical safety, real donor attendance, or a completed real-world delivery. No real doctor, donor, patient or hospital was contacted.

## Live Geoapify routing follow-up — 2026-10-20

The existing flow is `OrganTransportSection` → authenticated `GET /api/organs/transports/:id/route` → server-only `config.geoapifyApiKey` → `fetchGeoapifyRoute` → Geoapify Routing API. The server caches only successful results for 15 minutes. The response names `Geoapify` and includes `calculated_at`; the map draws provider geometry when present and labels any dashed fallback as approximate straight-line only. Routing does not change transport status. Organ matching keeps clinical status unverified and does not allocate or approve anything.

A single controlled live request used the already seeded, fictional, approved, verified, currently authorized North and South Bengaluru transplant-centre coordinates. Geoapify returned `available`, 18,136 metres road distance, 1,141 seconds estimated duration, and `MultiLineString` route geometry. The request called the routing helper directly, so it did not write a route-cache row or modify any other application record. The API key was present in server configuration. A private scan confirmed its value was absent from the production bundle; the frontend source does not reference the server key setting. Routing failures are caught without logging provider URLs or response bodies, and the API returns only safe status metadata. Tests cover missing keys, invalid credentials (401), rate limiting (429), provider errors, timeouts, malformed JSON/geometry/matrix cells, and missing/invalid coordinates; failures have no road distance or ETA. Straight-line distance remains separately named and is never used as a road ETA or road-route rank.

Geoapify unit tests use mocked responses; the API suite blanks the key and does not depend on external network access. For repeatable production-style routing, keep `GEOAPIFY_API_KEY` configured only in `server/.env`, and verify centre coordinates and authorization before use. The live result confirms provider routing for these two fictional test centres only; it does not validate real hospital locations, clinical eligibility, transport dispatch, or route accuracy in every condition.

## SMTP and logistics end-to-end follow-up — 2026-10-20

The local mailer is not ready: `SMTP_HOST`, `SMTP_USER`, `SMTP_PASSWORD`, and `SMTP_FROM` are empty; `SMTP_PORT` is 587. `SMTP_FROM` may default to the authenticated account when configured. No dedicated test inbox is configured. No email was sent and no delivery is claimed. A controlled send still requires valid SMTP host/account/password and an explicitly selected controlled inbox via the manager test-email action.

SMTP setup now rejects incomplete authentication or invalid ports, requires STARTTLS except on implicit-TLS port 465, and sets connection/greeting/socket timeouts. Mocked delivery tests cover success, authentication failure, timeout, sender isolation and suppression of `.local`, `.test`, `localhost`, and example recipients. Mail errors exposed to clients and written to logs no longer include provider messages or recipient addresses. `email_notifications` remains checked before queueing notification copies; demo/test addresses are filtered again at send time. The isolated API suite verifies the disabled SMTP state and that a valid-format send request is refused when no SMTP host is configured.

The browser logistics check creates only fictional data in its disposable database, authorizes synthetic retrieval/transplant centres, and exercises the authenticated route endpoint as manager, involved hospital and donor. Cached route metrics, provider, timestamp and geometry rendered in the UI. With the cache removed and Geoapify disabled in the test environment, the endpoint returned `unavailable` without road distance or ETA; the UI labeled the separate straight-line approximation and showed no road metrics. The request stayed approved and transport stayed authorized. This confirms route retrieval did not approve, allocate or dispatch anything. The API suite also covers recipient confirmation/duplicate rejection (TC56), campaign registration and synthetic attendance (TC58–59), eligible appeals (TC37), and no-eligible appeals with no records or notices.

Final verification for this follow-up: `npm run lint`, `npm run build`, `npm run test:unit` (72/72), `npm run test:api` (75/75), and `npm run test:security-ui` (15/15) passed. API and browser tests used disposable databases and made no live SMTP request. The live Geoapify result is separately recorded above; automated routing tests remain mocked/offline.
