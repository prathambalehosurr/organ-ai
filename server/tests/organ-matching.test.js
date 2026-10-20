import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateCentres, fetchRoadRoute, normalizeCoordinates } from '../utils/organMatching.js';

const route = (duration_seconds, distance_meters) => ({ status: 'available', provider: 'test', calculated_at: '2026-01-01T00:00:00Z', duration_seconds, distance_meters });
const baseCentre = { id: 1, name: 'Fictional Centre', verified: true, transplant_authorized: true,
    latitude: 12.9, longitude: 77.6, organ_services: ['kidneys'] };

test('organ matching rejects invalid coordinates and never treats an unverified nearby centre as eligible logistics', () => {
    assert.equal(normalizeCoordinates(91, 0), null);
    assert.equal(normalizeCoordinates(null, null), null);
    const result = evaluateCentres({ organType: 'kidneys', centres: [{ ...baseCentre, id: 2, verified: false }], routes: new Map([[2, route(1, 1)]]), ruleVersion: 'test' });
    assert.equal(result.logistics_candidates.length, 0);
    assert.equal(result.excluded[0].status, 'UNVERIFIED');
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

test('routing failures and malformed provider responses stay unavailable without invented ETA', async () => {
    assert.deepEqual(await fetchRoadRoute({ latitude: 1, longitude: 2 }, { latitude: 3, longitude: 4 }),
        { status: 'unavailable', provider: null, calculated_at: null });
    const failed = await fetchRoadRoute({ latitude: 1, longitude: 2 }, { latitude: 3, longitude: 4 }, {
        apiKey: 'test', now: () => '2026-01-01T00:00:00Z', fetchImpl: async () => ({ ok: true, json: async () => ({ routes: [{ distanceMeters: 50 }] }) }),
    });
    assert.equal(failed.status, 'unavailable');
    assert.equal(failed.duration_seconds, undefined);
});
