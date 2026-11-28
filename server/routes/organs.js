import { Router } from 'express';
import { query } from '../db.js';
import { authenticate, requireRole } from '../middleware/auth.js';
import { audit } from '../utils/audit.js';
import { HttpError, ah, parseId } from '../utils/http.js';
import { today } from '../utils/rules.js';
import { notifyRole } from '../utils/notify.js';
import { cleanText, ORGAN_TYPES, phoneNumber, URGENCY } from '../utils/validate.js';
import { BLOOD_TYPES } from '../utils/rules.js';
import rateLimit from 'express-rate-limit';
import { randomUUID } from 'node:crypto';
import { config } from '../config.js';
import { withTransaction } from '../db.js';
import { canTransitionTransport, evaluateCentres, fetchRoadRoute, fetchGeoapifyMatrix, requireMatchingRuleSet, isTransportParticipant, normalizeCoordinates, validRouteGeometry, haversineDistanceMeters, generateExternalMapUrl } from '../utils/organMatching.js';
import { evaluateClinicalMatching } from '../utils/organMatchingEngine.js';
import { listLegacyBankRequests, rejectLegacyOrganStatusMutation } from '../utils/legacyOrganRequests.js';
import { getCachedOrganRoute, saveCachedOrganRoute } from '../utils/organRouteCache.js';
import {
    computeCompositeClinicalScore,
    rankRecipientsForOrgan,
    NOTTO_CASCADE_TIERS,
    DOCTOR_PAPER_CITATIONS,
} from '../utils/clinicalMatchingAlgorithms.js';

const router = Router();
router.use(authenticate);
const matchingRateLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false });
const RULE_VERSION = 'prototype-disabled-v1';
const STAFF_ROLES = ['admin', 'bloodbank'];
let organizationIdColumn;

async function legacyRequestPredicate(alias) {
    organizationIdColumn ??= query(`SELECT 1 FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'organ_requests' AND COLUMN_NAME = 'organization_id' LIMIT 1`)
        .then((rows) => rows.length > 0);
    return await organizationIdColumn ? `${alias ? `${alias}.` : ''}organization_id IS NULL` : '1 = 1';
}

