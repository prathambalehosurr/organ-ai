import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import test from 'node:test';
import { createDatabaseAdapter } from '../db/adapter.js';
import { createPostgresAuthRouter, createPostgresRegisterHandler } from '../routes/postgresAuth.js';
import { createPostgresAudit } from '../utils/postgresAudit.js';
import { notifyRole } from '../utils/notify.js';

test('synthetic PostgreSQL hospital registration writes account, organization, membership, notices, and audit in one transaction', async () => {
    const calls = [];
    let notificationId = 300;
    const client = {
        async query(sql, params = []) {
            calls.push({ sql, params });
            if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { command: sql, rows: [], rowCount: null };
            if (sql.includes('set_config')) return { command: 'SELECT', rows: [{}], rowCount: 1 };
            if (/SELECT id FROM users WHERE email/.test(sql)) return { command: 'SELECT', rows: [], rowCount: 0 };
            if (/INSERT INTO users/.test(sql)) return { command: 'INSERT', rows: [{ id: '101' }], rowCount: 1 };
            if (/INSERT INTO organizations/.test(sql)) return { command: 'INSERT', rows: [{ id: '201' }], rowCount: 1 };
            if (/SELECT id FROM users WHERE role/.test(sql)) return { command: 'SELECT', rows: [{ id: '1' }, { id: '2' }], rowCount: 2 };
            if (/SELECT email, email_notifications FROM users/.test(sql))
                return { command: 'SELECT', rows: [{ email: 'synthetic-admin@example.test', email_notifications: false }], rowCount: 1 };
            if (/INSERT INTO notifications/.test(sql)) return { command: 'INSERT', rows: [{ id: String(++notificationId) }], rowCount: 1 };
            if (/INSERT INTO organization_memberships/.test(sql) || /INSERT INTO audit_log/.test(sql))
                return { command: 'INSERT', rows: [], rowCount: 1 };
            if (/SELECT .*FROM users WHERE id = \$1/s.test(sql)) return { command: 'SELECT', rows: [{
                id: '101', role: 'hospital', status: 'pending', name: 'Synthetic Hospital', email: 'hospital@example.test',
                session_version: '0', verified: false, email_notifications: true, profile: null,
            }], rowCount: 1 };
            throw new Error(`Unexpected synthetic registration SQL: ${sql}`);
        },
        release() { calls.push({ sql: 'RELEASE', params: [] }); },
    };
    const db = createDatabaseAdapter({ driver: 'postgres', pool: { async connect() { return client; } } });
    const audit = createPostgresAudit(db);
    const notifyAdmins = (payload, tx) => notifyRole('admin', payload, tx);
    const router = createPostgresAuthRouter({ db, jwtSecret: 'synthetic-registration-test-secret', notifyAdmins });
    assert.ok(router.stack.some((layer) => layer.route?.path === '/register'));

    const handler = createPostgresRegisterHandler({ db, audit, notifyAdmins });
    let response;
    let status;
    await handler({
        body: { role: 'hospital', name: 'Synthetic Hospital', email: 'Hospital@Example.Test',
            password: 'Synthetic-Registration-493!', region: 'Synthetic Region', registration_identifier: 'SYNTH-HOSP-01' },
        lang: 'en', ip: '127.0.0.1', t: (message) => message,
    }, { status(value) { status = value; return this; }, json(body) { response = body; } }, (error) => { throw error; });

    assert.equal(status, 201);
    assert.equal(response.user.status, 'pending');
    for (const table of ['users', 'organizations', 'organization_memberships', 'notifications', 'audit_log'])
        assert.ok(calls.some(({ sql }) => sql.includes(`INSERT INTO ${table}`)), `missing ${table} insert`);
    assert.equal(calls.filter(({ sql }) => /INSERT INTO notifications/.test(sql)).length, 2);
    const userInsert = calls.find(({ sql }) => /INSERT INTO users/.test(sql));
    assert.match(userInsert.sql, /RETURNING id/);
    assert.ok(calls.findIndex(({ sql }) => /set_config\('app.user_id'/.test(sql)) <
        calls.findIndex(({ sql }) => /INSERT INTO organizations/.test(sql)), 'verified transaction identity must be set before organization RLS checks');
    assert.notEqual(userInsert.params[4], 'Synthetic-Registration-493!');
    assert.equal(await bcrypt.compare('Synthetic-Registration-493!', userInsert.params[4]), true);
    const auditInsert = calls.find(({ sql }) => /INSERT INTO audit_log/.test(sql));
    assert.deepEqual(auditInsert.params.slice(0, 4), ['101', 'Synthetic Hospital', 'hospital', 'auth.register']);
    assert.ok(calls.some(({ sql }) => sql === 'COMMIT'));
    assert.equal(calls.some(({ sql }) => sql === 'ROLLBACK'), false);
});
