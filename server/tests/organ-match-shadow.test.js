import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ORGAN_TYPES } from '../utils/validate.js';
import { evaluateOrganMatchShadow, organMatchCatalogueDigest } from '../utils/organMatchShadow.js';
import { organMatchPolicyModules } from '../utils/organMatchPolicies.js';

function freezeDeep(value) {
    if (value && typeof value === 'object' && !Object.isFrozen(value)) {
        Object.values(value).forEach(freezeDeep);
        Object.freeze(value);
    }
    return value;
}

const fixturePolicy = (overrides = {}) => {
    const policy = {
    policyId: 'synthetic-kidney-fixture',
    organType: 'kidneys',
    version: 'fixture-v1',
    lifecycle: 'ACTIVE',
    approvalStatus: 'APPROVED',
    approval: { status: 'APPROVED', authorityRef: 'SYNTHETIC-AUTHORITY', approverRef: 'SYNTHETIC-REVIEWER',
        approvedAt: '2026-01-01T00:00:00.000Z' },
    effectiveFrom: '2026-01-01T00:00:00.000Z',
    effectiveTo: null,
    rules: [{
        ruleId: 'SYNTHETIC-ONLY-01',
        sources: [{ sourceId: 'SYNTHETIC-FIXTURE', locator: 'fixture/rule-1', verificationStatus: 'VERIFIED',
            documentVersion: 'fixture-v1', documentSha256: 'a'.repeat(64), retrievedAt: '2026-01-01T00:00:00.000Z' }],
    }],
    evaluate: (clinical) => clinical.fixtureEligible
        ? { outcome: 'CANDIDATE_FOR_REVIEW', ruleIds: ['SYNTHETIC-ONLY-01'], explanationCode: 'FIXTURE_ONLY' }
        : { outcome: 'INSUFFICIENT_DATA', ruleIds: [], explanationCode: 'FIXTURE_MISSING' },
    ...overrides,
    };
    policy.evaluatorSha256 = createHash('sha256').update(Function.prototype.toString.call(policy.evaluate)).digest('hex');
    policy.catalogueSha256 = organMatchCatalogueDigest(policy);
    policy.approval.catalogueSha256 = policy.catalogueSha256;
    return freezeDeep(policy);
};

const fixtureInput = (overrides = {}) => ({
    synthetic: true,
    organType: 'kidneys',
    scenario: 'deceased_donor',
    inputVersion: 'rev-1',
    clinical: { fixtureEligible: true, syntheticValue: 'not persisted' },
    ...overrides,
});

const evaluateWithFixture = (policy = fixturePolicy(), input = fixtureInput(), options = {}) => evaluateOrganMatchShadow({
    input,
    policies: { kidneys: policy },
    approvalVerifier: () => true,
    now: () => '2026-06-01T12:00:00.000Z',
    evaluationId: '11111111-1111-4111-8111-111111111111',
    ...options,
});

test('every supported application organ has an independent inactive policy boundary', () => {
    assert.deepEqual(Object.keys(organMatchPolicyModules).sort(), [...ORGAN_TYPES].sort());
    const policyIds = Object.values(organMatchPolicyModules).map(({ policyId }) => policyId);
    assert.equal(new Set(policyIds).size, ORGAN_TYPES.length);
    for (const organType of ORGAN_TYPES) {
        const result = evaluateOrganMatchShadow({
            input: { ...fixtureInput(), organType },
            now: () => '2026-06-01T12:00:00.000Z',
            evaluationId: `synthetic-${organType}`,
        });
        assert.equal(organMatchPolicyModules[organType].lifecycle, 'RESEARCH_REQUIRED');
        assert.equal(result.outcome, 'RULESET_UNAVAILABLE');
        assert.equal(result.rule_set_version, null);
    }
});

test('real-record input is rejected before policy evaluation and sensitive inputs are not returned', () => {
    let called = false;
    const policy = fixturePolicy({ evaluate: () => { called = true; return {}; } });
    const result = evaluateWithFixture(policy, fixtureInput({ synthetic: false, clinical: { patientName: 'Synthetic Patient' } }));
    assert.equal(called, false);
    assert.equal(result.explanation_code, 'REAL_RECORD_ACCESS_DISABLED');
    assert.equal(JSON.stringify(result).includes('Synthetic Patient'), false);
    assert.equal(JSON.stringify(result).includes('fixtureEligible'), false);
});

