import { Router } from 'express';
import { query } from '../db.js';
import { authenticate, requireRole } from '../middleware/auth.js';
import { audit } from '../utils/audit.js';
import { HttpError, ah, parseId } from '../utils/http.js';
import { today } from '../utils/rules.js';
import { notify, notifyRole } from '../utils/notify.js';
import { cleanText, ORGAN_TYPES, phoneNumber, URGENCY } from '../utils/validate.js';
import { BLOOD_TYPES } from '../utils/rules.js';
import rateLimit from 'express-rate-limit';
import { config } from '../config.js';
import { withTransaction } from '../db.js';
import { evaluateCentres, fetchRoadRoute, fetchGeoapifyMatrix, normalizeCoordinates, haversineDistanceMeters, generateExternalMapUrl } from '../utils/organMatching.js';

const router = Router();
router.use(authenticate);
const matchingRateLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false });
const RULE_VERSION = 'prototype-disabled-v1';
const STAFF_ROLES = ['admin', 'bloodbank'];

function validateOrganList(value, { allowEmpty = true } = {}) {
    if (!Array.isArray(value) || value.some((organ) => !ORGAN_TYPES.includes(organ)) || (!allowEmpty && value.length === 0))
        throw new HttpError(400, 'Invalid organ service list');
    return [...new Set(value)];
}

