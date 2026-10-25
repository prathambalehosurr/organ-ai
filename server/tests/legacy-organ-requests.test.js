import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { BANK_LEGACY_REQUEST_FIELDS, listLegacyBankRequests } from '../utils/legacyOrganRequests.js';

test('blood-bank legacy request response selects only fields rendered by its panel', async () => {
    const expected = ['id', 'created_at', 'organ_type', 'blood_type', 'hospital', 'district', 'urgency', 'status'];
    const source = await readFile(new URL('../routes/organs.js', import.meta.url), 'utf8');
    let capturedSql;
    const sensitiveFixture = {
        id: 17, created_at: '2026-10-23 12:00:00', organ_type: 'kidneys', blood_type: 'O+',
        hospital: 'Fictional Hospital', district: 'Bengaluru Urban', urgency: 'urgent', status: 'pending',
        patient_name: 'Synthetic Patient', doctor_name: 'Synthetic Doctor', doctor_phone: '0000000000',
        doctor_reg_no: 'SYNTHETIC', notes: 'Private notes', recipient_email: 'private@example.invalid',
        recipient_phone: '0000000000',
    };

    assert.deepEqual(BANK_LEGACY_REQUEST_FIELDS, expected);
    const requests = await listLegacyBankRequests(async (sql) => {
        capturedSql = sql.replace(/\s+/g, ' ').trim();
        return [Object.fromEntries(expected.map((field) => [field, sensitiveFixture[field]]))];
    });

    assert.match(source, /req\.user\.role === 'bloodbank'[\s\S]*?listLegacyBankRequests\(query\)/);
    assert.equal(capturedSql,
        'SELECT r.id, r.created_at, r.organ_type, r.blood_type, r.hospital, r.district, r.urgency, r.status FROM organ_requests r WHERE r.organization_id IS NULL ORDER BY r.created_at DESC');
    assert.deepEqual(Object.keys(requests[0]), expected);
    assert.doesNotMatch(JSON.stringify(requests), /Synthetic Patient|Synthetic Doctor|doctor_phone|doctor_reg_no|Private notes|recipient_email|recipient_phone/);
});

test('blood-bank legacy request query falls back gracefully when organization_id column is absent', async () => {
    const expected = ['id', 'created_at', 'organ_type', 'blood_type', 'hospital', 'district', 'urgency', 'status'];
    let callCount = 0;
    let fallbackSql;
    const requests = await listLegacyBankRequests(async (sql) => {
        callCount += 1;
        if (callCount === 1) {
            const err = new Error("Unknown column 'r.organization_id' in 'where clause'");
            err.code = 'ER_BAD_FIELD_ERROR';
            throw err;
        }
        fallbackSql = sql.replace(/\s+/g, ' ').trim();
        return [{ id: 1, created_at: '2026-10-23 12:00:00', organ_type: 'kidneys', blood_type: 'O+', hospital: 'H', district: 'D', urgency: 'normal', status: 'approved' }];
    });

    assert.equal(callCount, 2);
    assert.equal(fallbackSql, 'SELECT r.id, r.created_at, r.organ_type, r.blood_type, r.hospital, r.district, r.urgency, r.status FROM organ_requests r ORDER BY r.created_at DESC');
    assert.equal(requests.length, 1);
    assert.deepEqual(Object.keys(requests[0]), expected);
});

