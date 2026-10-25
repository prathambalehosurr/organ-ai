import assert from 'node:assert/strict';
import test from 'node:test';
import { canTransitionTransport, evaluateCentres, fetchRoadRoute, requireMatchingRuleSet, isTransportParticipant, normalizeCoordinates, validRouteGeometry } from '../utils/organMatching.js';

const route = (duration_seconds, distance_meters) => ({ status: 'available', provider: 'test', calculated_at: '2026-01-01T00:00:00Z', duration_seconds, distance_meters });
const baseCentre = { id: 1, name: 'Fictional Centre', verified: true, transplant_authorized: true,
    latitude: 12.9, longitude: 77.6, organ_services: ['kidneys'] };

test('logistics evaluation configuration must have its referenced rule-set row', () => {
    assert.throws(() => requireMatchingRuleSet([{ rule_version: 'other' }], 'prototype-disabled-v1'),
        (error) => error.status === 503 && error.message === 'Logistics evaluation configuration is unavailable');
    const row = { rule_version: 'prototype-disabled-v1', approval_status: 'disabled' };
    assert.equal(requireMatchingRuleSet([row], 'prototype-disabled-v1'), row);
});

test('organ matching rejects invalid coordinates and never treats an unverified nearby centre as eligible logistics', () => {
    assert.equal(normalizeCoordinates(91, 0), null);
    assert.equal(normalizeCoordinates(null, null), null);
    const result = evaluateCentres({ organType: 'kidneys', centres: [{ ...baseCentre, id: 2, verified: false }], routes: new Map([[2, route(1, 1)]]), ruleVersion: 'test' });
    assert.equal(result.logistics_candidates.length, 0);
    assert.equal(result.excluded[0].status, 'UNVERIFIED');
});

test('inventory explanations preserve scoped IDs while keeping unverified stock out of clinical recommendations', () => {
    const result = evaluateCentres({ organType: 'kidneys', centres: [{ id: 12, inventory_id: 12, organization_id: 7,
        name: 'Synthetic Bank', verified: false, transplant_authorized: false }], routes: new Map(),
    ruleVersion: 'prototype-disabled-v1', requestId: 31, correlationId: 'test-correlation' });
    assert.equal(result.clinical_rules_enabled, false);
    assert.equal(result.excluded[0].inventory_id, 12);
    assert.equal(result.excluded[0].organization_id, 7);
    assert.equal(result.excluded[0].request_id, 31);
    assert.equal(result.excluded[0].eligibility_state, 'unverified');
    assert.equal(result.excluded[0].priority.state, 'unconfigured');
});

test('organ matching does not rank a verified centre with missing coordinates', () => {
    const result = evaluateCentres({ organType: 'kidneys', centres: [{ ...baseCentre, latitude: null }],
        routes: new Map([[1, route(10, 5)]]), ruleVersion: 'test' });
    assert.equal(result.logistics_candidates.length, 0);
    assert.match(result.excluded[0].reason, /coordinates are missing or invalid/);
});

test('organ matching excludes centres without the requested organ service and keeps missing clinical data unverified', () => {
    const result = evaluateCentres({ organType: 'kidneys', centres: [
        { ...baseCentre, id: 2, organ_services: ['liver'] },
        baseCentre,
    ], routes: new Map([[1, route(600, 20000)]]), ruleVersion: 'prototype-disabled-v1' });
    assert.equal(result.excluded[0].status, 'INELIGIBLE');
    assert.equal(result.logistics_candidates[0].clinical_status, 'UNVERIFIED');
    assert.equal(result.logistics_candidates[0].status, 'UNVERIFIED');
    assert.equal(result.clinical_rules_enabled, false);
});

test('organ matching ranks only successful road routes by ETA, distance, then centre ID', () => {
    const result = evaluateCentres({ organType: 'kidneys', centres: [
        { ...baseCentre, id: 3 }, { ...baseCentre, id: 2 }, { ...baseCentre, id: 1 },
    ], routes: new Map([[1, route(1200, 1000)], [2, route(1200, 900)], [3, route(600, 5000)]]), ruleVersion: 'prototype-disabled-v1' });
    assert.deepEqual(result.logistics_candidates.map((centre) => centre.centre_id), [3, 2, 1]);
    assert.deepEqual(result.logistics_candidates.map((centre) => centre.logistics_rank), [1, 2, 3]);
});

