import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluateOrganMatchShadow, organMatchCatalogueDigest } from '../utils/organMatchShadow.js';
import { createOrganMatchSyntheticHarness } from '../utils/organMatchSyntheticHarness.js';

function deepFreeze(value) {
    if (value && typeof value === 'object' && !Object.isFrozen(value)) {
        Object.values(value).forEach(deepFreeze);
        Object.freeze(value);
    }
    return value;
}

function syntheticPolicy(version) {
    const policy = {
        synthetic: true,
        policyId: 'synthetic-kidney-policy',
        organType: 'kidneys',
        version,
        lifecycle: 'ACTIVE',
        approvalStatus: 'APPROVED',
        approval: {
            status: 'APPROVED', authorityRef: 'SYNTHETIC-AUTHORITY', approverRef: 'SYNTHETIC-REVIEWER',
            approvedAt: '2026-01-01T00:00:00.000Z',
        },
        effectiveFrom: '2026-01-01T00:00:00.000Z',
        effectiveTo: null,
        rules: [{
            ruleId: 'SYNTHETIC-TEST-RULE',
            sources: [{ sourceId: 'SYNTHETIC-SOURCE', locator: 'fixture/rule-1', verificationStatus: 'VERIFIED',
                documentVersion: 'fixture-v1', documentSha256: 'b'.repeat(64), retrievedAt: '2026-01-01T00:00:00.000Z' }],
        }],
        evaluate: (clinical) => clinical.fixturePass
            ? { outcome: 'CANDIDATE_FOR_REVIEW', ruleIds: ['SYNTHETIC-TEST-RULE'], explanationCode: 'SYNTHETIC_FIXTURE_PASS' }
            : { outcome: 'REQUIRES_CLINICAL_REVIEW', ruleIds: [], explanationCode: 'SYNTHETIC_FIXTURE_REVIEW' },
    };
    policy.evaluatorSha256 = createHash('sha256').update(Function.prototype.toString.call(policy.evaluate)).digest('hex');
    policy.catalogueSha256 = organMatchCatalogueDigest(policy);
    policy.approval.catalogueSha256 = policy.catalogueSha256;
    return deepFreeze(policy);
}

function event({ eventType = 'inventory.registered', sourceType = 'inventory', sourceId = 17, sourceVersion = 1,
    organType = 'kidneys', extraClinical = {} } = {}) {
    return {
        synthetic: true,
        eventType,
        sourceType,
        sourceId,
        sourceVersion,
        organType,
        input: {
            synthetic: true,
            organType,
            scenario: 'deceased_donor',
            inputVersion: `rev-${sourceVersion}`,
            clinical: { fixturePass: true, ...extraClinical },
        },
    };
}

const fixedNow = () => '2026-06-01T12:00:00.000Z';

test('registration and availability events run only synthetic evaluations and fail closed without approved policies', () => {
    const harness = createOrganMatchSyntheticHarness({ now: fixedNow });
    const cases = [
        event({ eventType: 'inventory.registered', sourceType: 'inventory', sourceId: 31, sourceVersion: 1 }),
        event({ eventType: 'recipient.registered', sourceType: 'recipient', sourceId: 32, sourceVersion: 1 }),
        event({ eventType: 'inventory.availability_changed', sourceType: 'inventory', sourceId: 33, sourceVersion: 2 }),
    ];
    for (const fixture of cases) {
        const queued = harness.enqueue(fixture);
        const completed = harness.run(queued.event_key);
        assert.equal(completed.status, 'blocked');
        assert.equal(completed.evaluation.outcome, 'RULESET_UNAVAILABLE');
        assert.equal(completed.evaluation.mode, 'SHADOW_ONLY');
        assert.equal(completed.policy_version, null);
    }
});

test('duplicate events are idempotent and event fixtures are snapshotted before evaluation', () => {
    let calls = 0;
    const policy = syntheticPolicy('test-v1');
    const harness = createOrganMatchSyntheticHarness({
        policies: { kidneys: policy }, approvalVerifier: () => true, now: fixedNow,
        evaluator: (args) => { calls += 1; return evaluateOrganMatchShadow(args); },
    });
    const fixture = event({ extraClinical: { patientName: 'Synthetic Fixture Name' } });
    const first = harness.enqueue(fixture);
    fixture.input.clinical.fixturePass = false;
    const duplicate = harness.enqueue(event({ extraClinical: { patientName: 'Synthetic Fixture Name' } }));
    assert.equal(first.inserted, true);
    assert.equal(duplicate.inserted, false);
    assert.equal(duplicate.duplicate, true);
    assert.equal(duplicate.event_key, first.event_key);

    const result = harness.run(first.event_key);
    assert.equal(result.status, 'completed');
    assert.equal(result.evaluation.outcome, 'CANDIDATE_FOR_REVIEW');
    assert.equal(calls, 1);
    assert.equal(JSON.stringify(result).includes('Synthetic Fixture Name'), false);
    assert.equal(JSON.stringify(result).includes('fixturePass'), false);
    result.evaluation.source_citations.length = 0;
    assert.notEqual(harness.run(first.event_key).evaluation.source_citations.length, 0);
});

