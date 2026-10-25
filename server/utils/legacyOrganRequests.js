import { HttpError } from './http.js';

export const BANK_LEGACY_REQUEST_FIELDS = Object.freeze([
    'id', 'created_at', 'organ_type', 'blood_type', 'hospital', 'district', 'urgency', 'status',
]);

export async function listLegacyBankRequests(query) {
    const columns = BANK_LEGACY_REQUEST_FIELDS.map((field) => `r.${field}`).join(', ');
    try {
        return await query(`SELECT ${columns} FROM organ_requests r
            WHERE r.organization_id IS NULL ORDER BY r.created_at DESC`);
    } catch (err) {
        if (err.code === 'ER_BAD_FIELD_ERROR' || err.sqlState === '42S22' || err.message?.includes('organization_id')) {
            return await query(`SELECT ${columns} FROM organ_requests r ORDER BY r.created_at DESC`);
        }
        throw err;
    }
}

export function rejectLegacyOrganStatusMutation(_req, _res, next) {
    next(new HttpError(409, 'Legacy organ request status changes are temporarily unavailable. Existing statuses remain historical records.'));
}
