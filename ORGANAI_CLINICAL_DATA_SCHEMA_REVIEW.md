# OrganAI — Review of Clinical Data Schema Proposal
**Document ID:** `ORGANAI_CLINICAL_DATA_SCHEMA_REVIEW.md`  
**Reviewer:** Senior Database Architect & Clinical-Software Safety Reviewer  
**Status:** DESIGN REVIEW ONLY (Zero Schema Execution, Zero Code Modifications)  
**Date:** October 25, 2026  
**Subject Document:** `ORGANAI_CLINICAL_DATA_SCHEMA_PROPOSAL.md`  
**Governing Context:** React + Express + MariaDB (`obbs`), Jeevasarthakathe (SOTTO Karnataka) / NOTTO  

---

## 1. Executive Review Summary

A rigorous clinical-software safety and database architectural review was conducted on `ORGANAI_CLINICAL_DATA_SCHEMA_PROPOSAL.md`.

The proposed schema represents a well-conceived vision for longitudinal clinical tracking. However, when assessed under **clinical decision support safety standards, statutory regulatory compliance in Karnataka (Jeevasarthakathe), and MariaDB production architecture**, the proposal exhibits several critical defects:
1. **Conflation of Clinical Data Storage with Allocation Policy:** The proposal introduces fields specific to US/UNOS models (e.g., MELD 3.0 variables such as serum sodium/albumin, Milan criteria, CDC/flow crossmatch dates) and assumes they govern allocation in Karnataka without regulatory confirmation.
2. **Unconfirmed Governance Constructs Treated as Schema Constraints:** Multi-clinician dual signatures and specific decline reason taxonomies are introduced as hardcoded database columns without statutory citation from the Karnataka SOTTO operational manual.
3. **Premature Table Proliferation vs. Existing Database Reality:** Creating 7 new normalized tables at once introduces high schema maintenance overhead, polymorphic joins that MariaDB cannot enforce with foreign keys, and redundant columns that duplicate existing `organ_requests` and `organ_matching_decisions` functions.
4. **Data Minimization & Encryption Gaps:** Direct and sensitive laboratory findings (e.g., HIV, HBV, HCV serology) are stored in plain text columns without column-level encryption or role-scoped projection guards.
5. **Partial-Failure Vulnerability in Migration DDL:** The proposed forward migration uses sequential raw DDL statements; MariaDB does not support transactional DDL. A failure halfway through leaves a corrupted, half-migrated schema.

Below is the structured breakdown of findings categorized by severity (**BLOCKER**, **HIGH**, **MEDIUM**, **LOW**), along with actionable corrections, open policy questions, and a safe, phased implementation roadmap.

---

## 2. Classified Findings & Analysis

### 2.1 [BLOCKER] Conflation of International Clinical Formulas with Karnataka Allocation Policy
- **Location:** `ORGANAI_CLINICAL_DATA_SCHEMA_PROPOSAL.md` Sections 3.4 (`organ_kidney_recipient_profiles`) and 3.5 (`organ_liver_recipient_profiles`).
- **Clinical & Safety Concern:**
  The proposal models US-specific organ allocation standards (such as UNOS OPTN MELD 3.0 parameters with sodium, albumin, and twice-weekly dialysis markers, and specific cPRA / HLA typing allele sets) directly into entity columns. 
  In Karnataka, deceased donor organ allocation is strictly governed by **Jeevasarthakathe (SOTTO Karnataka)**. Jeevasarthakathe guidelines historically rely on waiting time (vintage) on the state registry, regional rotation, donor-recipient hospital quotas, and standard MELD or Child-Pugh clinical criteria, rather than OPTN MELD 3.0. Hardcoding foreign allocation formulas into physical columns creates legal liability and clinical misdirection.
- **Architectural Correction:**
  Extract clinical variables into an extensible, schema-flexible key-value or discrete verified observation model (`organ_clinical_observations`), or restrict dedicated columns strictly to objective physiological measurements (e.g., `creatinine`, `bilirubin`, `inr`) without embedding allocation scoring assumptions in table names or documentation.