test('missing inputs, unapproved policies and absent approval fail closed', () => {
    assert.equal(evaluateWithFixture(fixturePolicy(), fixtureInput({ inputVersion: '' })).outcome, 'INSUFFICIENT_DATA');
    assert.equal(evaluateWithFixture(fixturePolicy({ approvalStatus: 'PENDING' })).outcome, 'RULESET_UNAVAILABLE');
    assert.equal(evaluateWithFixture(fixturePolicy(), fixtureInput(), { approvalVerifier: () => false }).outcome, 'RULESET_UNAVAILABLE');
    assert.equal(evaluateWithFixture(fixturePolicy(), fixtureInput(), { approvalVerifier: () => { throw new Error('denied'); } }).outcome, 'RULESET_UNAVAILABLE');
    assert.equal(evaluateWithFixture(fixturePolicy({ effectiveTo: '2026-06-01T12:00:00.000Z' })).outcome, 'RULESET_UNAVAILABLE');
    assert.equal(evaluateWithFixture(fixturePolicy({ lifecycle: 'SUSPENDED' })).outcome, 'RULESET_UNAVAILABLE');
    assert.equal(evaluateWithFixture(fixturePolicy({ lifecycle: 'SUPERSEDED' })).outcome, 'RULESET_UNAVAILABLE');
    const sensitiveProvenance = evaluateWithFixture(fixturePolicy(), fixtureInput({ inputVersion: 'Synthetic Person' }));
    assert.equal(sensitiveProvenance.outcome, 'INSUFFICIENT_DATA');
    assert.equal(sensitiveProvenance.input_provenance, null);
    const defaultVerifier = evaluateOrganMatchShadow({
        input: fixtureInput(), policies: { kidneys: fixturePolicy() }, now: () => '2026-06-01T12:00:00.000Z',
    });
    assert.equal(defaultVerifier.outcome, 'RULESET_UNAVAILABLE');
    assert.equal(evaluateWithFixture(fixturePolicy({ approval: { status: 'APPROVED', authorityRef: 'SYNTHETIC-AUTHORITY',
        approverRef: 'SYNTHETIC-REVIEWER', approvedAt: '2026-07-01T00:00:00.000Z' } })).outcome, 'RULESET_UNAVAILABLE');
});

test('unapproved policies cannot execute and frozen catalogue changes require a newly approved digest', () => {
    let called = false;
    const pending = evaluateWithFixture(fixturePolicy({ approvalStatus: 'PENDING', evaluate: () => { called = true; return {}; } }));
    assert.equal(pending.outcome, 'RULESET_UNAVAILABLE');
    assert.equal(called, false);

    const policy = fixturePolicy();
    assert.throws(() => { policy.rules[0].ruleId = 'ALTERED'; }, TypeError);
    const altered = freezeDeep({ ...policy, rules: [{ ...policy.rules[0], ruleId: 'ALTERED' }] });
    assert.equal(evaluateWithFixture(altered).outcome, 'RULESET_UNAVAILABLE');
    const alteredEvaluator = freezeDeep({ ...policy, evaluate: () => ({ outcome: 'MATCHED', ruleIds: [] }) });
    assert.equal(evaluateWithFixture(alteredEvaluator).outcome, 'RULESET_UNAVAILABLE');
    assert.notEqual(fixturePolicy({ version: 'fixture-v2' }).catalogueSha256, policy.catalogueSha256);
    const unhashedSource = fixturePolicy({ rules: [{
        ruleId: 'SYNTHETIC-ONLY-01', sources: [{ sourceId: 'SYNTHETIC-FIXTURE', locator: 'fixture/rule-1', verificationStatus: 'VERIFIED' }],
    }] });
    assert.equal(evaluateWithFixture(unhashedSource).outcome, 'RULESET_UNAVAILABLE');
});

test('approved synthetic policy results are deterministic, traceable, and shadow-only', () => {
    const one = evaluateWithFixture();
    const two = evaluateWithFixture();
    assert.deepEqual(one, two);
    assert.equal(one.outcome, 'CANDIDATE_FOR_REVIEW');
    assert.equal(one.mode, 'SHADOW_ONLY');
    assert.equal(one.rule_set_id, 'synthetic-kidney-fixture');
    assert.deepEqual(one.rule_ids_evaluated, ['SYNTHETIC-ONLY-01']);
    assert.deepEqual(one.source_citations, [{ source_id: 'SYNTHETIC-FIXTURE', locator: 'fixture/rule-1',
        document_version: 'fixture-v1', document_sha256: 'a'.repeat(64) }]);
    assert.equal('MATCHED' in one, false);
    assert.equal(JSON.stringify(one).includes('not persisted'), false);
});

