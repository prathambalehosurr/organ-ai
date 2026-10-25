import assert from 'node:assert/strict';
import test from 'node:test';
import { AUDIT_ACTIONS } from '../utils/audit.js';
import { evaluateClinicalMatching, ENGINE_OUTCOMES, CLINICAL_CHECK_CODES } from '../utils/organMatchingEngine.js';

test('Clinical Audit Actions: all clinical assessment audit actions are registered and defined', () => {
    const requiredActions = [
        'organ.donor_assessment_created',
        'organ.donor_assessment_verified',
        'organ.recipient_assessment_created',
        'organ.recipient_assessment_verified',
        'organ.recipient_assessment_amended',
        'organ.lab_result_created',
        'organ.lab_result_verified',
    ];

    for (const action of requiredActions) {
        assert.ok(AUDIT_ACTIONS[action], `AUDIT_ACTIONS must contain ${action}`);
        assert.match(AUDIT_ACTIONS[action], /clinical|donor|recipient|lab/i);
    }
});

test('Clinical Assessment Integration: matching engine evaluates verified lab and assessment evidence', () => {
    const baseRequest = { id: 701, organ_type: 'kidneys', blood_type: 'A+', status: 'approved' };
    const baseEvent = { id: 801, organ_type: 'kidneys', blood_type: 'A+', is_active: 1 };
    const baseRecipientUser = { id: 91, status: 'approved', blood_type: 'A+' };
    const baseRetrievalCentre = { id: 10, is_verified: 1, retrieval_authorized: 1, authorization_expires_on: '2028-01-01' };
    const baseTransplantCentre = { id: 10, is_verified: 1, transplant_authorized: 1, authorization_expires_on: '2028-01-01', organ_services: ['kidneys'] };

    // 1. Missing clinical data produces NEEDS_CLINICAL_REVIEW
    const unassessedResult = evaluateClinicalMatching({
        request: baseRequest,
        retrievalEvent: baseEvent,
        recipientUser: baseRecipientUser,
        retrievalCentre: baseRetrievalCentre,
        transplantCentre: baseTransplantCentre,
        approvedPolicy: null,
        donorClinicalData: null,
        recipientClinicalData: null,
    });

    assert.equal(unassessedResult.clinicalOutcome, ENGINE_OUTCOMES.NEEDS_CLINICAL_REVIEW);
    assert.ok(unassessedResult.missingInformation.includes(CLINICAL_CHECK_CODES.BLOOD_GROUP_COMPATIBILITY_UNVERIFIED));
    assert.ok(unassessedResult.missingInformation.includes(CLINICAL_CHECK_CODES.DIALYSIS_HISTORY_UNCONFIRMED));
    assert.ok(unassessedResult.missingInformation.includes(CLINICAL_CHECK_CODES.HLA_TYPING_DATA_MISSING));

    // 2. Verified assessment with verified HLA labs
    const assessedResult = evaluateClinicalMatching({
        request: baseRequest,
        retrievalEvent: baseEvent,
        recipientUser: baseRecipientUser,
        retrievalCentre: baseRetrievalCentre,
        transplantCentre: baseTransplantCentre,
        approvedPolicy: null,
        donorClinicalData: {
            bloodType: 'A+',
            graftAssessmentVerified: true,
            hlaTyping: 'A*01, B*08',
            assessmentStatus: 'VERIFIED',
        },
        recipientClinicalData: {
            bloodType: 'A+',
            dialysisHistoryConfirmed: true,
            crossmatchVerified: true,
            severityVariablesVerified: true,
            hlaTyping: 'A*02, B*07',
            assessmentStatus: 'VERIFIED',
        },
    });

    // Without an official approved policy enabled, engine stays safely at NEEDS_CLINICAL_REVIEW / POLICY_NOT_CONFIGURED
    assert.equal(assessedResult.clinicalOutcome, ENGINE_OUTCOMES.NEEDS_CLINICAL_REVIEW);
    assert.ok(assessedResult.missingInformation.includes(CLINICAL_CHECK_CODES.POLICY_NOT_CONFIGURED));
    // Dialysis and HLA missing codes are resolved
    assert.equal(assessedResult.missingInformation.includes(CLINICAL_CHECK_CODES.DIALYSIS_HISTORY_UNCONFIRMED), false);
    assert.equal(assessedResult.missingInformation.includes(CLINICAL_CHECK_CODES.HLA_TYPING_DATA_MISSING), false);
    assert.equal(assessedResult.missingInformation.includes(CLINICAL_CHECK_CODES.CROSSMATCH_EVIDENCE_MISSING), false);
});
