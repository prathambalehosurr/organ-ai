import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { organMatchCatalogueDigest } from '../utils/organMatchShadow.js';
import { evaluateSyntheticOrganCandidates } from '../utils/organMatchSyntheticAlgorithm.js';
import { evaluateSyntheticCrossmatch } from '../utils/organMatchSyntheticStages.js';

function freezeDeep(value) {
    if (value && typeof value === 'object' && !Object.isFrozen(value)) {
        Object.values(value).forEach(freezeDeep);
        Object.freeze(value);
    }
    return value;
}

// Hypothetical software fixture only: fixtureDecision is a test oracle, not a clinical criterion.
function hypotheticalPolicy(version = 'fixture-v1') {
    const policy = {
        synthetic: true,
        policyId: 'hypothetical-fixture-only',
        organType: 'kidneys',
        version,
        lifecycle: 'ACTIVE',
        approvalStatus: 'APPROVED',
        approval: { status: 'APPROVED', authorityRef: 'SYNTHETIC-AUTHORITY', approverRef: 'SYNTHETIC-REVIEWER',
            approvedAt: '2026-01-01T00:00:00.000Z' },
        effectiveFrom: '2026-01-01T00:00:00.000Z',
        effectiveTo: null,
        rules: [{ ruleId: 'HYPOTHETICAL-FIXTURE-RULE', sources: [{ sourceId: 'SYNTHETIC-FIXTURE',
            locator: 'fixture/rule-1', verificationStatus: 'VERIFIED', documentVersion: 'fixture-v1',
            documentSha256: 'c'.repeat(64), retrievedAt: '2026-01-01T00:00:00.000Z' }] }],
        evaluate: ({ recipient }) => {
            if (recipient.fixtureDecision === 'eligible')
                return { outcome: 'CANDIDATE_FOR_REVIEW', ruleIds: ['HYPOTHETICAL-FIXTURE-RULE'], explanationCode: 'HYPOTHETICAL_FIXTURE_ELIGIBLE' };
            if (recipient.fixtureDecision === 'ineligible')
                return { outcome: 'NOT_ELIGIBLE_UNDER_APPROVED_RULE', ruleIds: ['HYPOTHETICAL-FIXTURE-RULE'], explanationCode: 'HYPOTHETICAL_FIXTURE_EXCLUSION' };
            if (recipient.fixtureDecision === 'contradictory')
                return { outcome: 'REQUIRES_CLINICAL_REVIEW', ruleIds: [], explanationCode: 'CONTRADICTORY_FIXTURE_DATA', unresolvedConditions: ['CONTRADICTORY_FIXTURE_DATA'] };
            return { outcome: 'INSUFFICIENT_DATA', ruleIds: [], explanationCode: 'FIXTURE_INFORMATION_MISSING', unresolvedConditions: ['SYNTHETIC_FIXTURE_DECISION_REQUIRED'] };
        },
    };
    policy.evaluatorSha256 = createHash('sha256').update(Function.prototype.toString.call(policy.evaluate)).digest('hex');
    policy.catalogueSha256 = organMatchCatalogueDigest(policy);
    policy.approval.catalogueSha256 = policy.catalogueSha256;
    return freezeDeep(policy);
}

function request(overrides = {}) {
    return {
        synthetic: true,
        organType: 'kidneys',
        scenario: 'deceased_donor',
        inputVersion: 'rev-1',
        inventoryAvailability: 'available',
        clinical: { fixtureOrganData: 'opaque synthetic value' },
        ...overrides,
    };
}

function candidate(candidateRef, overrides = {}) {
    return {
        synthetic: true,
        candidateRef,
        recipientOrganType: 'kidneys',
        recipientAvailability: 'available',
        scenario: 'deceased_donor',
        inputVersion: 'rev-2',
        clinical: { fixtureDecision: 'eligible' },
        ...overrides,
    };
}

function evaluate(args = {}) {
    const candidates = args.candidates || [candidate('recipient-a')];
    const requestInput = { ...request(), ...args.request };
    requestInput.expectedCandidateRevisions ??= Object.fromEntries(candidates.map(({ candidateRef, inputVersion }) => [candidateRef, inputVersion]));
    const options = {
        request: request(),
        candidates,
        policies: { kidneys: hypotheticalPolicy() },
        approvalVerifier: () => true,
        now: () => '2026-06-01T12:00:00.000Z',
        evaluationId: '11111111-1111-4111-8111-111111111111',
        ...args,
    };
    return evaluateSyntheticOrganCandidates({
        ...options,
        request: requestInput,
        candidates,
    });
}