---

### 2.2 [BLOCKER] Non-Transactional MariaDB DDL and Fragile Migration Strategy
- **Location:** `ORGANAI_CLINICAL_DATA_SCHEMA_PROPOSAL.md` Section 6.1 & 6.2.
- **Database Architecture Concern:**
  In MariaDB / MySQL, Data Definition Language (`CREATE TABLE`, `DROP TABLE`, `ALTER TABLE`) statements cause an **implicit commit**. They cannot be wrapped in a transaction (`withTransaction` does not roll back DDL). If table 4 (`organ_kidney_recipient_profiles`) fails due to a foreign key type mismatch or syntax error, tables 1–3 remain committed in the database, breaking automated deployment pipelines and requiring error-prone manual cleanup.
- **Architectural Correction:**
  The migration script must be idempotent and state-checked. Every step must be preceded by `CREATE TABLE IF NOT EXISTS`, and each migration script must verify pre-requisites independently. The rollback script must drop foreign keys explicitly before dropping tables to prevent orphaned dependency deadlocks.

---

### 2.3 [HIGH] Polymorphic Table Pattern in `organ_clinical_lab_results` Breaches Foreign Key Referential Integrity
- **Location:** `ORGANAI_CLINICAL_DATA_SCHEMA_PROPOSAL.md` Section 3.6 (`organ_clinical_lab_results`).
- **Database Architecture Concern:**
  `organ_clinical_lab_results` uses a polymorphic pattern: `parent_entity_type` (`'DONOR_ASSESSMENT'`, `'RECIPIENT_ASSESSMENT'`) and `parent_entity_id`.
  **MariaDB InnoDB does not support foreign keys on polymorphic relationships.** As a result:
  - If a donor assessment row in `organ_donor_clinical_assessments` is deleted, its associated lab results will become orphaned dangling records.
  - MariaDB query optimizer cannot utilize foreign key index cardinality statistics for joined execution plans.
- **Architectural Correction:**
  Replace polymorphic IDs with explicit, nullable foreign keys that enforce database-level referential integrity:
  ```sql
  donor_assessment_id INT UNSIGNED NULL,
  recipient_assessment_id INT UNSIGNED NULL,
  CONSTRAINT fk_lab_donor FOREIGN KEY (donor_assessment_id) REFERENCES organ_donor_clinical_assessments(id) ON DELETE CASCADE,
  CONSTRAINT fk_lab_recipient FOREIGN KEY (recipient_assessment_id) REFERENCES organ_recipient_clinical_assessments(id) ON DELETE CASCADE,
  CONSTRAINT chk_lab_parent CHECK (
      (donor_assessment_id IS NOT NULL AND recipient_assessment_id IS NULL) OR
      (donor_assessment_id IS NULL AND recipient_assessment_id IS NOT NULL)
  )
  ```

---

### 2.4 [HIGH] Redundant Table Proliferation and Overlap with Existing Core Tables
- **Location:** `ORGANAI_CLINICAL_DATA_SCHEMA_PROPOSAL.md` Section 2.2 & 3.7 (`organ_matching_clinical_reviews`).
- **Architecture & System Design Concern:**
  The application already contains:
  1. `organ_matching_decisions`: Stores `evaluation_id`, `centre_id`, `decision` (`accept_for_review`, `reject_for_review`, `request_information`), `reason`, and `decided_at`.
  2. `organ_matching_evaluations`: Stores `request_id`, `event_id`, `evaluator_id`, `rule_version`, and full JSON `result`.
  Introducing `organ_matching_clinical_reviews` creates a split source of truth where hospital coordinators record decisions in `organ_matching_decisions` while clinicians record decisions in `organ_matching_clinical_reviews`.
- **Architectural Correction:**
  Consolidate review workflows into `organ_matching_decisions` by adding versioned policy and clinical sign-off columns (`clinician_user_id`, `clinical_rationale`, `crossmatch_status`, `policy_version_cited`), rather than creating a disconnected eighth table.

---

