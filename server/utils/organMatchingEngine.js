import { ORGAN_TYPES } from './validate.js';

export const ENGINE_OUTCOMES = Object.freeze({
    INVALID_LINKAGE: 'INVALID_LINKAGE',
    NEEDS_CLINICAL_REVIEW: 'NEEDS_CLINICAL_REVIEW',
    LOGISTICS_ONLY: 'LOGISTICS_ONLY',
    CLINICAL_ELIGIBILITY_CONFIRMED: 'CLINICAL_ELIGIBILITY_CONFIRMED',
    // Compatibility aliases
    ELIGIBLE: 'CLINICAL_ELIGIBILITY_CONFIRMED',
    INELIGIBLE: 'INVALID_LINKAGE',
});

export const CLINICAL_CHECK_CODES = Object.freeze({
    // Record validation checks
    REQUEST_RECORD_REQUIRED: 'REQUEST_RECORD_REQUIRED',
    EVENT_RECORD_REQUIRED: 'EVENT_RECORD_REQUIRED',
    RECIPIENT_RECORD_REQUIRED: 'RECIPIENT_RECORD_REQUIRED',
    RETRIEVAL_CENTRE_REQUIRED: 'RETRIEVAL_CENTRE_REQUIRED',
    TRANSPLANT_CENTRE_REQUIRED: 'TRANSPLANT_CENTRE_REQUIRED',
    CENTRE_AUTHORIZATION_EXPIRED_OR_MISSING: 'CENTRE_AUTHORIZATION_EXPIRED_OR_MISSING',
    CENTRE_SERVICE_NOT_AUTHORIZED: 'CENTRE_SERVICE_NOT_AUTHORIZED',
    ORGAN_TYPE_MISMATCH: 'ORGAN_TYPE_MISMATCH',
    UNSUPPORTED_ORGAN_TYPE: 'UNSUPPORTED_ORGAN_TYPE',
    EVENT_INACTIVE: 'EVENT_INACTIVE',
    RECIPIENT_STATUS_INACTIVE: 'RECIPIENT_STATUS_INACTIVE',

    // Clinical policy & eligibility gates
    POLICY_NOT_CONFIGURED: 'POLICY_NOT_CONFIGURED',
    POLICY_APPROVAL_PENDING: 'POLICY_APPROVAL_PENDING',
    BLOOD_GROUP_DATA_MISSING: 'BLOOD_GROUP_DATA_MISSING',
    BLOOD_GROUP_COMPATIBILITY_UNVERIFIED: 'BLOOD_GROUP_COMPATIBILITY_UNVERIFIED',
    HLA_TYPING_DATA_MISSING: 'HLA_TYPING_DATA_MISSING',
    CROSSMATCH_EVIDENCE_MISSING: 'CROSSMATCH_EVIDENCE_MISSING',
    DIALYSIS_HISTORY_UNCONFIRMED: 'DIALYSIS_HISTORY_UNCONFIRMED',
    LIVER_SEVERITY_VARIABLES_MISSING: 'LIVER_SEVERITY_VARIABLES_MISSING',
    DONOR_GRAFT_ASSESSMENT_MISSING: 'DONOR_GRAFT_ASSESSMENT_MISSING',
    CLINICAL_REVIEW_MANDATORY: 'CLINICAL_REVIEW_MANDATORY',
});

function isSafeString(value) {
    return typeof value === 'string' && value.trim().length > 0;
}

function normalizeOrganType(value) {
    if (!value || typeof value !== 'string') return null;
    const lower = value.trim().toLowerCase();
    if (lower === 'kidney') return 'kidneys';
    return lower;
}

function parseServices(services) {
    let list = [];
    if (Array.isArray(services)) list = services;
    else if (typeof services === 'string') {
        try {
            const parsed = JSON.parse(services);
            if (Array.isArray(parsed)) list = parsed;
        } catch {
            list = [];
        }
    }
    return list.map((s) => normalizeOrganType(String(s))).filter(Boolean);
}

/**
 * Validates the referential and structural integrity of participating records.
 * Returns an array of failure reasons or null if valid.
 */
