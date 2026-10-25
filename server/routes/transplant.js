import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { query, withTransaction } from '../db.js';
import { authenticate, requireRole } from '../middleware/auth.js';
import { AUDIT_ACTIONS, audit } from '../utils/audit.js';
import { HttpError, ah, parseId } from '../utils/http.js';
import { evaluateCentres } from '../utils/organMatching.js';
import { cleanText, ORGAN_TYPES, phoneNumber } from '../utils/validate.js';
import { BLOOD_TYPES } from '../utils/rules.js';

const router = Router();
router.use(authenticate);

function parseJson(value) {
    if (typeof value !== 'string') return value ?? null;
    try { return JSON.parse(value); } catch { return null; }
}

async function organization(user, type) {
    const [row] = await query(
        `SELECT o.id, o.name, o.region FROM organizations o
         JOIN organization_memberships m ON m.organization_id = o.id
         WHERE m.user_id = ? AND m.status = 'active' AND o.status = 'approved' AND o.organization_type = ?`, [user.id, type]);
    if (!row) throw new HttpError(403, 'An approved organization membership is required');
    return row;
}

function requiredText(value, label, max = 120) {
    const text = cleanText(value, max);
    if (!text) throw new HttpError(400, `${label} is required`);
    return text;
}

router.get('/organization', ah(async (req, res) => {
    if (!['hospital', 'organ_bank'].includes(req.user.role)) throw new HttpError(403, 'Organization staff only');
    const org = await organization(req.user, req.user.role);
    res.json({ organization: org });
}));

router.get('/audit', ah(async (req, res) => {
    if (!['hospital', 'organ_bank'].includes(req.user.role)) throw new HttpError(403, 'Organization staff only');
    const org = await organization(req.user, req.user.role);
    const hospital = req.user.role === 'hospital';
    const rows = await query(hospital
        ? `SELECT a.id, a.action, a.actor_name, a.actor_role, a.entity_type, a.entity_id, a.details, a.created_at
           FROM audit_log a JOIN organ_requests r ON a.entity_type = 'organ_request' AND a.entity_id = r.id
           WHERE r.organization_id = ? AND a.action IN ('organ.requested', 'organ.request_cancelled')
           ORDER BY a.id DESC LIMIT 50`
        : `SELECT a.id, a.action, a.actor_name, a.actor_role, a.entity_type, a.entity_id, a.details, a.created_at
           FROM audit_log a JOIN organ_inventory i ON a.entity_type = 'organ_inventory' AND a.entity_id = i.id
           WHERE i.organization_id = ? AND a.action IN ('organ.inventory_created', 'organ.inventory_withdrawn')
           ORDER BY a.id DESC LIMIT 50`, [org.id]);
    res.json({ entries: rows.map(({ details, ...row }) => ({
        ...row, summary: req.t(AUDIT_ACTIONS[row.action] ?? row.action, parseJson(details) ?? {}),
    })) });
}));

router.get('/requests', requireRole('hospital'), ah(async (req, res) => {
    const org = await organization(req.user, 'hospital');
    res.json(await query(`SELECT id, hospital, district, organ_type, blood_type, urgency, patient_name, doctor_name,
        doctor_phone, status, notes, created_at, updated_at FROM organ_requests WHERE organization_id = ? ORDER BY created_at DESC`, [org.id]));
}));

