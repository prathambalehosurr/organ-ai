import { ORGAN_TYPES } from './validate.js';
import { HttpError } from './http.js';

const finiteCoordinate = (value, min, max) => {
    if (value == null || (typeof value !== 'number' && typeof value !== 'string') || (typeof value === 'string' && !value.trim())) return null;
    const number = Number(value);
    return Number.isFinite(number) && number >= min && number <= max ? number : null;
};

export const TRANSPORT_STATUS_TRANSITIONS = Object.freeze({
    authorized: Object.freeze(['in_transit', 'cancelled']),
    in_transit: Object.freeze(['delivered', 'cancelled']),
    delivered: Object.freeze([]),
    cancelled: Object.freeze([]),
});

export function canTransitionTransport(currentStatus, nextStatus, expectedStatus = currentStatus) {
    return currentStatus === expectedStatus && (TRANSPORT_STATUS_TRANSITIONS[currentStatus]?.includes(nextStatus) || false);
}

export function isTransportParticipant(role, userId, originUserId, destinationUserId) {
    return role === 'admin' || (role === 'bloodbank' && (originUserId === userId || destinationUserId === userId));
}

export function normalizeCoordinates(latitude, longitude) {
    const lat = finiteCoordinate(latitude, -90, 90);
    const lng = finiteCoordinate(longitude, -180, 180);
    return lat === null || lng === null ? null : { latitude: lat, longitude: lng };
}

export function haversineDistanceMeters(coord1, coord2) {
    const p1 = normalizeCoordinates(coord1?.latitude, coord1?.longitude);
    const p2 = normalizeCoordinates(coord2?.latitude, coord2?.longitude);
    if (!p1 || !p2) return null;
    const R = 6371000;
    const toRad = (deg) => (deg * Math.PI) / 180;
    const dLat = toRad(p2.latitude - p1.latitude);
    const dLon = toRad(p2.longitude - p1.longitude);
    const a =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(toRad(p1.latitude)) * Math.cos(toRad(p2.latitude)) *
        Math.sin(dLon / 2) * Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return Math.round(R * c);
}

export function validRouteGeometry(geometry) {
    const validPoint = (point) => Array.isArray(point) && point.length >= 2 &&
        Number.isFinite(point[0]) && point[0] >= -180 && point[0] <= 180 &&
        Number.isFinite(point[1]) && point[1] >= -90 && point[1] <= 90;
    if (geometry?.type === 'LineString')
        return Array.isArray(geometry.coordinates) && geometry.coordinates.length >= 2 && geometry.coordinates.every(validPoint);
    if (geometry?.type === 'MultiLineString')
        return Array.isArray(geometry.coordinates) && geometry.coordinates.length > 0 &&
            geometry.coordinates.every((line) => Array.isArray(line) && line.length >= 2 && line.every(validPoint));
    return false;
}

export function generateExternalMapUrl(origin, destination) {
    const o = normalizeCoordinates(origin?.latitude, origin?.longitude);
    const d = normalizeCoordinates(destination?.latitude, destination?.longitude);
    if (!o || !d) return null;
    return `https://www.google.com/maps/dir/?api=1&origin=${o.latitude},${o.longitude}&destination=${d.latitude},${d.longitude}&travelmode=driving`;
}

const organList = (value) => {
    if (Array.isArray(value)) return value;
    try { return JSON.parse(value || '[]'); } catch { return []; }
};

export function requireMatchingRuleSet(ruleSets, ruleVersion) {
    const ruleSet = Array.isArray(ruleSets) ? ruleSets.find((row) => row.rule_version === ruleVersion) : null;
    if (!ruleSet) throw new HttpError(503, 'Logistics evaluation configuration is unavailable');
    return ruleSet;
}

