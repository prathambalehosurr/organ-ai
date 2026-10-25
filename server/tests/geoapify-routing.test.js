import assert from 'node:assert/strict';
import test from 'node:test';
import {
    normalizeCoordinates,
    haversineDistanceMeters,
    fetchGeoapifyRoute,
    fetchGeoapifyMatrix,
    generateExternalMapUrl,
    evaluateCentres,
} from '../utils/organMatching.js';

const mockOrigin = { latitude: 12.9716, longitude: 77.5946 }; // Bengaluru
const mockDest = { latitude: 12.2958, longitude: 76.6394 }; // Mysuru

test('Geoapify: validates and normalizes coordinates according to geographic limits', () => {
    // Valid coordinates
    assert.deepEqual(normalizeCoordinates(12.9716, 77.5946), { latitude: 12.9716, longitude: 77.5946 });
    assert.deepEqual(normalizeCoordinates('12.9716', '77.5946'), { latitude: 12.9716, longitude: 77.5946 });
    assert.deepEqual(normalizeCoordinates(-90, -180), { latitude: -90, longitude: -180 });
    assert.deepEqual(normalizeCoordinates(90, 180), { latitude: 90, longitude: 180 });

    // Invalid coordinates
    assert.equal(normalizeCoordinates(90.1, 77.5946), null);
    assert.equal(normalizeCoordinates(-91, 77.5946), null);
    assert.equal(normalizeCoordinates(12.9716, 180.5), null);
    assert.equal(normalizeCoordinates(12.9716, -181), null);
    assert.equal(normalizeCoordinates(null, 77.5946), null);
    assert.equal(normalizeCoordinates(12.9716, undefined), null);
    assert.equal(normalizeCoordinates('invalid', 'coords'), null);
    assert.equal(normalizeCoordinates('', '   '), null);
});

test('Geoapify Routing API: enforces lat,lon coordinate order and mode=drive in waypoints query parameter', async () => {
    let capturedUrl = null;
    let capturedOptions = null;

    const mockFetch = async (url, options) => {
        capturedUrl = url;
        capturedOptions = options;
        return {
            ok: true,
            status: 200,
            json: async () => ({
                type: 'FeatureCollection',
                features: [{
                    type: 'Feature',
                    properties: {
                        mode: 'drive',
                        distance: 145200,
                        time: 9800,
                    },
                    geometry: {
                        type: 'LineString',
                        coordinates: [
                            [77.5946, 12.9716],
                            [76.6394, 12.2958],
                        ],
                    },
                }],
            }),
        };
    };

    const result = await fetchGeoapifyRoute(mockOrigin, mockDest, {
        apiKey: 'test-geoapify-key',
        fetchImpl: mockFetch,
    });

    assert.ok(capturedUrl, 'Routing API URL was called');
    const parsedUrl = new URL(capturedUrl);

    // Endpoint must be https://api.geoapify.com/v1/routing
    assert.equal(parsedUrl.origin + parsedUrl.pathname, 'https://api.geoapify.com/v1/routing');

    // Geoapify waypoints documentation format: lat,lon|lat,lon (latitude FIRST, then longitude)
    const waypoints = parsedUrl.searchParams.get('waypoints');
    assert.equal(waypoints, '12.9716,77.5946|12.2958,76.6394');

    // Mode must be drive
    assert.equal(parsedUrl.searchParams.get('mode'), 'drive');

    // API key correctly passed in query
    assert.equal(parsedUrl.searchParams.get('apiKey'), 'test-geoapify-key');

    // HTTP method must be GET
    assert.equal(capturedOptions.method, 'GET');

    // Successful route parsing
    assert.equal(result.status, 'available');
    assert.equal(result.provider, 'Geoapify');
    assert.equal(result.distance_meters, 145200);
    assert.equal(result.duration_seconds, 9800);
    assert.deepEqual(result.geometry.type, 'LineString');
    assert.equal(result.geometry.coordinates.length, 2);
    assert.match(result.calculated_at, /^\d{4}-\d\d-\d\dT/);
    assert.equal(JSON.stringify(result).includes('test-geoapify-key'), false);
});

