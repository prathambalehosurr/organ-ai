import { createHash, randomUUID } from 'node:crypto';
import { ORGAN_TYPES } from './validate.js';
import { organMatchPolicyModules } from './organMatchPolicies.js';
import { evaluateOrganMatchShadow } from './organMatchShadow.js';
import { rankSyntheticCandidates } from './organMatchSyntheticStages.js';

const SCENARIOS = new Set(['deceased_donor', 'living_donor', 'tissue']);
const AVAILABILITY = new Set(['available', 'unavailable', 'unknown']);
const REVISION = /^rev-[1-9][0-9]{0,15}$/i;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CANDIDATE_REF = /^[a-z][a-z0-9_-]{0,31}$/;

function derivedUuid(seed) {
    const hex = createHash('sha256').update(seed).digest('hex').slice(0, 32);
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20)}`;
}

function isRecord(value) {
    return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function deeplyFrozen(value, seen = new WeakSet()) {
    if (!value || typeof value !== 'object') return true;
    if (seen.has(value)) return true;
    seen.add(value);
    return Object.isFrozen(value) && Reflect.ownKeys(value).every((key) => deeplyFrozen(value[key], seen));
}

function safeRef(value) {
    return typeof value === 'string' && CANDIDATE_REF.test(value) ? value : null;
}

function unique(values) {
    return [...new Set(values)];
}

function resultBase({ evaluationId, evaluatedAt, request }) {
    return {
        evaluation_id: evaluationId,
        evaluated_at: evaluatedAt,
        organ_type: ORGAN_TYPES.includes(request?.organType) ? request.organType : null,
        outcome: 'NOT_EVALUABLE',
        reasons: [],
        missing_information: [],
        policy_id: null,
        policy_version: null,
        rule_ids_evaluated: [],
        candidates: [],
        ranking: { status: 'NOT_EVALUATED', eligible_candidate_refs: [], reason_code: 'APPROVED_RANKING_POLICY_REQUIRED' },
        audit: {
            mode: 'SYNTHETIC_ONLY',
            request_revision: REVISION.test(request?.inputVersion || '') ? request.inputVersion : null,
            evaluation_id: evaluationId,
            evaluated_at: evaluatedAt,
        },
    };
}

function fail(result, code, outcome = 'NOT_EVALUABLE', missing = []) {
    result.outcome = outcome;
    result.reasons = [{ code, rule_ids: [] }];
    result.missing_information = missing;
    return result;
}

function candidateResult({ candidate, request, policy, approvalVerifier, evaluatedAt, evaluationId }) {
    const candidateRef = safeRef(candidate?.candidateRef);
    const base = {
        candidate_ref: candidateRef,
        outcome: 'NOT_EVALUABLE',
        hard_exclusions: [],
        reasons: [],
        missing_information: [],
        policy_id: null,
        policy_version: null,
        rule_ids_evaluated: [],
        source_citations: [],
        audit: {
            mode: 'SYNTHETIC_ONLY',
            request_revision: request.inputVersion,
            recipient_revision: REVISION.test(candidate?.inputVersion || '') ? candidate.inputVersion : null,
            evaluation_id: derivedUuid(`${evaluationId}:${candidateRef || 'invalid'}`),
        },
    };

    if (!candidateRef) return fail(base, 'INVALID_SYNTHETIC_CANDIDATE_REFERENCE');
    if (!ORGAN_TYPES.includes(candidate?.recipientOrganType))
        return fail(base, candidate?.recipientOrganType == null ? 'RECIPIENT_ORGAN_CATEGORY_REQUIRED' : 'UNSUPPORTED_RECIPIENT_ORGAN_CATEGORY',
            candidate?.recipientOrganType == null ? 'REQUIRES_REVIEW' : 'NOT_EVALUABLE',
            candidate?.recipientOrganType == null ? ['RECIPIENT_ORGAN_CATEGORY'] : []);
    if (candidate.recipientOrganType !== request.organType) {
        base.outcome = 'INELIGIBLE';
        base.hard_exclusions = [{ code: 'ORGAN_CATEGORY_MISMATCH' }];
        base.reasons = [{ code: 'ORGAN_CATEGORY_MISMATCH', rule_ids: [] }];
        return base;
    }
    if (candidate.recipientAvailability === 'unavailable') {
        base.outcome = 'INELIGIBLE';
        base.hard_exclusions = [{ code: 'RECIPIENT_UNAVAILABLE' }];
        base.reasons = [{ code: 'RECIPIENT_UNAVAILABLE', rule_ids: [] }];
        return base;
    }
    if (!AVAILABILITY.has(candidate.recipientAvailability) || candidate.recipientAvailability === 'unknown')
        return fail(base, 'RECIPIENT_AVAILABILITY_UNKNOWN', 'REQUIRES_REVIEW', ['RECIPIENT_AVAILABILITY']);
    if (candidate.scenario !== request.scenario)
        return fail(base, 'DONOR_PATHWAY_REQUIRES_REVIEW', 'REQUIRES_REVIEW', ['DONOR_PATHWAY_APPLICABILITY']);
    if (!REVISION.test(candidate.inputVersion || ''))
        return fail(base, 'RECIPIENT_REVISION_REQUIRED', 'REQUIRES_REVIEW', ['RECIPIENT_INPUT_REVISION']);
    if (!isRecord(request.clinical))
        return fail(base, 'ORGAN_CLINICAL_DATA_REQUIRED', 'REQUIRES_REVIEW', ['ORGAN_CLINICAL_DATA']);
    if (!isRecord(candidate.clinical))
        return fail(base, 'RECIPIENT_CLINICAL_DATA_REQUIRED', 'REQUIRES_REVIEW', ['RECIPIENT_CLINICAL_DATA']);

    const pinnedPolicy = policy?.synthetic === true && deeplyFrozen(policy) ? policy : null;
    const evaluation = evaluateOrganMatchShadow({
        input: {
            synthetic: true,
            organType: request.organType,
            scenario: request.scenario,
            inputVersion: candidate.inputVersion,
            clinical: { organ: request.clinical, recipient: candidate.clinical },
        },
        policies: { [request.organType]: pinnedPolicy },
        approvalVerifier,
        now: () => evaluatedAt,
        evaluationId: base.audit.evaluation_id,
    });
    base.policy_id = evaluation.rule_set_id;
    base.policy_version = evaluation.rule_set_version;
    base.rule_ids_evaluated = evaluation.rule_ids_evaluated;
    base.source_citations = evaluation.source_citations;
    base.audit.policy_id = evaluation.rule_set_id;
    base.audit.policy_version = evaluation.rule_set_version;
    base.audit.rule_ids_evaluated = evaluation.rule_ids_evaluated;
    if (evaluation.rule_set_id) base.audit.policy_catalogue_sha256 = pinnedPolicy.catalogueSha256;

    switch (evaluation.outcome) {
    case 'CANDIDATE_FOR_REVIEW':
        base.outcome = 'ELIGIBLE_FOR_REVIEW';
        base.reasons = [{ code: evaluation.explanation_code, rule_ids: evaluation.rule_ids_evaluated }];
        break;
    case 'NOT_ELIGIBLE_UNDER_APPROVED_RULE':
        base.outcome = 'INELIGIBLE';
        base.reasons = [{ code: evaluation.explanation_code, rule_ids: evaluation.rule_ids_evaluated }];
        break;
    case 'INSUFFICIENT_DATA':
        base.outcome = 'REQUIRES_REVIEW';
        base.reasons = [{ code: evaluation.explanation_code, rule_ids: [] }];
        base.missing_information = evaluation.unresolved_conditions;
        break;
    case 'REQUIRES_CLINICAL_REVIEW':
    case 'ALLOCATION_REVIEW_REQUIRED':
        base.outcome = 'REQUIRES_REVIEW';
        base.reasons = [{ code: evaluation.explanation_code, rule_ids: evaluation.rule_ids_evaluated }];
        base.missing_information = evaluation.unresolved_conditions;
        break;
    default:
        base.outcome = 'NOT_EVALUABLE';
        base.reasons = [{ code: evaluation.explanation_code, rule_ids: [] }];
        base.missing_information = evaluation.unresolved_conditions;
    }
    return base;
}

/** Synthetic candidate orchestration only; not an allocation or production matcher. */
export function evaluateSyntheticOrganCandidates({
    request = {}, candidates = [], policies = organMatchPolicyModules,
    approvalVerifier = () => false, rankingPolicy = null, rankingApprovalVerifier = () => false,
    now = () => new Date().toISOString(), evaluationId = randomUUID(),
} = {}) {
    const timestamp = now();
    const id = UUID.test(evaluationId) ? evaluationId : randomUUID();
    const result = resultBase({ evaluationId: id, evaluatedAt: timestamp, request });
    if (request?.synthetic !== true || !Array.isArray(candidates) || candidates.some((candidate) => candidate?.synthetic !== true))
        return fail(result, 'SYNTHETIC_INPUT_REQUIRED');
    if (!ORGAN_TYPES.includes(request.organType)) return fail(result, 'UNSUPPORTED_ORGAN_CATEGORY');
    if (request.organType === 'tissues') return fail(result, 'TISSUE_SUBTYPE_AND_USE_TAXONOMY_REQUIRED');
    if (!SCENARIOS.has(request.scenario)) return fail(result, 'SUPPORTED_DONOR_SCENARIO_REQUIRED', 'REQUIRES_REVIEW', ['DONOR_SCENARIO']);
    if (!REVISION.test(request.inputVersion || '')) return fail(result, 'REQUEST_REVISION_REQUIRED', 'REQUIRES_REVIEW', ['REQUEST_INPUT_REVISION']);
    if (!Number.isFinite(Date.parse(timestamp))) return fail(result, 'VALID_EVALUATION_TIME_REQUIRED');
    if (!Array.isArray(candidates) || candidates.length === 0) return fail(result, 'CANDIDATE_SET_REQUIRED');

    const refs = candidates.map((candidate) => safeRef(candidate?.candidateRef));
    if (refs.some((ref) => !ref) || new Set(refs).size !== refs.length)
        return fail(result, 'UNIQUE_SYNTHETIC_CANDIDATE_REFERENCES_REQUIRED');
    const expectedRevisions = request.expectedCandidateRevisions;
    if (!isRecord(expectedRevisions) ||
        Object.keys(expectedRevisions).sort().join(',') !== refs.slice().sort().join(',') ||
        candidates.some((candidate) => !REVISION.test(expectedRevisions[candidate.candidateRef] || '') ||
            expectedRevisions[candidate.candidateRef] !== candidate.inputVersion))
        return fail(result, 'CANDIDATE_SNAPSHOT_REVISION_MISMATCH', 'REQUIRES_REVIEW', ['CANDIDATE_SNAPSHOT_REVISION']);
    if (!AVAILABILITY.has(request.inventoryAvailability))
        return fail(result, 'ORGAN_AVAILABILITY_UNKNOWN', 'REQUIRES_REVIEW', ['ORGAN_AVAILABILITY']);

    const policy = policies?.[request.organType] || null;
    result.candidates = candidates
        .slice()
        .sort((left, right) => left.candidateRef < right.candidateRef ? -1 : left.candidateRef > right.candidateRef ? 1 : 0)
        .map((candidate) => {
            if (request.inventoryAvailability === 'unavailable') {
                const candidateRef = safeRef(candidate.candidateRef);
                return {
                    candidate_ref: candidateRef,
                    outcome: 'INELIGIBLE',
                    hard_exclusions: [{ code: 'ORGAN_UNAVAILABLE' }],
                    reasons: [{ code: 'ORGAN_UNAVAILABLE', rule_ids: [] }],
                    missing_information: [],
                    policy_id: null,
                    policy_version: null,
                    rule_ids_evaluated: [],
                    source_citations: [],
                    audit: { mode: 'SYNTHETIC_ONLY', request_revision: request.inputVersion,
                        recipient_revision: REVISION.test(candidate.inputVersion || '') ? candidate.inputVersion : null,
                        evaluation_id: derivedUuid(`${id}:${candidateRef}`) },
                };
            }
            if (request.inventoryAvailability === 'unknown')
                return fail({ ...candidateResult({ candidate, request, policy: null, approvalVerifier, evaluatedAt: timestamp, evaluationId: id }),
                    hard_exclusions: [] }, 'ORGAN_AVAILABILITY_UNKNOWN', 'REQUIRES_REVIEW', ['ORGAN_AVAILABILITY']);
            return candidateResult({ candidate, request, policy, approvalVerifier, evaluatedAt: timestamp, evaluationId: id });
        });

    const outcomes = result.candidates.map(({ outcome }) => outcome);
    if (outcomes.every((outcome) => outcome === 'INELIGIBLE')) result.outcome = 'INELIGIBLE';
    else if (outcomes.some((outcome) => outcome === 'REQUIRES_REVIEW' || outcome === 'NOT_EVALUABLE')) result.outcome = 'REQUIRES_REVIEW';
    else if (outcomes.includes('ELIGIBLE_FOR_REVIEW')) result.outcome = 'ELIGIBLE_FOR_REVIEW';
    else result.outcome = 'NOT_EVALUABLE';

    result.reasons = unique(result.candidates.flatMap((candidate) => candidate.reasons.map(({ code }) => code)))
        .map((code) => ({ code, rule_ids: unique(result.candidates.flatMap((candidate) =>
            candidate.reasons.filter((reason) => reason.code === code).flatMap((reason) => reason.rule_ids))) }));
    result.missing_information = unique(result.candidates.flatMap(({ missing_information: missing }) => missing));
    result.rule_ids_evaluated = unique(result.candidates.flatMap(({ rule_ids_evaluated: rules }) => rules));
    const evaluated = result.candidates.find(({ policy_id: policyId }) => policyId);
    if (evaluated) {
        result.policy_id = evaluated.policy_id;
        result.policy_version = evaluated.policy_version;
        result.audit.policy_id = evaluated.policy_id;
        result.audit.policy_version = evaluated.policy_version;
        result.audit.policy_catalogue_sha256 = policy?.catalogueSha256 || null;
    }
    const eligibleRefs = result.candidates.filter(({ outcome }) => outcome === 'ELIGIBLE_FOR_REVIEW')
        .map(({ candidate_ref: candidateRef }) => candidateRef);
    result.ranking = eligibleRefs.length
        ? { status: 'UNRANKED', eligible_candidate_refs: eligibleRefs, reason_code: 'APPROVED_ALLOCATION_RANKING_POLICY_REQUIRED' }
        : { status: 'NOT_APPLICABLE', eligible_candidate_refs: [], reason_code: 'NO_ELIGIBLE_CANDIDATES' };
    if (rankingPolicy) {
        result.ranking = rankSyntheticCandidates({
            candidates: result.candidates,
            rankingFacts: Object.fromEntries(candidates.map(({ candidateRef, syntheticRankingFacts }) =>
                [candidateRef, syntheticRankingFacts])),
            policy: rankingPolicy,
            approvalVerifier: rankingApprovalVerifier,
        });
    }
    result.audit.candidate_count = candidates.length;
    result.audit.rule_ids_evaluated = result.rule_ids_evaluated;
    result.audit.mode = 'SYNTHETIC_ONLY';
    return result;
}