function hypotheticalRankingPolicy() {
    return freezeDeep({
        synthetic: true,
        policyId: 'hypothetical-ranking-fixture',
        version: 'fixture-v1',
        lifecycle: 'ACTIVE',
        approvalStatus: 'APPROVED',
        direction: 'DESC',
        sources: [{ sourceId: 'SYNTHETIC_FIXTURE', locator: 'fixture/ranking',
            verificationStatus: 'VERIFIED', documentVersion: 'fixture-v1',
            documentSha256: 'd'.repeat(64), retrievedAt: '2026-01-01T00:00:00.000Z' }],
        rank: ({ facts }) => facts.priority,
    });
}

test('a synthetic hypothetical rule produces explainable review eligibility, never a final match', () => {
    const result = evaluate();
    assert.equal(result.outcome, 'ELIGIBLE_FOR_REVIEW');
    assert.equal(result.candidates[0].outcome, 'ELIGIBLE_FOR_REVIEW');
    assert.equal(result.candidates[0].policy_version, 'fixture-v1');
    assert.deepEqual(result.candidates[0].rule_ids_evaluated, ['HYPOTHETICAL-FIXTURE-RULE']);
    assert.equal(result.candidates[0].reasons[0].code, 'HYPOTHETICAL_FIXTURE_ELIGIBLE');
    assert.equal(result.candidates[0].audit.policy_version, 'fixture-v1');
    assert.deepEqual(result.candidates[0].audit.rule_ids_evaluated, ['HYPOTHETICAL-FIXTURE-RULE']);
    assert.equal(result.audit.mode, 'SYNTHETIC_ONLY');
    assert.equal(result.ranking.status, 'UNRANKED');
    assert.equal('allocated' in result, false);
    assert.equal(JSON.stringify(result).includes('opaque synthetic value'), false);
});

test('policy-level incompatible fixtures and structural organ mismatches are separate explained exclusions', () => {
    const policyExcluded = evaluate({ candidates: [candidate('recipient-a', { clinical: { fixtureDecision: 'ineligible' } })] });
    assert.equal(policyExcluded.candidates[0].outcome, 'INELIGIBLE');
    assert.equal(policyExcluded.candidates[0].hard_exclusions.length, 0);
    assert.deepEqual(policyExcluded.candidates[0].reasons[0].rule_ids, ['HYPOTHETICAL-FIXTURE-RULE']);

    const categoryMismatch = evaluate({ candidates: [candidate('recipient-a', { recipientOrganType: 'liver' })] });
    assert.equal(categoryMismatch.candidates[0].outcome, 'INELIGIBLE');
    assert.deepEqual(categoryMismatch.candidates[0].hard_exclusions, [{ code: 'ORGAN_CATEGORY_MISMATCH' }]);
    assert.equal(categoryMismatch.candidates[0].rule_ids_evaluated.length, 0);
});

test('missing and contradictory pair data require review with stable missing/reason codes', () => {
    const missingOrgan = evaluate({ request: request({ clinical: null }) });
    assert.equal(missingOrgan.candidates[0].outcome, 'REQUIRES_REVIEW');
    assert.ok(missingOrgan.candidates[0].missing_information.includes('ORGAN_CLINICAL_DATA'));
    assert.ok(missingOrgan.candidates[0].reasons.length > 0);

    const missingRecipient = evaluate({ candidates: [candidate('recipient-a', { clinical: null })] });
    assert.equal(missingRecipient.candidates[0].outcome, 'REQUIRES_REVIEW');
    assert.ok(missingRecipient.candidates[0].missing_information.includes('RECIPIENT_CLINICAL_DATA'));

    const contradiction = evaluate({ candidates: [candidate('recipient-a', { clinical: { fixtureDecision: 'contradictory' } })] });
    assert.equal(contradiction.candidates[0].outcome, 'REQUIRES_REVIEW');
    assert.deepEqual(contradiction.candidates[0].missing_information, ['CONTRADICTORY_FIXTURE_DATA']);
});

test('unsupported categories and tissue umbrella return NOT_EVALUABLE without executing a policy', () => {
    let calls = 0;
    const policy = freezeDeep({ ...hypotheticalPolicy(), evaluate: () => { calls += 1; return {}; } });
    const unsupported = evaluate({ request: request({ organType: 'unknown' }), policies: { kidneys: policy } });
    assert.equal(unsupported.outcome, 'NOT_EVALUABLE');
    assert.equal(unsupported.reasons[0].code, 'UNSUPPORTED_ORGAN_CATEGORY');

    const tissue = evaluate({ request: request({ organType: 'tissues' }), policies: { tissues: policy } });
    assert.equal(tissue.outcome, 'NOT_EVALUABLE');
    assert.equal(tissue.reasons[0].code, 'TISSUE_SUBTYPE_AND_USE_TAXONOMY_REQUIRED');
    assert.equal(calls, 0);
});