test('Geoapify Route Matrix API: enforces GeoJSON [lon, lat] coordinate ordering and maps sources to targets', async () => {
    let capturedUrl = null;
    let capturedBody = null;

    const sourceHospital = { id: 10, latitude: 12.9716, longitude: 77.5946 };
    const targetHospitals = [
        { id: 21, latitude: 12.2958, longitude: 76.6394 }, // Mysuru
        { id: 22, latitude: 13.3392, longitude: 77.1017 }, // Tumakuru
    ];

    const mockFetch = async (url, options) => {
        capturedUrl = url;
        capturedBody = JSON.parse(options.body);
        return {
            ok: true,
            status: 200,
            json: async () => ({
                sources_to_targets: [
                    [
                        { distance: 145200, time: 9800, source_index: 0, target_index: 0 },
                        { distance: 72100, time: 5100, source_index: 0, target_index: 1 },
                    ],
                ],
            }),
        };
    };

    const matrixMap = await fetchGeoapifyMatrix(sourceHospital, targetHospitals, {
        apiKey: 'test-geoapify-key',
        fetchImpl: mockFetch,
    });

    assert.ok(capturedUrl.includes('https://api.geoapify.com/v1/routematrix'));
    assert.equal(capturedBody.mode, 'drive');

    // Geoapify matrix specification: location coordinates are [longitude, latitude] (GeoJSON standard)
    assert.deepEqual(capturedBody.sources[0].location, [77.5946, 12.9716]);
    assert.deepEqual(capturedBody.targets[0].location, [76.6394, 12.2958]);
    assert.deepEqual(capturedBody.targets[1].location, [77.1017, 13.3392]);

    // Verify matrix mapping to correct candidate target IDs
    const target1Result = matrixMap.get(21);
    const target2Result = matrixMap.get(22);

    assert.ok(target1Result);
    assert.equal(target1Result.status, 'available');
    assert.equal(target1Result.provider, 'Geoapify');
    assert.equal(target1Result.distance_meters, 145200);
    assert.equal(target1Result.duration_seconds, 9800);

    assert.ok(target2Result);
    assert.equal(target2Result.status, 'available');
    assert.equal(target2Result.provider, 'Geoapify');
    assert.equal(target2Result.distance_meters, 72100);
    assert.equal(target2Result.duration_seconds, 5100);
});

test('Geoapify Route Matrix API: handles 1D flattened response format safely', async () => {
    const sourceHospital = { id: 10, latitude: 12.9716, longitude: 77.5946 };
    const targetHospitals = [
        { id: 21, latitude: 12.2958, longitude: 76.6394 },
    ];

    const mockFetch = async () => ({
        ok: true,
        status: 200,
        json: async () => ({
            sources_to_targets: [
                { distance: 145200, time: 9800, source_index: 0, target_index: 0 },
            ],
        }),
    });

    const matrixMap = await fetchGeoapifyMatrix(sourceHospital, targetHospitals, {
        apiKey: 'test-geoapify-key',
        fetchImpl: mockFetch,
    });

    const result = matrixMap.get(21);
    assert.equal(result.status, 'available');
    assert.equal(result.distance_meters, 145200);
    assert.equal(result.duration_seconds, 9800);
});

test('Geoapify Route Matrix API: provider failures, malformed cells, and missing coordinates stay unavailable', async () => {
    const targets = [{ id: 21, latitude: 12.2958, longitude: 76.6394 }];
    const rateLimited = await fetchGeoapifyMatrix(mockOrigin, targets, {
        apiKey: 'key', fetchImpl: async () => ({ ok: false, status: 429 }),
    });
    assert.equal(rateLimited.size, 0);

    const malformed = await fetchGeoapifyMatrix(mockOrigin, targets, {
        apiKey: 'key', fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({
            sources_to_targets: [[{ distance: 100, time: 'unknown' }]],
        }) }),
    });
    assert.equal(malformed.get(21).status, 'unavailable');
    assert.equal(malformed.get(21).distance_meters, undefined);
    assert.equal(malformed.get(21).duration_seconds, undefined);

    let called = false;
    const missingCoordinates = await fetchGeoapifyMatrix({ latitude: null, longitude: 77 }, targets, {
        apiKey: 'key', fetchImpl: async () => { called = true; },
    });
    assert.equal(missingCoordinates.size, 0);
    assert.equal(called, false);
});

test('Geoapify: handles missing API key without calling network or throwing', async () => {
    let networkCalled = false;
    const mockFetch = async () => {
        networkCalled = true;
        return { ok: true };
    };

    const singleRoute = await fetchGeoapifyRoute(mockOrigin, mockDest, { apiKey: '', fetchImpl: mockFetch });
    assert.equal(singleRoute.status, 'unavailable');
    assert.equal(singleRoute.reason, 'missing_key');
    assert.equal(networkCalled, false);

    const matrixRoute = await fetchGeoapifyMatrix(mockOrigin, [mockDest], { apiKey: null, fetchImpl: mockFetch });
    assert.equal(matrixRoute.size, 0);
    assert.equal(networkCalled, false);
});

