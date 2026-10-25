import { Router } from 'express';
import { query, withTransaction } from '../db.js';
import { PUBLIC_USER_FIELDS, authenticate, publicUser, requireRole } from '../middleware/auth.js';
import { audit } from '../utils/audit.js';
import { HttpError, ah, parseId } from '../utils/http.js';
import { disconnect } from '../utils/live.js';
import { notify } from '../utils/notify.js';
import { initialiseStock } from '../utils/stock.js';
import { cleanText } from '../utils/validate.js';
import { randomUUID } from 'node:crypto';

const router = Router();
router.use(authenticate);

const ROLES = ['donor', 'recipient', 'bloodbank', 'hospital', 'organ_bank', 'admin'];
const STATUSES = ['pending', 'approved', 'rejected', 'suspended'];

const STATUS_NOTICE = {
    approved: { title: 'Account approved', message: 'Your account has been approved. You can now use the system.' },
    rejected: { title: 'Account rejected', message: 'Your registration was not approved. Contact the Blood Bank Manager for details.' },
    suspended: { title: 'Account suspended', message: 'Your account has been suspended by the Blood Bank Manager.' },
    pending: { title: 'Account pending', message: 'Your account has been set back to pending review.' },
};

function accountProfile(value) {
    if (!value) return {};
    if (typeof value === 'object') return value;
    try { return JSON.parse(value); } catch { return {}; }
}

function reviewState(user) {
    const review = accountProfile(user.profile).organization_review;
    if (review?.state === 'needs_information') return 'needs_information';
    return user.status;
}

export function createApprovalsHandler(queryFn = query) {
    return ah(async (req, res) => {
        const allowed = ['pending', 'needs_information', 'approved', 'rejected'];
        const state = req.query.state || 'pending';
        if (!allowed.includes(state)) throw new HttpError(400, 'Invalid approval filter');
        const search = cleanText(req.query.search, 100);
        let result;
        try {
            result = await queryFn(
                `SELECT u.id, u.role, u.status, u.name, u.email, u.phone, u.region, u.address, u.profile, u.created_at,
                        o.id AS organization_id, o.organization_type, o.registration_identifier, o.status AS organization_status
                 FROM users u LEFT JOIN organizations o ON o.created_by = u.id
                 WHERE u.role IN ('bloodbank', 'hospital', 'organ_bank') ORDER BY u.created_at DESC`);
        } catch (err) {
            if (err.code === 'ER_NO_SUCH_TABLE' || err.sqlState === '42S02' || err.message?.includes('organizations')) {
                result = await queryFn(
                    `SELECT u.id, u.role, u.status, u.name, u.email, u.phone, u.region, u.address, u.profile, u.created_at,
                            NULL AS organization_id, NULL AS organization_type, NULL AS registration_identifier, NULL AS organization_status
                     FROM users u
                     WHERE u.role IN ('bloodbank', 'hospital', 'organ_bank') ORDER BY u.created_at DESC`);
            } else {
                throw err;
            }
        }
        const users = Array.isArray(result) ? result : result?.rows;
        if (!Array.isArray(users)) throw new TypeError('Approval query did not return rows');
        const rows = users.map((user) => {
            const profile = accountProfile(user.profile);
            const { organization_status: _orgStatus, ...row } = user;
            return { ...row, profile, review_state: user.organization_status === 'needs_information' ? 'needs_information' : reviewState(user),
                organization_type: user.organization_type || 'blood-bank account', registration_identifier: user.registration_identifier || profile.license_number || null };
        }).filter((user) => user.review_state === state && (!search ||
            `${user.name} ${user.registration_identifier || ''}`.toLowerCase().includes(search.toLowerCase())));
        res.json(rows);
    });
}

router.get('/approvals', requireRole('admin'), createApprovalsHandler());

