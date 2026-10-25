# OrganAI Read-Only Clinical Matching Readiness Audit

**Document:** `ORGANAI_CLINICAL_MATCHING_READINESS_AUDIT.md`  
**Repository:** `D:\online-blood-banking-system`  
**Audit Date:** 25 October 2026  
**Auditor Mode:** Read-Only Source and Database Inspection  
**Active Database Target:** MariaDB `obbs` (via configured application driver)  

---

## 1. Executive Readiness Statement

The OrganAI platform possesses a **robust, fully functioning geographic logistics evaluation and hospital-routing architecture**, but it **currently has ZERO clinical compatibility, immunological matching, or allocation-priority scoring implementations**.

The database schema, application domain models, and API endpoints are designed around blood banking and hospital-to-hospital organ transport logistics. Crucial clinical parameters required for deceased-donor kidney and liver allocation under statutory Indian frameworks (such as HLA antigen typings, crossmatch assays, PRA titres, donor terminal creatinine/eGFR, and recipient MELD/PELD/UKELD scores) are **completely absent** from the active MariaDB database and APIs.

The system's active rule version (`prototype-disabled-v1`) is deliberately locked in an unapproved state (`approval_status: 'disabled'`). No clinical allocation decisions are executed or automated by the codebase.

---

## 2. Active MariaDB Schema & Record Count Inspection

All inspections were performed read-only against the live MariaDB `obbs` database. No credentials, patient PII, Aadhaar numbers, or contact details were exposed.

| Table Name | Approx. Record Count | Primary Purpose & Relationships | Clinical Status / Gaps |
|---|---|---|---|
| `users` | 28 records | Core authentication & user registry (`donor`: 11, `recipient`: 6, `bloodbank`: 9, `admin`: 2). | Only captures general blood group (`O-`, `O+`, etc.), region, and date of birth. **Zero tissue typing or disease profiles.** |
| `organ_requests` | 4 records | Recipient transplant listing requests submitted by blood banks/hospitals. Linked to `recipient_id` $\rightarrow$ `users(id)`. | Captures `organ_type`, `blood_type`, `urgency` (`normal`/`urgent`/`critical`), and attending doctor metadata. **Zero HLA, MELD, dialysis duration, or clinical lab values.** |
| `organ_pledges` | 3 records | Citizen intent declarations to donate organs upon death. Linked to `user_id` $\rightarrow$ `users(id)`. | Statements of personal intent only. **Zero donor medical history, organ quality metrics, or infectious disease testing.** |
| `organ_retrieval_events` | 4 records | Staff-recorded organ recovery occurrences. Linked to `centre_id` $\rightarrow$ `organ_transplant_centres(id)`. | Tracks verified recovery event reference, organ type, and active flag. **Zero donor clinical parameters (donor age, cause of death, creatinine, LFTs).** |
| `organ_transplant_centres` | 4 records | Registered hospital facilities with GPS coordinates and authorization dates. Linked to `user_id` $\rightarrow$ `users(id)`. | Administrative & licensing status only (`is_verified`, `transplant_authorized`, `retrieval_authorized`, `authorization_expires_on`). |
| `organ_matching_rule_sets` | 1 record | Governance catalog of matching policies. | Seeded with `prototype-disabled-v1`. Status is strictly `disabled`. Contains empty clinical rules `{"clinicalRules": []}`. |
| `organ_matching_evaluations` | 7 records | Immutable audit log of executed logistics matching evaluations. | Stores JSON snapshots of logistics candidate rankings and routing metadata. Every candidate is flagged `UNVERIFIED`. |
| `organ_matching_decisions` | 3 records | Authorized staff reviews of candidate centres (`accept_for_review`, etc.). | Qualitative audit notes. Does not alter patient or request status. |
| `organ_transports` | 1 record | Simulated transport tracking and chain of custody. | Operational status (`authorized`, `in_transit`, `delivered`). |
| `organ_route_cache` | 3 records | Geoapify distance/duration cache (15-min TTL). | Route distance and transit duration caching. |
| `organ_inventory` | *0 (Does not exist in active MariaDB schema)* | Schema table in Postgres prototype branch, absent in production MariaDB `obbs`. | Real-time preserved organ inventory is not modeled in the active MariaDB database. |
| `organizations` | *0 (Does not exist in active MariaDB schema)* | Enterprise organization entity table absent in MariaDB `obbs`. | Centre management relies directly on `organ_transplant_centres.user_id`. |