test('Geoapify: handles provider errors, rate limits, and network timeouts gracefully', async () => {
    // HTTP 429 Rate Limit
    const rateLimited = await fetchGeoapifyRoute(mockOrigin, mockDest, {
        apiKey: 'key',
        fetchImpl: async () => ({ ok: false, status: 429, json: async () => ({ message: 'Rate limit exceeded' }) }),
    });
    assert.equal(rateLimited.status, 'unavailable');
    assert.equal(rateLimited.http_status, 429);
    assert.equal(rateLimited.duration_seconds, undefined);

    // Invalid API credentials are reported as an unavailable provider response, without echoing the key or provider body.
    const invalidCredential = await fetchGeoapifyRoute(mockOrigin, mockDest, {
        apiKey: 'private-invalid-test-key',
        now: () => '2026-10-20T00:00:00.000Z',
        fetchImpl: async () => ({ ok: false, status: 401, json: async () => ({ message: 'private-invalid-test-key rejected' }) }),
    });
    assert.deepEqual(invalidCredential, { status: 'unavailable', reason: 'api_error', provider: 'Geoapify', calculated_at: '2026-10-20T00:00:00.000Z', http_status: 401 });
    assert.equal(JSON.stringify(invalidCredential).includes('private-invalid-test-key'), false);

    // HTTP 500 Server Error
    const serverError = await fetchGeoapifyRoute(mockOrigin, mockDest, {
        apiKey: 'key',
        fetchImpl: async () => ({ ok: false, status: 500 }),
    });
    assert.equal(serverError.status, 'unavailable');

    // Network timeout / AbortError
    const timedOut = await fetchGeoapifyRoute(mockOrigin, mockDest, {
        apiKey: 'key',
        fetchImpl: async () => {
            const err = new Error('The operation was aborted');
            err.name = 'TimeoutError';
            throw err;
        },
    });
    assert.equal(timedOut.status, 'unavailable');
    assert.equal(timedOut.reason, 'timeout');

    // Malformed JSON / missing geometry
    const malformed = await fetchGeoapifyRoute(mockOrigin, mockDest, {
        apiKey: 'key',
        fetchImpl: async () => ({
            ok: true,
            status: 200,
            json: async () => ({ features: [{ properties: { distance: 100 } }] }), // missing time & geometry
        }),
    });
    assert.equal(malformed.status, 'unavailable');
    assert.equal(malformed.reason, 'invalid_response');
    assert.equal(malformed.distance_meters, undefined);

    const malformedGeometry = await fetchGeoapifyRoute(mockOrigin, mockDest, {
        apiKey: 'key',
        fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ features: [{
            properties: { distance: 100, time: 20 }, geometry: { type: 'Point', coordinates: [77, 12] },
        }] }) }),
    });
    assert.equal(malformedGeometry.status, 'unavailable');
    assert.equal(malformedGeometry.distance_meters, undefined);

    const invalidCoordinates = await fetchGeoapifyRoute({ latitude: 95, longitude: 77 }, mockDest, {
        apiKey: 'key', fetchImpl: async () => { throw new Error('must not call provider'); },
    });
    assert.equal(invalidCoordinates.status, 'unavailable');
    assert.equal(invalidCoordinates.reason, 'invalid_coordinates');

    const validMultiLine = await fetchGeoapifyRoute(mockOrigin, mockDest, {
        apiKey: 'key', fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ features: [{
            properties: { distance: 250, time: 30 }, geometry: { type: 'MultiLineString', coordinates: [
                [[77.5, 12.9], [77.6, 13]], [[77.6, 13], [77.7, 13.1]],
            ] },
        }] }) }),
    });
    assert.equal(validMultiLine.status, 'available');
    assert.equal(validMultiLine.geometry.type, 'MultiLineString');
});

