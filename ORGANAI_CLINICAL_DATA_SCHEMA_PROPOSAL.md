# OrganAI — Phase 1: Clinical Data Foundation Design Proposal
**Document ID:** `ORGANAI_CLINICAL_DATA_SCHEMA_PROPOSAL.md`  
**Status:** DRAFT / DESIGN ONLY (Pending Clinical & Regulatory SOTTO Approval)  
**Date:** October 25, 2026  
**Target Architecture:** MariaDB `obbs` (10.4+ / InnoDB), Node.js / Express, React Frontend  
**Governance & Jurisdiction:** Jeevasarthakathe (SOTTO Karnataka) / NOTTO (India)  

---

## 1. Executive Summary & Design Principles

This proposal establishes a normalized, audit-compliant, and clinically rigorous database and backend foundation for kidney and liver transplant decision support within OrganAI. 

Based on the findings in [ORGANAI_CLINICAL_MATCHING_READINESS_AUDIT.md](file:///d:/online-blood-banking-system/ORGANAI_CLINICAL_MATCHING_READINESS_AUDIT.md), the current MariaDB `obbs` database lacks organ-specific clinical attributes (e.g., HLA alleles, cPRA, dialysis vintage, MELD-3.0/PELD source laboratory variables, graft steatosis, donor cold/warm ischemia times).

### Core Design Principles
1. **Design Only — Zero Execution / Zero Modification:** No DDL scripts, migrations, or application code modifications are executed as part of this phase.
2. **Strict Additivity & Zero Breaking Changes:** All proposed tables, relations, and foreign keys are additive. The existing 10 MariaDB tables (`users`, `organ_requests`, `organ_pledges`, `organ_transplant_centres`, `organ_retrieval_events`, `organ_matching_rule_sets`, `organ_matching_evaluations`, `organ_matching_decisions`, `organ_route_cache`, `sqlite_sequence`) remain 100% operational.
3. **No Hardcoded Jurisdictional Rules or Invented Clinical Weights:** In compliance with national (NOTTO) and state (Jeevasarthakathe / SOTTO Karnataka) mandates, the platform does not unilaterally invent allocation scores, compatibility weights, or ranking formulas. The schema provides the data layer; matching policy rulesets remain external, versioned, and explicitly authorized by medical directors.
4. **De-Identification & Privacy Safeguards:** Recipient direct identifiers (Aadhaar, national ID, contact phone, street address) are isolated in `users` and strictly excluded from matching evaluation payloads. Matching evaluations reference surrogate operational keys (`organ_requests.id`, `organ_retrieval_events.id`).
5. **Fail-Closed Clinical Review:** Matching outputs are decision-support artifacts only. Allocation never executes autonomously. Every clinical progression requires dual-authorized clinician review backed by cryptographically verifiable audit trails.

---

## 2. Existing Schema vs. Proposed Normalized Architecture

### 2.1 Current Relationships in MariaDB `obbs`
```mermaid
erDiagram
    users ||--o{ organ_requests : "places listing (role: recipient)"
    users ||--o{ organ_pledges : "submits pledge (role: donor)"
    users ||--o{ organ_transplant_centres : "manages centre (role: bloodbank/admin)"
    organ_transplant_centres ||--o{ organ_retrieval_events : "hosts recovery"
    organ_requests ||--o{ organ_matching_evaluations : "evaluated in"
    organ_retrieval_events ||--o{ organ_matching_evaluations : "evaluated in"
    organ_matching_rule_sets ||--o{ organ_matching_evaluations : "governs"
    organ_matching_evaluations ||--o{ organ_matching_decisions : "reviewed by centre"
```

*Existing Gaps Identified in Audit:*
- `organ_pledges` contains only citizen donor intent and emergency contacts, not post-mortem/brain-stem death clinical donor workups.
- `organ_retrieval_events` has no clinical donor attributes (age, donor cause of death, hemodynamic stability, terminal labs, viral serologies).
- `organ_requests` only stores coarse recipient parameters (`organ_type`, `blood_type`, `urgency` string, `district`).
- No table exists for longitudinal laboratory assays, HLA typing, crossmatching, dialysis vintage, or liver disease severity indices.

### 2.2 Proposed Normalized Clinical Extension
The proposed clinical data foundation introduces six normalized tables anchored directly to existing primary keys (`organ_retrieval_events.id`, `organ_requests.id`, and `users.id`):

```mermaid
erDiagram
    organ_retrieval_events ||--|| organ_donor_clinical_assessments : "1:1 donor workup"
    organ_retrieval_events ||--o{ organ_donor_graft_assessments : "1:N organ-specific graft quality"
    organ_requests ||--o{ organ_recipient_clinical_assessments : "1:N longitudinal clinical status"
    
    organ_recipient_clinical_assessments ||--o| organ_kidney_recipient_profiles : "1:1 if kidney request"
    organ_recipient_clinical_assessments ||--o| organ_liver_recipient_profiles : "1:1 if liver request"
    
    organ_donor_clinical_assessments ||--o{ organ_clinical_lab_results : "1:N verified lab assays"
    organ_recipient_clinical_assessments ||--o{ organ_clinical_lab_results : "1:N verified lab assays"
    
    organ_matching_evaluations ||--o{ organ_matching_clinical_reviews : "1:N multi-clinician signoffs"
    organ_matching_rule_sets ||--o{ organ_matching_clinical_reviews : "cites active policy"
```

---

## 3. Table-by-Table Schema Specification

All proposed tables use the MariaDB `InnoDB` storage engine with `utf8mb4_unicode_ci` collation.

### Table 3.1: `organ_donor_clinical_assessments`
*Purpose:* Captures the comprehensive clinical workup and eligibility criteria for a deceased or living donor attached to an active retrieval event.  
*Foreign Key Anchor:* `event_id` $\rightarrow$ `organ_retrieval_events(id)` ON DELETE RESTRICT.

| Column | Type | Nullable | Default | Constraints & Description |
| :--- | :--- | :---: | :---: | :--- |
| `id` | `INT UNSIGNED` | NO | AUTO_INCREMENT | Primary Key. |
| `event_id` | `INT(11)` | NO | None | Unique Foreign Key referencing `organ_retrieval_events(id)`. |
| `donor_hospital_id` | `INT(11)` | NO | None | Foreign Key referencing `organ_transplant_centres(id)`. |
| `donor_type` | `ENUM('DBD', 'DCD', 'LIVING')` | NO | 'DBD' | Deceased Brain Death, Circulatory Death, or Living Donor. |
| `chronological_age` | `DECIMAL(4,1)` | NO | None | Donor age in years (supports pediatric donors, e.g., 2.5 yrs). |
| `biological_sex` | `ENUM('MALE', 'FEMALE', 'OTHER', 'UNKNOWN')` | NO | None | Biological sex for size/creatinine normalization. |
| `height_cm` | `DECIMAL(5,1)` | YES | NULL | Donor height in centimeters. |
| `weight_kg` | `DECIMAL(5,1)` | YES | NULL | Donor weight in kilograms. |
| `cause_of_death_category` | `ENUM('TRAUMA_CVA', 'ANOXIC_INJURY', 'CEREBROVASCULAR', 'OTHER')` | NO | None | Clinical etiology category. |
| `cardiac_arrest_downtime_mins`| `INT UNSIGNED` | YES | NULL | Documented warm arrest time prior to ROSC (minutes). |
| `inotropic_support` | `TINYINT(1)` | NO | 0 | 1 = High-dose pressor/inotropic requirement; 0 = None/Low. |
| `terminal_creatinine_mg_dl` | `DECIMAL(4,2)` | YES | NULL | Last measured serum creatinine prior to retrieval. |
| `terminal_ast_u_l` | `DECIMAL(6,1)` | YES | NULL | Last measured Aspartate Aminotransferase. |
| `terminal_alt_u_l` | `DECIMAL(6,1)` | YES | NULL | Last measured Alanine Aminotransferase. |
| `terminal_total_bilirubin_mg_dl`| `DECIMAL(4,2)` | YES | NULL | Last measured total serum bilirubin. |
| `hiv_serology` | `ENUM('NEGATIVE', 'POSITIVE', 'INDETERMINATE', 'PENDING')` | NO | 'PENDING' | Mandatory viral safety marker. |
| `hbv_surface_antigen` | `ENUM('NEGATIVE', 'POSITIVE', 'INDETERMINATE', 'PENDING')` | NO | 'PENDING' | Hepatitis B surface antigen. |
| `hcv_antibody` | `ENUM('NEGATIVE', 'POSITIVE', 'INDETERMINATE', 'PENDING')` | NO | 'PENDING' | Hepatitis C antibody / NAT status. |
| `assessment_status` | `ENUM('PRELIMINARY', 'VERIFIED', 'SUPERSEDED')` | NO | 'PRELIMINARY' | Lifecycle state of donor assessment. |
| `verified_by_user_id` | `INT(11)` | YES | NULL | Clinician user ID (`users.id`) verifying records. |
| `verified_at` | `DATETIME` | YES | NULL | Timestamp of formal clinician verification. |
| `created_at` | `TIMESTAMP` | NO | CURRENT_TIMESTAMP | Audit creation timestamp. |
| `updated_at` | `TIMESTAMP` | NO | CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP | Audit modification timestamp. |

*Indexes & Unique Keys:*
- `UNIQUE KEY uq_donor_assessment_event (event_id)`
- `KEY idx_donor_assessment_status (assessment_status, donor_type)`
- `KEY idx_donor_assessment_verified (verified_by_user_id)`

---

### Table 3.2: `organ_donor_graft_assessments`
*Purpose:* Organ-specific physical inspection, biopsy, and preservation parameters for individual organs procured during a retrieval event.  
*Foreign Key Anchor:* `event_id` $\rightarrow$ `organ_retrieval_events(id)`.

| Column | Type | Nullable | Default | Constraints & Description |
| :--- | :--- | :---: | :---: | :--- |
| `id` | `INT UNSIGNED` | NO | AUTO_INCREMENT | Primary Key. |
| `event_id` | `INT(11)` | NO | None | Foreign Key referencing `organ_retrieval_events(id)`. |
| `organ_type` | `ENUM('kidney', 'liver', 'heart', 'lungs')` | NO | None | Must match `organ_retrieval_events.organ_type`. |
| `anatomical_side` | `ENUM('LEFT', 'RIGHT', 'WHOLE', 'SEGMENTAL_LEFT', 'SEGMENTAL_RIGHT')` | NO | 'WHOLE' | Applicable for paired organs (kidney) or split grafts (liver). |
| `cross_clamp_datetime` | `DATETIME` | NO | None | In situ aortic cross-clamp timestamp. |
| `perfusion_solution` | `ENUM('UW', 'HTK', 'CUSTODIOL', 'PERFADEX', 'OTHER')` | NO | 'UW' | Preservation flush solution used. |
| `kidney_glomerulosclerosis_pct` | `DECIMAL(4,1)` | YES | NULL | Biopsy wedge/core glomerulosclerosis percentage (0.0 to 100.0). |
| `kidney_pump_resistance_ri` | `DECIMAL(4,2)` | YES | NULL | Hypothermic machine perfusion resistive index (mmHg/mL/min). |
| `liver_macrovesicular_steatosis_pct`| `DECIMAL(4,1)` | YES | NULL | Biopsy macrosteatosis percentage (critical liver graft quality marker). |
| `liver_microvesicular_steatosis_pct`| `DECIMAL(4,1)` | YES | NULL | Biopsy microsteatosis percentage. |
| `liver_split_feasibility` | `TINYINT(1)` | NO | 0 | 1 = Deemed anatomically feasible for split transplant; 0 = Whole graft only. |
| `graft_suitability_flag` | `ENUM('SUITABLE', 'MARGINAL_EXTENDED_CRITERIA', 'UNSUITABLE_DISCARD')` | NO | 'SUITABLE' | Clinical assessment classification. |
| `inspecting_surgeon_user_id`| `INT(11)` | NO | None | User ID of surgeon signing off retrieval. |
| `notes` | `TEXT` | YES | NULL | Clinical observations (e.g., vascular anomalies, capsular tears). |
| `created_at` | `TIMESTAMP` | NO | CURRENT_TIMESTAMP | Audit creation timestamp. |

*Indexes & Unique Keys:*
- `UNIQUE KEY uq_event_organ_side (event_id, organ_type, anatomical_side)`
- `KEY idx_graft_suitability (organ_type, graft_suitability_flag)`

---

### Table 3.3: `organ_recipient_clinical_assessments`
*Purpose:* Captures the recipient's baseline and longitudinal clinical condition at the transplant centre, linked to their waitlist listing (`organ_requests`).  
*Foreign Key Anchor:* `request_id` $\rightarrow$ `organ_requests(id)`.

| Column | Type | Nullable | Default | Constraints & Description |
| :--- | :--- | :---: | :---: | :--- |
| `id` | `INT UNSIGNED` | NO | AUTO_INCREMENT | Primary Key. |
| `request_id` | `INT(11)` | NO | None | Foreign Key referencing `organ_requests(id)`. |
| `transplant_centre_id` | `INT(11)` | NO | None | Foreign Key referencing `organ_transplant_centres(id)`. |
| `assessment_sequence_num` | `INT UNSIGNED` | NO | 1 | Versioning sequence for longitudinal recertifications (1, 2, 3...). |
| `is_current_active` | `TINYINT(1)` | NO | 1 | 1 = Active clinical baseline; 0 = Historical/Superseded. |
| `height_cm` | `DECIMAL(5,1)` | NO | None | Recipient height in cm. |
| `weight_kg` | `DECIMAL(5,1)` | NO | None | Recipient dry/target weight in kg. |
| `calculated_bmi` | `DECIMAL(4,1)` | NO | None | Generated/derived Body Mass Index ($kg/m^2$). |
| `primary_diagnosis_icd10` | `VARCHAR(16)` | YES | NULL | Standardized diagnostic etiology (e.g., N18.6 for ESRD, K70.3 for ALD). |
| `listing_urgency_tier` | `VARCHAR(32)` | NO | 'TIER_3_ROUTINE' | Institution/SOTTO listing category (e.g., Status 1A, Status 1B, Routine). |
| `listing_status` | `ENUM('ACTIVE', 'TEMPORARILY_INACTIVE', 'SUSPENDED_MEDICAL')` | NO | 'ACTIVE' | Whether recipient is currently eligible for matching runs. |
| `inactivity_reason` | `VARCHAR(255)` | YES | NULL | Required if `listing_status` != 'ACTIVE' (e.g., active bacteremia). |
| `assessed_by_clinician_id`| `INT(11)` | NO | None | Clinician user ID (`users.id`). |
| `effective_from` | `DATETIME` | NO | None | Date/time assessment became clinically valid. |
| `expires_at` | `DATETIME` | YES | NULL | Regulatory recertification expiry (e.g., 90-day lab recertification). |
| `created_at` | `TIMESTAMP` | NO | CURRENT_TIMESTAMP | Audit creation timestamp. |

*Indexes & Unique Keys:*
- `UNIQUE KEY uq_request_assessment_seq (request_id, assessment_sequence_num)`
- `KEY idx_recipient_active_matching (request_id, is_current_active, listing_status)`
- `KEY idx_assessment_centre (transplant_centre_id)`

---

### Table 3.4: `organ_kidney_recipient_profiles`
*Purpose:* Specific immunological, dialysis, and vascular access parameters required for kidney allocation.  
*Foreign Key Anchor:* `recipient_assessment_id` $\rightarrow$ `organ_recipient_clinical_assessments(id)`.

| Column | Type | Nullable | Default | Constraints & Description |
| :--- | :--- | :---: | :---: | :--- |
| `id` | `INT UNSIGNED` | NO | AUTO_INCREMENT | Primary Key. |
| `recipient_assessment_id` | `INT UNSIGNED` | NO | None | Unique Foreign Key referencing `organ_recipient_clinical_assessments(id)`. |
| `dialysis_status` | `ENUM('NOT_STARTED', 'HEMODIALYSIS', 'PERITONEAL_DIALYSIS')` | NO | 'HEMODIALYSIS' | Dialysis modality. |
| `dialysis_first_date` | `DATE` | YES | NULL | Regulatory date of regular chronic dialysis onset (vintage anchor). |
| `calculated_dialysis_vintage_days` | `INT UNSIGNED` | YES | NULL | Derived waiting vintage in days as of assessment date. |
| `vascular_access_type` | `ENUM('AV_FISTULA', 'AV_GRAFT', 'TUNNELED_CATHETER', 'PERITONEAL_CATHETER', 'EXHAUSTED')` | YES | NULL | Clinical vascular access status. |
| `prior_renal_transplants_count`| `TINYINT UNSIGNED` | NO | 0 | Count of previous kidney grafts (0, 1, 2+). |
| `hla_a_typing` | `VARCHAR(32)` | YES | NULL | High/Intermediate resolution HLA-A alleles (e.g., "A*02:01, A*24:02"). |
| `hla_b_typing` | `VARCHAR(32)` | YES | NULL | HLA-B alleles (e.g., "B*35:01, B*44:02"). |
| `hla_c_typing` | `VARCHAR(32)` | YES | NULL | HLA-C alleles. |
| `hla_dr_typing` | `VARCHAR(32)` | YES | NULL | HLA-DRB1 alleles (e.g., "DRB1*04:01, DRB1*15:01"). |
| `hla_dq_typing` | `VARCHAR(32)` | YES | NULL | HLA-DQB1 alleles. |
| `hla_dp_typing` | `VARCHAR(32)` | YES | NULL | HLA-DPB1 alleles. |
| `cpra_percentage` | `DECIMAL(5,2)` | YES | NULL | Calculated Panel Reactive Antibodies (0.00% to 100.00%). |
| `donor_specific_antibodies_identified` | `TINYINT(1)` | NO | 0 | 1 = Known DSA detected against prospective pool; 0 = Negative. |
| `last_cdc_crossmatch_date` | `DATE` | YES | NULL | Date of most recent Complement-Dependent Cytotoxicity assay. |
| `last_flow_crossmatch_date` | `DATE` | YES | NULL | Date of most recent Flow Cytometric crossmatch. |
| `created_at` | `TIMESTAMP` | NO | CURRENT_TIMESTAMP | Audit creation timestamp. |

*Indexes & Unique Keys:*
- `UNIQUE KEY uq_kidney_profile_assessment (recipient_assessment_id)`
- `KEY idx_kidney_cpra (cpra_percentage)`
- `KEY idx_kidney_dialysis_date (dialysis_first_date)`

---

### Table 3.5: `organ_liver_recipient_profiles`
*Purpose:* Captures the objective physiological source variables required for liver severity scoring (MELD-3.0, PELD, or SOTTO-approved scoring), exception point requests, and anatomical status.  
*Foreign Key Anchor:* `recipient_assessment_id` $\rightarrow$ `organ_recipient_clinical_assessments(id)`.

| Column | Type | Nullable | Default | Constraints & Description |
| :--- | :--- | :---: | :---: | :--- |
| `id` | `INT UNSIGNED` | NO | AUTO_INCREMENT | Primary Key. |
| `recipient_assessment_id` | `INT UNSIGNED` | NO | None | Unique Foreign Key referencing `organ_recipient_clinical_assessments(id)`. |
| `serum_creatinine_mg_dl` | `DECIMAL(4,2)` | NO | None | Source variable for renal function in liver failure (e.g., 1.20). |
| `serum_total_bilirubin_mg_dl`| `DECIMAL(4,2)` | NO | None | Source variable for excretory liver function (e.g., 3.80). |
| `international_normalized_ratio_inr`| `DECIMAL(4,2)` | NO | None | Prothrombin time INR (e.g., 1.65). |
| `serum_sodium_meq_l` | `DECIMAL(4,1)` | NO | None | Serum sodium level (e.g., 134.0). |
| `serum_albumin_g_dl` | `DECIMAL(3,1)` | NO | None | Serum albumin (required for MELD 3.0 / Child-Pugh). |
| `dialysis_twice_past_week` | `TINYINT(1)` | NO | 0 | 1 = Received $\ge 2$ dialysis sessions in past 7 days; 0 = No. |
| `ascites_severity` | `ENUM('NONE', 'SLIGHT_CONTROLLED', 'MODERATE_REFRACTORY')` | NO | 'NONE' | Clinical grade of ascites. |
| `hepatic_encephalopathy_grade`| `ENUM('GRADE_0', 'GRADE_1_2', 'GRADE_3_4')` | NO | 'GRADE_0' | West Haven clinical encephalopathy staging. |
| `hcc_exception_status` | `ENUM('NONE', 'MILAN_CRITERIA_MET', 'DOWNSTAGED_UCSF', 'OUTSIDE_CRITERIA')` | NO | 'NONE' | Hepatocellular Carcinoma exception classification. |
| `hcc_alpha_fetoprotein_ng_ml`| `DECIMAL(7,1)` | YES | NULL | Serum AFP level for HCC surveillance. |
| `portal_vein_thrombosis_status`| `ENUM('PATENT', 'PARTIAL_OCCLUSION', 'COMPLETE_OCCLUSION')` | NO | 'PATENT' | Surgical planning and re-transplant complexity factor. |
| `retransplant_status` | `ENUM('PRIMARY', 'EARLY_GRAFT_FAILURE_7D', 'LATE_FAILURE')` | NO | 'PRIMARY' | Priority status for emergency re-transplantation. |
| `created_at` | `TIMESTAMP` | NO | CURRENT_TIMESTAMP | Audit creation timestamp. |

*Indexes & Unique Keys:*
- `UNIQUE KEY uq_liver_profile_assessment (recipient_assessment_id)`
- `KEY idx_liver_hcc_exception (hcc_exception_status)`

---

### Table 3.6: `organ_clinical_lab_results`
*Purpose:* Normalized, audit-verifiable longitudinal repository of discrete clinical laboratory, serology, and immunological test results. Eliminates ad-hoc unvalidated strings.  
*Foreign Key Anchor:* Polymorphic association via `parent_entity_type` ('DONOR_ASSESSMENT', 'RECIPIENT_ASSESSMENT') and `parent_entity_id`.

| Column | Type | Nullable | Default | Constraints & Description |
| :--- | :--- | :---: | :---: | :--- |
| `id` | `BIGINT UNSIGNED` | NO | AUTO_INCREMENT | Primary Key. |
| `parent_entity_type` | `ENUM('DONOR_ASSESSMENT', 'RECIPIENT_ASSESSMENT')` | NO | None | Polymorphic discriminator. |
| `parent_entity_id` | `INT UNSIGNED` | NO | None | References `organ_donor_clinical_assessments(id)` or `organ_recipient_clinical_assessments(id)`. |
| `laboratory_panel` | `ENUM('BIOCHEMISTRY', 'HEMATOLOGY', 'IMMUNOLOGY', 'SEROLOGY', 'MICROBIOLOGY', 'HISTOPATHOLOGY')` | NO | None | Clinical discipline category. |
| `test_code_loinc` | `VARCHAR(16)` | YES | NULL | Standard LOINC test code (e.g., "2160-0" for Creatinine). |
| `test_canonical_name` | `VARCHAR(64)` | NO | None | Human-readable canonical test name (e.g., "Serum Creatinine"). |
| `numeric_value` | `DECIMAL(10,3)` | YES | NULL | Quantified numerical result where applicable. |
| `text_value` | `VARCHAR(128)` | YES | NULL | Qualitative result (e.g., "Non-reactive", "Positive", "Clear"). |
| `unit_of_measure` | `VARCHAR(32)` | YES | NULL | Standard SI unit (e.g., "mg/dL", "U/L", "mEq/L", "%"). |
| `reference_range_low` | `DECIMAL(10,3)` | YES | NULL | Normal lower bound. |
| `reference_range_high` | `DECIMAL(10,3)` | YES | NULL | Normal upper bound. |
| `sampled_at` | `DATETIME` | NO | None | Exact timestamp of sample venipuncture / retrieval. |
| `reported_at` | `DATETIME` | NO | None | Timestamp laboratory completed and validated assay. |
| `performing_facility` | `VARCHAR(128)` | NO | None | NABL-accredited diagnostic laboratory name / Centre ID. |
| `verification_status` | `ENUM('PRELIMINARY', 'FINAL_VERIFIED', 'CORRECTED', 'REJECTED')` | NO | 'FINAL_VERIFIED' | Clinical validity status. |
| `verified_by_pathologist` | `VARCHAR(64)` | YES | NULL | Signing pathologist / lab clinician license reference. |
| `created_at` | `TIMESTAMP` | NO | CURRENT_TIMESTAMP | Audit creation timestamp. |

*Indexes & Unique Keys:*
- `KEY idx_lab_parent_lookup (parent_entity_type, parent_entity_id, laboratory_panel)`
- `KEY idx_lab_test_time (test_canonical_name, sampled_at)`
- `KEY idx_lab_verification (verification_status)`

---

### Table 3.7: `organ_matching_clinical_reviews`
*Purpose:* Holds formal multidisciplinary clinical review decisions, crossmatch validations, and policy certifications before any organ offer or organ allocation can be finalized.  
*Foreign Key Anchor:* `evaluation_id` $\rightarrow$ `organ_matching_evaluations(id)` and `rule_version` $\rightarrow$ `organ_matching_rule_sets(rule_version)`.

| Column | Type | Nullable | Default | Constraints & Description |
| :--- | :--- | :---: | :---: | :--- |
| `id` | `INT UNSIGNED` | NO | AUTO_INCREMENT | Primary Key. |
| `evaluation_id` | `INT(11)` | NO | None | Foreign Key referencing `organ_matching_evaluations(id)`. |
| `transplant_centre_id` | `INT(11)` | NO | None | Foreign Key referencing `organ_transplant_centres(id)`. |
| `rule_version` | `VARCHAR(64)` | NO | None | Foreign Key referencing `organ_matching_rule_sets(rule_version)`. |
| `reviewing_clinician_user_id`| `INT(11)` | NO | None | Foreign Key referencing `users(id)` (must have role `admin` or authorized medical officer). |
| `crossmatch_status_verified` | `ENUM('NEGATIVE_COMPATIBLE', 'POSITIVE_CONTRAINDICATED', 'NOT_APPLICABLE', 'PENDING_EMERGENCY')` | NO | 'NOT_APPLICABLE' | Clinical immunological signoff. |
| `size_compatibility_verified`| `ENUM('COMPATIBLE', 'MARGINAL_ACCEPTABLE', 'MISMATCH_INCOMPATIBLE')` | NO | 'COMPATIBLE' | Anatomical size matching signoff. |
| `recommendation` | `ENUM('ACCEPTED_FOR_OFFER', 'DECLINED_DONOR_QUALITY', 'DECLINED_IMMUNOLOGICAL', 'DECLINED_LOGISTICAL', 'DEFERRED_FURTHER_TESTING')` | NO | None | Formal clinical recommendation. |
| `decline_reason_code` | `VARCHAR(64)` | YES | NULL | NOTTO/SOTTO standard decline reason taxonomy code. |
| `clinical_notes_rationale` | `TEXT` | NO | None | Compulsory written medical rationale explaining clinical decision. |
| `dual_signature_clinician_id`| `INT(11)` | YES | NULL | Second attending transplant surgeon/physician for high-urgency exceptions. |
| `signed_at` | `DATETIME` | NO | None | Exact timestamp of clinical signature. |
| `created_at` | `TIMESTAMP` | NO | CURRENT_TIMESTAMP | Immutable record creation timestamp. |

*Indexes & Unique Keys:*
- `KEY idx_clinical_review_eval (evaluation_id)`
- `KEY idx_clinical_review_centre (transplant_centre_id)`
- `KEY idx_clinical_review_clinician (reviewing_clinician_user_id)`
- `KEY idx_clinical_review_rule (rule_version)`

---

## 4. Privacy, Role-Based Access & Audit Safeguards

### 4.1 Separation of Direct Patient Identifiers (PII Safeguards)
1. **Surrogate Key Isolation:** `organ_matching_evaluations` and `organ_matching_clinical_reviews` MUST NEVER store patient names, Aadhaar numbers, phone numbers, or dates of birth.
2. **Payload Masking:** Matching API responses return only opaque identifiers (`request_id: 104`, `recipient_age: 42.5`, `recipient_blood_type: "O+"`, `recipient_cpra: 15.0%`).
3. **Restricted De-anonymization:** Only the specific transplant centre where the recipient is actively enrolled (`organ_requests.hospital` / `organ_transplant_centres.id`) can query the de-masked recipient contact information upon confirmed clinical acceptance.

### 4.2 Role-Based Access Control (RBAC) Matrix

| Proposed Endpoint / Resource | `recipient` | `donor` | `bloodbank` (Centre Coordinator) | `admin` (SOTTO / Lead Transplant Surgeon) |
| :--- | :---: | :---: | :---: | :---: |
| `GET /api/organs/clinical/recipient/:requestId` | Read Own Only | Denied | Read If Registered at Centre | Full Read Access |
| `POST /api/organs/clinical/recipient/:requestId` | Denied | Denied | Denied | Create / Update (Authorized Medical Staff) |
| `GET /api/organs/clinical/donor/:eventId` | Denied | Denied | Read Verified Workups Only | Full Read Access |
| `POST /api/organs/clinical/donor/:eventId` | Denied | Denied | Create Preliminary Workup | Verify / Sign Workup |
| `POST /api/organs/matching/clinical-review` | Denied | Denied | Denied | Sign / Submit Review (Dual Signature) |
| `GET /api/organs/matching/evaluations/:evalId` | Denied | Denied | Read Decision & Summary | Full Read & Audit Access |

### 4.3 Immutability & Audit Trails
- **No In-Place Overwrites of Historical Labs:** `organ_clinical_lab_results` records are insert-only. If a lab assay is amended or corrected, a new record is inserted with `verification_status: 'CORRECTED'` referencing the prior sample.
- **Audit Columns:** Every clinical assessment table includes `created_at`, `updated_at`, and mandatory `assessed_by_clinician_id` / `verified_by_user_id` foreign keys to track human clinical provenance.

---

## 5. Backward Compatibility & Existing System Coexistence

### 5.1 Preservation of Existing Demo Records & Workflow
- **Existing `organ_requests`:** The 8 demo recipient listings remain functional. In Phase 1 and prior to active clinical matching, requests without an associated `organ_recipient_clinical_assessments` row fall back to the existing basic rule evaluation or report `CLINICAL_DATA_INCOMPLETE`.
- **Existing `organ_pledges`:** Pledges remain unaltered as non-clinical public declarations of intent.
- **Existing `organ_retrieval_events`:** The 3 demo retrieval events remain valid.
- **Existing `organ_route_cache`:** The Geoapify distance cache is completely preserved. The route calculation engine remains untouched.
- **Rule Set Invariance:** The existing rule `prototype-disabled-v1` remains disabled (`approval_status: 'disabled'`). No clinical matching occurs automatically.

---

## 6. Migration & Rollback Strategy

*Note: As this task is DESIGN ONLY, these migration scripts are designed for future implementation after formal stakeholder approval.*

### 6.1 Forward Migration Plan (`migrations/20261026_01_create_clinical_foundation.sql`)
1. **Pre-check Verification:** Assert MariaDB version $\ge 10.4$ and verify that parent tables `organ_retrieval_events`, `organ_requests`, `organ_transplant_centres`, `users`, and `organ_matching_evaluations` exist.
2. **Sequential DDL Execution:**
   - Step 1: Create `organ_donor_clinical_assessments`.
   - Step 2: Create `organ_donor_graft_assessments`.
   - Step 3: Create `organ_recipient_clinical_assessments`.
   - Step 4: Create `organ_kidney_recipient_profiles`.
   - Step 5: Create `organ_liver_recipient_profiles`.
   - Step 6: Create `organ_clinical_lab_results`.
   - Step 7: Create `organ_matching_clinical_reviews`.
3. **Data Integrity Check:** Execute dummy join queries against existing demo records to confirm zero lockups and zero table locks.

### 6.2 Rollback Script (`migrations/20261026_01_rollback_clinical_foundation.sql`)
Because all 7 tables are new leaf extensions with foreign keys pointing inward to existing core tables, the rollback is safe, non-destructive, and strictly reverse-ordered:
```sql
-- REVERSIBLE CLEAN ROLLBACK (Zero impact on existing 10 MariaDB tables)
SET FOREIGN_KEY_CHECKS = 0;
DROP TABLE IF EXISTS organ_matching_clinical_reviews;
DROP TABLE IF EXISTS organ_clinical_lab_results;
DROP TABLE IF EXISTS organ_liver_recipient_profiles;
DROP TABLE IF EXISTS organ_kidney_recipient_profiles;
DROP TABLE IF EXISTS organ_recipient_clinical_assessments;
DROP TABLE IF EXISTS organ_donor_graft_assessments;
DROP TABLE IF EXISTS organ_donor_clinical_assessments;
SET FOREIGN_KEY_CHECKS = 1;
```

---

## 7. Proposed API Contract Specifications

### 7.1 Recipient Clinical Assessment Endpoint
`POST /api/organs/clinical/recipient/:requestId`  
*Authorization:* Bearer JWT (`admin` or authorized hospital medical officer).

**Request Payload (Kidney Example):**
```json
{
  "transplantCentreId": 1,
  "heightCm": 168.5,
  "weightKg": 64.0,
  "primaryDiagnosisIcd10": "N18.6",
  "listingUrgencyTier": "TIER_3_ROUTINE",
  "effectiveFrom": "2026-10-25T10:00:00Z",
  "kidneyProfile": {
    "dialysisStatus": "HEMODIALYSIS",
    "dialysisFirstDate": "2024-03-15",
    "vascularAccessType": "AV_FISTULA",
    "priorRenalTransplantsCount": 0,
    "hlaTyping": {
      "hlaA": "A*02:01, A*24:02",
      "hlaB": "B*35:01, B*44:02",
      "hlaC": "C*04:01, C*07:01",
      "hlaDr": "DRB1*04:01, DRB1*15:01",
      "hlaDq": "DQB1*03:02, DQB1*06:02"
    },
    "cpraPercentage": 12.50,
    "donorSpecificAntibodiesIdentified": false
  },
  "verifiedLabs": [
    {
      "laboratoryPanel": "BIOCHEMISTRY",
      "testCodeLoinc": "2160-0",
      "testCanonicalName": "Serum Creatinine",
      "numericValue": 7.42,
      "unitOfMeasure": "mg/dL",
      "sampledAt": "2026-10-24T08:30:00Z",
      "performingFacility": "Manipal Central Lab NABL #MC102",
      "verificationStatus": "FINAL_VERIFIED"
    }
  ]
}
```

**Response (HTTP 201 Created):**
```json
{
  "success": true,
  "assessmentId": 101,
  "requestId": 104,
  "bmi": 22.5,
  "dialysisVintageDays": 954,
  "status": "ACTIVE",
  "message": "Recipient clinical assessment and kidney profile recorded successfully."
}
```

---

### 7.2 Donor Clinical Assessment Endpoint
`POST /api/organs/clinical/donor/:eventId`  
*Authorization:* Bearer JWT (`admin` or authorized retrieval surgeon).

**Request Payload (Deceased Donor Liver & Kidney Example):**
```json
{
  "donorHospitalId": 2,
  "donorType": "DBD",
  "chronologicalAge": 38.0,
  "biologicalSex": "MALE",
  "heightCm": 175.0,
  "weightKg": 72.0,
  "causeOfDeathCategory": "TRAUMA_CVA",
  "cardiacArrestDowntimeMins": 0,
  "inotropicSupport": true,
  "serology": {
    "hiv": "NEGATIVE",
    "hbv": "NEGATIVE",
    "hcv": "NEGATIVE"
  },
  "graftAssessments": [
    {
      "organType": "liver",
      "anatomicalSide": "WHOLE",
      "crossClampDatetime": "2026-10-25T04:15:00Z",
      "perfusionSolution": "UW",
      "liverMacrovesicularSteatosisPct": 5.0,
      "liverSplitFeasibility": false,
      "graftSuitabilityFlag": "SUITABLE",
      "notes": "Normal anatomical vasculature, triple vessel flush clear."
    }
  ],
  "verifiedLabs": [
    {
      "laboratoryPanel": "BIOCHEMISTRY",
      "testCanonicalName": "Total Bilirubin",
      "numericValue": 0.90,
      "unitOfMeasure": "mg/dL",
      "sampledAt": "2026-10-25T02:00:00Z",
      "performingFacility": "Victoria Hospital ICU Lab",
      "verificationStatus": "FINAL_VERIFIED"
    }
  ]
}
```

**Response (HTTP 201 Created):**
```json
{
  "success": true,
  "assessmentId": 201,
  "eventId": 5,
  "assessmentStatus": "VERIFIED",
  "message": "Donor clinical evaluation and graft parameters recorded."
}
```

---

### 7.3 Multi-Clinician Review & Policy Sign-Off Endpoint
`POST /api/organs/matching/clinical-review`  
*Authorization:* Bearer JWT (`admin` or lead transplant clinician).

**Request Payload:**
```json
{
  "evaluationId": 14,
  "transplantCentreId": 1,
  "ruleVersion": "sotto-karnataka-v2026.1",
  "crossmatchStatusVerified": "NEGATIVE_COMPATIBLE",
  "sizeCompatibilityVerified": "COMPATIBLE",
  "recommendation": "ACCEPTED_FOR_OFFER",
  "clinicalNotesRationale": "Recipient on dialysis vintage > 2.5 yrs. Crossmatch negative, donor liver/kidney biopsy shows minimal steatosis/sclerosis. Offer accepted.",
  "dualSignatureClinicianId": 12
}
```

**Response (HTTP 200 OK):**
```json
{
  "success": true,
  "reviewId": 305,
  "evaluationId": 14,
  "signedAt": "2026-10-25T11:45:00Z",
  "auditStatus": "LOCKED_AUTHORIZED"
}
```

---

## 8. Synthetic Data Test Plan

To validate the schema without handling real patient Protected Health Information (PHI) or Personally Identifiable Information (PII), the following synthetic test cases must be used during integration testing:

### Test Suite Matrix (Synthetic Only)

| Case ID | Scenario | Test Input (Synthetic) | Expected Behavior / Schema Validation |
| :--- | :--- | :--- | :--- |
| `SYN-KID-01` | High-vintage sensitized kidney recipient | Age 54, Dialysis date 2019-01-01, cPRA 85.0%, HLA-DR typed | Successfully stores profile; unique foreign key constraint enforced. |
| `SYN-LIV-02` | End-stage liver disease with Milan HCC exception | Cr 1.8, Bili 4.2, INR 2.1, Na 131, Albumin 2.8, Milan Criteria MET, AFP 120 ng/mL | Successfully stores profile; validates numerical ranges; checks ENUM limits. |
| `SYN-LAB-03` | Longitudinal creatinine monitoring | 3 distinct lab records for same recipient across 3 weeks | Historical values retained; latest value flagged as verified; sequential timestamps. |
| `SYN-SEC-04` | Unauthorized non-clinician review submission | Role `recipient` or `bloodbank` submits `clinical-review` | HTTP 403 Forbidden. Dual signature check rejects self-co-signature. |
| `SYN-ERR-05` | Incomplete mandatory viral serology | Donor assessment with `hiv_serology: 'PENDING'` submitted as `FINAL_VERIFIED` | Validation rejection: Donor cannot be verified with pending serology. |

---

## 9. Unresolved Clinical & Regulatory Decisions (SOTTO / Jeevasarthakathe)

The following clinical and policy decisions **MUST be formally confirmed with Jeevasarthakathe (SOTTO Karnataka) and the participating Transplant Advisory Committee** prior to coding any matching decision logic:

1. **Liver Severity Scoring Mandate:**  
   *Question:* Does Karnataka SOTTO officially utilize standard MELD (2002), MELD-Na, MELD 3.0, or a state-specific allocation score for deceased donor liver allocation?
2. **Pediatric Liver Allocation (PELD vs. MELD):**  
   *Question:* What is the exact pediatric cutoff age (12 vs. 18 years) and the authorized PELD formula (incorporating growth failure and albumin) under state guidelines?
3. **Dialysis Vintage Weighting in Kidney Allocation:**  
   *Question:* In deceased donor kidney allocation, does seniority count strictly from the date of the first chronic dialysis session, or from the date of official registration with Jeevasarthakathe?
4. **HLA Mismatch Tolerance & Mandatory Cutoffs:**  
   *Question:* Does SOTTO Karnataka enforce zero-HLA-mismatch mandatory sharing across centres, or are local centre waitlists prioritized regardless of HLA matching?
5. **Standardized Decline Reason Codes:**  
   *Question:* What official taxonomy of organ decline codes (e.g., organ quality vs. logistical transit time vs. recipient medically unfit) is mandated for state transplant audit reporting?
6. **Pediatric Donor Prioritization:**  
   *Question:* What are the exact criteria and age limits under which pediatric donor kidneys must be offered exclusively to pediatric waitlisted candidates?

---

## 10. Conclusion & Next Steps

This proposal provides the complete, normalized data foundation required to elevate OrganAI from a college prototype to a clinically sound, audit-ready healthcare platform. 

**Current Action:**  
Execution is **HALTED** in accordance with safety instructions. Awaiting clinician and user review and approval before creating any migration files or altering any database structures.
