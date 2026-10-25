import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createApprovalsHandler } from '../routes/users.js';
import { createPostgresDatabase } from '../utils/postgresDatabase.js';

test('organization approvals handler filters and formats rows with an injected query', async () => {
    let sql;
    const rows = [
        { id: 1, name: 'Synthetic Hospital', role: 'hospital', status: 'pending', profile: '{"license_number":"H-1"}',
            organization_id: 10, organization_type: 'hospital', registration_identifier: 'H-1', organization_status: 'pending' },
        { id: 2, name: 'Synthetic Bank', role: 'organ_bank', status: 'pending', profile: '{}',
            organization_id: 20, organization_type: 'organ_bank', registration_identifier: 'B-2', organization_status: 'needs_information' },
    ];
    const handler = createApprovalsHandler(async (statement) => { sql = statement; return rows; });
    let result;
    let forwardedError;
    await handler({ query: { state: 'pending', search: 'synthetic hospital' } }, { json(value) { result = value; } }, (error) => { forwardedError = error; });

    assert.equal(forwardedError, undefined);
    assert.match(sql, /LEFT JOIN organizations/);
    assert.equal(result.length, 1);
    assert.equal(result[0].organization_type, 'hospital');
    assert.equal(result[0].review_state, 'pending');
    assert.equal(result[0].organization_status, undefined);
});

test('organization approvals handler consumes results from the PostgreSQL adapter', async () => {
    const rows = [{ id: 3, name: 'Synthetic Organ Bank', role: 'organ_bank', status: 'pending', profile: {},
        organization_id: 30, organization_type: 'organ_bank', registration_identifier: 'OB-3', organization_status: 'pending' }];
    class FakePool { async query() { return { rows, rowCount: 1 }; } }
    const db = await createPostgresDatabase({
        env: { DATABASE_URL: 'postgresql://offline@localhost/obbs_demo_clean', PGDATABASE: 'obbs_demo_clean' }, Pool: FakePool,
    });
    let result;
    let forwardedError;
    await createApprovalsHandler(db.query)(
        { query: { state: 'pending' } }, { json(value) { result = value; } }, (error) => { forwardedError = error; });

    assert.equal(forwardedError, undefined);
    assert.equal(result[0].id, 3);
    assert.equal(result[0].organization_type, 'organ_bank');
});

test('organization approvals handler rejects unsupported filters before querying', async () => {
    let queryCalled = false;
    let forwardedError;
    await createApprovalsHandler(async () => { queryCalled = true; return []; })(
        { query: { state: 'unknown' } }, { json() {} }, (error) => { forwardedError = error; });

    assert.equal(queryCalled, false);
    assert.equal(forwardedError.status, 400);
});

test('approval query dependencies are represented in schema and migration sources', async () => {
    const schema = await readFile(new URL('../schema.sql', import.meta.url), 'utf8');
    const migration = await readFile(new URL('../scripts/migrate.js', import.meta.url), 'utf8');
    assert.match(schema, /CREATE TABLE IF NOT EXISTS organizations\s*\(/);
    assert.match(migration, /'organizations'/);
});

test('organization approvals handler falls back cleanly when organizations table does not exist', async () => {
    let callCount = 0;
    let fallbackSql;
    const mockQuery = async (sql) => {
        callCount += 1;
        if (callCount === 1) {
            const err = new Error("Table 'obbs.organizations' doesn't exist");
            err.code = 'ER_NO_SUCH_TABLE';
            throw err;
        }
        fallbackSql = sql;
        return [
            { id: 10, role: 'bloodbank', status: 'pending', name: 'Demo Bank', email: 'bank@demo.local',
              phone: null, region: 'Dharwad', address: null, profile: '{}', created_at: '2026-10-25',
              organization_id: null, organization_type: null, registration_identifier: null, organization_status: null }
        ];
    };
    let result;
    let forwardedError;
    await createApprovalsHandler(mockQuery)(
        { query: { state: 'pending' } },
        { json(value) { result = value; } },
        (error) => { forwardedError = error; }
    );

    assert.equal(forwardedError, undefined);
    assert.equal(callCount, 2);
    assert.match(fallbackSql, /NULL AS organization_id/);
    assert.equal(result.length, 1);
    assert.equal(result[0].review_state, 'pending');
    assert.equal(result[0].organization_type, 'blood-bank account');
});