function validDate(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(`${value}T00:00:00Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function parseInputId(value) {
    if (typeof value !== 'number' && !(typeof value === 'string' && /^\d+$/.test(value)))
        throw new HttpError(400, 'Invalid id');
    return parseId(value);
}

async function routeFor(origin, destination) {
    const apiKey = config.geoapifyApiKey;
    const [cached] = await query(
        `SELECT distance_meters, duration_seconds, geometry, calculated_at FROM organ_route_cache
         WHERE origin_centre_id = ? AND destination_centre_id = ? AND provider = 'Geoapify'
           AND calculated_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 15 MINUTE)`, [origin.id, destination.id]);
    if (cached) {
        let geometry = null;
        if (cached.geometry) {
            geometry = typeof cached.geometry === 'string' ? JSON.parse(cached.geometry) : cached.geometry;
        }
        return {
            status: 'available',
            provider: 'Geoapify',
            distance_meters: cached.distance_meters,
            duration_seconds: cached.duration_seconds,
            geometry,
            calculated_at: cached.calculated_at,
        };
    }
    if (!apiKey) return { status: 'unavailable', provider: null, calculated_at: null };
    const result = await fetchRoadRoute(origin, destination, { apiKey });
    if (result.status === 'available') {
        await query(
            `INSERT INTO organ_route_cache (origin_centre_id, destination_centre_id, provider, distance_meters, duration_seconds, geometry, calculated_at)
             VALUES (?, ?, 'Geoapify', ?, ?, ?, UTC_TIMESTAMP())
             ON DUPLICATE KEY UPDATE distance_meters = VALUES(distance_meters), duration_seconds = VALUES(duration_seconds),
                 geometry = VALUES(geometry), calculated_at = UTC_TIMESTAMP()`,
            [origin.id, destination.id, result.distance_meters, result.duration_seconds, result.geometry ? JSON.stringify(result.geometry) : null]);
        result.calculated_at = new Date().toISOString();
    }
    return result;
}


// Hospital accounts can submit their own profile; all approvals and capabilities require a manager.
router.put('/matching/centre-profile', requireRole('bloodbank'), ah(async (req, res) => {
    const body = req.body || {};
    const coordinates = normalizeCoordinates(body.latitude, body.longitude);
    if ((body.latitude != null || body.longitude != null) && !coordinates)
        throw new HttpError(400, 'Invalid hospital coordinates');
    const requestedServices = validateOrganList(body.requested_services || []);
    await withTransaction(async (q) => {
        await q(
            `INSERT INTO organ_transplant_centres (user_id, latitude, longitude, requested_services, organ_services)
             VALUES (?, ?, ?, ?, JSON_ARRAY())
             ON DUPLICATE KEY UPDATE latitude = VALUES(latitude), longitude = VALUES(longitude),
                 requested_services = VALUES(requested_services), is_verified = 0, transplant_authorized = 0,
                 retrieval_authorized = 0, organ_services = JSON_ARRAY(), verification_reference = NULL,
                 authorization_reference = NULL, authorization_expires_on = NULL, verified_by = NULL, verified_at = NULL`,
            [req.user.id, coordinates?.latitude ?? null, coordinates?.longitude ?? null, JSON.stringify(requestedServices)]
        );
        const [centre] = await q('SELECT id FROM organ_transplant_centres WHERE user_id = ?', [req.user.id]);
        await audit(req, 'organ.centre_profile_updated', { entityType: 'organ_transplant_centre', entityId: centre.id, details: { centreId: centre.id } }, q);
    });
    res.json({ message: req.t('Centre profile submitted for manager verification') });
}));

router.get('/matching/centres', requireRole(...STAFF_ROLES), ah(async (req, res) => {
    const ownOnly = req.user.role === 'bloodbank';
    const centres = await query(
        `SELECT c.id, c.user_id, u.name, u.status AS account_status, c.latitude, c.longitude,
                c.requested_services, c.organ_services, c.is_verified, c.transplant_authorized,
                c.retrieval_authorized, c.verification_reference, c.authorization_reference,
                c.authorization_expires_on, c.verified_at
         FROM organ_transplant_centres c JOIN users u ON u.id = c.user_id
         ${ownOnly ? 'WHERE c.user_id = ?' : ''} ORDER BY c.id`, ownOnly ? [req.user.id] : []);
    res.json({ centres });
}));

router.patch('/matching/centres/:id', requireRole('admin'), ah(async (req, res) => {
    const id = parseId(req.params.id);
    const body = req.body || {};
    const verified = body.is_verified === true;
    const transplantAuthorized = body.transplant_authorized === true;
    const retrievalAuthorized = body.retrieval_authorized === true;
    const services = validateOrganList(body.organ_services || []);
    const verificationReference = cleanText(body.verification_reference, 160);
    const authorizationReference = cleanText(body.authorization_reference, 160);
    const expiresOn = validDate(body.authorization_expires_on) ? body.authorization_expires_on : null;
    if (verified && !verificationReference) throw new HttpError(400, 'Verification evidence reference is required');
    const [{ today: databaseDate }] = await query('SELECT DATE_FORMAT(CURRENT_DATE(), \'%Y-%m-%d\') AS today');
    if ((transplantAuthorized || retrievalAuthorized) && (!verified || !authorizationReference || !expiresOn || expiresOn < databaseDate))
        throw new HttpError(400, 'A verified centre, current authorization reference, and expiry date are required');
    const [centre] = await query('SELECT id FROM organ_transplant_centres WHERE id = ?', [id]);
    if (!centre) throw new HttpError(404, 'Transplant centre not found');
    await withTransaction(async (q) => {
        await q(
            `UPDATE organ_transplant_centres SET is_verified = ?, transplant_authorized = ?, retrieval_authorized = ?,
             organ_services = ?, verification_reference = ?, authorization_reference = ?, authorization_expires_on = ?,
             verified_by = ?, verified_at = IF(?, UTC_TIMESTAMP(), NULL) WHERE id = ?`,
            [verified, transplantAuthorized, retrievalAuthorized, JSON.stringify(services), verificationReference || null,
                authorizationReference || null, expiresOn, req.user.id, verified, id]
        );
        await audit(req, 'organ.centre_verified', { entityType: 'organ_transplant_centre', entityId: id, details: { centreId: id } }, q);
    });
    res.json({ message: req.t('Centre verification updated') });
}));

router.get('/matching/events', requireRole(...STAFF_ROLES), ah(async (req, res) => {
    const events = await query(
        `SELECT e.id, e.centre_id, u.name AS centre_name, e.organ_type, e.is_active, e.created_at
         FROM organ_retrieval_events e JOIN organ_transplant_centres c ON c.id = e.centre_id
         JOIN users u ON u.id = c.user_id WHERE e.is_active = 1 ORDER BY e.created_at DESC LIMIT 100`);
    res.json({ events });
}));

router.post('/matching/events', requireRole('admin'), ah(async (req, res) => {
    const body = req.body || {};
    const centreId = parseInputId(body.centre_id);
    const organType = String(body.organ_type || '').toLowerCase();
    const eventReference = cleanText(body.event_reference, 160);
    if (!ORGAN_TYPES.includes(organType)) throw new HttpError(400, 'Invalid organ type');
    if (!eventReference) throw new HttpError(400, 'Retrieval event reference is required');
    const [centre] = await query(
        `SELECT c.id FROM organ_transplant_centres c JOIN users u ON u.id = c.user_id
         WHERE c.id = ? AND u.status = 'approved' AND c.is_verified = 1 AND c.retrieval_authorized = 1
           AND c.authorization_expires_on >= CURRENT_DATE()`, [centreId]);
    if (!centre) throw new HttpError(409, 'The retrieval centre is not currently verified and authorized');
    const eventId = await withTransaction(async (q) => {
        const result = await q(
            'INSERT INTO organ_retrieval_events (centre_id, organ_type, event_reference, created_by) VALUES (?, ?, ?, ?)',
            [centreId, organType, eventReference, req.user.id]);
        await audit(req, 'organ.retrieval_event_created', { entityType: 'organ_retrieval_event', entityId: result.insertId,
            details: { eventId: result.insertId, organType } }, q);
        return result.insertId;
    });
    res.status(201).json({ event: { id: eventId, centre_id: centreId, organ_type: organType } });
}));

router.post('/matching/events/:id/close', requireRole('admin'), ah(async (req, res) => {
    const id = parseId(req.params.id);
    await withTransaction(async (q) => {
        const result = await q('UPDATE organ_retrieval_events SET is_active = 0 WHERE id = ? AND is_active = 1', [id]);
        if (!result.affectedRows) throw new HttpError(404, 'Active retrieval event not found');
        await audit(req, 'organ.retrieval_event_closed', { entityType: 'organ_retrieval_event', entityId: id, details: { eventId: id } }, q);
    });
    res.json({ message: req.t('Retrieval event closed') });
}));

router.post('/matching/requests/:id/evaluate', requireRole(...STAFF_ROLES), matchingRateLimit, ah(async (req, res) => {
    const requestId = parseId(req.params.id);
    const eventId = parseInputId(req.body?.event_id);
    const [request] = await query('SELECT id, organ_type, status FROM organ_requests WHERE id = ?', [requestId]);
    if (!request) throw new HttpError(404, 'Organ request not found');
    const [event] = await query(
        `SELECT e.id, e.organ_type, e.centre_id, c.latitude, c.longitude
         FROM organ_retrieval_events e JOIN organ_transplant_centres c ON c.id = e.centre_id
         JOIN users u ON u.id = c.user_id
         WHERE e.id = ? AND e.is_active = 1 AND u.status = 'approved' AND c.is_verified = 1
           AND c.retrieval_authorized = 1 AND c.authorization_expires_on >= CURRENT_DATE()`, [eventId]);
    if (!event) throw new HttpError(404, 'Verified retrieval event not found');
    if (event.organ_type !== request.organ_type) throw new HttpError(400, 'The retrieval event organ does not match the request');
    const origin = normalizeCoordinates(event.latitude, event.longitude);
    if (!origin) throw new HttpError(409, 'Retrieval centre coordinates are unavailable');
    const ruleSets = await query('SELECT rule_version, source_reference, definition, approval_status, effective_date, change_history FROM organ_matching_rule_sets ORDER BY created_at DESC');
    const ruleSet = ruleSets.find((row) => row.rule_version === RULE_VERSION);
    const centres = await query(
        `SELECT c.id, u.name, u.status AS account_status, c.latitude, c.longitude, c.organ_services,
                c.is_verified, c.transplant_authorized, c.authorization_expires_on,
                (c.authorization_expires_on IS NOT NULL AND c.authorization_expires_on >= CURRENT_DATE()) AS authorization_current
         FROM organ_transplant_centres c JOIN users u ON u.id = c.user_id
         WHERE u.status = 'approved' ORDER BY c.id`);
    const activeCentres = centres.map((centre) => ({ ...centre,
        verified: Boolean(centre.is_verified) && Boolean(centre.authorization_current),
        transplant_authorized: Boolean(centre.transplant_authorized) && Boolean(centre.authorization_current),
    }));
    const candidateCentres = activeCentres.filter((centre) => centre.verified && centre.transplant_authorized &&
        (Array.isArray(centre.organ_services) ? centre.organ_services : JSON.parse(centre.organ_services || '[]')).includes(request.organ_type));
    const routes = new Map();
    const apiKey = config.geoapifyApiKey;

    if (candidateCentres.length > 0) {
        const uncached = [];
        await Promise.all(candidateCentres.map(async (centre) => {
            const destination = normalizeCoordinates(centre.latitude, centre.longitude);
            if (!destination) return;
            const [cached] = await query(
                `SELECT distance_meters, duration_seconds, geometry, calculated_at FROM organ_route_cache
                 WHERE origin_centre_id = ? AND destination_centre_id = ? AND provider = 'Geoapify'
                   AND calculated_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 15 MINUTE)`, [event.centre_id, centre.id]);
            if (cached) {
                routes.set(centre.id, {
                    status: 'available',
                    provider: 'Geoapify',
                    distance_meters: cached.distance_meters,
                    duration_seconds: cached.duration_seconds,
                    geometry: typeof cached.geometry === 'string' ? JSON.parse(cached.geometry) : cached.geometry,
                    calculated_at: cached.calculated_at,
                });
            } else {
                uncached.push({ ...centre, destination });
            }
        }));

        if (apiKey && uncached.length > 1) {
            const matrixResults = await fetchGeoapifyMatrix(
                origin,
                uncached.map((c) => ({ id: c.id, latitude: c.destination.latitude, longitude: c.destination.longitude })),
                { apiKey }
            );
            for (const centre of uncached) {
                const matrixRoute = matrixResults.get(centre.id);
                if (matrixRoute && matrixRoute.status === 'available') {
                    routes.set(centre.id, matrixRoute);
                    await query(
                        `INSERT INTO organ_route_cache (origin_centre_id, destination_centre_id, provider, distance_meters, duration_seconds, calculated_at)
                         VALUES (?, ?, 'Geoapify', ?, ?, UTC_TIMESTAMP())
                         ON DUPLICATE KEY UPDATE distance_meters = VALUES(distance_meters), duration_seconds = VALUES(duration_seconds), calculated_at = UTC_TIMESTAMP()`,
                        [event.centre_id, centre.id, matrixRoute.distance_meters, matrixRoute.duration_seconds]
                    );
                } else {
                    routes.set(centre.id, await routeFor({ ...origin, id: event.centre_id }, { ...centre.destination, id: centre.id }));
                }
            }
        } else {
            await Promise.all(uncached.map(async (centre) => {
                routes.set(centre.id, await routeFor({ ...origin, id: event.centre_id }, { ...centre.destination, id: centre.id }));
            }));
        }
    }

    const result = {
        request_id: requestId, event_id: eventId, organ_type: request.organ_type, evaluated_at: new Date().toISOString(),
        rule_set: ruleSet, notice: 'Decision support only. Clinical eligibility and allocation remain unverified and require authorized clinical review.',
        ...evaluateCentres({ organType: request.organ_type, centres: activeCentres, routes, ruleVersion: RULE_VERSION, originCoordinates: origin }),
    };
    const evaluation = await withTransaction(async (q) => {
        const inserted = await q(
            'INSERT INTO organ_matching_evaluations (request_id, event_id, evaluator_id, rule_version, result) VALUES (?, ?, ?, ?, ?)',
            [requestId, eventId, req.user.id, RULE_VERSION, JSON.stringify(result)]);
        await audit(req, 'organ.match_evaluated', { entityType: 'organ_matching_evaluation', entityId: inserted.insertId,
            details: { requestId, eventId } }, q);
        return inserted.insertId;
    });
    res.status(201).json({ evaluation_id: evaluation, result });
}));

router.get('/matching/evaluations', requireRole(...STAFF_ROLES), ah(async (req, res) => {
    const requestId = req.query.requestId ? parseId(req.query.requestId) : null;
    const evaluations = await query(
        `SELECT id, request_id, event_id, evaluator_id, rule_version, created_at FROM organ_matching_evaluations
         ${requestId ? 'WHERE request_id = ?' : ''} ORDER BY id DESC LIMIT 100`, requestId ? [requestId] : []);
    res.json({ evaluations });
}));

router.get('/matching/evaluations/:id', requireRole(...STAFF_ROLES), ah(async (req, res) => {
    const id = parseId(req.params.id);
    const [evaluation] = await query('SELECT id, request_id, event_id, rule_version, result, created_at FROM organ_matching_evaluations WHERE id = ?', [id]);
    if (!evaluation) throw new HttpError(404, 'Matching evaluation not found');
    res.json({ ...evaluation, result: typeof evaluation.result === 'string' ? JSON.parse(evaluation.result) : evaluation.result });
}));

router.get('/matching/rules', requireRole(...STAFF_ROLES), ah(async (_req, res) => {
    const rules = await query('SELECT rule_version, source_reference, definition, approval_status, effective_date, change_history, created_at FROM organ_matching_rule_sets ORDER BY created_at DESC');
    res.json({ rules });
}));

router.post('/matching/evaluations/:id/decisions', requireRole(...STAFF_ROLES), ah(async (req, res) => {
    const evaluationId = parseId(req.params.id);
    const centreId = parseInputId(req.body?.centre_id);
    const { decision } = req.body || {};
    const reason = cleanText(req.body?.reason, 500);
    if (!['accept_for_review', 'reject_for_review', 'request_information'].includes(decision) || !reason)
        throw new HttpError(400, 'A valid review decision and reason are required');
    const [evaluation] = await query('SELECT result FROM organ_matching_evaluations WHERE id = ?', [evaluationId]);
    if (!evaluation) throw new HttpError(404, 'Matching evaluation not found');
    const result = typeof evaluation.result === 'string' ? JSON.parse(evaluation.result) : evaluation.result;
    const candidates = [...(result.logistics_candidates || []), ...(result.routing_pending || [])];
    if (!candidates.some((candidate) => candidate.centre_id === centreId))
        throw new HttpError(400, 'Review decisions can only be recorded for a verified logistics candidate');
    await withTransaction(async (q) => {
        const saved = await q(
            'INSERT INTO organ_matching_decisions (evaluation_id, centre_id, reviewer_id, decision, reason) VALUES (?, ?, ?, ?, ?)',
            [evaluationId, centreId, req.user.id, decision, reason]);
        await audit(req, 'organ.match_decision', { entityType: 'organ_matching_decision', entityId: saved.insertId,
            details: { evaluationId, decision } }, q);
    });
    res.status(201).json({ message: req.t('Review decision recorded; organ request status was not changed') });
}));

// Allowed forward status transitions for organ requests
const ALLOWED_STATUS_TRANSITIONS = {
    pending: ['approved', 'rejected'],
    approved: ['matched', 'rejected'],
    matched: ['transplanted', 'rejected'],
    transplanted: [],
    rejected: [],
};

// Get the current user's active organ pledge
router.get('/my-pledge', ah(async (req, res) => {
    const [pledge] = await query('SELECT * FROM organ_pledges WHERE user_id = ?', [req.user.id]);
    res.json({ pledge: pledge || null });
}));

// Create or update organ donation pledge
router.post('/pledge', ah(async (req, res) => {
    const body = req.body || {};
    const organs = Array.isArray(body.organs) ? body.organs.filter((o) => ORGAN_TYPES.includes(o)) : [];
    if (!organs.length) {
        throw new HttpError(400, 'Please select at least one organ or tissue to pledge');
    }

    const emergencyName = cleanText(body.emergency_contact_name, 120);
    if (!emergencyName) throw new HttpError(400, 'Emergency contact name is required');

    const emergencyPhone = phoneNumber(body.emergency_contact_phone);
    if (!emergencyPhone) throw new HttpError(400, 'A valid emergency contact phone is required');

    const emergencyRelation = cleanText(body.emergency_contact_relation, 60);
    if (!emergencyRelation) throw new HttpError(400, 'Emergency contact relation is required');

    const notes = cleanText(body.notes, 255);
    const pledgeDate = today();

    await query(
        `INSERT INTO organ_pledges (user_id, organs, emergency_contact_name, emergency_contact_phone, emergency_contact_relation, pledge_date, status, notes)
         VALUES (?, ?, ?, ?, ?, ?, 'active', ?)
         ON DUPLICATE KEY UPDATE
         organs = VALUES(organs),
         emergency_contact_name = VALUES(emergency_contact_name),
         emergency_contact_phone = VALUES(emergency_contact_phone),
         emergency_contact_relation = VALUES(emergency_contact_relation),
         status = 'active',
         notes = VALUES(notes),
         updated_at = CURRENT_TIMESTAMP`,
        [req.user.id, JSON.stringify(organs), emergencyName, emergencyPhone, emergencyRelation, pledgeDate, notes]
    );

    const [saved] = await query('SELECT * FROM organ_pledges WHERE user_id = ?', [req.user.id]);

    await audit(req, 'organ.pledged', {
        entityType: 'organ_pledge',
        entityId: saved.id,
        details: { organs: Array.isArray(organs) ? organs.join(', ') : organs, emergency_name: emergencyName },
    });

    await notifyRole('admin', {
        category: 'announcement',
        title: 'New organ pledge registered',
        message: '{name} has pledged organs: {organs}',
        vars: { name: req.user.name, organs: organs.join(', ') },
    });

    res.json({
        message: req.t('Organ pledge recorded'),
        pledge: saved,
    });
}));

// Revoke pledge
router.delete('/pledge', ah(async (req, res) => {
    await query('UPDATE organ_pledges SET status = "revoked", updated_at = CURRENT_TIMESTAMP WHERE user_id = ?', [req.user.id]);
    await audit(req, 'organ.revoked', { entityType: 'organ_pledge' });
    res.json({ message: req.t('Organ pledge revoked') });
}));

// List all pledges (admin view)
router.get('/pledges', requireRole('admin'), ah(async (_req, res) => {
    const pledges = await query(
        `SELECT p.id, p.user_id, p.organs, p.emergency_contact_name, p.emergency_contact_phone,
                p.emergency_contact_relation, p.pledge_date, p.status, p.notes, p.created_at,
                u.name, u.email, u.phone, u.blood_type, u.region
         FROM organ_pledges p
         JOIN users u ON u.id = p.user_id
         ORDER BY p.created_at DESC`
    );
    res.json({ pledges });
}));

// List organ match requests (recipient view or admin/bloodbank view)
router.get('/requests', ah(async (req, res) => {
    let requests;
    if (['admin', 'bloodbank'].includes(req.user.role)) {
        requests = await query(
            `SELECT r.*, u.name AS recipient_name, u.email AS recipient_email, u.phone AS recipient_phone
             FROM organ_requests r
             JOIN users u ON u.id = r.recipient_id
             ORDER BY r.created_at DESC`
        );
    } else if (req.user.role === 'recipient' || req.user.role === 'donor') {
        requests = await query(
            'SELECT * FROM organ_requests WHERE recipient_id = ? ORDER BY created_at DESC',
            [req.user.id]
        );
    } else {
        requests = [];
    }
    res.json({ requests });
}));

// Submit a new organ request (by recipient or admin)
router.post('/requests', requireRole('recipient', 'admin'), ah(async (req, res) => {
    const body = req.body || {};
    const hospital = cleanText(body.hospital, 150);
    if (!hospital) throw new HttpError(400, 'Hospital name is required');

    const district = cleanText(body.district || body.region, 80);
    if (!district) throw new HttpError(400, 'District is required');

    const organType = String(body.organ_type || '').toLowerCase();
    if (!ORGAN_TYPES.includes(organType)) {
        throw new HttpError(400, 'Invalid organ type');
    }

    const bloodType = body.blood_type;
    if (!BLOOD_TYPES.includes(bloodType)) {
        throw new HttpError(400, 'Invalid blood type');
    }

    const urgency = URGENCY.includes(body.urgency) ? body.urgency : 'normal';
    const patientName = cleanText(body.patient_name, 120);
    if (!patientName) throw new HttpError(400, 'Patient name is required');

    const doctorName = cleanText(body.doctor_name, 120);
    if (!doctorName) throw new HttpError(400, 'Doctor name is required');

    const doctorPhone = phoneNumber(body.doctor_phone);
    if (!doctorPhone) throw new HttpError(400, 'Doctor phone is required');

    const doctorRegNo = cleanText(body.doctor_reg_no, 40);
    const notes = cleanText(body.notes, 255);

    const result = await query(
        `INSERT INTO organ_requests (recipient_id, hospital, district, organ_type, blood_type, urgency, patient_name, doctor_name, doctor_phone, doctor_reg_no, status, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
        [req.user.id, hospital, district, organType, bloodType, urgency, patientName, doctorName, doctorPhone, doctorRegNo, notes]
    );

    const [created] = await query('SELECT * FROM organ_requests WHERE id = ?', [result.insertId]);

    await audit(req, 'organ.requested', {
        entityType: 'organ_request',
        entityId: result.insertId,
        details: { organ_type: organType, blood_type: bloodType, hospital, district, urgency },
    });

    await notifyRole('admin', {
        category: 'announcement',
        title: 'New organ match request',
        message: 'Organ request for {organ} ({urgency}) at {hospital}, {district}',
        vars: { organ: organType, urgency, hospital, district },
    });

    res.json({
        message: req.t('New organ request submitted'),
        request: created,
    });
}));

