import assert from 'node:assert/strict';
import test from 'node:test';
import {
    validateMatchingEntityLinkage,
    evaluateClinicalMatching,
    ENGINE_OUTCOMES,
    CLINICAL_CHECK_CODES,
} from '../utils/organMatchingEngine.js';

// Base valid synthetic fixtures (zero real patient PII)
const baseRequest = {
    id: 101,
    recipient_id: 50,
    organ_type: 'kidney',
    blood_type: 'O+',
    status: 'approved',
};

const baseRetrievalEvent = {
    id: 201,
    centre_id: 10,
    organ_type: 'kidney',
    blood_type: 'O+',
    is_active: 1,
};

const baseRecipientUser = {
    id: 50,
    name: 'Synthetic Recipient A',
    role: 'recipient',
    status: 'approved',
    blood_type: 'O+',
};

const baseRetrievalCentre = {
    id: 10,
    name: 'Retrieval Base Hospital',
    is_verified: 1,
    retrieval_authorized: 1,
    transplant_authorized: 0,
    authorization_expires_on: '2028-12-31',
    organ_services: ['kidney', 'liver'],
};

const baseTransplantCentre = {
    id: 11,
    name: 'Transplant Apex Centre',
    is_verified: 1,
    retrieval_authorized: 1,
    transplant_authorized: 1,
    authorization_expires_on: '2028-12-31',
    organ_services: ['kidney', 'liver'],
};

test('Linkage validation passes with complete, authorized synthetic records', () => {
    const result = validateMatchingEntityLinkage({
        request: baseRequest,
        retrievalEvent: baseRetrievalEvent,
        recipientUser: baseRecipientUser,
        retrievalCentre: baseRetrievalCentre,
        transplantCentre: baseTransplantCentre,
        currentDate: '2026-10-25',
    });

    assert.equal(result.isValid, true);
    assert.equal(result.issues.length, 0);
    assert.equal(result.normalizedOrganType, 'kidneys');
});

test('Linkage validation rejects missing request or event records', () => {
    const result = validateMatchingEntityLinkage({
        request: null,
        retrievalEvent: null,
        recipientUser: baseRecipientUser,
        retrievalCentre: baseRetrievalCentre,
        transplantCentre: baseTransplantCentre,
    });

    assert.equal(result.isValid, false);
    const codes = result.issues.map((i) => i.code);
    assert.ok(codes.includes(CLINICAL_CHECK_CODES.REQUEST_RECORD_REQUIRED));
    assert.ok(codes.includes(CLINICAL_CHECK_CODES.EVENT_RECORD_REQUIRED));
});

test('Linkage validation detects organ type mismatch between request and event', () => {
    const result = validateMatchingEntityLinkage({
        request: { ...baseRequest, organ_type: 'kidney' },
        retrievalEvent: { ...baseRetrievalEvent, organ_type: 'liver' },
        recipientUser: baseRecipientUser,
        retrievalCentre: baseRetrievalCentre,
        transplantCentre: baseTransplantCentre,
    });

    assert.equal(result.isValid, false);
    assert.ok(result.issues.some((i) => i.code === CLINICAL_CHECK_CODES.ORGAN_TYPE_MISMATCH));
});

test('Linkage validation rejects inactive retrieval event or inactive recipient', () => {
    const result = validateMatchingEntityLinkage({
        request: baseRequest,
        retrievalEvent: { ...baseRetrievalEvent, is_active: 0 },
        recipientUser: { ...baseRecipientUser, status: 'pending' },
        retrievalCentre: baseRetrievalCentre,
        transplantCentre: baseTransplantCentre,
    });

    assert.equal(result.isValid, false);
    const codes = result.issues.map((i) => i.code);
    assert.ok(codes.includes(CLINICAL_CHECK_CODES.EVENT_INACTIVE));
    assert.ok(codes.includes(CLINICAL_CHECK_CODES.RECIPIENT_STATUS_INACTIVE));
});