test('multiple eligible candidates are deterministic, explicitly tied/unranked, and not allocated', () => {
    const candidates = [candidate('recipient-z'), candidate('recipient-a')];
    const first = evaluate({ candidates });
    const second = evaluate({ candidates: [...candidates].reverse() });
    assert.deepEqual(first, second);
    assert.deepEqual(first.ranking, {
        status: 'UNRANKED',
        eligible_candidate_refs: ['recipient-a', 'recipient-z'],
        reason_code: 'APPROVED_ALLOCATION_RANKING_POLICY_REQUIRED',
    });
    assert.ok(first.candidates.every(({ outcome }) => outcome === 'ELIGIBLE_FOR_REVIEW'));
    assert.ok(first.candidates.every((candidateResult) => candidateResult.reasons.length > 0));
    assert.equal(JSON.stringify(first).includes('score'), false);
});

test('recipient availability changes are reevaluated from the new revision as a nonclinical hard gate', () => {
    const available = evaluate();
    const unavailable = evaluate({
        request: request({ inputVersion: 'rev-2' }),
        candidates: [candidate('recipient-a', { inputVersion: 'rev-3', recipientAvailability: 'unavailable' })],
    });
    assert.equal(available.candidates[0].outcome, 'ELIGIBLE_FOR_REVIEW');
    assert.equal(unavailable.candidates[0].outcome, 'INELIGIBLE');
    assert.deepEqual(unavailable.candidates[0].hard_exclusions, [{ code: 'RECIPIENT_UNAVAILABLE' }]);
    assert.equal(unavailable.audit.request_revision, 'rev-2');
    assert.equal(unavailable.candidates[0].audit.recipient_revision, 'rev-3');
});

test('policy versions remain explicit and change only when a new immutable policy is supplied', () => {
    const first = evaluate({ policies: { kidneys: hypotheticalPolicy('fixture-v1') } });
    const second = evaluate({ policies: { kidneys: hypotheticalPolicy('fixture-v2') } });
    assert.equal(first.policy_version, 'fixture-v1');
    assert.equal(second.policy_version, 'fixture-v2');
    assert.notEqual(first.audit.policy_catalogue_sha256, second.audit.policy_catalogue_sha256);
});

test('snapshot revision manifest rejects stale candidate revisions before policy evaluation', () => {
    const result = evaluate({
        request: request({ expectedCandidateRevisions: { 'recipient-a': 'rev-1' } }),
    });
    assert.equal(result.outcome, 'REQUIRES_REVIEW');
    assert.equal(result.reasons[0].code, 'CANDIDATE_SNAPSHOT_REVISION_MISMATCH');
    assert.equal(result.candidates.length, 0);
});

test('ranking is fail-closed, filters to review-eligible candidates and resolves ties deterministically', () => {
    const candidates = [
        candidate('recipient-z', { syntheticRankingFacts: { synthetic: true, priority: 5 } }),
        candidate('recipient-a', { syntheticRankingFacts: { synthetic: true, priority: 5 } }),
        candidate('recipient-b', { clinical: { fixtureDecision: 'ineligible' }, syntheticRankingFacts: { synthetic: true, priority: 99 } }),
    ];
    let verificationCalls = 0;
    let rankCalls = 0;
    const unapprovedPolicy = freezeDeep({ ...hypotheticalRankingPolicy(), rank: () => { rankCalls += 1; return 1; } });
    const denied = evaluate({ candidates, rankingPolicy: unapprovedPolicy,
        rankingApprovalVerifier: () => { verificationCalls += 1; return false; } });
    assert.equal(denied.ranking.status, 'UNRANKED');
    assert.equal(verificationCalls, 1);
    assert.equal(rankCalls, 0);
    assert.deepEqual(denied.ranking.candidate_refs, ['recipient-a', 'recipient-z']);

    const ranked = evaluate({ candidates, rankingPolicy: hypotheticalRankingPolicy(), rankingApprovalVerifier: () => true });
    const rankedReversed = evaluate({ candidates: [...candidates].reverse(), rankingPolicy: hypotheticalRankingPolicy(),
        rankingApprovalVerifier: () => true });
    assert.equal(ranked.ranking.status, 'SYNTHETIC_TEST_ONLY');
    assert.deepEqual(ranked, rankedReversed);
    assert.deepEqual(ranked.ranking.candidate_refs, ['recipient-a', 'recipient-z']);
    assert.deepEqual(ranked.ranking.tie_groups, [['recipient-a', 'recipient-z']]);
    assert.equal(ranked.ranking.reason_code, 'NO_ALLOCATION_DECISION');
    assert.equal('allocated' in ranked, false);
});