// Update organ request status (manager or blood bank)
router.put('/requests/:id/status', requireRole('admin', 'bloodbank'), ah(async (req, res) => {
    const id = parseId(req.params.id);
    const { status, rejection_reason: rejectionReason } = req.body || {};
    const validStatuses = ['pending', 'approved', 'matched', 'transplanted', 'rejected'];
    if (!validStatuses.includes(status)) {
        throw new HttpError(400, 'Invalid status');
    }

    const [request] = await query('SELECT * FROM organ_requests WHERE id = ?', [id]);
    if (!request) throw new HttpError(404, 'Organ request not found');

    // Enforce allowed status transitions
    const allowedNext = ALLOWED_STATUS_TRANSITIONS[request.status] || [];
    if (!allowedNext.includes(status)) {
        throw new HttpError(409, `Cannot transition organ request from ${request.status} to ${status}`);
    }

    const reason = cleanText(rejectionReason, 255);
    if (status === 'rejected' && !reason) {
        throw new HttpError(400, 'Rejection reason is required when rejecting an organ request');
    }

    await query(
        'UPDATE organ_requests SET status = ?, rejection_reason = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
        [status, status === 'rejected' ? reason : null, id]
    );

    await audit(req, 'organ.status_changed', {
        entityType: 'organ_request',
        entityId: id,
        details: { oldStatus: request.status, newStatus: status, reason },
    });

    await notify(request.recipient_id, {
        category: 'general',
        title: 'Organ request status updated',
        message: 'Your request for {organ} is now {status}.',
        vars: { organ: request.organ_type, status },
    });

    res.json({ message: req.t('Organ request status updated') });
}));