---

## 3. Clinical Data Completeness Matrix (Kidney & Liver)

To evaluate clinical readiness for organ allocation under Indian National Organ and Tissue Transplant Organization (NOTTO) and State Organ and Tissue Transplant Organization (SOTTO / Jeevasarthakathe) frameworks, the table below maps mandatory clinical variables against the current OrganAI schema.

### A. Kidney Matching Variables

| Clinical Parameter | Required by National/State Standards | Present in OrganAI Today? | Exact Field Location / Status | Data Quality / Gaps |
|---|---|---|---|---|
| **ABO Blood Group Compatibility** | Mandatory (Identical or Compatible) | **Yes** | `organ_requests.blood_type`, `users.blood_type` | Captured as 8 standard ABO/Rh groups. Subtypes (e.g., $A_2$ to $O/B$) not modeled. |
| **Recipient Age / Date of Birth** | Mandatory (Pediatric priority $<18$) | **Partial** | `users.date_of_birth` | Present on user account, but not joined or evaluated in matching algorithm. |
| **Recipient Dialysis Vintage / Date of First Dialysis** | Mandatory (Primary waiting-time tie-breaker) | **NO** | Missing | Not captured in `organ_requests` or `users`. |
| **HLA Typings (HLA-A, B, C, DR, DQ, DP)** | Mandatory (Mismatch score calculation) | **NO** | Missing | No HLA loci or molecular typing fields exist in any table. |
| **Panel Reactive Antibodies (PRA / cPRA)** | Mandatory (Sensitization assessment) | **NO** | Missing | No antibody screening percentage or MFI values stored. |
| **Complement-Dependent Cytotoxicity (CDC) Crossmatch** | Mandatory (Negative crossmatch gate) | **NO** | Missing | No crossmatch assay status or laboratory record fields exist. |
| **Donor Cause of Death (DBD vs DCD)** | Critical (Procurement & allocation pathway) | **NO** | Missing | `organ_retrieval_events` has only text `event_reference`. |
| **Donor Terminal Serum Creatinine / eGFR** | Critical (Kidney donor profile index / KDPI) | **NO** | Missing | No donor laboratory fields exist. |
| **Previous Organ Transplant Recipient** | Mandatory (Scoring points under NOTTO) | **NO** | Missing | No previous transplant history field. |
| **Domicile / State Registration (Karnataka SOTTO)** | Mandatory (Zonal $\rightarrow$ State $\rightarrow$ National cascade) | **Partial** | `organ_requests.district`, `users.region` | Free-text fields; no validated domicile or state waitlist registry ID. |

### B. Liver Matching Variables

| Clinical Parameter | Required by National/State Standards | Present in OrganAI Today? | Exact Field Location / Status | Data Quality / Gaps |
|---|---|---|---|---|
| **ABO Blood Group Compatibility** | Mandatory (Identical preferred, compatible allowed) | **Yes** | `organ_requests.blood_type`, `users.blood_type` | Present in requests and donor users. |
| **Recipient MELD 3.0 / MELD-Na / PELD Score** | Mandatory (Medical severity ranking) | **NO** | Missing | No laboratory fields for Serum Bilirubin, INR, Serum Creatinine, or Serum Sodium. |
| **Acute Liver Failure (Status 1 / Emergency Listing)** | Mandatory (Super-urgent tier superseding chronic MELD) | **NO** | Missing | `organ_requests.urgency` has `critical`, but it is an unverified enum, not an approved medical status. |
| **Hepatocellular Carcinoma (HCC) Exception Criteria** | Mandatory (Milan criteria / downstaging) | **NO** | Missing | No tumor staging, alpha-fetoprotein (AFP), or exception points fields. |
| **Donor-Recipient Size Matching (GRWR / Height / Weight)** | Mandatory (Graft-to-recipient weight ratio $\ge 0.8\%$) | **NO** | Missing | No anthropometric measurements (height, weight, BSA, BMI) for donors or recipients. |
| **Donor Liver Quality / Steatosis Percentage** | Critical (Macrovesicular steatosis $<30\%$) | **NO** | Missing | No biopsy or donor liver enzyme (AST/ALT) records. |
| **Split Liver Feasibility** | Recommended (Pediatric + Adult split) | **NO** | Missing | No graft segmentation modeling. |