test('simultaneous duplicate deliveries insert one in-memory event and evaluate once', async () => {
    let evaluations = 0;
    const harness = createOrganMatchSyntheticHarness({
        policies: { kidneys: syntheticPolicy('test-v1') }, approvalVerifier: () => true, now: fixedNow,
        evaluator: (args) => { evaluations += 1; return evaluateOrganMatchShadow(args); },
    });
    const fixture = event({ sourceId: 91 });
    const deliveries = await Promise.all(Array.from({ length: 16 }, () => new Promise((resolve) => {
        setImmediate(() => resolve(harness.enqueue(fixture)));
    })));
    assert.equal(deliveries.filter(({ inserted }) => inserted).length, 1);
    assert.equal(new Set(deliveries.map(({ event_key }) => event_key)).size, 1);
    assert.equal(harness.run(deliveries[0].event_key).status, 'completed');
    assert.equal(evaluations, 1);
});

test('different source revisions remain distinct and same-revision conflicting payloads are rejected', () => {
    const harness = createOrganMatchSyntheticHarness({ now: fixedNow });
    const revisionOne = event({ sourceId: 92, sourceVersion: 1 });
    const revisionTwo = event({ sourceId: 92, sourceVersion: 2 });
    const first = harness.enqueue(revisionOne);
    const newer = harness.enqueue(revisionTwo);
    assert.throws(() => harness.enqueue({
        ...revisionOne,
        input: { ...revisionOne.input, clinical: { fixturePass: false } },
    }), /Conflicting synthetic fixture/);
    assert.notEqual(first.event_key, newer.event_key);
    assert.equal(newer.source_version, 2);
    assert.equal(harness.run(first.event_key).status, 'blocked');
    assert.equal(harness.run(newer.event_key).status, 'blocked');
});

test('evaluation requests and pinned policy versions are stable across duplicate delivery and policy-map changes', () => {
    const registry = { kidneys: syntheticPolicy('test-v1') };
    const harness = createOrganMatchSyntheticHarness({ policies: registry, approvalVerifier: () => true, now: fixedNow });
    const queued = harness.enqueue(event({ sourceVersion: 4 }));
    registry.kidneys = syntheticPolicy('test-v2');
    const firstRun = harness.run(queued.event_key);
    const repeated = harness.enqueue(event({ sourceVersion: 4 }));
    assert.equal(firstRun.policy_version, 'test-v1');
    assert.equal(firstRun.evaluation.rule_set_version, 'test-v1');
    assert.equal(firstRun.evaluation_request.policyVersion, 'test-v1');
    assert.equal(repeated.evaluation_request_id, firstRun.evaluation_request_id);
    assert.equal(repeated.evaluation_request.eventKey, firstRun.event_key);
    assert.equal(repeated.audit.length, firstRun.audit.length);
});

test('policy registry changes during evaluation do not change the pinned version', () => {
    const registry = { kidneys: syntheticPolicy('test-v1') };
    const harness = createOrganMatchSyntheticHarness({
        policies: registry, approvalVerifier: () => true, now: fixedNow,
        evaluator: (args) => {
            registry.kidneys = syntheticPolicy('test-v2');
            return evaluateOrganMatchShadow(args);
        },
    });
    const queued = harness.enqueue(event({ sourceId: 93 }));
    const result = harness.run(queued.event_key);
    assert.equal(result.policy_version, 'test-v1');
    assert.equal(result.evaluation.rule_set_version, 'test-v1');
    assert.equal(result.evaluation_request.policyVersion, 'test-v1');
});

test('mutable policy objects are not pinned or executed', () => {
    const frozen = syntheticPolicy('test-v1');
    const mutable = { ...frozen, approval: { ...frozen.approval }, rules: structuredClone(frozen.rules) };
    const harness = createOrganMatchSyntheticHarness({
        policies: { kidneys: mutable }, approvalVerifier: () => true, now: fixedNow,
    });
    const queued = harness.enqueue(event());
    mutable.version = 'tampered-version';
    const result = harness.run(queued.event_key);
    assert.equal(result.policy_version, null);
    assert.equal(result.evaluation.outcome, 'RULESET_UNAVAILABLE');
});