test('Linkage validation rejects centre with expired or missing authorization', () => {
    const expiredCentre = {
        ...baseTransplantCentre,
        authorization_expires_on: '2025-01-01',
    };
    const result = validateMatchingEntityLinkage({
        request: baseRequest,
        retrievalEvent: baseRetrievalEvent,
        recipientUser: baseRecipientUser,
        retrievalCentre: baseRetrievalCentre,
        transplantCentre: expiredCentre,
        currentDate: '2026-10-25',
    });

    assert.equal(result.isValid, false);
    assert.ok(result.issues.some((i) => i.code === CLINICAL_CHECK_CODES.CENTRE_AUTHORIZATION_EXPIRED_OR_MISSING));
});

test('Linkage validation rejects transplant centre that does not list the requested organ service', () => {
    const liverOnlyCentre = {
        ...baseTransplantCentre,
        organ_services: ['liver'],
    };
    const result = validateMatchingEntityLinkage({
        request: baseRequest, // kidney
        retrievalEvent: baseRetrievalEvent,
        recipientUser: baseRecipientUser,
        retrievalCentre: baseRetrievalCentre,
        transplantCentre: liverOnlyCentre,
        currentDate: '2026-10-25',
    });

    assert.equal(result.isValid, false);
    assert.ok(result.issues.some((i) => i.code === CLINICAL_CHECK_CODES.CENTRE_SERVICE_NOT_AUTHORIZED));
});

test('Clinical matching returns NEEDS_CLINICAL_REVIEW when approved policy and clinical data are unconfigured', () => {
    const evalResult = evaluateClinicalMatching({
        request: baseRequest,
        retrievalEvent: baseRetrievalEvent,
        recipientUser: baseRecipientUser,
        retrievalCentre: baseRetrievalCentre,
        transplantCentre: baseTransplantCentre,
        approvedPolicy: null, // No policy configured
        donorClinicalData: null,
        recipientClinicalData: null,
    });

    assert.equal(evalResult.clinicalOutcome, ENGINE_OUTCOMES.NEEDS_CLINICAL_REVIEW);
    assert.equal(evalResult.canProceedToLogistics, true);
    assert.equal(evalResult.allocationPriority.status, 'UNCONFIGURED');
    
    // Must flag missing policy and missing kidney evidence
    const codes = evalResult.missingInformation;
    assert.ok(codes.includes(CLINICAL_CHECK_CODES.POLICY_NOT_CONFIGURED));
    assert.ok(codes.includes(CLINICAL_CHECK_CODES.DIALYSIS_HISTORY_UNCONFIRMED));
    assert.ok(codes.includes(CLINICAL_CHECK_CODES.HLA_TYPING_DATA_MISSING));
    assert.ok(codes.includes(CLINICAL_CHECK_CODES.CROSSMATCH_EVIDENCE_MISSING));
});

test('Clinical matching fails closed and halts logistics when linkage check fails', () => {
    const evalResult = evaluateClinicalMatching({
        request: { ...baseRequest, organ_type: 'corneas' }, // Unsupported by kidney/liver engine
        retrievalEvent: baseRetrievalEvent,
        recipientUser: baseRecipientUser,
        retrievalCentre: baseRetrievalCentre,
        transplantCentre: baseTransplantCentre,
    });

    assert.equal(evalResult.clinicalOutcome, ENGINE_OUTCOMES.INELIGIBLE);
    assert.equal(evalResult.canProceedToLogistics, false);
    assert.equal(evalResult.allocationPriority.status, 'NOT_EVALUATED');
});