router.patch('/:id/registration-review', requireRole('admin'), ah(async (req, res) => {
    const id = parseId(req.params.id);
    const { decision } = req.body || {};
    const reason = cleanText(req.body?.reason, 500);
    const corrections = Array.isArray(req.body?.corrections)
        ? [...new Set(req.body.corrections.map((item) => cleanText(item, 200)).filter(Boolean))].slice(0, 10) : [];
    if (!['approved', 'rejected', 'needs_information'].includes(decision))
        throw new HttpError(400, 'Invalid registration decision');
    if (decision === 'rejected' && !reason) throw new HttpError(400, 'A reason is required to reject a registration');
    if (decision === 'needs_information' && !corrections.length)
        throw new HttpError(400, 'List at least one correction or document required');

    const correlationId = randomUUID();
    const user = await withTransaction(async (q) => {
        const [target] = await q('SELECT id, role, status, name, profile FROM users WHERE id = ? FOR UPDATE', [id]);
        if (!target || !['bloodbank', 'hospital', 'organ_bank'].includes(target.role)) throw new HttpError(404, 'Organization registration not found');
        if (target.status !== 'pending')
            throw new HttpError(409, 'Only a pending registration can be reviewed');
        const previous = reviewState(target);
        if (previous === decision) throw new HttpError(409, 'This decision has already been recorded');

        const profile = accountProfile(target.profile);
        const review = { state: decision, reason: reason || null, corrections: decision === 'needs_information' ? corrections : [],
            correlation_id: correlationId, updated_at: new Date().toISOString() };
        profile.organization_review = review;
        const accountStatus = decision === 'needs_information' ? 'pending' : decision;
        await q('UPDATE users SET status = ?, profile = ? WHERE id = ?', [accountStatus, JSON.stringify(profile), id]);
        if (target.role === 'bloodbank' && decision === 'approved') await initialiseStock(q, id);
        if (['hospital', 'organ_bank'].includes(target.role)) {
            const orgStatus = decision === 'needs_information' ? 'needs_information' : decision;
            await q(`UPDATE organizations SET status = ?, approved_by = ?, approved_at = ? WHERE created_by = ?`,
                [orgStatus, decision === 'approved' ? req.user.id : null, decision === 'approved' ? new Date() : null, id]);
            await q('UPDATE organization_memberships SET status = ? WHERE user_id = ?', [decision === 'approved' ? 'active' : decision === 'rejected' ? 'revoked' : 'pending', id]);
        }
        const notice = decision === 'approved'
            ? { title: 'Registration approved', message: 'Your registration was approved. Submitted credentials and documents have not been independently verified.' }
            : decision === 'rejected'
                ? { title: 'Registration rejected', message: 'Your registration was rejected. Reason: {reason}' }
                : { title: 'More information required', message: 'Please update your registration with the requested information: {reason}' };
        await notify(id, { category: 'approval', ...notice, vars: { reason: decision === 'needs_information' ? corrections.join('; ') : reason }, senderId: req.user.id }, q);
        await audit(req, 'user.organization_review', { entityType: 'user', entityId: id, subject: target,
            details: { organization: target.name, previousStatus: previous, newStatus: decision, reason: reason || null, corrections, correlationId } }, q);
        const [updated] = await q(`SELECT ${PUBLIC_USER_FIELDS} FROM users WHERE id = ?`, [id]);
        return { updated, review };
    });
    if (decision !== 'approved') disconnect(id);
    res.json({ user: publicUser(user.updated), review: user.review, message: req.t('Registration review recorded') });
}));

/*
 * Blood Bank Manager: any users, any status.
 * Blood bank: approved donors and recipients.
 * Everyone: approved blood banks (contact details only).
 */
router.get('/', ah(async (req, res) => {
    const { role, status, search: searchValue } = req.query;
    const search = cleanText(searchValue, 100);
    if (role && !ROLES.includes(role)) throw new HttpError(400, 'Invalid role');
    if (status && !STATUSES.includes(status)) throw new HttpError(400, 'Invalid status');

    const where = [];
    const params = [];
    let fields = PUBLIC_USER_FIELDS;

    if (req.user.role === 'admin') {
        if (role) { where.push('role = ?'); params.push(role); }
        if (status) { where.push('status = ?'); params.push(status); }
    } else if (role === 'bloodbank') {
        fields = 'id, name, email, phone, region, address';
        where.push("role = 'bloodbank'", "status = 'approved'");
    } else if (req.user.role === 'bloodbank' && (role === 'donor' || role === 'recipient')) {
        fields = 'id, role, name, email, phone, blood_type, date_of_birth, region, verified';
        where.push('role = ?', "status = 'approved'");
        params.push(role);
    } else {
        throw new HttpError(403, 'You do not have permission to list these users');
    }

    if (search) {
        where.push('(name LIKE ? OR email LIKE ? OR region LIKE ?)');
        params.push(`%${search}%`, `%${search}%`, `%${search}%`);
    }

    const rows = await query(
        `SELECT ${fields} FROM users ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC`,
        params);
    res.json(rows.map(publicUser));
}));

router.patch('/:id/status', requireRole('admin'), ah(async (req, res) => {
    const id = parseId(req.params.id);
    const { status } = req.body ?? {};
    if (!STATUSES.includes(status)) throw new HttpError(400, 'Status must be pending, approved, rejected or suspended');
    if (id === req.user.id) throw new HttpError(400, 'You cannot change the status of your own account');

    const user = await withTransaction(async (q) => {
        const [target] = await q('SELECT id, role, name, status FROM users WHERE id = ? FOR UPDATE', [id]);
        if (!target) throw new HttpError(404, 'User not found');
        if (['bloodbank', 'hospital', 'organ_bank'].includes(target.role) && ['pending', 'approved', 'rejected'].includes(status))
            throw new HttpError(409, 'Use the registration review workflow for organization approvals');

        await q('UPDATE users SET status = ? WHERE id = ?', [status, id]);
        if (target.role === 'bloodbank' && status === 'approved') {
            await initialiseStock(q, id);
        }

        await notify(id, { category: 'approval', ...STATUS_NOTICE[status], senderId: req.user.id }, q);
        await audit(req, 'user.status', { entityType: 'user', entityId: id, subject: target, details: { name: target.name, status } }, q);

        const [updated] = await q(`SELECT ${PUBLIC_USER_FIELDS} FROM users WHERE id = ?`, [id]);
        return updated;
    });

    if (status !== 'approved') disconnect(id);
    res.json({ user: publicUser(user), message: req.t('{name}: {status}', { name: user.name, status }) });
}));

router.delete('/:id', requireRole('admin'), ah(async (req, res) => {
    const id = parseId(req.params.id);
    if (id === req.user.id) throw new HttpError(400, 'You cannot delete your own account');
    const [target] = await query('SELECT id, name, role FROM users WHERE id = ?', [id]);
    if (!target) throw new HttpError(404, 'User not found');
    await withTransaction(async (q) => {
        await q('DELETE FROM users WHERE id = ?', [id]);
        await audit(req, 'user.deleted', { entityType: 'user', entityId: id, subject: target, details: { name: target.name, role: target.role } }, q);
    });
    disconnect(id);
    res.json({ message: req.t('User deleted') });
}));

export default router;
