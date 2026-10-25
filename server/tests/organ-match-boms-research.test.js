import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { organMatchPolicyModules } from '../utils/organMatchPolicies.js';
import { evaluateSyntheticOrganCandidates } from '../utils/organMatchSyntheticAlgorithm.js';
import { BOMS_PAPER_REPRODUCTION, reproduceBomsPaperAlgorithm } from '../utils/organMatchBomsResearch.js';

const donor = (overrides = {}) => ({
    synthetic: true, registered: true, assigned: false, organType: 'kidneys', type: 'LIVING', ...overrides,
});

const recipient = (candidateRef, overrides = {}) => ({
    synthetic: true,
    candidateRef,
    organType: 'kidneys',
    bloodCompatible: true,
    hasConfirmedDonor: false,
    sizeCompatible: false,
    ageCompatible: false,
    conditionScore: 8,
    serialNumber: 3,
    ...overrides,
});

const crossmatches = (...rows) => Object.fromEntries(rows.map(([candidateRef, state]) =>
    [candidateRef, { synthetic: true, state }]));

const run = (overrides = {}) => reproduceBomsPaperAlgorithm({
    synthetic: true,
    donor: donor(),
    recipients: [recipient('recipient-a')],
    crossmatches: crossmatches(['recipient-a', 'POSITIVE']),
    ...overrides,
});

test('reproduction identity and source point to the published Algorithm 1', () => {
    assert.equal(BOMS_PAPER_REPRODUCTION.identity, 'BOMS_PAPER_REPRODUCTION');
    assert.equal(BOMS_PAPER_REPRODUCTION.version, 'Scientific-Reports-2024-14-16069-Algorithm-1-v1');
    assert.deepEqual(BOMS_PAPER_REPRODUCTION.source.locations, [
        'p. 5, Organ donation process', 'p. 6, Algorithm 1', 'p. 6, Biological model',
    ]);
});

test('formula is pair + compatible size + compatible age + condition - serial number', () => {
    const result = run({ recipients: [recipient('recipient-a', {
        hasConfirmedDonor: true, pairScore: 4,
        sizeCompatible: true, sizeScore: 2,
        ageCompatible: true, ageScore: 1,
        conditionScore: 12, serialNumber: 3,
    })] });
    assert.equal(result.candidates[0].score, 16); // 4 + 2 + 1 + 12 - 3
    assert.deepEqual(result.candidates[0].score_breakdown, [
        { factor: 'donor_recipient_pair_score', amount: 4, operation: 'ADD' },
        { factor: 'compatible_size_score', amount: 2, operation: 'ADD' },
        { factor: 'compatible_age_score', amount: 1, operation: 'ADD' },
        { factor: 'recipient_condition_score', amount: 12, operation: 'ADD' },
        { factor: 'recipient_serial_number', amount: 3, operation: 'SUBTRACT' },
    ]);
    assert.equal(result.mode, 'SYNTHETIC_RESEARCH_ONLY');
    assert.equal(result.allocation_authorization, 'NOT_GRANTED');
});

test('each scoring input contributes only when Algorithm 1 condition applies', () => {
    const base = run().candidates[0];
    assert.equal(base.score, 5); // 8 - 3
    assert.equal(run({ recipients: [recipient('recipient-a', { hasConfirmedDonor: true, pairScore: 4 })] }).candidates[0].score, 9);
    assert.equal(run({ recipients: [recipient('recipient-a', { sizeCompatible: true, sizeScore: 2 })] }).candidates[0].score, 7);
    assert.equal(run({ recipients: [recipient('recipient-a', { ageCompatible: true, ageScore: 1 })] }).candidates[0].score, 6);
    assert.equal(run({ recipients: [recipient('recipient-a', { conditionScore: 12 })] }).candidates[0].score, 9);
    assert.equal(run({ recipients: [recipient('recipient-a', { serialNumber: 1 })] }).candidates[0].score, 7);
});

test('location is checked for deceased donors but has no invented score or distance threshold', () => {
    const unchecked = run({ donor: donor({ type: 'DECEASED' }) });
    assert.equal(unchecked.status, 'REQUIRES_REVIEW');
    assert.ok(unchecked.reason_codes.includes('DECEASED_DONOR_LOCATION_CHECK_REQUIRED'));
    const checked = run({ donor: donor({ type: 'DECEASED' }),
        recipients: [recipient('recipient-a', { locationChecked: true })] });
    assert.equal(checked.candidates[0].score, 5);
    assert.equal(checked.candidates[0].score_breakdown.some(({ factor }) => factor.includes('location')), false);
});

test('scores order candidates, exact ties use only the implementation reference tie-break', () => {
    const result = run({ recipients: [
        recipient('recipient-z', { conditionScore: 10, serialNumber: 3 }), // 7
        recipient('recipient-a', { conditionScore: 8, serialNumber: 3 }), // 5
        recipient('recipient-b', { conditionScore: 9, serialNumber: 4 }), // 5
    ], crossmatches: crossmatches(['recipient-z', 'NEGATIVE'], ['recipient-a', 'POSITIVE'], ['recipient-b', 'POSITIVE']) });
    assert.deepEqual(result.ranking.candidate_refs, ['recipient-z', 'recipient-a', 'recipient-b']);
    assert.deepEqual(result.ranking.tie_groups, [['recipient-a', 'recipient-b']]);
    assert.equal(result.ranking.tie_break, 'IMPLEMENTATION_ONLY_CANDIDATE_REF_ASC; PAPER_UNSPECIFIED');
    assert.deepEqual(result.crossmatch.disqualified_candidate_refs, ['recipient-z']);
    assert.equal(result.crossmatch.paper_sequence_candidate_ref, 'recipient-a');
    assert.equal(result.crossmatch.may_advance, false);
    assert.equal(result.clinical_interpretation, 'NOT_EVALUATED');
});

