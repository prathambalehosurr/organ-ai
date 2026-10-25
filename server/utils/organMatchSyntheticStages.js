import { createHash } from 'node:crypto';

const SAFE_ID = /^[a-z][a-z0-9._-]{1,79}$/;
const SAFE_VERSION = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/;
const SAFE_CODE = /^[A-Z][A-Z0-9_]{0,79}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const CROSSMATCH_STATES = new Set(['PENDING', 'POSITIVE', 'NEGATIVE', 'INVALID', 'UNRESOLVED']);

function deeplyFrozen(value, seen = new WeakSet()) {
    if (!value || typeof value !== 'object') return true;
    if (seen.has(value)) return true;
    seen.add(value);
    return Object.isFrozen(value) && Reflect.ownKeys(value).every((key) => deeplyFrozen(value[key], seen));
}

function freezeDeep(value) {
    if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
    Object.values(value).forEach(freezeDeep);
    return Object.freeze(value);
}

function validSource(source) {
    return source && typeof source.sourceId === 'string' && SAFE_CODE.test(source.sourceId) &&
        typeof source.locator === 'string' && /^[A-Za-z0-9._:/-]{1,160}$/.test(source.locator) &&
        source.verificationStatus === 'VERIFIED' && typeof source.documentVersion === 'string' &&
        SHA256.test(source.documentSha256 || '') && Number.isFinite(Date.parse(source.retrievedAt));
}

/**
 * Contract for an isolated, synthetic ranking demonstration. It cannot produce an allocation order.
 */
export function rankSyntheticCandidates({ candidates = [], rankingFacts = {}, policy, approvalVerifier = () => false } = {}) {
    const eligible = Array.isArray(candidates)
        ? candidates.filter((candidate) => candidate?.outcome === 'ELIGIBLE_FOR_REVIEW') : [];
    const disabled = (reasonCode) => ({
        status: eligible.length ? 'UNRANKED' : 'NOT_APPLICABLE',
        candidate_refs: eligible.map(({ candidate_ref: ref }) => ref).filter((ref) => typeof ref === 'string').sort(),
        policy_id: null, policy_version: null, source_references: [], reason_code: reasonCode,
    });
    if (!eligible.length) return disabled('NO_ELIGIBLE_CANDIDATES');
    if (!policy || policy.synthetic !== true || policy.lifecycle !== 'ACTIVE' || policy.approvalStatus !== 'APPROVED' ||
        typeof policy.policyId !== 'string' || !SAFE_ID.test(policy.policyId) ||
        typeof policy.version !== 'string' || !SAFE_VERSION.test(policy.version) ||
        !['ASC', 'DESC'].includes(policy.direction) || !Array.isArray(policy.sources) ||
        policy.sources.length === 0 || !policy.sources.every(validSource) ||
        typeof policy.rank !== 'function' || !deeplyFrozen(policy)) {
        return disabled('APPROVED_VERSIONED_RANKING_POLICY_REQUIRED');
    }
    let approved = false;
    try { approved = typeof approvalVerifier === 'function' && approvalVerifier(policy) === true; } catch { /* Fail closed. */ }
    if (!approved) return disabled('APPROVED_VERSIONED_RANKING_POLICY_REQUIRED');

    const ranked = [];
    for (const candidate of eligible) {
        const facts = rankingFacts?.[candidate.candidate_ref];
        if (!facts || facts.synthetic !== true || typeof facts !== 'object' || Array.isArray(facts))
            return disabled('SYNTHETIC_RANKING_FACTS_REQUIRED');
        let value;
        try { value = policy.rank({ candidateRef: candidate.candidate_ref, facts: freezeDeep(structuredClone(facts)) }); } catch {
            return disabled('RANKING_POLICY_EVALUATION_FAILED');
        }
        if (!Number.isFinite(value)) return disabled('RANKING_POLICY_RESULT_INVALID');
        ranked.push({ candidate_ref: candidate.candidate_ref, value });
    }
    ranked.sort((a, b) => (policy.direction === 'ASC' ? a.value - b.value : b.value - a.value) ||
        (a.candidate_ref < b.candidate_ref ? -1 : a.candidate_ref > b.candidate_ref ? 1 : 0));
    const groups = [];
    for (const row of ranked) {
        const previous = groups.at(-1);
        if (previous && previous.value === row.value) previous.candidate_refs.push(row.candidate_ref);
        else groups.push({ value: row.value, candidate_refs: [row.candidate_ref] });
    }
    return {
        status: 'SYNTHETIC_TEST_ONLY',
        candidate_refs: groups.flatMap(({ candidate_refs: refs }) => refs),
        tie_groups: groups.filter(({ candidate_refs: refs }) => refs.length > 1).map(({ candidate_refs: refs }) => refs),
        policy_id: policy.policyId,
        policy_version: policy.version,
        source_references: policy.sources.map(({ sourceId, locator, documentVersion, documentSha256 }) =>
            ({ source_id: sourceId, locator, document_version: documentVersion, document_sha256: documentSha256 })),
        reason_code: 'NO_ALLOCATION_DECISION',
    };
}

/** Cross-match labels are synthetic fixture states only; none authorizes clinical progression. */
export function evaluateSyntheticCrossmatch({ synthetic, state } = {}) {
    const valid = synthetic === true && CROSSMATCH_STATES.has(state);
    return {
        mode: 'SYNTHETIC_ONLY',
        state: valid ? state : 'UNRESOLVED',
        result_id: valid ? createHash('sha256').update(state).digest('hex').slice(0, 16) : null,
        status: valid ? 'REQUIRES_AUTHORIZED_CLINICAL_REVIEW' : 'UNRESOLVED',
        may_advance: false,
        reason_code: valid ? 'SYNTHETIC_CROSSMATCH_HAS_NO_CLINICAL_AUTHORITY' : 'VALID_SYNTHETIC_CROSSMATCH_STATE_REQUIRED',
    };
}