// Route calculation endpoint between two verified centres (decision-support only, never changes statuses)
router.post('/matching/route', requireRole(...STAFF_ROLES), ah(async (req, res) => {
    const originId = parseInputId(req.body?.origin_centre_id);
    const destinationId = parseInputId(req.body?.destination_centre_id);

    const [origin] = await query('SELECT id, latitude, longitude FROM organ_transplant_centres WHERE id = ? AND is_verified = 1', [originId]);
    const [destination] = await query('SELECT id, latitude, longitude FROM organ_transplant_centres WHERE id = ? AND is_verified = 1', [destinationId]);
    if (!origin || !destination) throw new HttpError(404, 'Verified transplant centre not found');

    const originCoords = normalizeCoordinates(origin.latitude, origin.longitude);
    const destCoords = normalizeCoordinates(destination.latitude, destination.longitude);
    if (!originCoords || !destCoords) {
        throw new HttpError(400, 'Verified hospital coordinates are missing or invalid');
    }

    const route = await routeFor({ ...originCoords, id: origin.id }, { ...destCoords, id: destination.id });
    const straightLine = haversineDistanceMeters(originCoords, destCoords);
    const externalMapUrl = generateExternalMapUrl(originCoords, destCoords);

    res.json({
        origin_id: origin.id,
        destination_id: destination.id,
        route,
        straight_line_meters: straightLine,
        external_map_url: externalMapUrl,
    });
}));

