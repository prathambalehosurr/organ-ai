import { createHash, randomUUID } from 'node:crypto';
import { ORGAN_TYPES } from './validate.js';
import { organMatchPolicyModules } from './organMatchPolicies.js';

const OUTCOMES = new Set([
    'INSUFFICIENT_DATA', 'RULESET_UNAVAILABLE', 'REQUIRES_CLINICAL_REVIEW',
    'CANDIDATE_FOR_REVIEW', 'NOT_ELIGIBLE_UNDER_APPROVED_RULE', 'ALLOCATION_REVIEW_REQUIRED',
]);
const SCENARIOS = new Set(['deceased_donor', 'living_donor', 'tissue']);
const SAFE_CODE = /^[A-Z][A-Z0-9_-]{1,63}$/;
const SAFE_REVISION = /^rev-[1-9][0-9]{0,15}$/i;
const SAFE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SAFE_LOCATOR = /^(?:p(?:age)?\.?\s*\d+(?:[-–]\d+)?|(?:section|rule|chapter|form|table|clause)\s+[A-Z0-9()., -]{1,80}|fixture\/[A-Z0-9._-]{1,40})$/i;
const SHA256 = /^[a-f0-9]{64}$/i;

function stableJson(value) {
    if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
    if (value && typeof value === 'object') return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`;
    return JSON.stringify(value);
}

function catalogueDigestMatches(policy) {
    try { return SHA256.test(policy.catalogueSha256 || '') && policy.catalogueSha256 === organMatchCatalogueDigest(policy); }
    catch { return false; }
}

export function organMatchCatalogueDigest(policy) {
    const catalogue = {
        policyId: policy.policyId,
        organType: policy.organType,
        version: policy.version,
        effectiveFrom: policy.effectiveFrom,
        effectiveTo: policy.effectiveTo ?? null,
        evaluatorSha256: policy.evaluatorSha256,
        rules: policy.rules,
    };
    return createHash('sha256').update(stableJson(catalogue)).digest('hex');
}

function evaluatorDigest(evaluate) {
    return createHash('sha256').update(Function.prototype.toString.call(evaluate)).digest('hex');
}

function deeplyFrozen(value, seen = new WeakSet()) {
    if (!value || typeof value !== 'object') return true;
    if (seen.has(value)) return true;
    seen.add(value);
    return Object.isFrozen(value) && Reflect.ownKeys(value).every((key) => deeplyFrozen(value[key], seen));
}

function resultBase({ input, evaluationId, evaluatedAt }) {
    return {
        evaluation_id: SAFE_UUID.test(evaluationId) ? evaluationId : randomUUID(),
        evaluated_at: evaluatedAt,
        organ_type: ORGAN_TYPES.includes(input?.organType) ? input.organType : null,
        scenario: SCENARIOS.has(input?.scenario) ? input.scenario : null,
        rule_set_id: null,
        rule_set_version: null,
        rule_ids_evaluated: [],
        input_provenance: SAFE_REVISION.test(input?.inputVersion || '') ? input.inputVersion : null,
        outcome: 'RULESET_UNAVAILABLE',
        explanation_code: 'SHADOW_RULESET_UNAVAILABLE',
        unresolved_conditions: [],
        source_citations: [],
        mode: 'SHADOW_ONLY',
    };
}

function validDate(value) {
    return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

/** Pure synthetic-only boundary: no database, route, notification, or allocation dependencies. */
export function evaluateOrganMatchShadow({
    input = {}, policies = organMatchPolicyModules, approvalVerifier = () => false,
    now = () => new Date().toISOString(), evaluationId = randomUUID(),
} = {}) {
    const result = resultBase({ input, evaluationId, evaluatedAt: now() });
    if (input.synthetic !== true) {
        result.explanation_code = 'REAL_RECORD_ACCESS_DISABLED';
        result.unresolved_conditions = ['REAL_RECORD_ACCESS_DISABLED'];
        return result;
    }
    if (!ORGAN_TYPES.includes(input.organType) || !SCENARIOS.has(input.scenario) ||
        !SAFE_REVISION.test(input.inputVersion || '') || !input.clinical ||
        typeof input.clinical !== 'object' || Array.isArray(input.clinical)) {
        result.outcome = 'INSUFFICIENT_DATA';
        result.explanation_code = 'REQUIRED_SYNTHETIC_INPUT_MISSING';
        result.unresolved_conditions = ['ORGAN_SCENARIO_VERSION_AND_CLINICAL_INPUT_REQUIRED'];
        return result;
    }

    const policy = policies?.[input.organType];
    if (!policy || policy.organType !== input.organType || policy.lifecycle !== 'ACTIVE' || policy.approvalStatus !== 'APPROVED' ||
        typeof policy.policyId !== 'string' || !/^[a-z][a-z0-9._-]{1,79}$/.test(policy.policyId) ||
        typeof policy.version !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/.test(policy.version) ||
        !validDate(policy.effectiveFrom) || (policy.effectiveTo != null && !validDate(policy.effectiveTo)) ||
        !Array.isArray(policy.rules) || policy.rules.length === 0 || typeof policy.evaluate !== 'function' ||
        !deeplyFrozen(policy) || !SHA256.test(policy.catalogueSha256 || '') ||
        !SHA256.test(policy.evaluatorSha256 || '') || policy.evaluatorSha256 !== evaluatorDigest(policy.evaluate) ||
        !policy.approval || policy.approval.status !== 'APPROVED' ||
        typeof policy.approval.authorityRef !== 'string' || !SAFE_CODE.test(policy.approval.authorityRef) ||
        typeof policy.approval.approverRef !== 'string' || !SAFE_CODE.test(policy.approval.approverRef) ||
        !validDate(policy.approval.approvedAt) || policy.approval.catalogueSha256 !== policy.catalogueSha256 ||
        !catalogueDigestMatches(policy) ||
        policy.rules.some((rule) => !rule || !Array.isArray(rule.sources) || rule.sources.length === 0 ||
            rule.sources.some((source) => typeof source?.sourceId !== 'string' || !SAFE_CODE.test(source.sourceId) ||
                typeof source.locator !== 'string' || !SAFE_LOCATOR.test(source.locator) || source.verificationStatus !== 'VERIFIED' ||
                typeof source.documentVersion !== 'string' || !source.documentVersion ||
                !SHA256.test(source.documentSha256 || '') || !validDate(source.retrievedAt)))) {
        result.explanation_code = 'APPROVED_ACTIVE_RULESET_UNAVAILABLE';
        result.unresolved_conditions = ['APPROVED_ACTIVE_ORGAN_SPECIFIC_RULESET_REQUIRED'];
        return result;
    }

    const at = Date.parse(result.evaluated_at);
    let approvalVerified = false;
    try { approvalVerified = typeof approvalVerifier === 'function' && approvalVerifier(policy.approval, policy) === true; } catch { /* Fail closed. */ }
    if (!Number.isFinite(at) || at < Date.parse(policy.effectiveFrom) ||
        (policy.effectiveTo && at >= Date.parse(policy.effectiveTo)) || !approvalVerified) {
        result.explanation_code = 'RULESET_APPROVAL_OR_EFFECTIVE_DATE_INVALID';
        result.unresolved_conditions = ['AUTHORIZED_APPROVAL_AND_CURRENT_EFFECTIVE_RULESET_REQUIRED'];
        return result;
    }
    if (Date.parse(policy.approval.approvedAt) > at) {
        result.explanation_code = 'RULESET_APPROVAL_OR_EFFECTIVE_DATE_INVALID';
        result.unresolved_conditions = ['APPROVAL_MUST_PRECEDE_EVALUATION'];
        return result;
    }

    const ruleIds = new Set(policy.rules.map((rule) => rule?.ruleId));
    if (ruleIds.size !== policy.rules.length || [...ruleIds].some((id) => typeof id !== 'string' || !SAFE_CODE.test(id))) {
        result.explanation_code = 'RULESET_RULE_CATALOG_INVALID';
        result.unresolved_conditions = ['UNIQUE_RULE_IDS_REQUIRED'];
        return result;
    }

    let evaluated;
    try { evaluated = policy.evaluate(input.clinical); } catch {
        result.outcome = 'REQUIRES_CLINICAL_REVIEW';
        result.explanation_code = 'POLICY_EVALUATION_FAILED';
        result.unresolved_conditions = ['QUALIFIED_REVIEW_REQUIRED'];
        return result;
    }
    if (!evaluated || !OUTCOMES.has(evaluated.outcome) || !Array.isArray(evaluated.ruleIds) ||
        (evaluated.explanationCode != null && !SAFE_CODE.test(evaluated.explanationCode)) ||
        (evaluated.unresolvedConditions != null && (!Array.isArray(evaluated.unresolvedConditions) ||
            evaluated.unresolvedConditions.some((code) => typeof code !== 'string' || !SAFE_CODE.test(code)))) ||
        evaluated.ruleIds.some((id) => !ruleIds.has(id))) {
        result.outcome = 'REQUIRES_CLINICAL_REVIEW';
        result.explanation_code = 'POLICY_RESULT_INVALID';
        result.unresolved_conditions = ['QUALIFIED_REVIEW_REQUIRED'];
        return result;
    }

    result.rule_set_id = policy.policyId;
    result.rule_set_version = policy.version;
    result.rule_ids_evaluated = [...new Set(evaluated.ruleIds)];
    result.source_citations = policy.rules
        .filter(({ ruleId }) => result.rule_ids_evaluated.includes(ruleId))
        .flatMap((rule) => Array.isArray(rule.sources) ? rule.sources : [])
        .filter((source) => typeof source?.sourceId === 'string' && typeof source?.locator === 'string')
        .map(({ sourceId, locator, documentVersion, documentSha256 }) => ({
            source_id: sourceId, locator, document_version: documentVersion, document_sha256: documentSha256,
        }));
    if (['CANDIDATE_FOR_REVIEW', 'NOT_ELIGIBLE_UNDER_APPROVED_RULE'].includes(evaluated.outcome) &&
        (result.rule_ids_evaluated.length === 0 || result.source_citations.length === 0)) {
        result.outcome = 'REQUIRES_CLINICAL_REVIEW';
        result.explanation_code = 'RULE_RESULT_WITHOUT_SOURCE_TRACE';
        result.unresolved_conditions = ['REVIEWED_SOURCE_CITATION_REQUIRED'];
        result.rule_set_id = null;
        result.rule_set_version = null;
        result.rule_ids_evaluated = [];
        result.source_citations = [];
        return result;
    }
    result.outcome = evaluated.outcome;
    result.explanation_code = evaluated.explanationCode || 'POLICY_RESULT';
    result.unresolved_conditions = evaluated.unresolvedConditions || [];
    return result;
}