test('logistics data never reaches the clinical callback or changes the clinical outcome', () => {
    let received;
    const policy = fixturePolicy({ evaluate: (clinical) => {
        received = clinical;
        return { outcome: 'CANDIDATE_FOR_REVIEW', ruleIds: ['SYNTHETIC-ONLY-01'] };
    } });
    const baseline = evaluateWithFixture(policy);
    const withLogistics = evaluateWithFixture(policy, fixtureInput({ logistics: { distanceMeters: 1, durationSeconds: 1, score: 999 } }));
    assert.deepEqual(received, fixtureInput().clinical);
    assert.equal(withLogistics.outcome, baseline.outcome);
    assert.equal(JSON.stringify(withLogistics).includes('distanceMeters'), false);
});

test('invalid policy results and evaluation exceptions require clinical review', () => {
    const invalid = evaluateWithFixture(fixturePolicy({ evaluate: () => ({ outcome: 'MATCHED', ruleIds: ['SYNTHETIC-ONLY-01'] }) }));
    assert.equal(invalid.outcome, 'REQUIRES_CLINICAL_REVIEW');
    const unknownRule = evaluateWithFixture(fixturePolicy({ evaluate: () => ({ outcome: 'CANDIDATE_FOR_REVIEW', ruleIds: ['UNKNOWN'] }) }));
    assert.equal(unknownRule.outcome, 'REQUIRES_CLINICAL_REVIEW');
    const missingTrace = evaluateWithFixture(fixturePolicy({ rules: [{ ruleId: 'NO-SOURCE', sources: [] }] }));
    assert.equal(missingTrace.outcome, 'RULESET_UNAVAILABLE');
    const unsafeCitation = evaluateWithFixture(fixturePolicy({ rules: [{
        ruleId: 'NO-SOURCE', sources: [{ sourceId: 'SYNTHETIC-FIXTURE', locator: 'Synthetic Patient', verificationStatus: 'VERIFIED',
            documentVersion: 'fixture-v1', documentSha256: 'a'.repeat(64), retrievedAt: '2026-01-01T00:00:00.000Z' }],
    }] }));
    assert.equal(unsafeCitation.outcome, 'RULESET_UNAVAILABLE');
    const throws = evaluateWithFixture(fixturePolicy({ evaluate: () => { throw new Error('synthetic failure'); } }));
    assert.equal(throws.outcome, 'REQUIRES_CLINICAL_REVIEW');
    const leaksExplanation = evaluateWithFixture(fixturePolicy({ evaluate: () => ({
        outcome: 'CANDIDATE_FOR_REVIEW', ruleIds: ['SYNTHETIC-ONLY-01'], explanationCode: 'Synthetic Patient',
    }) }));
    assert.equal(leaksExplanation.outcome, 'REQUIRES_CLINICAL_REVIEW');
    assert.equal(JSON.stringify(leaksExplanation).includes('Synthetic Patient'), false);
    const contradictory = evaluateWithFixture(fixturePolicy({ evaluate: () => ({
        outcome: 'REQUIRES_CLINICAL_REVIEW', ruleIds: [], explanationCode: 'CONFLICTING_FIXTURE_DATA',
        unresolvedConditions: ['CONFLICTING_FIXTURE_DATA'],
    }) }));
    assert.equal(contradictory.outcome, 'REQUIRES_CLINICAL_REVIEW');
});

test('no production source imports or calls the shadow evaluator', () => {
    const repository = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
    const runtimeRoots = ['server', 'src'];
    const implementationFiles = new Set([
        resolve(repository, 'server/utils/organMatchShadow.js'),
        resolve(repository, 'server/utils/organMatchPolicies.js'),
        resolve(repository, 'server/utils/organMatchSyntheticHarness.js'),
        resolve(repository, 'server/utils/organMatchSyntheticAlgorithm.js'),
    ]);
    const callers = [];
    const inspect = (directory) => {
        for (const entry of readdirSync(directory, { withFileTypes: true })) {
            const file = join(directory, entry.name);
            if (entry.isDirectory()) {
                if (entry.name !== 'tests') inspect(file);
            } else if (/\.(?:js|jsx|mjs)$/.test(entry.name) && !implementationFiles.has(resolve(file))) {
                const contents = readFileSync(file, 'utf8');
                if (/evaluateOrganMatchShadow|organMatchShadow\.js|organMatchPolicies\.js/.test(contents)) callers.push(file);
            }
        }
    };
    runtimeRoots.forEach((root) => inspect(join(repository, root)));
    assert.deepEqual(callers, []);
});