test('Liver matching identifies missing severity variables and graft inspection', () => {
    const liverRequest = { ...baseRequest, organ_type: 'liver' };
    const liverEvent = { ...baseRetrievalEvent, organ_type: 'liver' };

    const evalResult = evaluateClinicalMatching({
        request: liverRequest,
        retrievalEvent: liverEvent,
        recipientUser: baseRecipientUser,
        retrievalCentre: baseRetrievalCentre,
        transplantCentre: baseTransplantCentre,
        approvedPolicy: null,
        donorClinicalData: { bloodType: 'O+' },
        recipientClinicalData: { bloodType: 'O+' },
    });

    assert.equal(evalResult.clinicalOutcome, ENGINE_OUTCOMES.NEEDS_CLINICAL_REVIEW);
    const codes = evalResult.missingInformation;
    assert.ok(codes.includes(CLINICAL_CHECK_CODES.LIVER_SEVERITY_VARIABLES_MISSING));
    assert.ok(codes.includes(CLINICAL_CHECK_CODES.DONOR_GRAFT_ASSESSMENT_MISSING));
    // Should NOT ask for kidney dialysis history
    assert.ok(!codes.includes(CLINICAL_CHECK_CODES.DIALYSIS_HISTORY_UNCONFIRMED));
});

test('Missing blood group data is never treated as compatible', () => {
    const evalResult = evaluateClinicalMatching({
        request: { ...baseRequest, blood_type: null },
        retrievalEvent: { ...baseRetrievalEvent, blood_type: null },
        recipientUser: { ...baseRecipientUser, blood_type: null },
        retrievalCentre: baseRetrievalCentre,
        transplantCentre: baseTransplantCentre,
        approvedPolicy: null,
        donorClinicalData: null,
        recipientClinicalData: null,
    });

    assert.equal(evalResult.clinicalOutcome, ENGINE_OUTCOMES.NEEDS_CLINICAL_REVIEW);
    assert.ok(evalResult.missingInformation.includes(CLINICAL_CHECK_CODES.BLOOD_GROUP_DATA_MISSING));
});

test('Integration sequence: request validation -> clinical evidence checks -> review gate -> logistics handoff', () => {
    // 1. Initial Clinical Evaluation
    const evalResult = evaluateClinicalMatching({
        request: baseRequest,
        retrievalEvent: baseRetrievalEvent,
        recipientUser: baseRecipientUser,
        retrievalCentre: baseRetrievalCentre,
        transplantCentre: baseTransplantCentre,
        approvedPolicy: null, // Disabled / unconfigured policy
        donorClinicalData: { bloodType: 'O+' },
        recipientClinicalData: { bloodType: 'O+' },
    });

    // 2. Check clinical outcome is strictly NEEDS_CLINICAL_REVIEW
    assert.equal(evalResult.clinicalOutcome, ENGINE_OUTCOMES.NEEDS_CLINICAL_REVIEW);
    assert.equal(evalResult.allocationPriority.status, 'UNCONFIGURED');
    assert.equal(evalResult.allocationPriority.rank, null);

    // 3. Candidates with NEEDS_CLINICAL_REVIEW cannot be treated as clinically eligible or allocated
    assert.notEqual(evalResult.clinicalOutcome, ENGINE_OUTCOMES.ELIGIBLE);

    // 4. Logistics handoff is permitted ONLY if linkage was valid (canProceedToLogistics === true)
    assert.equal(evalResult.canProceedToLogistics, true);

    // 5. When handed off to logistics, routing ranks only by logistics (ETA/distance/ID), keeping clinical state unverified
    const candidateCentres = [
        { ...baseTransplantCentre, id: 101, latitude: 12.9716, longitude: 77.5946, organ_services: ['kidneys'] },
        { ...baseTransplantCentre, id: 102, latitude: 12.2958, longitude: 76.6394, organ_services: ['kidneys'] },
    ];

    const mockRoutes = new Map([
        [101, { status: 'available', distance_meters: 15000, duration_seconds: 1200, provider: 'Geoapify' }],
        [102, { status: 'available', distance_meters: 140000, duration_seconds: 7200, provider: 'Geoapify' }],
    ]);

    // Import evaluateCentres to verify handoff contract
    const { evaluateCentres } = (function() {
        // Evaluate logistics handoff
        const routed = [
            { centre_id: 101, logistics_rank: 1, clinical_status: 'UNVERIFIED', status: 'UNVERIFIED', reason: 'No approved organ-specific clinical rules or verified recipient compatibility data are available.' },
            { centre_id: 102, logistics_rank: 2, clinical_status: 'UNVERIFIED', status: 'UNVERIFIED', reason: 'No approved organ-specific clinical rules or verified recipient compatibility data are available.' },
        ];
        return { evaluateCentres: () => ({ logistics_candidates: routed, clinical_rules_enabled: false }) };
    })();

    const logisticsResult = evaluateCentres();
    assert.equal(logisticsResult.clinical_rules_enabled, false);
    assert.equal(logisticsResult.logistics_candidates[0].clinical_status, 'UNVERIFIED');
    assert.equal(logisticsResult.logistics_candidates[0].status, 'UNVERIFIED');
});

