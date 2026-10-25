-- ==============================================================================
-- Migration Rollback: 0002_rollback_clinical_decision_support_foundation.sql
-- Target Database: MariaDB obbs
-- Status: PREPARED ARTIFACT ONLY — DO NOT EXECUTE AUTOMATICALLY
-- Purpose: Drops exclusively the 3 clinical extension tables in strict reverse
--          dependency order. Preserves all 10 core tables and all existing demo records.
-- ==============================================================================

-- Drop tables in strict reverse-dependency order:
-- 1. organ_clinical_lab_results (references both donor and recipient assessments)
-- 2. organ_recipient_clinical_assessments (references organ_requests and users)
-- 3. organ_donor_clinical_assessments (references organ_retrieval_events and users)

DROP TABLE IF EXISTS organ_clinical_lab_results;
DROP TABLE IF EXISTS organ_recipient_clinical_assessments;
DROP TABLE IF EXISTS organ_donor_clinical_assessments;

-- Verification query to assert core tables remain intact:
-- SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE();