// List authorized organ transports
router.get('/transports', requireRole(...STAFF_ROLES), ah(async (req, res) => {
    const ownOnly = req.user.role === 'bloodbank';
    const transports = await query(
        `SELECT t.id, t.request_id, t.origin_centre_id, t.destination_centre_id,
                t.authorized_by, t.authorized_at, t.status, t.status_history, t.notes, t.created_at,
                r.organ_type, r.blood_type, r.urgency, r.status AS request_status,
                uo.name AS origin_name, co.latitude AS origin_lat, co.longitude AS origin_lng,
                ud.name AS destination_name, cd.latitude AS destination_lat, cd.longitude AS destination_lng,
                ua.name AS authorizer_name
         FROM organ_transports t
         JOIN organ_requests r ON r.id = t.request_id
         JOIN organ_transplant_centres co ON co.id = t.origin_centre_id
         JOIN users uo ON uo.id = co.user_id
         JOIN organ_transplant_centres cd ON cd.id = t.destination_centre_id
         JOIN users ud ON ud.id = cd.user_id
         JOIN users ua ON ua.id = t.authorized_by
         ${ownOnly ? 'WHERE co.user_id = ? OR cd.user_id = ?' : ''}
         ORDER BY t.created_at DESC LIMIT 100`,
        ownOnly ? [req.user.id, req.user.id] : []
    );
    res.json({
        transports: transports.map((t) => ({
            ...t,
            status_history: typeof t.status_history === 'string' ? JSON.parse(t.status_history) : (t.status_history || []),
        })),
    });
}));