test('synthetic cross-match states stay separate and never authorize progression', () => {
    for (const state of ['PENDING', 'POSITIVE', 'NEGATIVE', 'INVALID', 'UNRESOLVED']) {
        const result = evaluateSyntheticCrossmatch({ synthetic: true, state });
        assert.equal(result.state, state);
        assert.equal(result.may_advance, false);
        assert.equal(result.status, 'REQUIRES_AUTHORIZED_CLINICAL_REVIEW');
    }
    const real = evaluateSyntheticCrossmatch({ synthetic: false, state: 'NEGATIVE' });
    assert.equal(real.state, 'UNRESOLVED');
    assert.equal(real.may_advance, false);
});

test('invalid values and absent policy fail closed with reason codes', () => {
    const badAvailability = evaluate({ request: request({ inventoryAvailability: 'maybe' }) });
    assert.equal(badAvailability.outcome, 'REQUIRES_REVIEW');
    assert.ok(badAvailability.reasons[0].code);
    assert.ok(badAvailability.missing_information.length > 0);

    const badRevision = evaluate({ request: request({ inputVersion: 'person-name' }) });
    assert.equal(badRevision.outcome, 'REQUIRES_REVIEW');
    assert.equal(badRevision.audit.request_revision, null);

    const duplicateRef = evaluate({ candidates: [candidate('same'), candidate('same')] });
    assert.equal(duplicateRef.outcome, 'NOT_EVALUABLE');
    assert.equal(duplicateRef.reasons[0].code, 'UNIQUE_SYNTHETIC_CANDIDATE_REFERENCES_REQUIRED');

    const noPolicy = evaluate({ policies: {} });
    assert.equal(noPolicy.candidates[0].outcome, 'NOT_EVALUABLE');
    assert.equal(noPolicy.candidates[0].reasons[0].code, 'APPROVED_ACTIVE_RULESET_UNAVAILABLE');
});

test('every candidate exclusion or unresolved result has an explanation code or missing-information code', () => {
    const result = evaluate({ candidates: [
        candidate('recipient-a', { recipientOrganType: 'liver' }),
        candidate('recipient-b', { recipientAvailability: 'unknown' }),
        candidate('recipient-c', { clinical: { fixtureDecision: 'contradictory' } }),
        candidate('recipient-d', { clinical: { fixtureDecision: 'ineligible' } }),
    ] });
    for (const row of result.candidates) {
        assert.ok(row.reasons.length > 0 || row.missing_information.length > 0, row.candidate_ref);
        if (row.outcome === 'INELIGIBLE') assert.ok(row.hard_exclusions.length > 0 || row.rule_ids_evaluated.length > 0);
    }
});

test('synthetic candidate algorithm has no application caller', () => {
    const repository = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
    const implementation = resolve(repository, 'server/utils/organMatchSyntheticAlgorithm.js');
    const callers = [];
    const scan = (directory) => {
        for (const entry of readdirSync(directory, { withFileTypes: true })) {
            const file = join(directory, entry.name);
            if (entry.isDirectory()) {
                if (entry.name !== 'tests') scan(file);
            } else if (/\.(?:js|jsx|mjs)$/.test(entry.name) && resolve(file) !== implementation &&
                /evaluateSyntheticOrganCandidates|organMatchSyntheticAlgorithm\.js/.test(readFileSync(file, 'utf8'))) callers.push(file);
        }
    };
    ['server', 'src'].forEach((root) => scan(join(repository, root)));
    assert.deepEqual(callers.map((file) => resolve(file)), []);
});

test('synthetic ranking and cross-match stages are reachable only through the synthetic evaluator', () => {
    const repository = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
    const stages = resolve(repository, 'server/utils/organMatchSyntheticStages.js');
    const evaluator = resolve(repository, 'server/utils/organMatchSyntheticAlgorithm.js');
    const callers = [];
    const scan = (directory) => {
        for (const entry of readdirSync(directory, { withFileTypes: true })) {
            const file = join(directory, entry.name);
            if (entry.isDirectory()) {
                if (entry.name !== 'tests') scan(file);
            } else if (/\.(?:js|jsx|mjs)$/.test(entry.name) && resolve(file) !== stages &&
                /organMatchSyntheticStages\.js|rankSyntheticCandidates|evaluateSyntheticCrossmatch/.test(readFileSync(file, 'utf8')))
                callers.push(resolve(file));
        }
    };
    ['server', 'src'].forEach((root) => scan(join(repository, root)));
    assert.deepEqual(callers.sort(), [evaluator].sort());
});

test('dedicated organ-matching demo entry points are absent from application wiring', () => {
    const repository = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
    const files = ['server/app.js', 'src/App.jsx', 'src/pages/transplant/TransplantDashboard.jsx'];
    for (const file of files) {
        const source = readFileSync(resolve(repository, file), 'utf8');
        assert.doesNotMatch(source, /organ-matching-demo|demo\/organ-matching|Synthetic organ-matching demo|Open synthetic demo/);
    }
});