### 2.5 [HIGH] Unconfirmed Clinical Workflow Assumptions: Dual Signatures and Decline Codes
- **Location:** `ORGANAI_CLINICAL_DATA_SCHEMA_PROPOSAL.md` Section 3.7 & 7.3.
- **Regulatory & Clinical Safety Concern:**
  The proposal introduces `dual_signature_clinician_id` as a required or semi-required database constraint, asserting that high-urgency exceptions mandate dual attending surgeon sign-off.
  While dual attestation is good clinical practice in some Western jurisdictions, **it is not a codified technical requirement in Jeevasarthakathe's current online coordination framework**, where single authorized hospital transplant coordinators typically accept or decline organ offers on behalf of their centre's surgical team. Imposing a mandatory dual-signature blocker in the software without regulatory approval would stall life-saving emergency organ offers during retrieval windows.
- **Correction:**
  Demote `dual_signature_clinician_id` to an optional audit field (`NULL` permitted) until Karnataka SOTTO explicitly mandates dual technical credentials in write operations.

---

### 2.6 [MEDIUM] Sensitive Infectious Disease Serology Stored in Plain Text
- **Location:** `ORGANAI_CLINICAL_DATA_SCHEMA_PROPOSAL.md` Section 3.1 (`hiv_serology`, `hbv_surface_antigen`, `hcv_antibody`).
- **Privacy & Security Concern:**
  Under the Indian Digital Personal Data Protection Act (DPDPA 2023) and National Health Data Management guidelines, human donor viral serology (especially HIV status) is sensitive personal data. Storing this in plain enum columns in MariaDB without application-layer field encryption or strict projection masking allows any database reader or reporting query to access donor serological status.
- **Architectural Correction:**
  Serological markers should either:
  1. Be stored as encrypted blobs using the application encryption key, or
  2. Encapsulated in access-restricted laboratory observation rows where `test_code_loinc` results require explicit clinical privilege checks before projection to API callers.

---

### 2.7 [MEDIUM] Incomplete Unit and Provenance Tracking in Dedicated Entity Columns
- **Location:** `ORGANAI_CLINICAL_DATA_SCHEMA_PROPOSAL.md` Section 3.1 & 3.5.
- **Clinical Data Integrity Concern:**
  In `organ_donor_clinical_assessments` and `organ_liver_recipient_profiles`, clinical measurements such as `terminal_creatinine_mg_dl` or `serum_sodium_meq_l` have hardcoded units in the column name, but **lack sampling timestamps and provenance tracking at the field level**.
  In clinical practice, a serum creatinine of 1.4 mg/dL measured 4 hours prior to retrieval is vastly different from a serum creatinine of 1.4 mg/dL measured 48 hours prior to retrieval during initial ICU admission.
- **Architectural Correction:**
  Require that critical operational decisions draw directly from `organ_clinical_lab_results`, where each result retains its explicit `sampled_at`, `reported_at`, `performing_facility`, and `verification_status`. Summary columns on assessment records must store the foreign key of the specific lab row (`terminal_creatinine_lab_id`) rather than an untracked scalar float.

---

### 2.8 [LOW] Inflexible Organ-Specific Profile Cardinality
- **Location:** `ORGANAI_CLINICAL_DATA_SCHEMA_PROPOSAL.md` Section 3.4 & 3.5.
- **Database Architecture Concern:**
  Separating kidney and liver into two dedicated 1:1 satellite tables (`organ_kidney_recipient_profiles`, `organ_liver_recipient_profiles`) leaves no clean path for combined organ transplants (e.g., simultaneous kidney-pancreas or simultaneous liver-kidney recipients).
- **Architectural Correction:**
  Anchor organ profiles to `organ_requests` directly or permit an assessment to link to multiple organ-specific profiles if multi-organ transplantation is designated.

---

## 3. Unresolved Regulatory & Policy Decisions (Jeevasarthakathe / SOTTO)

The following core policy decisions remain unresolved and must be formally answered by Jeevasarthakathe (SOTTO Karnataka) before any matching algorithm or data model can be approved for live operations:

| # | Domain | Policy Question Requiring Official SOTTO Clarification | Risk if Assumed Without Confirmation |
| :--- | :--- | :--- | :--- |
| 1 | **Liver Allocation Metric** | Does Karnataka allocate deceased donor livers by MELD-Na, MELD 3.0, Child-Pugh, or pure listing seniority? | Wrong patients prioritized; regulatory non-compliance. |
| 2 | **Kidney Dialysis Vintage** | Does waiting time seniority accrue from the first day of chronic dialysis or from date of state registry enrollment? | Unfair displacement of long-term dialysis patients. |
| 3 | **Pediatric Allocation** | At what age cutoff does pediatric priority apply (12 vs. 18 years), and does PELD scoring apply? | Clinical misallocation between pediatric and adult pools. |
| 4 | **Crossmatch & HLA Sharing** | Is zero-HLA mismatch sharing across Karnataka mandatory before regional or centre-level waitlist priority? | Unnecessary organ transit vs. immunological compromise. |
| 5 | **Coordinator Authorization** | Is a single registered transplant coordinator authorized to decline an offer, or is attending surgeon co-signature required? | Software deadlock during urgent 4-hour cold ischemia recovery window. |
| 6 | **Decline Reason Taxonomy** | What is the statutory standard list of decline codes for organ refusal audits in Karnataka? | Audit reporting failure to state registry. |

---

## 4. Revised, Safe Implementation Roadmap

To avoid creating an unmaintainable, risky monolithic database migration, the following revised 3-phase implementation sequence is recommended:

### Phase 1A: Minimal, Modular Decision-Support Rule Engine (Current Scope)
- **Database Changes:** **NONE.** (Zero new tables).
- **Application Architecture:**
  - Build a deterministic rule-engine module (`server/utils/organMatchingEngine.js`).
  - Validate referential links among existing records: `organ_requests`, `organ_retrieval_events`, `organ_transplant_centres`, and `users`.
  - Check explicitly configured compatibility parameters (e.g., organ type match, centre transplant authorization, active event status).
  - If required clinical data or an approved policy is absent, deterministically return `NEEDS_CLINICAL_REVIEW` with granular explanatory codes.
  - Keep clinical evaluation separate from allocation priority and road logistics.
  - Hand off verified candidates to the existing Geoapify route ranking module.
  - Keep `prototype-disabled-v1` disabled for real clinical allocation.

### Phase 1B: Additive Clinical Data Storage (Future Migration)
- **Database Changes:** Introduce only **3** normalized, non-polymorphic tables instead of 7:
  1. `organ_donor_clinical_assessments` (linked 1:1 to `organ_retrieval_events`).
  2. `organ_recipient_clinical_assessments` (linked 1:N to `organ_requests`).
  3. `organ_clinical_lab_results` (with explicit dual foreign keys to donor and recipient assessments, enforcing database-level referential integrity).
- Consolidate clinical sign-offs into the existing `organ_matching_decisions` table.
- Implement field-level encryption for sensitive serological markers.

### Phase 2: Clinician Decision-Support Interface & Shadow Validation
- Connect the frontend `OrganMatching.jsx` interface to the modular rule-engine output.
- Present transparent clinical checklists, missing-evidence warnings, and immutable review audit histories.
- Conduct shadow evaluations using synthetic records only to verify algorithmic stability before requesting SOTTO policy certification.

---

## 5. Review Conclusion

The proposed schema in `ORGANAI_CLINICAL_DATA_SCHEMA_PROPOSAL.md` contains strong conceptual foundations for laboratory tracking, but **must not be deployed in its current form** due to the two BLOCKER issues (non-transactional DDL risk and unconfirmed clinical scoring mandates) and three HIGH issues (polymorphic referential integrity failure, table proliferation, and unconfirmed dual-signature assumptions).

The project should proceed with **Phase 1A: Minimal, Modular Rule Engine** leveraging the existing MariaDB schema, keeping clinical decision support strictly separated from logistics and allocation ranking, and maintaining a fail-closed `NEEDS_CLINICAL_REVIEW` stance for all real clinical evaluations.