test('candidate input order does not affect output for identical synthetic inputs', () => {
    const rows = [recipient('recipient-z'), recipient('recipient-a', { conditionScore: 10 })];
    assert.deepEqual(run({ recipients: rows }), run({ recipients: [...rows].reverse() }));
});

test('paper preconditions, organ mismatch, blood gate, and negative cross-match are reported', () => {
    assert.equal(run({ donor: donor({ registered: false }) }).reason_codes[0], 'DONOR_MUST_BE_REGISTERED');
    assert.equal(run({ donor: donor({ assigned: true }) }).reason_codes[0], 'DONOR_MUST_BE_UNASSIGNED');
    const mismatch = run({ recipients: [recipient('recipient-a', { organType: 'liver' })] });
    assert.equal(mismatch.candidates[0].status, 'EXCLUDED');
    assert.equal(mismatch.candidates[0].reason_codes[0], 'ORGAN_TYPE_MISMATCH');
    const incompatible = run({ recipients: [recipient('recipient-a', { bloodCompatible: false })] });
    assert.equal(incompatible.candidates[0].score, 0);
    assert.equal(incompatible.candidates[0].reason_codes[0], 'BLOOD_GATE_NOT_ENTERED_SCORE_REMAINS_ZERO');
    const negative = run({ crossmatches: crossmatches(['recipient-a', 'NEGATIVE']) });
    assert.equal(negative.crossmatch.status, 'NO_CANDIDATE_SURVIVED_SYNTHETIC_SEQUENCE');
    assert.deepEqual(negative.crossmatch.disqualified_candidate_refs, ['recipient-a']);
});

test('missing, contradictory, invalid, and absent cross-match inputs fail closed', () => {
    assert.equal(run({ synthetic: false }).status, 'NOT_EVALUABLE');
    assert.equal(run({ recipients: [recipient('recipient-a', { bloodCompatible: null })] }).status, 'REQUIRES_REVIEW');
    assert.equal(run({ recipients: [recipient('recipient-a', { hasConfirmedDonor: true })] }).reason_codes[0], 'PAPER_PAIR_SCORE_INPUT_REQUIRED');
    assert.equal(run({ recipients: [recipient('recipient-a', { conditionScore: 'high' })] }).reason_codes[0], 'CONDITION_SCORE_AND_SERIAL_NUMBER_REQUIRED');
    assert.equal(run({ recipients: [recipient('recipient-a'), recipient('recipient-a')] }).status, 'NOT_EVALUABLE');
    assert.equal(run({ crossmatches: { 'recipient-a': { synthetic: false, state: 'POSITIVE' } } }).status, 'NOT_EVALUABLE');
    assert.equal(run({ crossmatches: crossmatches(['recipient-a', 'UNRESOLVED']) }).crossmatch.status, 'REQUIRES_REVIEW');
    const noCrossmatch = run({ crossmatches: undefined });
    assert.equal(noCrossmatch.status, 'REQUIRES_REVIEW');
    assert.equal(noCrossmatch.crossmatch.paper_sequence_candidate_ref, null);
});

test('paper reproduction does not activate or alter the existing fail-closed evaluator', () => {
    assert.ok(Object.values(organMatchPolicyModules).every(({ lifecycle }) => lifecycle === 'RESEARCH_REQUIRED'));
    const existing = evaluateSyntheticOrganCandidates({
        request: { synthetic: true, organType: 'kidneys', scenario: 'living_donor', inputVersion: 'rev-1',
            expectedCandidateRevisions: { 'recipient-a': 'rev-2' }, inventoryAvailability: 'available', clinical: {} },
        candidates: [{ synthetic: true, candidateRef: 'recipient-a', recipientOrganType: 'kidneys',
            recipientAvailability: 'available', scenario: 'living_donor', inputVersion: 'rev-2', clinical: {} }],
    });
    const paper = run();
    assert.equal(existing.candidates[0].outcome, 'NOT_EVALUABLE');
    assert.equal(existing.ranking.status, 'NOT_APPLICABLE');
    assert.equal(paper.status, 'PAPER_SEQUENCE_SELECTED_SYNTHETIC');
    assert.equal(paper.allocation_authorization, 'NOT_GRANTED');
});

test('module has no production route, reader, worker, notification, or allocation caller', () => {
    const repository = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
    const modulePath = resolve(repository, 'server/utils/organMatchBomsResearch.js');
    const matches = [];
    const scan = (directory) => {
        for (const entry of readdirSync(directory, { withFileTypes: true })) {
            const file = join(directory, entry.name);
            if (entry.isDirectory()) {
                if (entry.name !== 'tests') scan(file);
            } else if (/\.(?:js|jsx|mjs)$/.test(entry.name) && resolve(file) !== modulePath &&
                /organMatchBomsResearch|reproduceBomsPaperAlgorithm/.test(readFileSync(file, 'utf8'))) matches.push(file);
        }
    };
    ['server', 'src'].forEach((root) => scan(join(repository, root)));
    assert.deepEqual(matches, []);
});