export function validateMatchingEntityLinkage({
    request,
    retrievalEvent,
    recipientUser,
    retrievalCentre,
    transplantCentre,
    currentDate = new Date().toISOString().slice(0, 10),
}) {
    const issues = [];

    if (!request || typeof request.id !== 'number' && typeof request.id !== 'string') {
        issues.push({ code: CLINICAL_CHECK_CODES.REQUEST_RECORD_REQUIRED, message: 'Valid organ request record is required.' });
    }
    if (!retrievalEvent || typeof retrievalEvent.id !== 'number' && typeof retrievalEvent.id !== 'string') {
        issues.push({ code: CLINICAL_CHECK_CODES.EVENT_RECORD_REQUIRED, message: 'Valid retrieval event record is required.' });
    }
    if (!recipientUser || typeof recipientUser.id !== 'number' && typeof recipientUser.id !== 'string') {
        issues.push({ code: CLINICAL_CHECK_CODES.RECIPIENT_RECORD_REQUIRED, message: 'Valid recipient user record is required.' });
    }
    if (!retrievalCentre || typeof retrievalCentre.id !== 'number' && typeof retrievalCentre.id !== 'string') {
        issues.push({ code: CLINICAL_CHECK_CODES.RETRIEVAL_CENTRE_REQUIRED, message: 'Valid retrieval centre record is required.' });
    }
    if (!transplantCentre || typeof transplantCentre.id !== 'number' && typeof transplantCentre.id !== 'string') {
        issues.push({ code: CLINICAL_CHECK_CODES.TRANSPLANT_CENTRE_REQUIRED, message: 'Valid transplant centre record is required.' });
    }

    if (issues.length > 0) {
        return { isValid: false, issues };
    }

    // Check organ type compatibility between request and retrieval event
    const reqOrgan = normalizeOrganType(request.organ_type);
    const eventOrgan = normalizeOrganType(retrievalEvent.organ_type);

    if (!ORGAN_TYPES.includes(reqOrgan)) {
        issues.push({ code: CLINICAL_CHECK_CODES.UNSUPPORTED_ORGAN_TYPE, message: `Unsupported organ type: ${request.organ_type}.` });
    }
    if (reqOrgan && eventOrgan && reqOrgan !== eventOrgan) {
        issues.push({ code: CLINICAL_CHECK_CODES.ORGAN_TYPE_MISMATCH, message: `Request organ (${request.organ_type}) does not match retrieval event (${retrievalEvent.organ_type}).` });
    }

    // Check retrieval event status
    if (retrievalEvent.is_active !== 1 && retrievalEvent.is_active !== true) {
        issues.push({ code: CLINICAL_CHECK_CODES.EVENT_INACTIVE, message: 'The specified organ retrieval event is inactive or closed.' });
    }

    // Check recipient user status
    if (recipientUser.status !== 'approved') {
        issues.push({ code: CLINICAL_CHECK_CODES.RECIPIENT_STATUS_INACTIVE, message: 'Recipient user account is not active/approved.' });
    }

    // Check retrieval centre authorization
    const isRetrievalAuth = Boolean(retrievalCentre.is_verified) &&
        Boolean(retrievalCentre.retrieval_authorized) &&
        (!retrievalCentre.authorization_expires_on || retrievalCentre.authorization_expires_on >= currentDate);
    if (!isRetrievalAuth) {
        issues.push({ code: CLINICAL_CHECK_CODES.CENTRE_AUTHORIZATION_EXPIRED_OR_MISSING, message: 'Retrieval centre lacks active verification or retrieval authorization.' });
    }

    // Check transplant centre authorization & service list
    const isTransplantAuth = Boolean(transplantCentre.is_verified) &&
        Boolean(transplantCentre.transplant_authorized) &&
        (!transplantCentre.authorization_expires_on || transplantCentre.authorization_expires_on >= currentDate);
    if (!isTransplantAuth) {
        issues.push({ code: CLINICAL_CHECK_CODES.CENTRE_AUTHORIZATION_EXPIRED_OR_MISSING, message: 'Transplant centre lacks active verification or transplant authorization.' });
    } else {
        const services = parseServices(transplantCentre.organ_services);
        if (reqOrgan && !services.includes(reqOrgan)) {
            issues.push({ code: CLINICAL_CHECK_CODES.CENTRE_SERVICE_NOT_AUTHORIZED, message: `Transplant centre is not authorized for ${reqOrgan} transplantation services.` });
        }
    }

    return {
        isValid: issues.length === 0,
        issues,
        normalizedOrganType: reqOrgan,
    };
}

