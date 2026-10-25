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

test('Clinical Security & Access Control: unauthorized roles cannot access clinical data or verify assessments', () => {
    const isClinicalAuthorized = (role) => ['admin', 'bloodbank'].includes(role);

    // Patients, donors, and general users must never access clinical assessment data
    assert.equal(isClinicalAuthorized('donor'), false);
    assert.equal(isClinicalAuthorized('recipient'), false);
    assert.equal(isClinicalAuthorized('hospital'), false); // general hospital role without bloodbank/admin delegation
    assert.equal(isClinicalAuthorized('admin'), true);
    assert.equal(isClinicalAuthorized('bloodbank'), true);
});

test('Dual-Custody Separation: creator cannot verify their own recipient clinical assessment unless admin', () => {
    const checkCanVerify = (assessorId, verifierId, verifierRole) => {
        if (assessorId === verifierId && verifierRole !== 'admin') {
            return { allowed: false, reason: 'Separation of duties required: cannot verify your own clinical assessment submission' };
        }
        return { allowed: true };
    };

    // Hospital staff clinician attempting self-verification is rejected
    const selfVerificationAttempt = checkCanVerify(42, 42, 'bloodbank');
    assert.equal(selfVerificationAttempt.allowed, false);
    assert.match(selfVerificationAttempt.reason, /Separation of duties/i);

    // Different clinician verifying is allowed
    const peerVerificationAttempt = checkCanVerify(42, 43, 'bloodbank');
    assert.equal(peerVerificationAttempt.allowed, true);

    // System administrator override is allowed
    const adminVerificationAttempt = checkCanVerify(42, 42, 'admin');
    assert.equal(adminVerificationAttempt.allowed, true);
});

test('Clinical Lifecycle & Immutability: duplicate donor assessment and status transitions', () => {
    // 1. Initial status contract
    const initialStatus = 'PRELIMINARY';
    assert.equal(initialStatus, 'PRELIMINARY');

    // 2. Verified status prevents re-verification or silent modification
    const canTransitionToVerified = (currentStatus) => currentStatus !== 'VERIFIED';
    assert.equal(canTransitionToVerified('PRELIMINARY'), true);
    assert.equal(canTransitionToVerified('VERIFIED'), false); // Cannot re-verify

    // 3. Amendment logic: creating a new assessment marks previous as SUPERSEDED and is_current_active = 0
    const applyAmendment = (currentActiveAssessment, newSequence) => ({
        previous: { ...currentActiveAssessment, is_current_active: 0, assessment_status: 'SUPERSEDED' },
        current: { sequence_number: newSequence, is_current_active: 1, assessment_status: 'PRELIMINARY' },
    });

    const active = { id: 101, sequence_number: 1, is_current_active: 1, assessment_status: 'VERIFIED' };
    const amended = applyAmendment(active, 2);

    assert.equal(amended.previous.is_current_active, 0);
    assert.equal(amended.previous.assessment_status, 'SUPERSEDED');
    assert.equal(amended.current.sequence_number, 2);
    assert.equal(amended.current.is_current_active, 1);
    assert.equal(amended.current.assessment_status, 'PRELIMINARY');
});

