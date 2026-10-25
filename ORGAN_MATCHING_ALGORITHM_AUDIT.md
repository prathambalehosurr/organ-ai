# Technical Audit of the OrganAI Organ-Matching Implementation

**Document:** `ORGAN_MATCHING_ALGORITHM_AUDIT.md`  
**Repository:** `D:\online-blood-banking-system`  
**Date:** 25 October 2026  
**Audit Target:** Production Organ Matching Workflow (`/dashboard/organ-matching` and `/api/organs/matching/*`)  
**Authority:** Application Source Code, Database Schema, and Migration Files

---

## Deliverable A: Executive Summary

### What algorithm does OrganAI actually use today?
OrganAI implements a **deterministic geographic logistics filter and travel-time ranking heuristic** for hospital centres. It **does NOT execute a clinical matching score, medical compatibility algorithm, immunological matching model (HLA/PRA), or authorized organ allocation algorithm**.

Specifically:
1. **Clinical Compatibility is Completely Disabled & Unverified:**
   - Database rule version `prototype-disabled-v1` in table `organ_matching_rule_sets` is permanently configured with `approval_status: 'disabled'` and `clinicalRules: []`.
   - Every evaluated candidate is explicitly tagged with `clinical_status: 'UNVERIFIED'`, `eligibility_state: 'unverified'`, and `status: 'UNVERIFIED'`.
2. **Logistics Filtering:**
   - Candidate centres are filtered against four hard administrative/structural checks: (1) active approved user account, (2) verified centre flag with unexpired authorization (`is_verified = 1`, `authorization_expires_on >= CURRENT_DATE()`), (3) transplant authorization flag (`transplant_authorized = 1`), and (4) inclusion of the requested organ in the centre's approved `organ_services` array.
3. **Logistics Routing & Ordering:**
   - Real-world road routing is requested from **Geoapify Routing / Route Matrix API** (with local database caching via `organ_route_cache` expiring after 15 minutes).
   - If Geoapify returns road route geometry and metrics, candidates are ranked deterministically by **Road Duration (ETA in seconds) ASC $\rightarrow$ Road Distance (meters) ASC $\rightarrow$ Centre ID ASC**.
   - If routing fails or the API key is unconfigured, Haversine straight-line distance is computed as fallback context, but **no road ETA is fabricated and unrouted candidates receive no numerical logistics rank**.
4. **Decisions & Clinical Safeguards:**
   - The workflow never mutates `organ_requests.status` or `organ_inventory.availability`. Authorized staff can record a review decision (`accept_for_review`, `reject_for_review`, `request_information`), which is persisted strictly as an audit note in `organ_matching_decisions`.

---

## Deliverable B: Faithful Pseudocode of Algorithm Execution