test('transient synthetic evaluator failures retry with safe provenance, then complete', () => {
    let calls = 0;
    const harness = createOrganMatchSyntheticHarness({
        policies: { kidneys: syntheticPolicy('test-v1') }, approvalVerifier: () => true, now: fixedNow, maxAttempts: 3,
        evaluator: (args) => {
            calls += 1;
            if (calls === 1) throw new Error('error detail must not be recorded');
            return evaluateOrganMatchShadow(args);
        },
    });
    const queued = harness.enqueue(event({ extraClinical: { patientName: 'Synthetic Person' } }));
    const retry = harness.run(queued.event_key);
    assert.equal(retry.status, 'retry');
    assert.equal(retry.attempts, 1);
    assert.equal(retry.audit.at(-1).action, 'synthetic_evaluation_retry');
    const completed = harness.run(queued.event_key);
    assert.equal(completed.status, 'completed');
    assert.equal(completed.attempts, 2);
    assert.notEqual(retry.evaluation_request_id, completed.evaluation_request_id);
    assert.ok(completed.audit.every(({ event_key, event_type, source_type, source_id, source_version, policy_version }) =>
        event_key && event_type && source_type && Number.isSafeInteger(source_id) && Number.isSafeInteger(source_version) && policy_version === 'test-v1'));
    assert.equal(JSON.stringify(completed).includes('Synthetic Person'), false);
    assert.equal(JSON.stringify(completed).includes('error detail'), false);
});

test('event retries stop at the configured attempt limit', () => {
    const harness = createOrganMatchSyntheticHarness({
        policies: { kidneys: syntheticPolicy('test-v1') }, approvalVerifier: () => true, now: fixedNow, maxAttempts: 2,
        evaluator: () => { throw new Error('synthetic transient'); },
    });
    const queued = harness.enqueue(event());
    assert.equal(harness.run(queued.event_key).status, 'retry');
    const failed = harness.run(queued.event_key);
    assert.equal(failed.status, 'failed');
    assert.equal(failed.attempts, 2);
    assert.equal(harness.run(queued.event_key).attempts, 2);
});

test('a new harness after simulated restart has no knowledge of queued events or prior retries', () => {
    const options = {
        policies: { kidneys: syntheticPolicy('test-v1') }, approvalVerifier: () => true,
        now: fixedNow, maxAttempts: 2, evaluator: () => { throw new Error('synthetic transient'); },
    };
    const beforeRestart = createOrganMatchSyntheticHarness(options);
    const fixture = event({ sourceId: 94 });
    const queued = beforeRestart.enqueue(fixture);
    assert.equal(beforeRestart.run(queued.event_key).status, 'retry');

    const afterRestart = createOrganMatchSyntheticHarness(options);
    assert.throws(() => afterRestart.run(queued.event_key), /Unknown synthetic event/);
    const requeued = afterRestart.enqueue(fixture);
    assert.equal(requeued.inserted, true);
    assert.equal(requeued.status, 'queued');
    assert.equal(requeued.attempts, 0);
    assert.equal(afterRestart.run(requeued.event_key).attempts, 1);
});

test('real-record or mismatched source events are rejected before enqueue', () => {
    const harness = createOrganMatchSyntheticHarness({ now: fixedNow });
    assert.throws(() => harness.enqueue({ ...event(), synthetic: false }), /synthetic fixtures only/);
    assert.throws(() => harness.enqueue(event({ eventType: 'recipient.registered', sourceType: 'inventory' })), /identity and fixture provenance/);
    assert.throws(() => harness.enqueue({ ...event({ sourceVersion: 2 }), input: { ...event({ sourceVersion: 2 }).input, inputVersion: 'rev-1' } }), /identity and fixture provenance/);
});

test('tissues cannot be evaluated before subtype and intended-use taxonomy is approved', () => {
    const harness = createOrganMatchSyntheticHarness({
        policies: { tissues: { ...syntheticPolicy('tissue-fixture-v1'), organType: 'tissues' } },
        approvalVerifier: () => true,
        now: fixedNow,
    });
    assert.throws(() => harness.enqueue(event({ organType: 'tissues' })), /non-evaluable until an authoritative subtype/);
});

test('harness imports no production side-effect services and has no production caller', () => {
    const repository = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
    const harnessPath = resolve(repository, 'server/utils/organMatchSyntheticHarness.js');
    const imports = [...readFileSync(harnessPath, 'utf8').matchAll(/from\s+['"]([^'"]+)['"]/g)].map((match) => match[1]).sort();
    assert.deepEqual(imports, [
        './organMatchFoundation.js', './organMatchPolicies.js', './organMatchShadow.js', './validate.js', 'node:crypto',
    ].sort());

    const callers = [];
    const scan = (directory) => {
        for (const entry of readdirSync(directory, { withFileTypes: true })) {
            const file = join(directory, entry.name);
            if (entry.isDirectory()) {
                if (entry.name !== 'tests') scan(file);
            } else if (/\.(?:js|jsx|mjs)$/.test(entry.name) && resolve(file) !== harnessPath) {
                if (/createOrganMatchSyntheticHarness|organMatchSyntheticHarness\.js/.test(readFileSync(file, 'utf8'))) callers.push(file);
            }
        }
    };
    ['server', 'src'].forEach((root) => scan(join(repository, root)));
    assert.deepEqual(callers, []);
});