test('Geoapify: Haversine distance fallback provides straight-line distance without fabricating road ETA', () => {
    const dist = haversineDistanceMeters(mockOrigin, mockDest);
    assert.ok(Number.isFinite(dist));
    // Straight-line distance between Bengaluru and Mysuru is approx 125-130 km
    assert.ok(dist > 120000 && dist < 140000, `Expected ~128km, got ${dist}`);

    // Invalid coordinates return null
    assert.equal(haversineDistanceMeters(null, mockDest), null);
    assert.equal(haversineDistanceMeters(mockOrigin, { latitude: 95, longitude: 0 }), null);
});

test('Geoapify: External map link generator creates valid navigation URLs', () => {
    const mapUrl = generateExternalMapUrl(mockOrigin, mockDest);
    assert.ok(mapUrl.includes('google.com/maps/dir'));
    assert.ok(mapUrl.includes('origin=12.9716,77.5946'));
    assert.ok(mapUrl.includes('destination=12.2958,76.6394'));
    assert.ok(mapUrl.includes('travelmode=driving'));

    // Returns null for invalid coordinates
    assert.equal(generateExternalMapUrl(null, mockDest), null);
});

test('Privacy & Security: Routing requests and URLs never contain patient or donor PII', async () => {
    let capturedUrl = null;

    const mockFetch = async (url) => {
        capturedUrl = url;
        return {
            ok: true,
            status: 200,
            json: async () => ({ features: [{ properties: { distance: 10, time: 10 }, geometry: { type: 'LineString', coordinates: [] } }] }),
        };
    };

    // Hospital objects might contain sensitive internal clinical properties
    const clinicalOrigin = {
        ...mockOrigin,
        patient_name: 'Confidential Patient',
        donor_phone: '9876543210',
        medical_record_no: 'MRN-9999',
    };
    const clinicalDest = {
        ...mockDest,
        recipient_name: 'Confidential Recipient',
        doctor_notes: 'Urgent kidney transplant required',
    };

    await fetchGeoapifyRoute(clinicalOrigin, clinicalDest, {
        apiKey: 'test-key',
        fetchImpl: mockFetch,
    });

    assert.ok(capturedUrl);
    // PII must never leak into URL parameters
    assert.ok(!capturedUrl.includes('Confidential'));
    assert.ok(!capturedUrl.includes('9876543210'));
    assert.ok(!capturedUrl.includes('MRN-9999'));
    assert.ok(!capturedUrl.includes('kidney'));
});

test('Organ Logistics Evaluation: ranks verified candidates by ETA and labels straight-line fallback', () => {
    const originCoords = mockOrigin;
    const centres = [
        { id: 1, name: 'Centre Alpha', verified: true, transplant_authorized: true, latitude: 12.95, longitude: 77.58, organ_services: ['kidneys'] },
        { id: 2, name: 'Centre Beta', verified: true, transplant_authorized: true, latitude: 12.92, longitude: 77.61, organ_services: ['kidneys'] },
        { id: 3, name: 'Centre Gamma', verified: true, transplant_authorized: true, latitude: 12.29, longitude: 76.63, organ_services: ['kidneys'] },
    ];

    const routes = new Map([
        [1, { status: 'available', provider: 'Geoapify', distance_meters: 5000, duration_seconds: 600, calculated_at: '2026-01-01T00:00:00Z' }],
        [2, { status: 'available', provider: 'Geoapify', distance_meters: 8000, duration_seconds: 500, calculated_at: '2026-01-01T00:00:00Z' }],
        [3, { status: 'unavailable', provider: 'Geoapify', calculated_at: '2026-01-01T00:00:00Z' }],
    ]);

    const result = evaluateCentres({
        organType: 'kidneys',
        centres,
        routes,
        ruleVersion: 'prototype-disabled-v1',
        originCoordinates: originCoords,
    });

    // Centre Beta (500s) ranks ahead of Centre Alpha (600s) by ETA
    assert.equal(result.logistics_candidates.length, 2);
    assert.equal(result.logistics_candidates[0].centre_id, 2);
    assert.equal(result.logistics_candidates[0].logistics_rank, 1);
    assert.equal(result.logistics_candidates[1].centre_id, 1);
    assert.equal(result.logistics_candidates[1].logistics_rank, 2);

    // Centre Gamma has unavailable route, must be in routing_pending with straight-line fallback and no logistics rank
    assert.equal(result.routing_pending.length, 1);
    assert.equal(result.routing_pending[0].centre_id, 3);
    assert.equal(result.routing_pending[0].logistics_rank, undefined);
    assert.ok(result.routing_pending[0].straight_line_meters > 0);
    assert.equal(result.routing_pending[0].route.status, 'unavailable');
});