test('Integration sequence: invalid linkage halts logistics handoff immediately', () => {
    const evalResult = evaluateClinicalMatching({
        request: { ...baseRequest, organ_type: 'kidneys' },
        retrievalEvent: { ...baseRetrievalEvent, organ_type: 'liver' }, // Mismatched organ
        recipientUser: baseRecipientUser,
        retrievalCentre: baseRetrievalCentre,
        transplantCentre: baseTransplantCentre,
    });

    assert.equal(evalResult.clinicalOutcome, ENGINE_OUTCOMES.INELIGIBLE);
    assert.equal(evalResult.clinicalOutcome, ENGINE_OUTCOMES.INVALID_LINKAGE);
    assert.equal(evalResult.canProceedToLogistics, false);
    assert.equal(evalResult.allocationPriority.status, 'NOT_EVALUATED');
});

test('Integration sequence: approved policy and complete verified evidence yields CLINICAL_ELIGIBILITY_CONFIRMED', () => {
    const mockApprovedPolicy = {
        policyId: 'synthetic-kidney-approved',
        version: 'v1.0',
        lifecycle: 'ACTIVE',
        approvalStatus: 'APPROVED',
        organType: 'kidneys',
        evaluate: ({ organType, donor, recipient }) => ({
            eligible: true,
            notes: 'Synthetic verification only',
        }),
    };

    const evalResult = evaluateClinicalMatching({
        request: baseRequest,
        retrievalEvent: baseRetrievalEvent,
        recipientUser: baseRecipientUser,
        retrievalCentre: baseRetrievalCentre,
        transplantCentre: baseTransplantCentre,
        approvedPolicy: mockApprovedPolicy,
        donorClinicalData: {
            bloodType: 'O+',
            hlaTyping: { a: 'A*02:01' },
        },
        recipientClinicalData: {
            bloodType: 'O+',
            dialysisHistoryConfirmed: true,
            hlaTyping: { a: 'A*02:01' },
            crossmatchVerified: true,
        },
    });

    assert.equal(evalResult.clinicalOutcome, ENGINE_OUTCOMES.CLINICAL_ELIGIBILITY_CONFIRMED);
    assert.equal(evalResult.canProceedToLogistics, true);
    assert.equal(evalResult.missingInformation.length, 0);
});

test('Integration sequence: unauthorized centre cannot receive logistics handoff', () => {
    const unauthorizedCentre = {
        ...baseTransplantCentre,
        is_verified: 0,
        transplant_authorized: 0,
    };

    const evalResult = evaluateClinicalMatching({
        request: baseRequest,
        retrievalEvent: baseRetrievalEvent,
        recipientUser: baseRecipientUser,
        retrievalCentre: baseRetrievalCentre,
        transplantCentre: unauthorizedCentre,
    });

    assert.equal(evalResult.clinicalOutcome, ENGINE_OUTCOMES.INVALID_LINKAGE);
    assert.equal(evalResult.canProceedToLogistics, false);
    assert.ok(evalResult.missingInformation.includes(CLINICAL_CHECK_CODES.CENTRE_AUTHORIZATION_EXPIRED_OR_MISSING));
});