test('organ matching tolerates empty, malformed, and duplicate candidate input deterministically', () => {
    const empty = evaluateCentres({ organType: null, centres: null, routes: null, ruleVersion: 'test' });
    assert.deepEqual(empty.logistics_candidates, []);
    assert.deepEqual(empty.routing_pending, []);
    assert.deepEqual(empty.excluded, []);
    assert.equal(empty.input_error, 'Invalid organ type');

    const result = evaluateCentres({ organType: 'kidneys', centres: [baseCentre, { ...baseCentre }],
        routes: new Map([[baseCentre.id, { ...route(1, 1), duration_seconds: NaN }]]), ruleVersion: 'test' });
    assert.equal(result.routing_pending.length, 1);
    assert.equal(result.routing_pending[0].route.status, 'unavailable');
    assert.equal(result.routing_pending[0].created_at, null);
});

test('transport transition and centre-participation helpers enforce the route policy', () => {
    assert.equal(canTransitionTransport('authorized', 'in_transit'), true);
    assert.equal(canTransitionTransport('in_transit', 'delivered'), true);
    assert.equal(canTransitionTransport('delivered', 'in_transit'), false);
    assert.equal(canTransitionTransport('authorized', 'delivered'), false);
    assert.equal(canTransitionTransport('in_transit', 'cancelled', 'authorized'), false);
    assert.equal(isTransportParticipant('admin', 1, 2, 3), true);
    assert.equal(isTransportParticipant('bloodbank', 2, 2, 3), true);
    assert.equal(isTransportParticipant('bloodbank', 2, 4, 3), false);
    assert.equal(isTransportParticipant('recipient', 2, 2, 3), false);
});

test('route geometry validator accepts only finite geographic route lines', () => {
    assert.equal(validRouteGeometry({ type: 'LineString', coordinates: [[77, 12], [78, 13]] }), true);
    assert.equal(validRouteGeometry({ type: 'LineString', coordinates: [[181, 12], [78, 13]] }), false);
    assert.equal(validRouteGeometry({ type: 'Point', coordinates: [77, 12] }), false);
});

test('matching explanations identify request, policy, missing clinical evidence, and logistics separately', () => {
    const result = evaluateCentres({ organType: 'kidneys', centres: [baseCentre],
        routes: new Map([[1, route(600, 20000)]]), ruleVersion: 'prototype-disabled-v1',
        requestId: 42, eventId: 7, correlationId: 'demo-correlation', createdAt: '2026-01-01T00:00:00Z' });
    const [candidate] = result.logistics_candidates;
    assert.equal(candidate.request_id, 42);
    assert.equal(candidate.event_id, 7);
    assert.equal(candidate.organ_type, 'kidneys');
    assert.equal(candidate.correlation_id, 'demo-correlation');
    assert.equal(candidate.created_at, '2026-01-01T00:00:00Z');
    assert.equal(candidate.eligibility_state, 'unverified');
    assert.equal(candidate.priority.state, 'unconfigured');
    assert.deepEqual(candidate.criteria_evaluated.map(({ state }) => state), ['passed', 'passed', 'passed']);
    assert.ok(candidate.missing_information.length > 0);
    assert.equal(candidate.logistics.feasibility, 'route_available');
    assert.equal(candidate.logistics.freshness, 'timestamped');
});

test('routing failures and malformed provider responses stay unavailable without invented ETA', async () => {
    assert.deepEqual(await fetchRoadRoute({ latitude: 1, longitude: 2 }, { latitude: 3, longitude: 4 }),
        { status: 'unavailable', reason: 'missing_key', provider: null, calculated_at: null });
    const failed = await fetchRoadRoute({ latitude: 1, longitude: 2 }, { latitude: 3, longitude: 4 }, {
        apiKey: 'test', now: () => '2026-01-01T00:00:00Z', fetchImpl: async () => ({ ok: true, json: async () => ({ routes: [{ distanceMeters: 50 }] }) }),
    });
    assert.equal(failed.status, 'unavailable');
    assert.equal(failed.duration_seconds, undefined);
});