export function evaluateCentres({ organType, centres = [], routes = new Map(), ruleVersion, originCoordinates, requestId = null, eventId = null, correlationId = null, createdAt = null }) {
    if (!ORGAN_TYPES.includes(organType)) {
        return { logistics_candidates: [], routing_pending: [], excluded: [], clinical_rules_enabled: false, input_error: 'Invalid organ type' };
    }
    const excluded = [];
    const pending = [];
    const routed = [];
    const seenCentreIds = new Set();

    for (const centre of Array.isArray(centres) ? centres : []) {
        if (!centre || centre.id == null || seenCentreIds.has(centre.id)) continue;
        seenCentreIds.add(centre.id);
        const base = { centre_id: centre.id, inventory_id: centre.inventory_id ?? null, organization_id: centre.organization_id ?? null,
            centre_name: centre.name, request_id: requestId, event_id: eventId,
            organ_type: organType, correlation_id: correlationId, created_at: createdAt,
            verification_state: 'unverified', organ_service: false,
            clinical_status: 'UNVERIFIED', eligibility_state: 'unverified', status: 'UNVERIFIED', reason: '', rule_version: ruleVersion,
            criteria_evaluated: [], missing_information: ['Approved organ-specific clinical eligibility rules are not configured.', 'Verified recipient compatibility data is unavailable.'],
            required_human_checks: ['Confirm clinical eligibility and allocation priority with the authorized transplant authority.'],
            priority: { state: 'unconfigured', category: null, explanation: 'No applicable allocation policy is enabled.' } };
        if (!centre.verified || !centre.transplant_authorized) {
            excluded.push({ ...base, criteria_evaluated: [{ criterion: 'centre_verification_and_authorization', state: 'not_passed' }], reason: 'Centre verification or transplant authorization is missing.' });
            continue;
        }
        base.criteria_evaluated.push({ criterion: 'centre_verification_and_authorization', state: 'passed' });
        base.verification_state = 'verified';
        base.organ_service = organList(centre.organ_services).includes(organType);
        if (!base.organ_service) {
            excluded.push({ ...base, eligibility_state: 'ineligible', status: 'INELIGIBLE', criteria_evaluated: [...base.criteria_evaluated, { criterion: 'verified_organ_service', state: 'not_passed' }], reason: 'The verified centre does not list this organ service.' });
            continue;
        }
        base.criteria_evaluated.push({ criterion: 'verified_organ_service', state: 'passed' });
        const coordinates = normalizeCoordinates(centre.latitude, centre.longitude);
        if (!coordinates) {
            excluded.push({ ...base, criteria_evaluated: [...base.criteria_evaluated, { criterion: 'centre_coordinates', state: 'missing_or_invalid' }], reason: 'Verified centre coordinates are missing or invalid.' });
            continue;
        }
        base.criteria_evaluated.push({ criterion: 'centre_coordinates', state: 'passed' });
        const route = routes instanceof Map ? routes.get(centre.id) : null;
        const usableRoute = route?.status === 'available' && Number.isFinite(route.distance_meters) && route.distance_meters >= 0 &&
            Number.isFinite(route.duration_seconds) && route.duration_seconds >= 0
            ? route : { status: 'unavailable', provider: route?.provider || null, calculated_at: route?.calculated_at || null };
        const straightLineMeters = originCoordinates ? haversineDistanceMeters(originCoordinates, coordinates) : null;
        const candidate = {
            ...base,
            logistics_candidate: true,
            clinical_status: 'UNVERIFIED',
            eligibility_state: 'unverified',
            status: 'UNVERIFIED',
            reason: 'No approved organ-specific clinical rules or verified recipient compatibility data are available.',
            route: usableRoute,
            logistics: { feasibility: usableRoute.status === 'available' ? 'route_available' : 'unknown', provider: usableRoute.provider || null,
                calculated_at: usableRoute.calculated_at || null, freshness: usableRoute.calculated_at ? 'timestamped' : 'unknown' },
            straight_line_meters: straightLineMeters,
            map_url: originCoordinates ? generateExternalMapUrl(originCoordinates, coordinates) : null,
        };
        if (usableRoute.status === 'available') routed.push(candidate);
        else pending.push(candidate);
    }

    routed.sort((a, b) => a.route.duration_seconds - b.route.duration_seconds ||
        a.route.distance_meters - b.route.distance_meters || a.centre_id - b.centre_id);
    routed.forEach((candidate, index) => { candidate.logistics_rank = index + 1; });
    pending.sort((a, b) => a.centre_id - b.centre_id);
    excluded.sort((a, b) => a.centre_id - b.centre_id);
    return { logistics_candidates: routed, routing_pending: pending, excluded, clinical_rules_enabled: false };
}

/**
 * Fetch road route using Geoapify Routing API (GET https://api.geoapify.com/v1/routing).
 * Waypoints format: lat,lon|lat,lon (latitude first, then longitude).
 */