The execution trace below mirrors the real execution path in [`server/routes/organs.js`](file:///D:/online-blood-banking-system/server/routes/organs.js#L186-L277) and [`server/utils/organMatching.js`](file:///D:/online-blood-banking-system/server/utils/organMatching.js#L77-L143):

```text
FUNCTION PostEvaluateRequest(requestId, eventId, currentUser):
    // 1. Authorization & Rate Limiting
    ASSERT currentUser.role IN ['admin', 'bloodbank']
    ENFORCE RateLimit(15 minutes, 20 requests)

    // 2. Load Organ Request (server/routes/organs.js:190-192)
    request = DB.queryOne("SELECT id, organ_type, status FROM organ_requests WHERE id = ?", requestId)
    IF request IS NULL THEN RAISE HttpError(404, 'Organ request not found')

    // 3. Load Retrieval Event & Centre (server/routes/organs.js:193-200)
    event = DB.queryOne("SELECT e.id, e.organ_type, e.centre_id, c.latitude, c.longitude ...
                         FROM organ_retrieval_events e
                         JOIN organ_transplant_centres c ON c.id = e.centre_id
                         JOIN users u ON u.id = c.user_id
                         WHERE e.id = eventId AND e.is_active = 1 AND u.status = 'approved'
                           AND c.is_verified = 1 AND c.retrieval_authorized = 1
                           AND c.authorization_expires_on >= CURRENT_DATE()")
    IF event IS NULL THEN RAISE HttpError(404, 'Verified retrieval event not found')
    IF event.organ_type != request.organ_type THEN RAISE HttpError(400, 'Organ mismatch')

    // 4. Validate Origin Coordinates (server/routes/organs.js:202-203)
    origin = normalizeCoordinates(event.latitude, event.longitude)
    IF origin IS NULL THEN RAISE HttpError(409, 'Retrieval centre coordinates are unavailable')

    // 5. Load and Verify Rule Governance (server/routes/organs.js:204-205)
    ruleSets = DB.query("SELECT * FROM organ_matching_rule_sets ORDER BY created_at DESC")
    ruleSet = requireMatchingRuleSet(ruleSets, 'prototype-disabled-v1')
    // Requires exact match for 'prototype-disabled-v1' or raises HTTP 503

    // 6. Fetch Registered Candidate Centres (server/routes/organs.js:206-215)
    rawCentres = DB.query("SELECT c.*, u.name, u.status AS account_status FROM organ_transplant_centres c ...")
    activeCentres = []
    FOR centre IN rawCentres:
        activeCentres.append({
            ...centre,
            verified: (centre.is_verified == 1 AND centre.authorization_expires_on >= CURRENT_DATE()),
            transplant_authorized: (centre.transplant_authorized == 1 AND centre.authorization_expires_on >= CURRENT_DATE())
        })

    // 7. Route Matrix / Routing Lookup (server/routes/organs.js:218-256)
    candidateCentres = activeCentres.FILTER(c => c.verified AND c.transplant_authorized AND request.organ_type IN c.organ_services)
    routes = Map()
    FOR candidate IN candidateCentres:
        destination = normalizeCoordinates(candidate.latitude, candidate.longitude)
        IF destination IS NOT NULL:
            cached = DB.queryOne("SELECT * FROM organ_route_cache WHERE origin = ? AND dest = ? AND calculated_at >= NOW() - 15 min")
            IF cached THEN routes.set(candidate.id, cached)
            ELSE
                // Query Geoapify Routing API or Matrix API if apiKey configured
                liveRoute = fetchRoadRoute(origin, destination, apiKey)
                IF liveRoute.status == 'available' THEN
                    DB.saveToCache(origin.id, candidate.id, liveRoute)
                    routes.set(candidate.id, liveRoute)
                ELSE
                    routes.set(candidate.id, { status: 'unavailable', provider: 'Geoapify' })

    // 8. Execute Centre Evaluation (server/utils/organMatching.js:77-143)
    evaluationResult = evaluateCentres({
        organType: request.organ_type,
        centres: activeCentres,
        routes: routes,
        ruleVersion: 'prototype-disabled-v1',
        originCoordinates: origin,
        requestId, eventId, correlationId: randomUUID(), createdAt: NOW()
    })

    // 9. Persist Evaluation Audit (server/routes/organs.js:268-275)
    evaluationId = DB.insert("INSERT INTO organ_matching_evaluations (request_id, event_id, evaluator_id, rule_version, result) ...")
    DB.audit('organ.match_evaluated', evaluationId)

    RETURN HTTP 201 { evaluation_id: evaluationId, result: evaluationResult }
```

### Core Heuristic Evaluation Logic (`evaluateCentres`)

```text
FUNCTION evaluateCentres(organType, centres, routes, originCoordinates, ...):
    IF organType NOT IN ['corneas', 'kidneys', 'liver', 'heart', 'lungs', 'pancreas', 'tissues']:
        RETURN { logistics_candidates: [], routing_pending: [], excluded: [], input_error: 'Invalid organ type' }

    excluded = []
    pending = []
    routed = []
    seen = Set()

    FOR centre IN centres:
        IF centre.id IN seen THEN CONTINUE
        seen.add(centre.id)

        baseRecord = {
            centre_id: centre.id,
            centre_name: centre.name,
            clinical_status: 'UNVERIFIED',
            eligibility_state: 'unverified',
            status: 'UNVERIFIED',
            missing_information: [
                'Approved organ-specific clinical eligibility rules are not configured.',
                'Verified recipient compatibility data is unavailable.'
            ],
            required_human_checks: [
                'Confirm clinical eligibility and allocation priority with the authorized transplant authority.'
            ],
            priority: { state: 'unconfigured', category: null, explanation: 'No applicable allocation policy is enabled.' }
        }

        // Gate 1: Verification & Current Authorization
        IF NOT centre.verified OR NOT centre.transplant_authorized:
            excluded.append({ ...baseRecord, reason: 'Centre verification or transplant authorization is missing.' })
            CONTINUE

        // Gate 2: Approved Organ Service
        IF organType NOT IN centre.organ_services:
            excluded.append({ ...baseRecord, eligibility_state: 'ineligible', status: 'INELIGIBLE',
                              reason: 'The verified centre does not list this organ service.' })
            CONTINUE

        // Gate 3: Geographic Coordinates
        destCoords = normalizeCoordinates(centre.latitude, centre.longitude)
        IF destCoords IS NULL:
            excluded.append({ ...baseRecord, reason: 'Verified centre coordinates are missing or invalid.' })
            CONTINUE

        // Gate 4: Logistics Assessment
        route = routes.get(centre.id)
        straightLine = haversineDistanceMeters(originCoordinates, destCoords)

        candidate = {
            ...baseRecord,
            logistics_candidate: true,
            route: route,
            straight_line_meters: straightLine,
            map_url: generateExternalMapUrl(originCoordinates, destCoords)
        }

        IF route.status == 'available':
            routed.append(candidate)
        ELSE:
            pending.append(candidate)

    // Gate 5: Deterministic Sorting & Rank Assignment
    SORT routed BY (
        duration_seconds ASC,
        distance_meters ASC,
        centre_id ASC
    )
    FOR index, candidate IN routed:
        candidate.logistics_rank = index + 1

    SORT pending BY centre_id ASC
    SORT excluded BY centre_id ASC

    RETURN {
        logistics_candidates: routed,
        routing_pending: pending,
        excluded: excluded,
        clinical_rules_enabled: false
    }
```

---

## Deliverable C: Decision Table of Implemented Rules

| Filter / Stage | Exact Condition | Effect on Candidate | Source Code Reference |
|---|---|---|---|
| **0. Request & Event Compatibility** | `event.organ_type === request.organ_type` | If mismatch, aborts evaluation with HTTP 400. | [`server/routes/organs.js:201`](file:///D:/online-blood-banking-system/server/routes/organs.js#L201) |
| **1. Origin Feasibility** | `normalizeCoordinates(event.latitude, event.longitude) !== null` | If invalid, aborts evaluation with HTTP 409. | [`server/routes/organs.js:202-203`](file:///D:/online-blood-banking-system/server/routes/organs.js#L202-L203) |
| **2. Rule Governance Check** | `ruleSets.find(r => r.rule_version === 'prototype-disabled-v1')` | If missing, aborts with HTTP 503 (`Logistics evaluation configuration is unavailable`). | [`server/utils/organMatching.js:71-75`](file:///D:/online-blood-banking-system/server/utils/organMatching.js#L71-L75) |
| **3. Account Status** | `u.status === 'approved'` | Excluded by SQL join prior to evaluation. | [`server/routes/organs.js:210`](file:///D:/online-blood-banking-system/server/routes/organs.js#L210) |
| **4. Centre Verification** | `centre.is_verified === 1 && centre.authorization_expires_on >= CURRENT_DATE()` | If false, moved to `excluded` array with reason: *"Centre verification or transplant authorization is missing."* | [`server/utils/organMatching.js:97-100`](file:///D:/online-blood-banking-system/server/utils/organMatching.js#L97-L100) |
| **5. Transplant Authorization** | `centre.transplant_authorized === 1 && centre.authorization_expires_on >= CURRENT_DATE()` | If false, moved to `excluded` array with reason: *"Centre verification or transplant authorization is missing."* | [`server/utils/organMatching.js:97-100`](file:///D:/online-blood-banking-system/server/utils/organMatching.js#L97-L100) |
| **6. Organ Service Authorization** | `centre.organ_services.includes(request.organ_type)` | If false, moved to `excluded` with status `INELIGIBLE` and reason: *"The verified centre does not list this organ service."* | [`server/utils/organMatching.js:103-107`](file:///D:/online-blood-banking-system/server/utils/organMatching.js#L103-L107) |
| **7. Destination Coordinates** | `normalizeCoordinates(centre.latitude, centre.longitude) !== null` (latitude $\in [-90, 90]$, longitude $\in [-180, 180]$) | If null/invalid, moved to `excluded` with reason: *"Verified centre coordinates are missing or invalid."* | [`server/utils/organMatching.js:109-113`](file:///D:/online-blood-banking-system/server/utils/organMatching.js#L109-L113) |
| **8. Road Route Feasibility** | `route.status === 'available' && duration_seconds >= 0 && distance_meters >= 0` | If road route is available, candidate enters `logistics_candidates` to be ranked. If unavailable, candidate enters `routing_pending` (unranked). | [`server/utils/organMatching.js:115-135`](file:///D:/online-blood-banking-system/server/utils/organMatching.js#L115-L135) |
| **9. Deterministic Ordering** | Road ETA ASC $\rightarrow$ Road Distance ASC $\rightarrow$ Centre ID ASC | Assigns integer `logistics_rank` ($1, 2, \dots, n$). | [`server/utils/organMatching.js:137-140`](file:///D:/online-blood-banking-system/server/utils/organMatching.js#L137-L140) |

---

## Deliverable D: Scoring and Ranking Analysis

### Is there an organ-matching formula, compatibility score, or machine-learning model?
**No. There is no matching formula, weighted scoring model, composite index, points schedule, or ML model.**

The source code explicitly establishes:
1. **Formula Check:**
   - There are **zero** arithmetic formulas combining HLA mismatch counts, waitlist time points, MELD/PELD scores, PRA percentages, or donor-recipient weight/age ratios.
   - Code verification: [`server/utils/organMatching.js:137-139`](file:///D:/online-blood-banking-system/server/utils/organMatching.js#L137-L139) demonstrates that the sort comparator is strictly:
     ```javascript
     routed.sort((a, b) => a.route.duration_seconds - b.route.duration_seconds ||
         a.route.distance_meters - b.route.distance_meters || a.centre_id - b.centre_id);
     ```
2. **Clinical Rank Disclaimer:**
   - Every candidate output includes:
     ```json
     "clinical_status": "UNVERIFIED",
     "eligibility_state": "unverified",
     "status": "UNVERIFIED",
     "priority": { "state": "unconfigured", "category": null, "explanation": "No applicable allocation policy is enabled." }
     ```
   - The response includes the system-level explanation:
     > *"Only verified centre and service checks are used to identify logistics candidates. Successful road routes are ordered by ETA, then road distance, then stable centre ID. This order is logistical only and does not rank clinical priority or allocation eligibility."* ([`server/routes/organs.js:264`](file:///D:/online-blood-banking-system/server/routes/organs.js#L264))

---

## Deliverable E: Worked Example with Synthetic Data

Suppose an authorized manager initiates an evaluation for:
- **Organ Request #1:** `organ_type: 'kidneys'`
- **Retrieval Event #3:** Centre #4 (`latitude: 12.9345, longitude: 77.6060`, NIMHANS Bangalore)

Suppose the database contains the following 4 candidate centres:

### Initial Candidate Pool
1. **Centre A (ID 1, Manipal Hospital):**
   - Verified: Yes (`is_verified = 1`, expires 2027-12-31)
   - Transplant Authorized: Yes (`transplant_authorized = 1`)
   - Services: `['kidneys', 'liver']`
   - Coordinates: `12.9592, 77.6508`
   - Geoapify Response: Road ETA = `1,080 seconds` (18 min), Road Distance = `7,800 meters`
2. **Centre B (ID 2, Apollo Hospitals):**
   - Verified: Yes (`is_verified = 1`, expires 2027-12-31)
   - Transplant Authorized: Yes (`transplant_authorized = 1`)
   - Services: `['kidneys']`
   - Coordinates: `12.8940, 77.5980`
   - Geoapify Response: Road ETA = `720 seconds` (12 min), Road Distance = `5,400 meters`
3. **Centre C (ID 3, Fortis Hospital):**
   - Verified: Yes (`is_verified = 1`, expires 2027-12-31)
   - Transplant Authorized: Yes (`transplant_authorized = 1`)
   - Services: `['corneas', 'tissues']` *(Kidneys NOT listed)*
   - Coordinates: `12.8931, 77.5975`
4. **Centre D (ID 5, Rural Dialysis Care):**
   - Verified: No (`is_verified = 0`)
   - Transplant Authorized: No
   - Services: `['kidneys']`
   - Coordinates: `13.0010, 77.5500`

### Step-by-Step Filter Application
- **Centre D $\rightarrow$ EXCLUDED:**
  - Fails Gate 1 (`!centre.verified`).
  - Added to `excluded` array with:
    `reason: "Centre verification or transplant authorization is missing."`
- **Centre C $\rightarrow$ EXCLUDED:**
  - Passes Gate 1 (`verified = true`).
  - Fails Gate 2 (`'kidneys'` is not in `['corneas', 'tissues']`).
  - Added to `excluded` array with:
    `status: "INELIGIBLE"`, `reason: "The verified centre does not list this organ service."`
- **Centre A & Centre B $\rightarrow$ PASS ALL GATES:**
  - Both pass Gate 1 (verified & authorized), Gate 2 (kidneys service approved), and Gate 3 (valid coordinates).
  - Both receive road route calculations from Geoapify.

### Ranking Heuristic
Comparison between Centre A and Centre B:
$$\text{ETA}(\text{Centre B}) = 720\text{ s} < \text{ETA}(\text{Centre A}) = 1080\text{ s}$$

### Final Output Payload
```json
{
  "logistics_candidates": [
    {
      "centre_id": 2,
      "centre_name": "Apollo Hospitals",
      "logistics_rank": 1,
      "clinical_status": "UNVERIFIED",
      "status": "UNVERIFIED",
      "route": { "status": "available", "duration_seconds": 720, "distance_meters": 5400, "provider": "Geoapify" }
    },
    {
      "centre_id": 1,
      "centre_name": "Manipal Hospital",
      "logistics_rank": 2,
      "clinical_status": "UNVERIFIED",
      "status": "UNVERIFIED",
      "route": { "status": "available", "duration_seconds": 1080, "distance_meters": 7800, "provider": "Geoapify" }
    }
  ],
  "routing_pending": [],
  "excluded": [
    { "centre_id": 3, "centre_name": "Fortis Hospital", "status": "INELIGIBLE", "reason": "The verified centre does not list this organ service." },
    { "centre_id": 5, "centre_name": "Rural Dialysis Care", "status": "UNVERIFIED", "reason": "Centre verification or transplant authorization is missing." }
  ],
  "clinical_rules_enabled": false
}
```

---

## Deliverable F: Architecture & Data Flow

```
[ User Interaction ]
  └─ Manager navigates to /dashboard/organ-matching (src/components/OrganMatching.jsx)
  └─ Selects Request ID and Retrieval Event ID, clicks "Run logistics evaluation"
         │
         ▼ HTTP POST /api/organs/matching/requests/:id/evaluate
[ API Router & Guard Layer ] (server/routes/organs.js:186)
  ├─ requireRole('admin', 'bloodbank')
  ├─ matchingRateLimit (20 requests / 15 min)
  ├─ Query organ_requests (verifies existence & role access)
  ├─ Query organ_retrieval_events (verifies event is active, verified, organ matches)
  └─ Query organ_matching_rule_sets (loads 'prototype-disabled-v1')
         │
         ▼
[ External Routing & Matrix Cache ] (server/utils/organRouteCache.js, server/utils/organMatching.js:200)
  ├─ Check organ_route_cache (cache hit if < 15 min old)
  ├─ If cache miss: Query Geoapify Routing / Route Matrix API
  └─ Persist successful routes to organ_route_cache
         │
         ▼
[ Algorithm Execution ] (server/utils/organMatching.js:77 evaluateCentres)
  ├─ Filter: Verify centre status, expiry date, organ service authorization, coordinates
  ├─ Calculate: Haversine straight-line distance fallback
  ├─ Order: Sort successful routes by duration_seconds, distance_meters, centre_id
  └─ Annotate: Explicitly attach clinical_status: 'UNVERIFIED', rule_version: 'prototype-disabled-v1'
         │
         ▼
[ Persistence & Audit Trail ] (server/routes/organs.js:268-275)
  ├─ Insert JSON result into organ_matching_evaluations
  ├─ Insert audit log: 'organ.match_evaluated'
  └─ Return HTTP 201 { evaluation_id, result }
         │
         ▼
[ UI Presentation & Human Action ] (src/components/OrganMatching.jsx:430-590)
  ├─ Display Clinical Safety Banner ("Logistics Routing Prototype; Non-Allocative")
  ├─ Display Candidate Cards with Rank, ETA, Road Distance, Provider tag
  ├─ Preview route geometry via Leaflet (OrganTransportMap.jsx)
  └─ Provide Staff Review Form: Record review note in organ_matching_decisions
```

---

## Deliverable G: Limitations and Clinical Safety Safeguards

### 1. What the algorithm CANNOT do
- **No HLA / Immunological Compatibility:** It cannot check antigen compatibility, PRA (Panel Reactive Antibodies), or crossmatch results.
- **No Medical Urgency or Severity Weighting:** It does not calculate MELD, PELD, KDPI, or status-based medical urgency.
- **No Allocation or Release Decisions:** It cannot authorize organ dispatch, assign an organ to a patient, or change the status of an organ request.
- **No Live Government Registry Verification:** Hospital verification relies on manually recorded staff assertions and expiry dates; it does not connect to a real-time NOTTO or state registry API.

### 2. Safeguards Enforced in Code
- **Fail-Closed Governance Gate:** If `prototype-disabled-v1` is missing from the database, the API immediately throws HTTP 503 (`Logistics evaluation configuration is unavailable`).
- **Immutable Status Independence:** Request status mutations are explicitly blocked from the matching route. Evaluating a request leaves `organ_requests.status` untouched.
- **Explicit Labeling:** Every payload field specifies `clinical_status: 'UNVERIFIED'`.
- **Zero Fabrication Policy:** If Geoapify route calculation fails, no ETA is guessed or estimated from straight-line distance. The candidate is grouped into `routing_pending` with `logistics_rank: undefined`.
- **Privacy Enforcement:** Routing queries to Geoapify pass only hospital GPS coordinates. Patient names, donor identities, medical records, and phone numbers are strictly excluded from network requests and external map links.

---

## Deliverable H: 60-Second Presentation Script for Funding Review

> *"Our current OrganAI engine serves as an auditable **clinical decision-support and transport-feasibility prototype**, specifically designed to solve the critical logistics bottleneck in organ retrieval.*
>
> *When an authorized recovery event is recorded, the engine performs four verified compliance gates: confirming hospital registration, checking unexpired authorization, verifying listed organ capabilities, and validating GPS coordinates.*
>
> *For qualifying centres, it calculates deterministic road transit times using real-world road network geometry from Geoapify with a local caching layer, ordering candidate destinations strictly by verified road ETA.*
>
> *Crucially, our system operates under strict **fail-closed clinical safeguards**: our medical rule sets are explicitly locked in an unverified prototype state. OrganAI does not fabricate medical compatibility scores or automate organ allocation. Instead, it provides transplant coordinators with verified geographic logistics, transparent route analytics, and full audit trails, keeping the final allocation decision firmly in the hands of authorized clinical specialists."*

---
*Report compiled and verified against codebase on 25 October 2026.*