/**
 * Deterministic Clinical Decision Support Evaluation Engine for Kidney and Liver.
 * 
 * Rules:
 * 1. Checks structural entity linkage and authorizations.
 * 2. Does NOT invent clinical formulas, blood compatibility rules, or allocation weights.
 * 3. Never treats missing data as compatible; returns NEEDS_CLINICAL_REVIEW with clear reasons.
 * 4. Keeps clinical eligibility strictly separate from allocation priority and logistics.
 */
export function evaluateClinicalMatching({
    request,
    retrievalEvent,
    recipientUser,
    retrievalCentre,
    transplantCentre,
    approvedPolicy = null,
    donorClinicalData = null,
    recipientClinicalData = null,
    currentDate = new Date().toISOString().slice(0, 10),
}) {
    // Stage 1: Validate entity linkage and operational authorizations
    const linkage = validateMatchingEntityLinkage({
        request,
        retrievalEvent,
        recipientUser,
        retrievalCentre,
        transplantCentre,
        currentDate,
    });

    if (!linkage.isValid) {
        return {
            clinicalOutcome: ENGINE_OUTCOMES.INELIGIBLE,
            canProceedToLogistics: false,
            clinicalExplanations: linkage.issues,
            missingInformation: linkage.issues.map((i) => i.code),
            organType: linkage.normalizedOrganType || request?.organ_type || null,
            policy: {
                policyId: approvedPolicy?.policyId || null,
                version: approvedPolicy?.version || null,
                status: 'NOT_EVALUATED_DUE_TO_LINKAGE_FAILURE',
            },
            allocationPriority: {
                status: 'NOT_EVALUATED',
                explanation: 'Entity validation or centre authorization check failed.',
            },
        };
    }

    const organType = linkage.normalizedOrganType;
    const clinicalIssues = [];
    const missingInfo = [];

    // Stage 2: Check for approved, active clinical policy
    const policyIsApproved = approvedPolicy &&
        approvedPolicy.lifecycle === 'ACTIVE' &&
        approvedPolicy.approvalStatus === 'APPROVED' &&
        approvedPolicy.organType === organType &&
        typeof approvedPolicy.evaluate === 'function';

    if (!policyIsApproved) {
        clinicalIssues.push({
            code: CLINICAL_CHECK_CODES.POLICY_NOT_CONFIGURED,
            message: `Clinician-approved matching ruleset for ${organType} is not configured or active.`,
        });
        missingInfo.push(CLINICAL_CHECK_CODES.POLICY_NOT_CONFIGURED);
    }

    // Stage 3: Clinical Data & Evidence Verification Gates (Fail-Closed)
    // Check blood type availability on recipient and donor
    const recipientBloodType = recipientClinicalData?.bloodType || request.blood_type || recipientUser.blood_type;
    const donorBloodType = donorClinicalData?.bloodType || retrievalEvent.blood_type;

    if (!isSafeString(recipientBloodType) || !isSafeString(donorBloodType)) {
        clinicalIssues.push({
            code: CLINICAL_CHECK_CODES.BLOOD_GROUP_DATA_MISSING,
            message: 'Verified blood group evidence is missing for recipient or donor.',
        });
        missingInfo.push(CLINICAL_CHECK_CODES.BLOOD_GROUP_DATA_MISSING);
    } else {
        // We do not assume blood compatibility rules without an approved clinical evaluator
        if (!policyIsApproved) {
            clinicalIssues.push({
                code: CLINICAL_CHECK_CODES.BLOOD_GROUP_COMPATIBILITY_UNVERIFIED,
                message: `Recipient (${recipientBloodType}) and donor (${donorBloodType}) blood compatibility requires approved clinical verification.`,
            });
            missingInfo.push(CLINICAL_CHECK_CODES.BLOOD_GROUP_COMPATIBILITY_UNVERIFIED);
        }
    }

    // Organ-specific clinical evidence requirements
    if (organType === 'kidneys' || organType === 'kidney') {
        if (!recipientClinicalData?.dialysisHistoryConfirmed) {
            clinicalIssues.push({
                code: CLINICAL_CHECK_CODES.DIALYSIS_HISTORY_UNCONFIRMED,
                message: 'Verified chronic dialysis onset date and history are unconfirmed.',
            });
            missingInfo.push(CLINICAL_CHECK_CODES.DIALYSIS_HISTORY_UNCONFIRMED);
        }
        if (!recipientClinicalData?.hlaTyping || !donorClinicalData?.hlaTyping) {
            clinicalIssues.push({
                code: CLINICAL_CHECK_CODES.HLA_TYPING_DATA_MISSING,
                message: 'Complete HLA typing evidence (donor and recipient) is not available.',
            });
            missingInfo.push(CLINICAL_CHECK_CODES.HLA_TYPING_DATA_MISSING);
        }
        if (!recipientClinicalData?.crossmatchVerified) {
            clinicalIssues.push({
                code: CLINICAL_CHECK_CODES.CROSSMATCH_EVIDENCE_MISSING,
                message: 'Laboratory CDC/flow crossmatch verification status is missing or pending.',
            });
            missingInfo.push(CLINICAL_CHECK_CODES.CROSSMATCH_EVIDENCE_MISSING);
        }
    } else if (organType === 'liver') {
        if (!recipientClinicalData?.severityVariablesVerified) {
            clinicalIssues.push({
                code: CLINICAL_CHECK_CODES.LIVER_SEVERITY_VARIABLES_MISSING,
                message: 'Clinician-verified liver disease severity laboratory variables (creatinine, bilirubin, INR) are missing.',
            });
            missingInfo.push(CLINICAL_CHECK_CODES.LIVER_SEVERITY_VARIABLES_MISSING);
        }
        if (!donorClinicalData?.graftAssessmentVerified) {
            clinicalIssues.push({
                code: CLINICAL_CHECK_CODES.DONOR_GRAFT_ASSESSMENT_MISSING,
                message: 'Verified donor liver graft inspection (steatosis/ischemia assessment) is missing.',
            });
            missingInfo.push(CLINICAL_CHECK_CODES.DONOR_GRAFT_ASSESSMENT_MISSING);
        }
    }

    // Evaluate policy if one is approved and inputs exist
    let policyEvaluationResult = null;
    if (policyIsApproved && donorClinicalData && recipientClinicalData) {
        try {
            policyEvaluationResult = approvedPolicy.evaluate({
                organType,
                donor: donorClinicalData,
                recipient: recipientClinicalData,
            });
        } catch (err) {
            clinicalIssues.push({
                code: CLINICAL_CHECK_CODES.CLINICAL_REVIEW_MANDATORY,
                message: `Policy evaluation encountered an error: ${err.message}`,
            });
        }
    }

    // Determine final clinical outcome
    let clinicalOutcome = ENGINE_OUTCOMES.NEEDS_CLINICAL_REVIEW;
    if (policyIsApproved && clinicalIssues.length === 0 && policyEvaluationResult?.eligible === true) {
        clinicalOutcome = ENGINE_OUTCOMES.CLINICAL_ELIGIBILITY_CONFIRMED;
    }

    return {
        clinicalOutcome,
        // In decision-support mode, logistics exploration can proceed for authorized centres,
        // but the clinical review gate remains explicitly open (NEEDS_CLINICAL_REVIEW / LOGISTICS_ONLY).
        canProceedToLogistics: true,
        logisticsMode: ENGINE_OUTCOMES.LOGISTICS_ONLY,
        clinicalExplanations: clinicalIssues,
        missingInformation: missingInfo,
        organType,
        policy: {
            policyId: approvedPolicy?.policyId || 'none',
            version: approvedPolicy?.version || null,
            status: policyIsApproved ? 'ACTIVE' : 'RESEARCH_REQUIRED',
            policyEvaluationResult,
        },
        allocationPriority: {
            status: 'UNCONFIGURED',
            rank: null,
            explanation: 'Allocation ranking is suspended until an official state allocation policy (SOTTO Karnataka) is formally confirmed and configured.',
        },
        notice: 'Decision support only. Clinical eligibility and allocation remain unverified and require authorized multidisciplinary review before offer generation.',
    };
}
