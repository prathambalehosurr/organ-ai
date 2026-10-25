-- ==============================================================================
-- Migration: 0002_create_clinical_decision_support_foundation.sql
-- Target Database: MariaDB obbs (InnoDB storage engine)
-- Status: PREPARED ARTIFACT ONLY — DO NOT EXECUTE AUTOMATICALLY
-- Purpose: Introduces 3 additive, normalized clinical data extension tables for
--          decision support without altering existing core tables or application records.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- PRE-MIGRATION SANITY CHECKS
-- Verify parent tables exist before creating child relations.
-- ------------------------------------------------------------------------------
-- Assert MariaDB parent entities exist:
--   1. organ_retrieval_events
--   2. organ_requests
--   3. organ_transplant_centres
--   4. users

-- ------------------------------------------------------------------------------
-- TABLE 1: organ_donor_clinical_assessments
-- Captures verified post-mortem / retrieval donor clinical workup.
-- Enforces STRICT 1:1 cardinality with organ_retrieval_events.
-- Foreign keys use RESTRICT to preserve clinical audit trails.
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS organ_donor_clinical_assessments (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    event_id INT UNSIGNED NOT NULL,
    donor_hospital_id INT UNSIGNED NULL,
    donor_type ENUM('DBD', 'DCD', 'LIVING') NOT NULL DEFAULT 'DBD',
    chronological_age DECIMAL(4,1) NOT NULL,
    biological_sex ENUM('MALE', 'FEMALE', 'OTHER', 'UNKNOWN') NOT NULL,
    blood_type ENUM('O-', 'O+', 'A-', 'A+', 'B-', 'B+', 'AB-', 'AB+') NOT NULL,
    graft_assessment_verified TINYINT(1) NOT NULL DEFAULT 0,
    graft_inspection_notes TEXT NULL,
    assessment_status ENUM('PRELIMINARY', 'VERIFIED', 'SUPERSEDED') NOT NULL DEFAULT 'PRELIMINARY',
    verified_by_user_id INT UNSIGNED NULL,
    verified_at DATETIME NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    -- Constraints & Referential Safeguards:
    -- Exactly one donor assessment per retrieval event
    CONSTRAINT uq_donor_assessment_event UNIQUE (event_id),
    
    -- Preserve audit records: deletion of an active retrieval event with clinical workup is RESTRICTED
    CONSTRAINT fk_donor_assessment_event 
        FOREIGN KEY (event_id) REFERENCES organ_retrieval_events (id) 
        ON DELETE RESTRICT ON UPDATE CASCADE,

    CONSTRAINT fk_donor_assessment_hospital 
        FOREIGN KEY (donor_hospital_id) REFERENCES organ_transplant_centres (id) 
        ON DELETE SET NULL ON UPDATE CASCADE,

    CONSTRAINT fk_donor_assessment_verifier 
        FOREIGN KEY (verified_by_user_id) REFERENCES users (id) 
        ON DELETE SET NULL ON UPDATE CASCADE,

    INDEX idx_donor_assessment_status (assessment_status, donor_type)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;


-- ------------------------------------------------------------------------------
-- TABLE 2: organ_recipient_clinical_assessments
-- Captures longitudinal clinical recipient baselines.
-- Uses active_index (0 or 1) combined with UNIQUE key to guarantee at most
-- ONE active baseline per organ request in MariaDB.
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS organ_recipient_clinical_assessments (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    request_id INT UNSIGNED NOT NULL,
    sequence_number INT UNSIGNED NOT NULL DEFAULT 1,
    is_current_active TINYINT(1) NOT NULL DEFAULT 1,
    active_index TINYINT GENERATED ALWAYS AS (IF(is_current_active = 1, 1, NULL)) VIRTUAL,
    blood_type ENUM('O-', 'O+', 'A-', 'A+', 'B-', 'B+', 'AB-', 'AB+') NOT NULL,
    dialysis_history_confirmed TINYINT(1) NOT NULL DEFAULT 0,
    dialysis_first_date DATE NULL,
    severity_variables_verified TINYINT(1) NOT NULL DEFAULT 0,
    crossmatch_verified TINYINT(1) NOT NULL DEFAULT 0,
    assessment_status ENUM('PRELIMINARY', 'VERIFIED', 'SUPERSEDED') NOT NULL DEFAULT 'PRELIMINARY',
    assessed_by_clinician_id INT UNSIGNED NOT NULL,
    verified_by_user_id INT UNSIGNED NULL,
    verified_at DATETIME NULL,
    effective_from DATETIME NOT NULL,
    expires_at DATETIME NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    -- Constraints & Referential Safeguards:
    -- Versioning sequence uniqueness per request
    CONSTRAINT uq_recipient_request_seq UNIQUE (request_id, sequence_number),

    -- AT MOST ONE CURRENT ACTIVE ASSESSMENT PER REQUEST:
    -- In MariaDB, NULL values are distinct in UNIQUE constraints.
    -- active_index evaluates to 1 when is_current_active=1, and NULL when 0.
    -- This strictly guarantees that only one row per request_id can have is_current_active=1.
    CONSTRAINT uq_recipient_single_active UNIQUE (request_id, active_index),

    -- Deletion of parent request with historical clinical data is RESTRICTED to protect medical audit trails
    CONSTRAINT fk_recipient_assessment_request 
        FOREIGN KEY (request_id) REFERENCES organ_requests (id) 
        ON DELETE RESTRICT ON UPDATE CASCADE,

    CONSTRAINT fk_recipient_assessment_clinician 
        FOREIGN KEY (assessed_by_clinician_id) REFERENCES users (id) 
        ON DELETE RESTRICT ON UPDATE CASCADE,

    CONSTRAINT fk_recipient_assessment_verifier 
        FOREIGN KEY (verified_by_user_id) REFERENCES users (id) 
        ON DELETE SET NULL ON UPDATE CASCADE,

    INDEX idx_recipient_assessment_lookup (request_id, is_current_active, assessment_status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;


-- ------------------------------------------------------------------------------
-- TABLE 3: organ_clinical_lab_results
-- Normalized, discrete longitudinal laboratory, serology, and HLA assay repository.
-- Uses non-polymorphic, explicit foreign keys to guarantee database-level integrity.
-- CHECK constraint enforces mutual exclusivity between donor and recipient parents.
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS organ_clinical_lab_results (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    donor_assessment_id INT UNSIGNED NULL,
    recipient_assessment_id INT UNSIGNED NULL,
    test_panel ENUM('BIOCHEMISTRY', 'HEMATOLOGY', 'IMMUNOLOGY', 'SEROLOGY', 'HISTOPATHOLOGY') NOT NULL,
    test_code_loinc VARCHAR(16) NULL,
    test_canonical_name VARCHAR(64) NOT NULL,
    numeric_value DECIMAL(10,3) NULL,
    text_value VARCHAR(128) NULL,
    unit_of_measure VARCHAR(32) NULL,
    reference_range_low DECIMAL(10,3) NULL,
    reference_range_high DECIMAL(10,3) NULL,
    sampled_at DATETIME NOT NULL,
    reported_at DATETIME NULL,
    performing_facility VARCHAR(128) NOT NULL,
    verification_status ENUM('PRELIMINARY', 'VERIFIED', 'CORRECTED') NOT NULL DEFAULT 'PRELIMINARY',
    verified_by_pathologist VARCHAR(64) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,

    -- Enforce exact parent exclusivity (must link to donor OR recipient assessment, never neither, never both)
    CONSTRAINT chk_lab_parent_exclusivity CHECK (
        (donor_assessment_id IS NOT NULL AND recipient_assessment_id IS NULL) OR
        (donor_assessment_id IS NULL AND recipient_assessment_id IS NOT NULL)
    ),

    -- Child foreign keys with RESTRICT to preserve laboratory audit history
    CONSTRAINT fk_lab_donor_assessment 
        FOREIGN KEY (donor_assessment_id) REFERENCES organ_donor_clinical_assessments (id) 
        ON DELETE RESTRICT ON UPDATE RESTRICT,

    CONSTRAINT fk_lab_recipient_assessment 
        FOREIGN KEY (recipient_assessment_id) REFERENCES organ_recipient_clinical_assessments (id) 
        ON DELETE RESTRICT ON UPDATE RESTRICT,

    INDEX idx_lab_donor_lookup (donor_assessment_id, test_canonical_name, sampled_at),
    INDEX idx_lab_recipient_lookup (recipient_assessment_id, test_canonical_name, sampled_at),
    INDEX idx_lab_verification (verification_status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
