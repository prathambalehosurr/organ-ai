import { Router } from 'express';
import { query } from '../db.js';
import { authenticate, requireRole } from '../middleware/auth.js';
import { audit } from '../utils/audit.js';
import { HttpError, ah, parseId } from '../utils/http.js';
import { today } from '../utils/rules.js';
import { notify, notifyRole } from '../utils/notify.js';
import { cleanText, ORGAN_TYPES, phoneNumber, URGENCY } from '../utils/validate.js';
import { BLOOD_TYPES } from '../utils/rules.js';

const router = Router();
router.use(authenticate);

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

export default router;