// Authorize organ transport for an approved/matched organ request
router.post('/transports', requireRole(...STAFF_ROLES), ah(async (req, res) => {
    const body = req.body || {};
    const requestId = parseInputId(body.request_id);
    const originCentreId = parseInputId(body.origin_centre_id);
    const destinationCentreId = parseInputId(body.destination_centre_id);
    const notes = cleanText(body.notes, 500);

    const [request] = await query('SELECT id, organ_type, status FROM organ_requests WHERE id = ?', [requestId]);
    if (!request) throw new HttpError(404, 'Organ request not found');

    if (!['approved', 'matched'].includes(request.status)) {
        throw new HttpError(400, 'Organ transport can only be authorized for an approved or matched organ request');
    }

    const [origin] = await query(
        `SELECT c.id, c.user_id, c.latitude, c.longitude, c.is_verified, c.retrieval_authorized, u.name,
                (c.authorization_expires_on IS NOT NULL AND c.authorization_expires_on >= CURRENT_DATE()) AS auth_current
         FROM organ_transplant_centres c JOIN users u ON u.id = c.user_id WHERE c.id = ?`, [originCentreId]);
    if (!origin || !origin.is_verified || !origin.retrieval_authorized || !origin.auth_current) {
        throw new HttpError(400, 'Origin hospital must be a verified and authorized retrieval centre');
    }

    const [destination] = await query(
        `SELECT c.id, c.user_id, c.latitude, c.longitude, c.is_verified, c.transplant_authorized, u.name,
                (c.authorization_expires_on IS NOT NULL AND c.authorization_expires_on >= CURRENT_DATE()) AS auth_current
         FROM organ_transplant_centres c JOIN users u ON u.id = c.user_id WHERE c.id = ?`, [destinationCentreId]);
    if (!destination || !destination.is_verified || !destination.transplant_authorized || !destination.auth_current) {
        throw new HttpError(400, 'Destination hospital must be a verified and authorized transplant centre');
    }

    const originCoords = normalizeCoordinates(origin.latitude, origin.longitude);
    const destCoords = normalizeCoordinates(destination.latitude, destination.longitude);
    if (!originCoords || !destCoords) {
        throw new HttpError(400, 'Verified origin and destination hospital coordinates are required for transport routing');
    }

    if (req.user.role === 'bloodbank' && origin.user_id !== req.user.id && destination.user_id !== req.user.id) {
        throw new HttpError(403, 'You can only authorize transports involving your own registered hospital');
    }

    const statusHistory = [{
        status: 'authorized',
        changed_by: req.user.id,
        changed_by_name: req.user.name,
        changed_at: new Date().toISOString(),
        notes: notes || 'Organ transport authorized',
    }];

    const transportId = await withTransaction(async (q) => {
        const result = await q(
            `INSERT INTO organ_transports (request_id, origin_centre_id, destination_centre_id, authorized_by, authorized_at, status, status_history, notes)
             VALUES (?, ?, ?, ?, UTC_TIMESTAMP(), 'authorized', ?, ?)`,
            [requestId, originCentreId, destinationCentreId, req.user.id, JSON.stringify(statusHistory), notes || null]
        );
        await audit(req, 'organ.transport_authorized', {
            entityType: 'organ_transport',
            entityId: result.insertId,
            details: { requestId, originName: origin.name, destinationName: destination.name, originId: originCentreId, destinationId: destinationCentreId },
        }, q);
        return result.insertId;
    });

    res.status(201).json({
        message: req.t('Organ transport authorized'),
        transport_id: transportId,
    });
}));