router.post('/requests', requireRole('hospital'), ah(async (req, res) => {
    const org = await organization(req.user, 'hospital');
    const body = req.body || {};
    if (!ORGAN_TYPES.includes(body.organ_type)) throw new HttpError(400, 'Invalid organ type');
    if (!BLOOD_TYPES.includes(body.blood_type)) throw new HttpError(400, 'Invalid blood type');
    if (!['normal', 'urgent', 'critical'].includes(body.urgency)) throw new HttpError(400, 'Invalid urgency');
    const key = requiredText(body.submission_key, 'Submission key', 80);
    const patient = requiredText(body.patient_name, 'Patient name');
    const doctor = requiredText(body.doctor_name, 'Doctor name');
    const phone = phoneNumber(body.doctor_phone);
    if (!phone) throw new HttpError(400, 'Doctor phone is required');
    const notes = cleanText(body.notes, 255) || null;
    const requestId = await withTransaction(async (q) => {
        const request = await q(`INSERT INTO organ_requests
            (recipient_id, organization_id, submission_key, hospital, district, organ_type, blood_type, urgency, patient_name, doctor_name, doctor_phone, status, notes)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
        [req.user.id, org.id, key, org.name, org.region, body.organ_type, body.blood_type, body.urgency, patient, doctor, phone, notes]);
        await audit(req, 'organ.requested', { entityType: 'organ_request', entityId: request.insertId,
            details: { hospital: org.name, district: org.region, organ_type: body.organ_type, urgency: body.urgency, organization_id: org.id, correlationId: randomUUID() } }, q);
        return request.insertId;
    });
    res.status(201).json({ request: { id: requestId, status: 'pending' } });
}));

router.get('/requests/:id', requireRole('hospital'), ah(async (req, res) => {
    const org = await organization(req.user, 'hospital');
    const [request] = await query(`SELECT id, hospital, district, organ_type, blood_type, urgency, patient_name,
        doctor_name, doctor_phone, status, notes, created_at, updated_at
        FROM organ_requests WHERE id = ? AND organization_id = ?`, [parseId(req.params.id), org.id]);
    if (!request) throw new HttpError(404, 'Request not found');
    res.json({ request });
}));

router.post('/requests/:id/cancel', requireRole('hospital'), ah(async (req, res) => {
    const org = await organization(req.user, 'hospital');
    const id = parseId(req.params.id);
    await withTransaction(async (q) => {
        const [row] = await q('SELECT id, status FROM organ_requests WHERE id = ? AND organization_id = ? FOR UPDATE', [id, org.id]);
        if (!row) throw new HttpError(404, 'Request not found');
        if (row.status !== 'pending') throw new HttpError(409, 'Only pending requests can be cancelled');
        await q("UPDATE organ_requests SET status = 'cancelled' WHERE id = ? AND organization_id = ?", [id, org.id]);
        await audit(req, 'organ.request_cancelled', { entityType: 'organ_request', entityId: id, details: { requestId: id, organization_id: org.id } }, q);
    });
    res.json({ message: 'Request cancelled' });
}));

router.get('/requests/:id/recommendations', requireRole('hospital'), ah(async (req, res) => {
    const org = await organization(req.user, 'hospital');
    const [request] = await query('SELECT id, organ_type FROM organ_requests WHERE id = ? AND organization_id = ?', [parseId(req.params.id), org.id]);
    if (!request) throw new HttpError(404, 'Request not found');
    const inventory = await query(`SELECT i.id, i.organization_id, o.name FROM organ_inventory i
        JOIN organizations o ON o.id = i.organization_id
        WHERE i.organ_type = ? AND i.availability = 'available' AND o.status = 'approved'
          AND (i.expires_at IS NULL OR i.expires_at > UTC_TIMESTAMP()) ORDER BY i.id`, [request.organ_type]);
    const correlationId = randomUUID();
    const explanation = evaluateCentres({ organType: request.organ_type,
        centres: inventory.map((item) => ({ id: item.id, inventory_id: item.id, organization_id: item.organization_id,
            name: item.name, verified: false, transplant_authorized: false, organ_services: [] })), routes: new Map(),
        ruleVersion: 'prototype-disabled-v1', requestId: request.id, correlationId });
    res.json({ recommendations: [], evaluation_state: 'unverified',
        message: 'No inventory details are disclosed until approved clinical eligibility and allocation policies are configured.',
        clinical_rules_enabled: false, allocation_policy: 'unconfigured',
        missing_information: ['Approved organ-specific clinical eligibility rules are not configured.', 'Verified recipient compatibility data is unavailable.'],
        required_human_checks: ['Confirm clinical eligibility and allocation priority with the authorized transplant authority.'],
        correlation_id: correlationId, created_at: explanation.excluded[0]?.created_at || new Date().toISOString() });
}));

router.get('/inventory', requireRole('organ_bank'), ah(async (req, res) => {
    const org = await organization(req.user, 'organ_bank');
    res.json(await query(`SELECT id, inventory_reference, organ_type, availability, verification_status,
        preserved_at, expires_at, created_at, updated_at FROM organ_inventory WHERE organization_id = ? ORDER BY created_at DESC`, [org.id]));
}));

router.post('/inventory', requireRole('organ_bank'), ah(async (req, res) => {
    const org = await organization(req.user, 'organ_bank');
    const body = req.body || {};
    if (!ORGAN_TYPES.includes(body.organ_type)) throw new HttpError(400, 'Invalid organ type');
    const reference = requiredText(body.inventory_reference, 'Inventory reference', 80);
    const dateValue = (value) => {
        if (value == null || value === '') return null;
        if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2})?(?:\.\d{1,3})?Z?)?$/.test(value) || !Number.isFinite(Date.parse(value))) return false;
        const date = new Date(value);
        return date.toISOString().slice(0, 10) === value.slice(0, 10) ? value.replace('T', ' ').replace(/Z$/, '') : false;
    };
    const preserved = dateValue(body.preserved_at), expires = dateValue(body.expires_at);
    if (preserved === false || expires === false || (preserved && expires && new Date(expires) <= new Date(preserved)))
        throw new HttpError(400, 'Inventory timestamps are invalid');
    const inventoryId = await withTransaction(async (q) => {
        const result = await q(`INSERT INTO organ_inventory
            (organization_id, inventory_reference, organ_type, preserved_at, expires_at, created_by)
            VALUES (?, ?, ?, ?, ?, ?)`, [org.id, reference, body.organ_type, preserved, expires, req.user.id]);
        await audit(req, 'organ.inventory_created', { entityType: 'organ_inventory', entityId: result.insertId,
            details: { inventoryId: result.insertId, organType: body.organ_type, organization_id: org.id } }, q);
        return result.insertId;
    });
    res.status(201).json({ inventory: { id: inventoryId, availability: 'available', verification_status: 'unverified' } });
}));

router.post('/inventory/:id/withdraw', requireRole('organ_bank'), ah(async (req, res) => {
    const org = await organization(req.user, 'organ_bank');
    const id = parseId(req.params.id);
    await withTransaction(async (q) => {
        const [item] = await q('SELECT id, availability FROM organ_inventory WHERE id = ? AND organization_id = ? FOR UPDATE', [id, org.id]);
        if (!item) throw new HttpError(404, 'Inventory record not found');
        if (item.availability !== 'available') throw new HttpError(409, 'Inventory record is not available');
        await q("UPDATE organ_inventory SET availability = 'withdrawn' WHERE id = ? AND organization_id = ?", [id, org.id]);
        await audit(req, 'organ.inventory_withdrawn', { entityType: 'organ_inventory', entityId: id,
            details: { inventoryId: id, organization_id: org.id } }, q);
    });
    res.json({ message: 'Inventory withdrawn from availability' });
}));

export default router;