export async function fetchGeoapifyRoute(origin, destination, { apiKey, fetchImpl = fetch, timeoutMs = 7000, now = () => new Date().toISOString() } = {}) {
    if (!apiKey) return { status: 'unavailable', reason: 'missing_key', provider: null, calculated_at: null };
    const normOrigin = normalizeCoordinates(origin?.latitude, origin?.longitude);
    const normDest = normalizeCoordinates(destination?.latitude, destination?.longitude);
    if (!normOrigin || !normDest) {
        return { status: 'unavailable', reason: 'invalid_coordinates', provider: null, calculated_at: null };
    }

    try {
        const url = new URL('https://api.geoapify.com/v1/routing');
        // Waypoint coordinates in lat,lon order separated by pipe
        url.searchParams.set('waypoints', `${normOrigin.latitude},${normOrigin.longitude}|${normDest.latitude},${normDest.longitude}`);
        url.searchParams.set('mode', 'drive');
        url.searchParams.set('apiKey', apiKey);

        const response = await fetchImpl(url.toString(), {
            method: 'GET',
            signal: AbortSignal.timeout(timeoutMs),
        });

        if (!response.ok) {
            return { status: 'unavailable', reason: 'api_error', provider: 'Geoapify', calculated_at: now(), http_status: response.status };
        }

        const data = await response.json();
        const feature = data?.features?.[0];
        const distance = feature?.properties?.distance;
        const time = feature?.properties?.time;
        const geometry = feature?.geometry;

        if (!Number.isFinite(distance) || distance < 0 || !Number.isFinite(time) || time < 0 || !validRouteGeometry(geometry)) {
            return { status: 'unavailable', reason: 'invalid_response', provider: 'Geoapify', calculated_at: now() };
        }

        return {
            status: 'available',
            provider: 'Geoapify',
            distance_meters: Math.round(distance),
            duration_seconds: Math.ceil(time),
            geometry,
            calculated_at: now(),
        };
    } catch (error) {
        return { status: 'unavailable', reason: ['TimeoutError', 'AbortError'].includes(error?.name) ? 'timeout' : 'network_error', provider: 'Geoapify', calculated_at: now() };
    }
}

/**
 * Fetch road route matrix using Geoapify Route Matrix API (POST https://api.geoapify.com/v1/routematrix).
 * Locations format: [longitude, latitude] (GeoJSON coordinate order).
 */
export async function fetchGeoapifyMatrix(source, targets, { apiKey, fetchImpl = fetch, timeoutMs = 8000, now = () => new Date().toISOString() } = {}) {
    if (!apiKey) return new Map();
    const normSource = normalizeCoordinates(source?.latitude, source?.longitude);
    if (!normSource || !Array.isArray(targets) || targets.length === 0) return new Map();

    const validTargets = [];
    for (const t of targets) {
        const norm = normalizeCoordinates(t?.latitude, t?.longitude);
        if (norm) {
            validTargets.push({ ...t, latitude: norm.latitude, longitude: norm.longitude });
        }
    }
    if (validTargets.length === 0) return new Map();

    try {
        const url = `https://api.geoapify.com/v1/routematrix?apiKey=${encodeURIComponent(apiKey)}`;
        const body = {
            mode: 'drive',
            sources: [{ location: [normSource.longitude, normSource.latitude] }],
            targets: validTargets.map((t) => ({ location: [t.longitude, t.latitude] })),
        };

        const response = await fetchImpl(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(timeoutMs),
        });

        if (!response.ok) return new Map();
        const data = await response.json();
        const results = new Map();
        const matrix = data?.sources_to_targets;
        if (!matrix) return new Map();

        validTargets.forEach((target, index) => {
            let cell = null;
            if (Array.isArray(matrix[0])) {
                cell = matrix[0][index];
            } else if (Array.isArray(matrix)) {
                cell = matrix.find((item) => (item.source_index === 0 || item.source_index == null) && item.target_index === index);
            }

            if (cell && Number.isFinite(cell.distance) && cell.distance >= 0 && Number.isFinite(cell.time) && cell.time >= 0) {
                results.set(target.id, {
                    status: 'available',
                    provider: 'Geoapify',
                    distance_meters: Math.round(cell.distance),
                    duration_seconds: Math.ceil(cell.time),
                    calculated_at: now(),
                });
            } else {
                results.set(target.id, {
                    status: 'unavailable',
                    provider: 'Geoapify',
                    calculated_at: now(),
                });
            }
        });

        return results;
    } catch {
        return new Map();
    }
}

// Default road route provider function pointing to Geoapify
export const fetchRoadRoute = fetchGeoapifyRoute;
