const SAFE_REF = /^[a-z][a-z0-9_-]{0,31}$/;
const CROSSMATCH_STATES = new Set(['POSITIVE', 'NEGATIVE']);

export const BOMS_PAPER_REPRODUCTION = Object.freeze({
    identity: 'BOMS_PAPER_REPRODUCTION',
    version: 'Scientific-Reports-2024-14-16069-Algorithm-1-v1',
    source: Object.freeze({
        doi: '10.1038/s41598-024-66375-5',
        title: 'BOMS: Blockchain-enabled organ matching system',
        locations: Object.freeze(['p. 5, Organ donation process', 'p. 6, Algorithm 1', 'p. 6, Biological model']),
    }),
});

function baseResult() {
    return {
        mode: 'SYNTHETIC_RESEARCH_ONLY',
        algorithm_id: BOMS_PAPER_REPRODUCTION.identity,
        algorithm_version: BOMS_PAPER_REPRODUCTION.version,
        source_references: BOMS_PAPER_REPRODUCTION.source,
        status: 'NOT_RANKED',
        reason_codes: [],
        candidates: [],
        ranking: { status: 'NOT_RANKED', candidate_refs: [], tie_groups: [], tie_break: 'PAPER_UNSPECIFIED' },
        crossmatch: { status: 'NOT_RUN', disqualified_candidate_refs: [], paper_sequence_candidate_ref: null, may_advance: false },
        allocation_authorization: 'NOT_GRANTED',
        clinical_interpretation: 'NOT_EVALUATED',
    };
}

function stop(result, status, code) {
    result.status = status;
    result.reason_codes = [code];
    result.ranking.reason_code = code;
    return result;
}

function finite(value) {
    return typeof value === 'number' && Number.isFinite(value);
}