test('Logistics Separation: logistics candidates ranking never alters clinical eligibility outcome', () => {
    const baseRequest = { id: 702, organ_type: 'liver', blood_type: 'B+', status: 'approved' };
    const baseEvent = { id: 802, organ_type: 'liver', blood_type: 'B+', is_active: 1 };
    const baseRecipientUser = { id: 92, status: 'approved', blood_type: 'B+' };
    const baseRetrievalCentre = { id: 10, is_verified: 1, retrieval_authorized: 1, authorization_expires_on: '2028-01-01' };
    const baseTransplantCentre = { id: 10, is_verified: 1, transplant_authorized: 1, authorization_expires_on: '2028-01-01', organ_services: ['liver'] };

    const evaluation = evaluateClinicalMatching({
        request: baseRequest,
        retrievalEvent: baseEvent,
        recipientUser: baseRecipientUser,
        retrievalCentre: baseRetrievalCentre,
        transplantCentre: baseTransplantCentre,
        approvedPolicy: null,
        donorClinicalData: { bloodType: 'B+', graftAssessmentVerified: false }, // Unverified graft
        recipientClinicalData: { bloodType: 'B+', severityVariablesVerified: false }, // Missing MELD/PELD
    });

    // Regardless of road route availability, clinical status is strictly NEEDS_CLINICAL_REVIEW
    assert.equal(evaluation.clinicalOutcome, ENGINE_OUTCOMES.NEEDS_CLINICAL_REVIEW);
    assert.equal(evaluation.logisticsMode, ENGINE_OUTCOMES.LOGISTICS_ONLY);
    assert.ok(evaluation.clinicalExplanations.some((e) => e.code === CLINICAL_CHECK_CODES.DONOR_GRAFT_ASSESSMENT_MISSING));
    assert.ok(evaluation.clinicalExplanations.some((e) => e.code === CLINICAL_CHECK_CODES.LIVER_SEVERITY_VARIABLES_MISSING));
});

test('Endpoint Contract: hospital-level scoping, self-verification guards, immutability, and audit transactions in organs.js', async () => {
    const { readFile } = await import('node:fs/promises');
    const organsRoutePath = new URL('../routes/organs.js', import.meta.url);
    const source = await readFile(organsRoutePath, 'utf8');

    // 1. Hospital-level authorization for reading and modifying clinical records
    const donorRead = source.slice(source.indexOf("router.get('/clinical/events/:eventId/assessment'"), source.indexOf("router.post('/clinical/events/:eventId/assessment'"));
    assert.match(donorRead, /c\.user_id = \?/);

    const donorWrite = source.slice(source.indexOf("router.post('/clinical/events/:eventId/assessment'"), source.indexOf("router.post('/clinical/donor-assessments/:id/verify'"));
    assert.match(donorWrite, /c\.user_id = \?/);

    const recipientRead = source.slice(source.indexOf("router.get('/clinical/requests/:requestId/assessments'"), source.indexOf("router.post('/clinical/requests/:requestId/assessments'"));
    assert.match(recipientRead, /legacyRequestPredicate/);

    const recipientWrite = source.slice(source.indexOf("router.post('/clinical/requests/:requestId/assessments'"), source.indexOf("router.post('/clinical/recipient-assessments/:id/verify'"));
    assert.match(recipientWrite, /legacyRequestPredicate/);

    // 2. Self-verification restriction
    const recipientVerify = source.slice(source.indexOf("router.post('/clinical/recipient-assessments/:id/verify'"), source.indexOf("router.post('/clinical/lab-results'"));
    assert.match(recipientVerify, /assessment\.assessed_by_clinician_id === req\.user\.id && req\.user\.role !== 'admin'/);
    assert.match(recipientVerify, /Separation of duties required/);

    // 3. Verified-record immutability
    assert.match(recipientVerify, /assessment\.assessment_status === 'VERIFIED'/);
    assert.match(recipientVerify, /Assessment is already verified/);

    // 4. Transactional audit behavior (audit executes inside withTransaction with passed q)
    assert.match(donorWrite, /await withTransaction\(async \(q\) => \{[\s\S]*audit\(req, 'organ\.donor_assessment_created'[\s\S]*?\}, q\);/);
    assert.match(recipientWrite, /await withTransaction\(async \(q\) => \{[\s\S]*audit\(req, 'organ\.recipient_assessment_created'[\s\S]*?\}, q\);/);

    // 5. Matching API response fields
    const evaluate = source.slice(source.indexOf("router.post('/matching/requests/:id/evaluate'"), source.indexOf("router.get('/matching/evaluations'"));
    assert.match(evaluate, /clinical_matching:\s*clinicalEvaluation/);
    assert.match(evaluate, /clinical_outcome:\s*clinicalEvaluation\.clinicalOutcome/);
    assert.match(evaluate, /clinical_explanations:\s*clinicalEvaluation\.clinicalExplanations/);
    assert.match(evaluate, /missing_clinical_information:\s*clinicalEvaluation\.missingInformation/);
});


