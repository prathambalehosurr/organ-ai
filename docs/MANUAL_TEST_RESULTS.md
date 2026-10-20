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
| Donor | Pass; synthetic appointment, donation and pledge recorded | A fictional donor account was registered. Donor card, campaign, appointments, history, organ pledge, blood request and booking screens opened. Booked an appointment for 22 Oct 2026, then the hospital completed the synthetic donation workflow using fictional measurements and recorded 450 mL. A local organ intent pledge was recorded with a synthetic contact; its card states it is not a government certificate or official NOTTO registration. |

## Test data and changes

Created one fictional donor account through the registration page: `manual.donor.20261020@example.invalid` (`Manual Test Donor`, O+, Bengaluru Urban). It and the synthetic records remain in the local database. The manager report and donor card were downloaded to the user's Downloads folder. The two O+ units added to Retrieval were reduced by one inter-bank transfer, increased by one recorded donation, then reduced by one request issue; Retrieval showed 1 O+ unit remaining and a low-stock alert. Transplant Centre North received the transferred unit. A pending recipient request was approved and issued but not marked delivered/received. The donor appointment was dated 22 Oct while the hospital's synthetic donation check was completed during this test on 20 Oct; treat the donation, readings, doctor-confirmation entry, contact, patient and hospital as test-only data, not real clinical events. Email is not configured. The campaign has no registered donors; the appeal was rejected by the app because there were no eligible donors, and no appeal record or donor notification was created. The local organ pledge is informational only; no official NOTTO registration or transplant allocation occurred.

## Not completed

Not completed: recipient confirmation of delivery/receipt, campaign donor registration and attendance, successful donor appeal (none were eligible), official NOTTO registration, transplant allocation, organ retrieval/transport, manager-only decisions, external doctor/hospital contact, and real donation-day screening. Organ logistics evaluation remained disabled because no approved organ-specific clinical rules are enabled. All created clinical and contact details were synthetic UI test values; the recorded confirmation explicitly says no external call was made.

## Related automated checks

The previous automated run passed lint, production build, 67/67 unit checks, and 10/10 browser security checks. The API suite reported 49 passed and 24 failed. Its first recipient-request failure is consistent with the fixture sending a Tanzanian phone number to the current Indian phone validator; other failures include Swahili expectations while the app supports Kannada. Later dependent cases cascade from these fixture mismatches; this manual run did not change those tests.