function isRecord(value) {
    return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function scoreCandidate(recipient, donor) {
    const result = {
        candidate_ref: recipient.candidateRef,
        status: 'SCORED',
        score: 0,
        score_breakdown: [],
        reason_codes: [],
    };
    const add = (factor, amount) => {
        result.score += amount;
        result.score_breakdown.push({ factor, amount, operation: 'ADD' });
    };

    if (recipient.organType !== donor.organType) {
        result.status = 'EXCLUDED';
        result.reason_codes = ['ORGAN_TYPE_MISMATCH'];
        return result;
    }
    if (typeof recipient.bloodCompatible !== 'boolean') {
        result.status = 'REQUIRES_REVIEW';
        result.reason_codes = ['BLOOD_COMPATIBILITY_INPUT_REQUIRED'];
        return result;
    }
    // Algorithm 1 only enters the score-factor block when the fixture says blood types are compatible.
    // It does not specify an incompatible-candidate exclusion; the literal pseudocode therefore leaves its score at zero.
    if (!recipient.bloodCompatible) {
        result.reason_codes = ['BLOOD_GATE_NOT_ENTERED_SCORE_REMAINS_ZERO'];
        return result;
    }
    if (donor.type === 'DECEASED' && recipient.locationChecked !== true) {
        result.status = 'REQUIRES_REVIEW';
        result.reason_codes = ['DECEASED_DONOR_LOCATION_CHECK_REQUIRED'];
        return result;
    }
    if (typeof recipient.hasConfirmedDonor !== 'boolean') {
        result.status = 'REQUIRES_REVIEW';
        result.reason_codes = ['CONFIRMED_DONOR_STATE_REQUIRED'];
        return result;
    }
    if (recipient.hasConfirmedDonor) {
        if (!finite(recipient.pairScore)) {
            result.status = 'REQUIRES_REVIEW';
            result.reason_codes = ['PAPER_PAIR_SCORE_INPUT_REQUIRED'];
            return result;
        }
        add('donor_recipient_pair_score', recipient.pairScore);
    }
    if (typeof recipient.sizeCompatible !== 'boolean' || typeof recipient.ageCompatible !== 'boolean') {
        result.status = 'REQUIRES_REVIEW';
        result.reason_codes = ['SIZE_AND_AGE_COMPATIBILITY_INPUTS_REQUIRED'];
        return result;
    }
    if (recipient.sizeCompatible) {
        if (!finite(recipient.sizeScore)) {
            result.status = 'REQUIRES_REVIEW';
            result.reason_codes = ['PAPER_SIZE_SCORE_INPUT_REQUIRED'];
            return result;
        }
        add('compatible_size_score', recipient.sizeScore);
    }
    if (recipient.ageCompatible) {
        if (!finite(recipient.ageScore)) {
            result.status = 'REQUIRES_REVIEW';
            result.reason_codes = ['PAPER_AGE_SCORE_INPUT_REQUIRED'];
            return result;
        }
        add('compatible_age_score', recipient.ageScore);
    }
    if (!finite(recipient.conditionScore) || !finite(recipient.serialNumber)) {
        result.status = 'REQUIRES_REVIEW';
        result.reason_codes = ['CONDITION_SCORE_AND_SERIAL_NUMBER_REQUIRED'];
        return result;
    }
    add('recipient_condition_score', recipient.conditionScore);
    result.score -= recipient.serialNumber;
    result.score_breakdown.push({ factor: 'recipient_serial_number', amount: recipient.serialNumber, operation: 'SUBTRACT' });
    if (!finite(result.score)) {
        result.status = 'REQUIRES_REVIEW';
        result.score = null;
        result.score_breakdown = [];
        result.reason_codes = ['NONFINITE_PAPER_SCORE'];
    }
    return result;
}

/** Literal Algorithm 1 arithmetic over explicitly synthetic, already-scored factor fixtures. */
export function reproduceBomsPaperAlgorithm({ synthetic, donor, recipients, crossmatches } = {}) {
    const result = baseResult();
    if (synthetic !== true || !isRecord(donor) || donor.synthetic !== true || !Array.isArray(recipients) ||
        recipients.some((recipient) => !isRecord(recipient) || recipient.synthetic !== true))
        return stop(result, 'NOT_EVALUABLE', 'SYNTHETIC_FIXTURES_REQUIRED');
    if (crossmatches != null && (!isRecord(crossmatches) ||
        Object.values(crossmatches).some((crossmatch) => !isRecord(crossmatch) || crossmatch.synthetic !== true)))
        return stop(result, 'NOT_EVALUABLE', 'SYNTHETIC_CROSSMATCH_FIXTURES_REQUIRED');
    if (donor.registered !== true) return stop(result, 'PRECONDITION_FAILED', 'DONOR_MUST_BE_REGISTERED');
    if (donor.assigned !== false) return stop(result, 'PRECONDITION_FAILED', 'DONOR_MUST_BE_UNASSIGNED');
    if (typeof donor.organType !== 'string' || !donor.organType || !['DECEASED', 'LIVING'].includes(donor.type))
        return stop(result, 'REQUIRES_REVIEW', 'DONOR_ORGAN_AND_TYPE_REQUIRED');
    if (!recipients.length) return stop(result, 'REQUIRES_REVIEW', 'RECIPIENT_SET_REQUIRED');
    const refs = recipients.map(({ candidateRef }) => candidateRef);
    if (refs.some((ref) => typeof ref !== 'string' || !SAFE_REF.test(ref)) || new Set(refs).size !== refs.length)
        return stop(result, 'NOT_EVALUABLE', 'UNIQUE_SYNTHETIC_CANDIDATE_REFERENCES_REQUIRED');

    result.candidates = recipients.slice().sort((a, b) => a.candidateRef.localeCompare(b.candidateRef))
        .map((recipient) => scoreCandidate(recipient, donor));
    const unresolved = result.candidates.filter((candidate) => candidate.status === 'REQUIRES_REVIEW');
    if (unresolved.length) {
        result.status = 'REQUIRES_REVIEW';
        result.reason_codes = [...new Set(unresolved.flatMap(({ reason_codes: codes }) => codes))];
        result.ranking.reason_code = 'INCOMPLETE_FACTOR_INPUTS';
        return result;
    }

    const ranked = result.candidates.filter(({ status }) => status === 'SCORED')
        .sort((a, b) => b.score - a.score || a.candidate_ref.localeCompare(b.candidate_ref));
    const groups = [];
    for (const candidate of ranked) {
        const prior = groups.at(-1);
        if (prior && prior.score === candidate.score) prior.candidate_refs.push(candidate.candidate_ref);
        else groups.push({ score: candidate.score, candidate_refs: [candidate.candidate_ref] });
    }
    result.ranking = {
        status: 'RANKED',
        candidate_refs: ranked.map(({ candidate_ref: ref }) => ref),
        tie_groups: groups.filter(({ candidate_refs: group }) => group.length > 1).map(({ candidate_refs: group }) => group),
        tie_break: 'IMPLEMENTATION_ONLY_CANDIDATE_REF_ASC; PAPER_UNSPECIFIED',
        score_formula: 'pair_score + compatible_size_score + compatible_age_score + recipient_condition_score - recipient_serial_number',
    };
    result.status = 'RANKED_AWAITING_CROSSMATCH';

    if (crossmatches == null) {
        result.crossmatch.status = 'REQUIRES_SYNTHETIC_CROSSMATCH_FIXTURES';
        result.crossmatch.reason_code = 'CROSSMATCH_FIXTURES_REQUIRED';
        result.status = 'REQUIRES_REVIEW';
        return result;
    }
    if (typeof crossmatches !== 'object' || Array.isArray(crossmatches))
        return stop(result, 'REQUIRES_REVIEW', 'CROSSMATCH_FIXTURE_MAP_INVALID');

    result.crossmatch.status = 'PAPER_SEQUENCE_SYNTHETIC_ONLY';
    for (const candidate of ranked) {
        const crossmatch = crossmatches[candidate.candidate_ref];
        if (crossmatch?.synthetic !== true || !CROSSMATCH_STATES.has(crossmatch.state)) {
            result.crossmatch.status = 'REQUIRES_REVIEW';
            result.crossmatch.reason_code = 'VALID_SYNTHETIC_CROSSMATCH_STATE_REQUIRED';
            result.status = 'REQUIRES_REVIEW';
            return result;
        }
        if (crossmatch.state === 'POSITIVE') {
            result.crossmatch.paper_sequence_candidate_ref = candidate.candidate_ref;
            result.crossmatch.result_code = 'PAPER_SEQUENCE_POSITIVE_CROSSMATCH_STOP';
            result.status = 'PAPER_SEQUENCE_SELECTED_SYNTHETIC';
            return result;
        }
        result.crossmatch.disqualified_candidate_refs.push(candidate.candidate_ref);
    }
    result.crossmatch.status = 'NO_CANDIDATE_SURVIVED_SYNTHETIC_SEQUENCE';
    result.status = 'NO_CANDIDATE_SURVIVED_SYNTHETIC_SEQUENCE';
    return result;
}