// Update transport transit status
router.patch('/transports/:id/status', requireRole(...STAFF_ROLES), ah(async (req, res) => {
    const id = parseId(req.params.id);
    const { status, notes: rawNotes } = req.body || {};
    const notes = cleanText(rawNotes, 500);

    const [transport] = await query(
        `SELECT t.*, co.user_id AS origin_user_id, cd.user_id AS dest_user_id
         FROM organ_transports t
         JOIN organ_transplant_centres co ON co.id = t.origin_centre_id
         JOIN organ_transplant_centres cd ON cd.id = t.destination_centre_id
         WHERE t.id = ?`, [id]);
    if (!transport) throw new HttpError(404, 'Organ transport record not found');

    if (req.user.role === 'bloodbank' && transport.origin_user_id !== req.user.id && transport.dest_user_id !== req.user.id) {
        throw new HttpError(403, 'You can only update transport status for your own hospital');
    }

    const ALLOWED_TRANSPORT_TRANSITIONS = {
        authorized: ['in_transit', 'cancelled'],
        in_transit: ['delivered', 'cancelled'],
        delivered: [],
        cancelled: [],
    };

    const allowed = ALLOWED_TRANSPORT_TRANSITIONS[transport.status] || [];
    if (!allowed.includes(status)) {
        throw new HttpError(409, `Cannot transition transport from ${transport.status} to ${status}`);
    }

    const history = typeof transport.status_history === 'string'
        ? JSON.parse(transport.status_history || '[]')
        : (transport.status_history || []);
    history.push({
        status,
        changed_by: req.user.id,
        changed_by_name: req.user.name,
        changed_at: new Date().toISOString(),
        notes: notes || null,
    });

    await withTransaction(async (q) => {
        await q(
            'UPDATE organ_transports SET status = ?, status_history = ?, notes = IFNULL(?, notes) WHERE id = ?',
            [status, JSON.stringify(history), notes || null, id]
        );
        await audit(req, 'organ.transport_status_changed', {
            entityType: 'organ_transport',
            entityId: id,
            details: { transportId: id, requestId: transport.request_id, status, oldStatus: transport.status },
        }, q);
    });

    res.json({ message: req.t('Transport status updated'), status });
}));