---

## 4. Current Workflow & Existing Reusable Components

The existing OrganAI architecture provides an excellent, hardened foundation that can be preserved and augmented without disruption:

### Reusable Core Components:
1. **Authenticated User & Role Infrastructure (`server/middleware/auth.js`)**:
   - Role-based access control for `admin` (Manager), `bloodbank` (Hospital coordinator), `donor`, and `recipient` is robust, rate-limited, and tested.
2. **Geographic Logistics & Transit Engine (`server/utils/organMatching.js`)**:
   - Live Geoapify driving route integration, coordinate normalization, Haversine fallback, and 15-minute persistent route caching (`organ_route_cache`) are fully functional and passing all 178 unit tests.
3. **Audit Trail & Decision Logging Framework (`server/utils/audit.js`, `organ_matching_decisions`)**:
   - Cryptographically linked audit logging with correlation IDs and transaction safety ensures full compliance with medical provenance rules.
4. **Interactive Leaflet Mapping Interface (`src/components/OrganTransportMap.jsx`)**:
   - Interactive GIS route visualizer with SVG pins, turn-by-turn road lines, and straight-line reference geometry.
5. **Fail-Closed Governance Gates (`organ_matching_rule_sets`)**:
   - Enforces that evaluations abort with HTTP 503 if an authorized rule version is missing.

### Current System Scope vs. Clinical Scope:
- **Clinical Eligibility:** ❌ **0% Implemented** (Every candidate marked `UNVERIFIED`).
- **Allocation-Policy Scoring:** ❌ **0% Implemented** (No mathematical weights, points, MELD formulas, or HLA mismatch counts).
- **Logistics Ranking:** ✅ **100% Implemented** (Deterministic sorting by Road Duration ASC $\rightarrow$ Road Distance ASC $\rightarrow$ Centre ID ASC).

---

## 5. Referenced Indian Allocation Policies & Regulatory Evidence

A comprehensive review of official policy documents referenced in the codebase (`docs/organ-match-source-register.md` and `docs/organ-matching-evidence.md`) establishes the following legal and clinical landscape:

1. **Statutory Framework:**
   - **The Transplantation of Human Organs and Tissues Act (THOTA), 1994 (amended 2011)**: Central Act governing organ retrieval, brain-stem death certification, and authorized transplant facilities.
   - **Transplantation of Human Organs and Tissues Rules, 2014 (G.S.R. 218(E))**: Rule 31(4)(f) explicitly decrees that **allocation criteria may be determined by the State Government / SOTTO** in consultation with state networking organizations.
   - **2026 Gazette Amendment (G.S.R. 138(E), Feb 2026)**: Narrows network administrative text (amending rule 31(4)(c)), confirming ongoing central statutory evolution.
2. **National Guidelines (NOTTO):**
   - **NOTTO Kidney Allocation Policy (Document 807)**: National guideline outlining deceased-donor kidney allocation factors (ABO compatibility, pediatric priority, HLA matching, waiting time, sensitized patient priority). **Status in OrganAI:** Stored as reference metadata only; current effective status and Karnataka state supersession are unverified.
   - **NOTTO Liver Allocation Policy (Document 808)**: Specifically titled for Delhi/NCR. **Status in OrganAI:** Correctly recognized as out-of-jurisdiction for Karnataka (`OUT_OF_JURISDICTION_FOR_KARNATAKA`).
3. **State Framework (Karnataka - SOTTO / Jeevasarthakathe):**
   - Karnataka organ distribution is administered by **Jeevasarthakathe (SOTTO Karnataka)**. Under state policy, allocation cascades through:
     $$\text{Retrieving Hospital} \longrightarrow \text{Zonal List (e.g., Bengaluru)} \longrightarrow \text{State List (Karnataka)} \longrightarrow \text{Regional (ROTTO)} \longrightarrow \text{National (NOTTO)}$$
   - No executable digital specification or signed Government Order (GO) containing automated mathematical weights has been officially provided to the repository.

---

## 6. Implementation Risks & Clinical Safety Gaps

If clinical matching were enabled without addressing schema gaps, the following catastrophic failure modes would emerge:

1. **Immunological Incompatibility Risk (Hyperacute Rejection):**
   - Allocating a kidney based purely on ABO and travel time without crossmatch or donor-specific antibodies (DSA) can cause irreversible graft loss within minutes of reperfusion.
2. **Equity and Legal Liability (THOTA Violations):**
   - Automating organ allocation using unverified scores or arbitrary proximity violates Section 13C/D of THOTA and SOTTO allocation guidelines. Allocation must strictly reflect authorized clinical priority (Status 1/MELD for liver; waiting time/HLA/pediatric for kidney).
3. **Data Contamination from Citizen Pledges:**
   - Citizen organ pledges in `organ_pledges` are expressions of personal intent, not verified deceased donors. Treating an unverified pledge as an available organ offer would corrupt clinical workflows.
4. **Missing Cold Ischemia Time (CIT) Safeguards:**
   - Kidney CIT threshold is typically $<24$ hours; Liver CIT is $<12$ hours (optimally $<8$ hours); Heart/Lung CIT is $<4$–$6$ hours. While Geoapify transit times are calculated, there is no clinical engine comparing transit time + crossmatch time against organ-specific CIT limits.

---

## 7. Phased Implementation Plan for Clinical Matching

To transition OrganAI safely from a logistics prototype to a clinically sound decision-support platform, the following three-phase roadmap is proposed:

```
┌────────────────────────────────────────────────────────────────────────┐
│ Phase 1: Clinical Data Foundation & Schema Extensions (Non-Allocative) │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│ Phase 2: Rule Specification & Deterministic Eligibility Engine         │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│ Phase 3: SOTTO Allocation Cascade & Specialist Validation Sandbox      │
└────────────────────────────────────────────────────────────────────────┘
```

### Phase 1: Clinical Data Foundation (Database & API Expansion)
- **Goal:** Add necessary clinical fields without modifying existing workflows.
- **Actions:**
  1. Create `organ_donor_profiles` table linked to `organ_retrieval_events`: Donor age, biological sex, height, weight, cause of death (trauma, CVA, anoxia), terminal creatinine, AST/ALT, bilirubin, hepatitis/HIV serology.
  2. Extend `organ_requests` with clinical modules:
     - Kidney module: Dialysis start date, HLA-A, B, DR typings, cPRA %, prior transplant flag.
     - Liver module: Serum Bilirubin, INR, Serum Creatinine, Serum Sodium (to compute MELD 3.0), height, weight, presence of encephalopathy/ascites, HCC status.
  3. Ensure all clinical fields accept structured, validated input with audit logging.

### Phase 2: Rule Specification & Deterministic Eligibility Verification
- **Goal:** Implement clear, testable clinical eligibility gates (NOT ranking).
- **Actions:**
  1. Implement **ABO Compatibility Matrix** (identical vs. compatible rules per organ).
  2. Implement **Pediatric Hard Gate** (prioritize patients $<18$ years under national guidelines).
  3. Implement **Anthropometric Size Filtering** (Liver GRWR calculation: donor estimated liver weight vs. recipient weight).
  4. Implement **Cold Ischemia Threshold Warning** (Road ETA + 3h baseline prep vs. organ CIT maximum).
  5. Keep all evaluations categorized as *Eligibility Screening* rather than final allocation.

### Phase 3: SOTTO Allocation Cascade & Specialist Sandbox
- **Goal:** Provide coordinators with a transparent decision-support ranking aligned with SOTTO Karnataka rules.
- **Actions:**
  1. Implement tiered allocation cascade: Retrieving Centre $\rightarrow$ Local Zone $\rightarrow$ State.
  2. Implement Liver MELD calculation engine (verified against published formulas).
  3. Implement Kidney allocation scoring based on confirmed SOTTO/NOTTO criteria: Waiting time points + HLA mismatch penalties + pediatric points.
  4. Build a "Clinical Advisory Sandbox" allowing transplant coordinators to review the explicit derivation of every score before recording clinical acceptance.

---

## 8. Conclusion

OrganAI's architecture is sound, secure, and cleanly designed. Its logistics, mapping, and audit capabilities are ready for clinical augmentation. However, **the application cannot perform clinical matching or organ allocation today due to the total absence of immunological and clinical laboratory data**. 

Proceeding with Phase 1 schema expansions and formal SOTTO policy acquisition is the recommended next step.

---
*Report generated strictly in read-only audit mode on 25 October 2026.*