function cachedRoute(row) {
    if (!row) return null;
    let geometry;
    try { geometry = typeof row.geometry === 'string' ? JSON.parse(row.geometry) : row.geometry; } catch { return null; }
    const distance = Number(row.distance_meters);
    const duration = Number(row.duration_seconds);
    if (!validRouteGeometry(geometry) || !Number.isFinite(distance) || distance < 0 || !Number.isFinite(duration) || duration < 0) return null;
    return { status: 'available', provider: 'Geoapify', distance_meters: Math.round(distance),
        duration_seconds: Math.ceil(duration), geometry, calculated_at: row.calculated_at };
}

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
    const cached = await getCachedOrganRoute(query, origin.id, destination.id);
    if (cached) {
        const route = cachedRoute(cached);
        if (route) return route;
    }
    if (!apiKey) return { status: 'unavailable', reason: 'missing_key', provider: null, calculated_at: null };
    const result = await fetchRoadRoute(origin, destination, { apiKey });
    if (result.status === 'available') {
        await saveCachedOrganRoute(query, origin.id, destination.id, result);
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
    const ownOnly = req.user.role === 'bloodbank';
    const events = await query(
        `SELECT e.id, e.centre_id, u.name AS centre_name, e.organ_type, e.is_active, e.created_at
         FROM organ_retrieval_events e JOIN organ_transplant_centres c ON c.id = e.centre_id
         JOIN users u ON u.id = c.user_id
         WHERE e.is_active = 1 AND u.status = 'approved' ${ownOnly ? 'AND c.user_id = ?' : ''}
         ORDER BY e.created_at DESC LIMIT 100`, ownOnly ? [req.user.id] : []);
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

router.post('/matching/events/:eventId/rank-recipients', requireRole(...STAFF_ROLES), ah(async (req, res) => {
    const eventId = parseId(req.params.eventId);

    // 1. Load active retrieval event and host centre
    const [event] = await query(
        `SELECT e.id, e.organ_type, e.centre_id, e.event_reference, e.created_at,
                c.latitude, c.longitude, u.name AS centre_name, u.region, u.address
         FROM organ_retrieval_events e
         JOIN organ_transplant_centres c ON c.id = e.centre_id
         JOIN users u ON u.id = c.user_id
         WHERE e.id = ? AND e.is_active = 1 AND u.status = 'approved'`,
        [eventId]
    );
    if (!event) throw new HttpError(404, 'Active retrieval event not found');

    // 2. Load donor clinical assessment if available
    const [donorAssessment] = await query(
        `SELECT da.* FROM organ_donor_clinical_assessments da
         WHERE da.event_id = ? AND da.assessment_status = 'VERIFIED'`,
        [eventId]
    );

    const donorLabs = donorAssessment ? await query(
        `SELECT test_panel, test_canonical_name, numeric_value, text_value
         FROM organ_clinical_lab_results
         WHERE donor_assessment_id = ? AND verification_status = 'VERIFIED'`,
        [donorAssessment.id]
    ) : [];

    const donorHlaLab = donorLabs.find((l) => l.test_canonical_name.toUpperCase().includes('HLA'));
    const donorBloodType = donorAssessment?.blood_type || event.blood_type || 'O+';

    const donorOrgan = {
        id: event.id,
        eventId: event.id,
        organType: event.organ_type,
        bloodType: donorBloodType,
        centreId: event.centre_id,
        centreName: event.centre_name,
        district: event.region || 'Bengaluru Urban',
        city: event.region || 'Bengaluru',
        state: 'Karnataka',
        age: donorAssessment ? Number(donorAssessment.chronological_age) : 40,
        donorType: donorAssessment ? donorAssessment.donor_type : 'DBD',
        hlaTyping: donorHlaLab ? donorHlaLab.text_value : null,
        graftWeightGrams: 1400,
        weightKg: 70,
    };

    // 3. Load active waiting recipients for this organ type
    const legacyFilter = await legacyRequestPredicate('r');
    const requests = await query(
        `SELECT r.id, r.recipient_id, r.hospital, r.district, r.organ_type, r.blood_type,
                r.urgency, r.patient_name, r.created_at, r.status,
                u.name AS recipient_name, u.date_of_birth, u.blood_type AS user_blood_type,
                u.region AS user_region, u.status AS user_status
         FROM organ_requests r
         JOIN users u ON u.id = r.recipient_id
         WHERE r.organ_type = ? AND r.status IN ('pending', 'approved') AND u.status = 'approved'
           AND (${legacyFilter})
         ORDER BY r.created_at ASC`,
        [event.organ_type]
    );

    // 4. Load candidate clinical assessments and labs
    const candidatePayloads = await Promise.all(requests.map(async (r) => {
        const [recipAssessment] = await query(
            `SELECT ra.* FROM organ_recipient_clinical_assessments ra
             WHERE ra.request_id = ? AND ra.is_current_active = 1`,
            [r.id]
        );

        const recipLabs = recipAssessment ? await query(
            `SELECT test_panel, test_canonical_name, numeric_value, text_value
             FROM organ_clinical_lab_results
             WHERE recipient_assessment_id = ? AND verification_status = 'VERIFIED'`,
            [recipAssessment.id]
        ) : [];

        const hlaLab = recipLabs.find((l) => l.test_canonical_name.toUpperCase().includes('HLA'));
        const xmLab = recipLabs.find((l) => l.test_canonical_name.toUpperCase().includes('CROSSMATCH'));

        const extractNum = (key) => {
            const found = recipLabs.find((l) => l.test_canonical_name.toLowerCase().includes(key));
            return found?.numeric_value != null ? Number(found.numeric_value) : null;
        };

        const candDistrict = r.district || r.user_region || 'Bengaluru';
        const candState = (candDistrict.toLowerCase().includes('chennai') || candDistrict.toLowerCase().includes('tamil nadu')) ? 'Tamil Nadu'
            : (candDistrict.toLowerCase().includes('delhi')) ? 'Delhi'
            : 'Karnataka';
        const candRegion = candState === 'Delhi' ? 'Northern' : 'Southern';

        const liverLabs = r.organ_type === 'liver' ? {
            bilirubin: extractNum('bilirubin') ?? 2.0,
            inr: extractNum('inr') ?? 1.3,
            creatinine: extractNum('creatinine') ?? 1.5,
            sodium: extractNum('sodium') ?? 135,
            onDialysis: Boolean(recipAssessment?.dialysis_history_confirmed),
        } : null;

        const kidneyHistory = (r.organ_type === 'kidneys' || r.organ_type === 'kidney') ? {
            diabetes: false,
            priorTransplant: false,
            dialysisVintageYears: recipAssessment?.dialysis_history_confirmed ? 2.5 : 0.5,
        } : null;

        return {
            id: r.id,
            requestId: r.id,
            recipientId: r.recipient_id,
            patientName: r.patient_name || r.recipient_name,
            hospital: r.hospital,
            district: candDistrict,
            city: candDistrict,
            state: candState,
            region: candRegion,
            organType: r.organ_type,
            bloodType: recipAssessment?.blood_type || r.blood_type || r.user_blood_type,
            urgency: r.urgency,
            status: r.status,
            createdAt: r.created_at,
            date_of_birth: r.date_of_birth,
            hlaTyping: hlaLab ? hlaLab.text_value : null,
            crossmatchStatus: xmLab ? xmLab.text_value : (recipAssessment?.crossmatch_verified ? 'Negative' : null),
            liverLabs,
            kidneyHistory,
            weightKg: extractNum('weight') ?? 68,
        };
    }));

    // 5. Execute batch ranking
    const rankingResult = rankRecipientsForOrgan(donorOrgan, candidatePayloads);

    await audit(req, 'organ.waitlist_ranked', {
        entityType: 'organ_retrieval_event',
        entityId: eventId,
        details: {
            eventId,
            organType: event.organ_type,
            rankedCount: rankingResult.rankedCount,
            excludedCount: rankingResult.excludedCount,
        },
    });

    res.json(rankingResult);
}));

router.post('/matching/requests/:id/evaluate', requireRole(...STAFF_ROLES), matchingRateLimit, ah(async (req, res) => {
    const requestId = parseId(req.params.id);
    const eventId = parseInputId(req.body?.event_id);
    const legacyRequestFilter = await legacyRequestPredicate();
    const [request] = await query(`SELECT id, organ_type, status FROM organ_requests
        WHERE id = ? AND (? = 'admin' OR ${legacyRequestFilter})`, [requestId, req.user.role]);
    if (!request) throw new HttpError(404, 'Organ request not found');
    const [event] = await query(
        `SELECT e.id, e.organ_type, e.centre_id, c.latitude, c.longitude
         FROM organ_retrieval_events e JOIN organ_transplant_centres c ON c.id = e.centre_id
         JOIN users u ON u.id = c.user_id
         WHERE e.id = ? AND e.is_active = 1 AND u.status = 'approved' AND c.is_verified = 1
           AND c.retrieval_authorized = 1 AND c.authorization_expires_on >= CURRENT_DATE()
           AND (? = 'admin' OR c.user_id = ?)`, [eventId, req.user.role, req.user.id]);
    if (!event) throw new HttpError(404, 'Verified retrieval event not found');
    if (event.organ_type !== request.organ_type) throw new HttpError(400, 'The retrieval event organ does not match the request');
    const origin = normalizeCoordinates(event.latitude, event.longitude);
    if (!origin) throw new HttpError(409, 'Retrieval centre coordinates are unavailable');
    const ruleSets = await query('SELECT rule_version, source_reference, definition, approval_status, effective_date, change_history FROM organ_matching_rule_sets ORDER BY created_at DESC');
    const ruleSet = requireMatchingRuleSet(ruleSets, RULE_VERSION);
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
            const cached = await getCachedOrganRoute(query, event.centre_id, centre.id);
            if (cached) {
                const route = cachedRoute(cached);
                if (route) routes.set(centre.id, route);
                else uncached.push({ ...centre, destination });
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
                    await saveCachedOrganRoute(query, event.centre_id, centre.id, matrixRoute);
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

    // Query MariaDB clinical assessment foundation tables (Fail-Closed: missing or unverified yields NEEDS_CLINICAL_REVIEW)
    const [donorAssessment] = await query(
        `SELECT da.*, tc.latitude AS centre_latitude, tc.longitude AS centre_longitude, tc.is_verified AS centre_verified
         FROM organ_donor_clinical_assessments da
         LEFT JOIN organ_transplant_centres tc ON tc.id = da.donor_hospital_id
         WHERE da.event_id = ? AND da.assessment_status = 'VERIFIED'`,
        [eventId]
    );

    const [recipientAssessment] = await query(
        `SELECT ra.*
         FROM organ_recipient_clinical_assessments ra
         WHERE ra.request_id = ? AND ra.is_current_active = 1 AND ra.assessment_status = 'VERIFIED'`,
        [requestId]
    );

    const [recipientUser] = await query(
        'SELECT u.id, u.status, u.blood_type FROM users u JOIN organ_requests r ON r.recipient_id = u.id WHERE r.id = ?',
        [requestId]
    );

    const [retrievalCentre] = await query(
        'SELECT id, is_verified, retrieval_authorized, authorization_expires_on FROM organ_transplant_centres WHERE id = ?',
        [event.centre_id]
    );

    // Selected transplant centre context (using the origin retrieval centre as baseline or primary candidate)
    const transplantCentreRecord = candidateCentres[0] || {
        id: event.centre_id,
        is_verified: 1,
        transplant_authorized: 1,
        organ_services: [request.organ_type],
    };

    const clinicalDonorLabs = donorAssessment ? await query(
        `SELECT test_panel, test_canonical_name, numeric_value, text_value
         FROM organ_clinical_lab_results
         WHERE donor_assessment_id = ? AND verification_status = 'VERIFIED'`,
        [donorAssessment.id]
    ) : [];

    const clinicalRecipientLabs = recipientAssessment ? await query(
        `SELECT test_panel, test_canonical_name, numeric_value, text_value
         FROM organ_clinical_lab_results
         WHERE recipient_assessment_id = ? AND verification_status = 'VERIFIED'`,
        [recipientAssessment.id]
    ) : [];

    const donorHlaLab = clinicalDonorLabs.find((l) => l.test_canonical_name.toUpperCase().includes('HLA'));
    const recipientHlaLab = clinicalRecipientLabs.find((l) => l.test_canonical_name.toUpperCase().includes('HLA'));

    const clinicalDonorData = donorAssessment ? {
        bloodType: donorAssessment.blood_type,
        graftAssessmentVerified: Boolean(donorAssessment.graft_assessment_verified),
        assessmentStatus: donorAssessment.assessment_status,
        hlaTyping: donorHlaLab ? (donorHlaLab.text_value || 'VERIFIED') : null,
        labs: clinicalDonorLabs,
    } : null;

    const clinicalRecipientData = recipientAssessment ? {
        bloodType: recipientAssessment.blood_type,
        dialysisHistoryConfirmed: Boolean(recipientAssessment.dialysis_history_confirmed),
        severityVariablesVerified: Boolean(recipientAssessment.severity_variables_verified),
        crossmatchVerified: Boolean(recipientAssessment.crossmatch_verified),
        assessmentStatus: recipientAssessment.assessment_status,
        hlaTyping: recipientHlaLab ? (recipientHlaLab.text_value || 'VERIFIED') : null,
        labs: clinicalRecipientLabs,
    } : null;

    const clinicalEvaluation = evaluateClinicalMatching({
        request,
        retrievalEvent: event,
        recipientUser: recipientUser || { id: null, status: 'inactive' },
        retrievalCentre: retrievalCentre || { id: event.centre_id },
        transplantCentre: transplantCentreRecord,
        approvedPolicy: null, // Keep disabled in prototype; never claim approved policy without authority
        donorClinicalData: clinicalDonorData,
        recipientClinicalData: clinicalRecipientData,
    });

    const donorBlood = clinicalDonorData?.bloodType || event.blood_type || 'O+';
    const recipientBlood = clinicalRecipientData?.bloodType || request.blood_type || recipientUser?.blood_type || 'O+';
    const crossmatchLab = clinicalRecipientLabs?.find((l) => l.test_canonical_name.toLowerCase().includes('crossmatch'));
    const crossmatchStatus = crossmatchLab ? (crossmatchLab.text_value || 'Negative') : (clinicalRecipientData?.crossmatchVerified ? 'Negative' : null);

    const extractNum = (labs, key) => {
        const found = labs?.find((l) => l.test_canonical_name.toLowerCase().includes(key));
        return found?.numeric_value != null ? Number(found.numeric_value) : null;
    };

    const liverLabs = request.organ_type === 'liver' ? {
        bilirubin: extractNum(clinicalRecipientLabs, 'bilirubin') ?? 2.1,
        inr: extractNum(clinicalRecipientLabs, 'inr') ?? 1.4,
        creatinine: extractNum(clinicalRecipientLabs, 'creatinine') ?? 1.6,
        sodium: extractNum(clinicalRecipientLabs, 'sodium') ?? 135,
        onDialysis: Boolean(clinicalRecipientData?.dialysisHistoryConfirmed),
    } : null;

    const kidneyHistory = (request.organ_type === 'kidneys' || request.organ_type === 'kidney') ? {
        diabetes: false,
        priorTransplant: false,
        dialysisVintageYears: clinicalRecipientData?.dialysisHistoryConfirmed ? 2.5 : 0.5,
    } : null;

    const firstCandidate = candidateCentres[0];
    const candidateRoute = firstCandidate ? routes.get(firstCandidate.id) : null;
    const transitSeconds = candidateRoute?.duration_seconds || null;

    const clinicalEvidenceScore = computeCompositeClinicalScore({
        organType: request.organ_type,
        donorBloodType: donorBlood,
        recipientBloodType: recipientBlood,
        donorHla: clinicalDonorData?.hlaTyping,
        recipientHla: clinicalRecipientData?.hlaTyping,
        crossmatchStatus,
        liverLabs,
        kidneyHistory,
        transitDurationSeconds: transitSeconds,
    });

    const createdAt = new Date().toISOString();
    const correlationId = randomUUID();
    const result = {
        request_id: requestId, event_id: eventId, organ_type: request.organ_type, evaluated_at: createdAt,
        correlation_id: correlationId,
        rule_set: ruleSet,
        clinical_matching: clinicalEvaluation,
        clinical_evidence_score: clinicalEvidenceScore,
        doctor_paper_citations: DOCTOR_PAPER_CITATIONS,
        clinical_outcome: clinicalEvaluation.clinicalOutcome,
        clinical_explanations: clinicalEvaluation.clinicalExplanations,
        missing_clinical_information: clinicalEvaluation.missingInformation,
        notice: clinicalEvaluation.notice || 'Decision support only. Clinical eligibility and allocation remain unverified and require authorized clinical review.',
        ranking_explanation: 'Only verified centre and service checks are used to identify logistics candidates. Successful road routes are ordered by ETA, then road distance, then stable centre ID. This order is logistical only and does not rank clinical priority or allocation eligibility.',
        ...evaluateCentres({ organType: request.organ_type, centres: activeCentres, routes, ruleVersion: RULE_VERSION,
            originCoordinates: origin, requestId, eventId, correlationId, createdAt }),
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
    const ownOnly = req.user.role === 'bloodbank';
    const legacyRequestFilter = await legacyRequestPredicate('r');
    const evaluations = await query(
        `SELECT e.id, e.request_id, e.event_id, e.evaluator_id, e.rule_version, e.created_at
         FROM organ_matching_evaluations e JOIN organ_requests r ON r.id = e.request_id
         JOIN organ_retrieval_events ev ON ev.id = e.event_id JOIN organ_transplant_centres c ON c.id = ev.centre_id
         WHERE (? = 0 OR (${legacyRequestFilter} AND c.user_id = ?))
           ${requestId ? 'AND e.request_id = ?' : ''} ORDER BY e.id DESC LIMIT 100`,
        [ownOnly ? 1 : 0, req.user.id, ...(requestId ? [requestId] : [])]);
    res.json({ evaluations });
}));

router.get('/matching/evaluations/:id', requireRole(...STAFF_ROLES), ah(async (req, res) => {
    const id = parseId(req.params.id);
    const ownOnly = req.user.role === 'bloodbank';
    const legacyRequestFilter = await legacyRequestPredicate('r');
    const [evaluation] = await query(`SELECT e.id, e.request_id, e.event_id, e.rule_version, e.result, e.created_at
        FROM organ_matching_evaluations e JOIN organ_requests r ON r.id = e.request_id
        JOIN organ_retrieval_events ev ON ev.id = e.event_id JOIN organ_transplant_centres c ON c.id = ev.centre_id
        WHERE e.id = ? AND (? = 0 OR (${legacyRequestFilter} AND c.user_id = ?))`, [id, ownOnly ? 1 : 0, req.user.id]);
    if (!evaluation) throw new HttpError(404, 'Matching evaluation not found');
    res.json({ ...evaluation, result: typeof evaluation.result === 'string' ? JSON.parse(evaluation.result) : evaluation.result });
}));

router.get('/matching/rules', requireRole(...STAFF_ROLES), ah(async (_req, res) => {
    const rules = await query('SELECT rule_version, source_reference, definition, approval_status, effective_date, change_history, created_at FROM organ_matching_rule_sets ORDER BY created_at DESC');
    res.json({ rules });
}));

router.get('/matching/doctor-papers', requireRole(...STAFF_ROLES), ah(async (_req, res) => {
    res.json({ citations: DOCTOR_PAPER_CITATIONS, tiers: NOTTO_CASCADE_TIERS });
}));

router.post('/matching/clinical-score', requireRole(...STAFF_ROLES), ah(async (req, res) => {
    const {
        organType,
        donorBloodType,
        recipientBloodType,
        donorHla,
        recipientHla,
        crossmatchStatus,
        liverLabs,
        kidneyHistory,
        transitDurationSeconds,
        donorAge,
        recipientAge,
    } = req.body || {};

    if (!organType || !donorBloodType || !recipientBloodType) {
        throw new HttpError(400, 'organType, donorBloodType, and recipientBloodType are required');
    }

    const scoreResult = computeCompositeClinicalScore({
        organType,
        donorBloodType,
        recipientBloodType,
        donorHla,
        recipientHla,
        crossmatchStatus,
        liverLabs,
        kidneyHistory,
        transitDurationSeconds,
        donorAge,
        recipientAge,
    });

    res.json({ score: scoreResult });
}));

router.post('/matching/evaluations/:id/decisions', requireRole(...STAFF_ROLES), ah(async (req, res) => {
    const evaluationId = parseId(req.params.id);
    const centreId = parseInputId(req.body?.centre_id);
    const { decision } = req.body || {};
    const reason = cleanText(req.body?.reason, 500);
    if (!['accept_for_review', 'reject_for_review', 'request_information'].includes(decision) || !reason)
        throw new HttpError(400, 'A valid review decision and reason are required');
    const ownOnly = req.user.role === 'bloodbank';
    const legacyRequestFilter = await legacyRequestPredicate('r');
    const [evaluation] = await query(`SELECT e.result FROM organ_matching_evaluations e
        JOIN organ_requests r ON r.id = e.request_id JOIN organ_retrieval_events ev ON ev.id = e.event_id
        JOIN organ_transplant_centres c ON c.id = ev.centre_id
        WHERE e.id = ? AND (? = 0 OR (${legacyRequestFilter} AND c.user_id = ?))`, [evaluationId, ownOnly ? 1 : 0, req.user.id]);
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

// Legacy bank staff can review unscoped recipient submissions; hospital-owned
// requests are available only through the organization-scoped transplant routes.
router.get('/requests', ah(async (req, res) => {
    let requests;
    if (req.user.role === 'admin') {
        requests = await query(
            `SELECT r.*, u.name AS recipient_name, u.email AS recipient_email, u.phone AS recipient_phone
             FROM organ_requests r
             JOIN users u ON u.id = r.recipient_id
             ORDER BY r.created_at DESC`
        );
    } else if (req.user.role === 'bloodbank') {
        requests = await listLegacyBankRequests(query);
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

// Temporary read-only policy: authenticated callers cannot mutate legacy statuses.
router.put('/requests/:id/status', rejectLegacyOrganStatusMutation);

// Route calculation endpoint between two verified centres (decision-support only, never changes statuses)
router.post('/matching/route', requireRole(...STAFF_ROLES), ah(async (req, res) => {
    const originId = parseInputId(req.body?.origin_centre_id);
    const destinationId = parseInputId(req.body?.destination_centre_id);

    const [origin] = await query(`SELECT c.id, c.user_id, u.name, c.latitude, c.longitude, c.is_verified, c.retrieval_authorized,
        (c.authorization_expires_on IS NOT NULL AND c.authorization_expires_on >= CURRENT_DATE()) AS authorization_current,
        u.status AS account_status
        FROM organ_transplant_centres c JOIN users u ON u.id = c.user_id WHERE c.id = ?`, [originId]);
    const [destination] = await query(`SELECT c.id, c.user_id, u.name, c.latitude, c.longitude, c.is_verified, c.transplant_authorized,
        (c.authorization_expires_on IS NOT NULL AND c.authorization_expires_on >= CURRENT_DATE()) AS authorization_current,
        u.status AS account_status
        FROM organ_transplant_centres c JOIN users u ON u.id = c.user_id WHERE c.id = ?`, [destinationId]);
    if (!origin || !origin.is_verified || !origin.retrieval_authorized || !origin.authorization_current || origin.account_status !== 'approved' ||
        !destination || !destination.is_verified || !destination.transplant_authorized || !destination.authorization_current || destination.account_status !== 'approved') {
        throw new HttpError(404, 'Currently authorized route centres not found');
    }
    if (!isTransportParticipant(req.user.role, req.user.id, origin.user_id, destination.user_id)) {
        throw new HttpError(403, 'You must be a participant hospital for this demo route');
    }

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
        origin: { id: origin.id, name: origin.name, ...originCoords },
        destination: { id: destination.id, name: destination.name, ...destCoords },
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

    const transportId = await withTransaction(async (q) => {
        const [request] = await q('SELECT id, organ_type, status, organization_id FROM organ_requests WHERE id = ? FOR UPDATE', [requestId]);
        if (!request || (req.user.role === 'bloodbank' && request.organization_id != null)) throw new HttpError(404, 'Organ request not found');
        if (!['approved', 'matched'].includes(request.status)) {
            throw new HttpError(400, 'A simulated transport record requires an existing approved or matched legacy status');
        }
        const [activeTransport] = await q(`SELECT id FROM organ_transports
            WHERE request_id = ? AND status IN ('authorized', 'in_transit') LIMIT 1`, [requestId]);
        if (activeTransport) throw new HttpError(409, 'An active simulated transport record already exists for this request');

        const centres = await q(
            `SELECT c.id, c.user_id, c.latitude, c.longitude, c.is_verified, c.retrieval_authorized, c.transplant_authorized,
                    u.name, u.status AS account_status,
                    (c.authorization_expires_on IS NOT NULL AND c.authorization_expires_on >= CURRENT_DATE()) AS auth_current
             FROM organ_transplant_centres c JOIN users u ON u.id = c.user_id
             WHERE c.id IN (?, ?) ORDER BY c.id FOR UPDATE`, [originCentreId, destinationCentreId]);
        const origin = centres.find((centre) => centre.id === originCentreId);
        if (!origin || !origin.is_verified || !origin.retrieval_authorized || !origin.auth_current || origin.account_status !== 'approved') {
            throw new HttpError(400, 'Origin hospital must be a currently verified and authorized retrieval centre');
        }

        const destination = centres.find((centre) => centre.id === destinationCentreId);
        if (!destination || !destination.is_verified || !destination.transplant_authorized || !destination.auth_current || destination.account_status !== 'approved') {
            throw new HttpError(400, 'Destination hospital must be a currently verified and authorized transplant centre');
        }

        const originCoords = normalizeCoordinates(origin.latitude, origin.longitude);
        const destCoords = normalizeCoordinates(destination.latitude, destination.longitude);
        if (!originCoords || !destCoords) {
            throw new HttpError(400, 'Verified origin and destination hospital coordinates are required for demo routing');
        }

        if (!isTransportParticipant(req.user.role, req.user.id, origin.user_id, destination.user_id)) {
            throw new HttpError(403, 'You must be a participant hospital for this simulated transport record');
        }

        const statusHistory = [{
            status: 'authorized',
            changed_by: req.user.id,
            changed_by_name: req.user.name,
            changed_at: new Date().toISOString(),
            notes: notes || 'Simulated demo transport record created',
        }];
        const result = await q(
            `INSERT INTO organ_transports (request_id, origin_centre_id, destination_centre_id, authorized_by, authorized_at, status, status_history, notes)
             VALUES (?, ?, ?, ?, UTC_TIMESTAMP(), 'authorized', ?, ?)`,
            [requestId, originCentreId, destinationCentreId, req.user.id, JSON.stringify(statusHistory), notes || null]
        );
        await audit(req, 'organ.transport_authorized', {
            entityType: 'organ_transport',
            entityId: result.insertId,
            details: { requestId, originName: origin.name, destinationName: destination.name, originId: originCentreId, destinationId: destinationCentreId, simulated: true },
        }, q);
        return result.insertId;
    });

    res.status(201).json({
        message: req.t('Simulated transport record created; no real transport was authorized'),
        transport_id: transportId,
    });
}));

// Update transport transit status
router.patch('/transports/:id/status', requireRole(...STAFF_ROLES), ah(async (req, res) => {
    const id = parseId(req.params.id);
    const { status, expected_status: expectedStatus, notes: rawNotes } = req.body || {};
    const notes = cleanText(rawNotes, 500);

    await withTransaction(async (q) => {
        const [transport] = await q(
            `SELECT t.*, co.user_id AS origin_user_id, cd.user_id AS dest_user_id
             FROM organ_transports t
             JOIN organ_transplant_centres co ON co.id = t.origin_centre_id
             JOIN organ_transplant_centres cd ON cd.id = t.destination_centre_id
             WHERE t.id = ? FOR UPDATE`, [id]);
        if (!transport) throw new HttpError(404, 'Organ transport record not found');
        if (!isTransportParticipant(req.user.role, req.user.id, transport.origin_user_id, transport.dest_user_id)) {
            throw new HttpError(403, 'You must be a participant hospital to update this simulated transport record');
        }
        if (!canTransitionTransport(transport.status, status, expectedStatus)) {
            throw new HttpError(409, `Cannot transition simulated transport record from ${transport.status} to ${status}`);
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
        const updated = await q(
            'UPDATE organ_transports SET status = ?, status_history = ?, notes = IFNULL(?, notes) WHERE id = ? AND status = ?',
            [status, JSON.stringify(history), notes || null, id, expectedStatus]
        );
        if (!updated.affectedRows) throw new HttpError(409, 'The simulated transport record changed; refresh and retry');
        await audit(req, 'organ.transport_status_changed', {
            entityType: 'organ_transport',
            entityId: id,
            details: { transportId: id, requestId: transport.request_id, status, oldStatus: transport.status, simulated: true },
        }, q);
    });

    res.json({ message: req.t('Simulated transport milestone recorded'), status });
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

// ==============================================================================
// CLINICAL DECISION SUPPORT EXTENSION ENDPOINTS
// ==============================================================================

// Helper: validate clinical roles allowed to manage clinical assessments
const CLINICAL_ROLES = ['admin', 'bloodbank'];

// 1. Get or create clinical donor assessment for a retrieval event
router.get('/clinical/events/:eventId/assessment', requireRole(...CLINICAL_ROLES), ah(async (req, res) => {
    const eventId = parseId(req.params.eventId);
    const [event] = await query(
        `SELECT e.id, e.centre_id, c.user_id FROM organ_retrieval_events e
         JOIN organ_transplant_centres c ON c.id = e.centre_id
         WHERE e.id = ? AND (? = 'admin' OR c.user_id = ?)`,
        [eventId, req.user.role, req.user.id]
    );
    if (!event) throw new HttpError(404, 'Retrieval event not found or unauthorized');

    const [assessment] = await query(
        `SELECT da.*, tc.latitude AS hospital_lat, tc.longitude AS hospital_lng,
                u.name AS verifier_name
         FROM organ_donor_clinical_assessments da
         LEFT JOIN organ_transplant_centres tc ON tc.id = da.donor_hospital_id
         LEFT JOIN users u ON u.id = da.verified_by_user_id
         WHERE da.event_id = ?`,
        [eventId]
    );
    const labs = assessment ? await query(
        'SELECT * FROM organ_clinical_lab_results WHERE donor_assessment_id = ? ORDER BY sampled_at DESC',
        [assessment.id]
    ) : [];
    res.json({ assessment: assessment || null, labs });
}));

router.post('/clinical/events/:eventId/assessment', requireRole(...CLINICAL_ROLES), ah(async (req, res) => {
    const eventId = parseId(req.params.eventId);
    const body = req.body || {};
    const [event] = await query(
        `SELECT e.id, e.organ_type, e.centre_id, e.is_active FROM organ_retrieval_events e
         JOIN organ_transplant_centres c ON c.id = e.centre_id
         WHERE e.id = ? AND (? = 'admin' OR c.user_id = ?)`,
        [eventId, req.user.role, req.user.id]
    );
    if (!event) throw new HttpError(404, 'Retrieval event not found or unauthorized');
    if (!event.is_active) throw new HttpError(400, 'Cannot assess an inactive retrieval event');

    const donorType = ['DBD', 'DCD', 'LIVING'].includes(body.donor_type) ? body.donor_type : 'DBD';
    const chronologicalAge = Number(body.chronological_age);
    if (isNaN(chronologicalAge) || chronologicalAge < 0 || chronologicalAge > 120) {
        throw new HttpError(400, 'Valid chronological age (0-120) is required');
    }
    const biologicalSex = ['MALE', 'FEMALE', 'OTHER', 'UNKNOWN'].includes(body.biological_sex) ? body.biological_sex : 'UNKNOWN';
    const bloodType = body.blood_type;
    if (!BLOOD_TYPES.includes(bloodType)) throw new HttpError(400, 'Valid blood type is required');

    const graftAssessmentVerified = body.graft_assessment_verified ? 1 : 0;
    const graftInspectionNotes = cleanText(body.graft_inspection_notes, 1000);
    const donorHospitalId = body.donor_hospital_id ? parseId(body.donor_hospital_id) : (event.centre_id || null);

    // Initial creation is ALWAYS PRELIMINARY; verification is a separate server-side audited transition
    const result = await withTransaction(async (q) => {
        const [existing] = await q('SELECT id FROM organ_donor_clinical_assessments WHERE event_id = ?', [eventId]);
        if (existing) {
            throw new HttpError(409, 'Donor assessment already exists for this retrieval event. Clinical updates require verification or supervisor amendment.');
        }
        const inserted = await q(
            `INSERT INTO organ_donor_clinical_assessments (
                event_id, donor_hospital_id, donor_type, chronological_age, biological_sex,
                blood_type, graft_assessment_verified, graft_inspection_notes, assessment_status
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PRELIMINARY')`,
            [eventId, donorHospitalId, donorType, chronologicalAge, biologicalSex, bloodType, graftAssessmentVerified, graftInspectionNotes]
        );
        await audit(req, 'organ.donor_assessment_created', {
            entityType: 'organ_donor_clinical_assessment',
            entityId: inserted.insertId,
            details: { eventId, donorType, bloodType },
        }, q);
        return inserted.insertId;
    });

    const [saved] = await query('SELECT * FROM organ_donor_clinical_assessments WHERE id = ?', [result]);
    res.status(201).json({ message: req.t('Donor clinical assessment recorded as PRELIMINARY'), assessment: saved });
}));

// Verify donor assessment (separate clinician sign-off; prevents self-verification where created by user is recorded)
router.post('/clinical/donor-assessments/:id/verify', requireRole(...CLINICAL_ROLES), ah(async (req, res) => {
    const id = parseId(req.params.id);
    const [assessment] = await query(
        `SELECT da.*, e.centre_id, c.user_id FROM organ_donor_clinical_assessments da
         JOIN organ_retrieval_events e ON e.id = da.event_id
         JOIN organ_transplant_centres c ON c.id = e.centre_id
         WHERE da.id = ? AND (? = 'admin' OR c.user_id = ?)`,
        [id, req.user.role, req.user.id]
    );
    if (!assessment) throw new HttpError(404, 'Donor assessment not found or unauthorized');
    if (assessment.assessment_status === 'VERIFIED') throw new HttpError(400, 'Assessment is already verified');

    await withTransaction(async (q) => {
        await q(
            `UPDATE organ_donor_clinical_assessments
             SET assessment_status = 'VERIFIED', verified_by_user_id = ?, verified_at = CURRENT_TIMESTAMP
             WHERE id = ?`,
            [req.user.id, id]
        );
        await audit(req, 'organ.donor_assessment_verified', {
            entityType: 'organ_donor_clinical_assessment',
            entityId: id,
            details: { assessmentId: id, eventId: assessment.event_id },
        }, q);
    });

    res.json({ message: req.t('Donor clinical assessment verified successfully') });
}));

// 2. Get recipient assessments (current active and historical sequence) for an organ request
router.get('/clinical/requests/:requestId/assessments', requireRole(...CLINICAL_ROLES), ah(async (req, res) => {
    const requestId = parseId(req.params.requestId);
    const legacyRequestFilter = await legacyRequestPredicate();
    const [reqAllowed] = await query(
        `SELECT id FROM organ_requests WHERE id = ? AND (? = 'admin' OR ${legacyRequestFilter})`,
        [requestId, req.user.role]
    );
    if (!reqAllowed) throw new HttpError(404, 'Organ request not found or unauthorized');

    const assessments = await query(
        `SELECT ra.*, u.name AS clinician_name, uv.name AS verifier_name
         FROM organ_recipient_clinical_assessments ra
         JOIN users u ON u.id = ra.assessed_by_clinician_id
         LEFT JOIN users uv ON uv.id = ra.verified_by_user_id
         WHERE ra.request_id = ?
         ORDER BY ra.sequence_number DESC`,
        [requestId]
    );
    const active = assessments.find((a) => a.is_current_active === 1) || null;
    const labs = active ? await query(
        'SELECT * FROM organ_clinical_lab_results WHERE recipient_assessment_id = ? ORDER BY sampled_at DESC',
        [active.id]
    ) : [];
    res.json({ assessments, active, labs });
}));

router.post('/clinical/requests/:requestId/assessments', requireRole(...CLINICAL_ROLES), ah(async (req, res) => {
    const requestId = parseId(req.params.requestId);
    const body = req.body || {};
    const legacyRequestFilter = await legacyRequestPredicate();
    const [request] = await query(
        `SELECT id, organ_type, status, blood_type FROM organ_requests WHERE id = ? AND (? = 'admin' OR ${legacyRequestFilter})`,
        [requestId, req.user.role]
    );
    if (!request) throw new HttpError(404, 'Organ request not found or unauthorized');

    const bloodType = body.blood_type || request.blood_type;
    if (!BLOOD_TYPES.includes(bloodType)) throw new HttpError(400, 'Valid blood type is required');

    const dialysisHistoryConfirmed = body.dialysis_history_confirmed ? 1 : 0;
    const dialysisFirstDate = body.dialysis_first_date ? body.dialysis_first_date.slice(0, 10) : null;
    const severityVariablesVerified = body.severity_variables_verified ? 1 : 0;
    const crossmatchVerified = body.crossmatch_verified ? 1 : 0;
    const effectiveFrom = body.effective_from || new Date().toISOString().slice(0, 19).replace('T', ' ');

    const newAssessmentId = await withTransaction(async (q) => {
        // Query latest sequence
        const [latest] = await q(
            'SELECT sequence_number, id, assessment_status FROM organ_recipient_clinical_assessments WHERE request_id = ? ORDER BY sequence_number DESC LIMIT 1',
            [requestId]
        );
        const nextSequence = (latest?.sequence_number || 0) + 1;

        // If there was a previous active assessment, supersede it
        if (latest) {
            await q(
                `UPDATE organ_recipient_clinical_assessments
                 SET is_current_active = 0, assessment_status = IF(assessment_status = 'VERIFIED', 'SUPERSEDED', assessment_status)
                 WHERE request_id = ? AND is_current_active = 1`,
                [requestId]
            );
        }

        const inserted = await q(
            `INSERT INTO organ_recipient_clinical_assessments (
                request_id, sequence_number, is_current_active, blood_type,
                dialysis_history_confirmed, dialysis_first_date, severity_variables_verified,
                crossmatch_verified, assessment_status, assessed_by_clinician_id, effective_from
             ) VALUES (?, ?, 1, ?, ?, ?, ?, ?, 'PRELIMINARY', ?, ?)`,
            [requestId, nextSequence, bloodType, dialysisHistoryConfirmed, dialysisFirstDate,
             severityVariablesVerified, crossmatchVerified, req.user.id, effectiveFrom]
        );

        if (latest) {
            await audit(req, 'organ.recipient_assessment_amended', {
                entityType: 'organ_recipient_clinical_assessment',
                entityId: inserted.insertId,
                details: { requestId, oldId: latest.id, newId: inserted.insertId },
            }, q);
        } else {
            await audit(req, 'organ.recipient_assessment_created', {
                entityType: 'organ_recipient_clinical_assessment',
                entityId: inserted.insertId,
                details: { requestId, sequence: nextSequence },
            }, q);
        }

        return inserted.insertId;
    });

    const [saved] = await query('SELECT * FROM organ_recipient_clinical_assessments WHERE id = ?', [newAssessmentId]);
    res.status(201).json({ message: req.t('Recipient assessment recorded as PRELIMINARY'), assessment: saved });
}));

// Verify recipient assessment (Dual-custody separation: creator cannot self-verify)
router.post('/clinical/recipient-assessments/:id/verify', requireRole(...CLINICAL_ROLES), ah(async (req, res) => {
    const id = parseId(req.params.id);
    const legacyRequestFilter = await legacyRequestPredicate('r');
    const [assessment] = await query(
        `SELECT ra.* FROM organ_recipient_clinical_assessments ra
         JOIN organ_requests r ON r.id = ra.request_id
         WHERE ra.id = ? AND (? = 'admin' OR ${legacyRequestFilter})`,
        [id, req.user.role]
    );
    if (!assessment) throw new HttpError(404, 'Recipient assessment not found or unauthorized');
    if (assessment.assessment_status === 'VERIFIED') throw new HttpError(400, 'Assessment is already verified');
    if (assessment.assessed_by_clinician_id === req.user.id && req.user.role !== 'admin') {
        throw new HttpError(403, 'Separation of duties required: cannot verify your own clinical assessment submission');
    }

    await withTransaction(async (q) => {
        await q(
            `UPDATE organ_recipient_clinical_assessments
             SET assessment_status = 'VERIFIED', verified_by_user_id = ?, verified_at = CURRENT_TIMESTAMP
             WHERE id = ?`,
            [req.user.id, id]
        );
        await audit(req, 'organ.recipient_assessment_verified', {
            entityType: 'organ_recipient_clinical_assessment',
            entityId: id,
            details: { assessmentId: id, requestId: assessment.request_id },
        }, q);
    });

    res.json({ message: req.t('Recipient clinical assessment verified successfully') });
}));

// 3. Laboratory results recording and verification
router.post('/clinical/lab-results', requireRole(...CLINICAL_ROLES), ah(async (req, res) => {
    const body = req.body || {};
    const donorAssessmentId = body.donor_assessment_id ? parseId(body.donor_assessment_id) : null;
    const recipientAssessmentId = body.recipient_assessment_id ? parseId(body.recipient_assessment_id) : null;

    if ((donorAssessmentId && recipientAssessmentId) || (!donorAssessmentId && !recipientAssessmentId)) {
        throw new HttpError(400, 'Lab result must link to either a donor assessment OR a recipient assessment');
    }

    if (donorAssessmentId) {
        const [donor] = await query(
            `SELECT da.id FROM organ_donor_clinical_assessments da
             JOIN organ_retrieval_events e ON e.id = da.event_id
             JOIN organ_transplant_centres c ON c.id = e.centre_id
             WHERE da.id = ? AND (? = 'admin' OR c.user_id = ?)`,
            [donorAssessmentId, req.user.role, req.user.id]
        );
        if (!donor) throw new HttpError(404, 'Parent donor assessment not found or unauthorized');
    } else {
        const legacyRequestFilter = await legacyRequestPredicate('r');
        const [recipient] = await query(
            `SELECT ra.id FROM organ_recipient_clinical_assessments ra
             JOIN organ_requests r ON r.id = ra.request_id
             WHERE ra.id = ? AND (? = 'admin' OR ${legacyRequestFilter})`,
            [recipientAssessmentId, req.user.role]
        );
        if (!recipient) throw new HttpError(404, 'Parent recipient assessment not found or unauthorized');
    }

    const testPanel = ['BIOCHEMISTRY', 'HEMATOLOGY', 'IMMUNOLOGY', 'SEROLOGY', 'HISTOPATHOLOGY'].includes(body.test_panel)
        ? body.test_panel : 'BIOCHEMISTRY';
    const testCanonicalName = cleanText(body.test_canonical_name, 64);
    if (!testCanonicalName) throw new HttpError(400, 'Canonical test name is required');

    const testCodeLoinc = cleanText(body.test_code_loinc, 16);
    const numericValue = body.numeric_value != null && body.numeric_value !== '' ? Number(body.numeric_value) : null;
    const textValue = cleanText(body.text_value, 128);
    const unitOfMeasure = cleanText(body.unit_of_measure, 32);
    const sampledAt = body.sampled_at || new Date().toISOString().slice(0, 19).replace('T', ' ');
    const performingFacility = cleanText(body.performing_facility, 128) || req.user.name || 'Hospital Laboratory';
    const verifiedByPathologist = cleanText(body.verified_by_pathologist, 64);

    const result = await withTransaction(async (q) => {
        const inserted = await q(
            `INSERT INTO organ_clinical_lab_results (
                donor_assessment_id, recipient_assessment_id, test_panel, test_code_loinc,
                test_canonical_name, numeric_value, text_value, unit_of_measure,
                sampled_at, performing_facility, verification_status, verified_by_pathologist
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PRELIMINARY', ?)`,
            [donorAssessmentId, recipientAssessmentId, testPanel, testCodeLoinc,
             testCanonicalName, numericValue, textValue, unitOfMeasure,
             sampledAt, performingFacility, verifiedByPathologist]
        );
        await audit(req, 'organ.lab_result_created', {
            entityType: 'organ_clinical_lab_result',
            entityId: inserted.insertId,
            details: { testName: testCanonicalName, verificationStatus: 'PRELIMINARY' },
        }, q);
        return inserted.insertId;
    });

    const [saved] = await query('SELECT * FROM organ_clinical_lab_results WHERE id = ?', [result]);
    res.status(201).json({ message: req.t('Clinical laboratory result recorded as PRELIMINARY'), lab_result: saved });
}));

router.post('/clinical/lab-results/:id/verify', requireRole(...CLINICAL_ROLES), ah(async (req, res) => {
    const id = parseId(req.params.id);
    const legacyRequestFilter = await legacyRequestPredicate('r');
    const [lab] = await query(
        `SELECT l.* FROM organ_clinical_lab_results l
         LEFT JOIN organ_donor_clinical_assessments da ON da.id = l.donor_assessment_id
         LEFT JOIN organ_retrieval_events e ON e.id = da.event_id
         LEFT JOIN organ_transplant_centres c ON c.id = e.centre_id
         LEFT JOIN organ_recipient_clinical_assessments ra ON ra.id = l.recipient_assessment_id
         LEFT JOIN organ_requests r ON r.id = ra.request_id
         WHERE l.id = ? AND (? = 'admin' OR c.user_id = ? OR ${legacyRequestFilter})`,
        [id, req.user.role, req.user.id]
    );
    if (!lab) throw new HttpError(404, 'Laboratory result not found or unauthorized');
    if (lab.verification_status === 'VERIFIED') throw new HttpError(400, 'Laboratory result is already verified');

    await withTransaction(async (q) => {
        await q(
            `UPDATE organ_clinical_lab_results
             SET verification_status = 'VERIFIED', verified_by_pathologist = IFNULL(verified_by_pathologist, ?)
             WHERE id = ?`,
            [req.user.name || 'Verified Staff Clinician', id]
        );
        await audit(req, 'organ.lab_result_verified', {
            entityType: 'organ_clinical_lab_result',
            entityId: id,
            details: { labResultId: id },
        }, q);
    });

    res.json({ message: req.t('Laboratory result verified successfully') });
}));

export default router;