// Retrieve road route and status for an authorized transport without altering workflow status
router.get('/transports/:id/route', requireRole(...STAFF_ROLES), ah(async (req, res) => {
    const id = parseId(req.params.id);
    const [transport] = await query(
        `SELECT t.id, t.request_id, t.origin_centre_id, t.destination_centre_id, t.status, t.status_history, t.authorized_at,
                uo.name AS origin_name, co.latitude AS origin_lat, co.longitude AS origin_lng, co.user_id AS origin_user_id,
                ud.name AS destination_name, cd.latitude AS destination_lat, cd.longitude AS destination_lng, cd.user_id AS dest_user_id
         FROM organ_transports t
         JOIN organ_transplant_centres co ON co.id = t.origin_centre_id
         JOIN users uo ON uo.id = co.user_id
         JOIN organ_transplant_centres cd ON cd.id = t.destination_centre_id
         JOIN users ud ON ud.id = cd.user_id
         WHERE t.id = ?`, [id]);
    if (!transport) throw new HttpError(404, 'Organ transport record not found');

    if (req.user.role === 'bloodbank' && transport.origin_user_id !== req.user.id && transport.dest_user_id !== req.user.id) {
        throw new HttpError(403, 'Forbidden');
    }

    const originCoords = normalizeCoordinates(transport.origin_lat, transport.origin_lng);
    const destCoords = normalizeCoordinates(transport.destination_lat, transport.destination_lng);
    if (!originCoords || !destCoords) {
        throw new HttpError(400, 'Verified hospital coordinates are missing or invalid');
    }

    const route = await routeFor({ ...originCoords, id: transport.origin_centre_id }, { ...destCoords, id: transport.destination_centre_id });
    const straightLine = haversineDistanceMeters(originCoords, destCoords);
    const externalMapUrl = generateExternalMapUrl(originCoords, destCoords);

    res.json({
        transport_id: transport.id,
        request_id: transport.request_id,
        origin: { id: transport.origin_centre_id, name: transport.origin_name, ...originCoords },
        destination: { id: transport.destination_centre_id, name: transport.destination_name, ...destCoords },
        route,
        straight_line_meters: straightLine,
        external_map_url: externalMapUrl,
        transport_status: transport.status,
        status_history: typeof transport.status_history === 'string' ? JSON.parse(transport.status_history) : (transport.status_history || []),
    });
}));

export default router;
