import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import test from 'node:test';
import { createPostgresAuth, POSTGRES_PUBLIC_USER_FIELDS, postgresPublicUser } from '../middleware/postgresAuth.js';
import { createPostgresForgotPasswordHandler, createPostgresLoginHandler, createPostgresLogoutHandler,
    createPostgresProfileHandler, createPostgresRegisterHandler, createPostgresResetPasswordHandler } from '../routes/postgresAuth.js';
import { createPostgresAudit } from '../utils/postgresAudit.js';

const secret = 'offline-test-secret-that-is-not-a-credential';
const userRow = (overrides = {}) => ({ id: '19', role: 'admin', status: 'approved', name: 'Demo Manager', email: 'manager@example.test',
    password_hash: 'not-used-by-middleware', session_version: '4', language: 'en', verified: true,
    email_notifications: false, password_changed: null, ...overrides });
const request = (token) => ({ headers: { authorization: `Bearer ${token}` }, cookies: {}, ip: '127.0.0.1' });
const mockDb = (query) => ({ query, async withTransaction(fn) {
    const tx = (...args) => query(...args);
    tx.afterCommit = [];
    return fn(tx);
} });

test('PostgreSQL session middleware uses $ parameters, handles bigint rows, and checks active status/version', async () => {
    let statement;
    let values;
    const db = mockDb(async (sql, params) => {
        statement = sql;
        values = params;
        return sql.includes('set_config') ? [] : [userRow()];
    });
    const auth = createPostgresAuth({ db, jwtSecret: secret });
    const token = jwt.sign({ id: 19, version: 4 }, secret, { algorithm: 'HS256', expiresIn: '5m' });
    const req = request(token);
    let forwarded;
    await auth.authenticate(req, {}, (error) => { forwarded = error; });
    assert.equal(forwarded, undefined);
    assert.equal(req.user.id, 19);
    assert.equal(req.user.email_notifications, false);
    assert.match(statement, /EXTRACT\(EPOCH FROM password_changed_at\)/);
    assert.match(statement, /WHERE id = \$1/);
    assert.deepEqual(values, [19]);
});

test('PostgreSQL session middleware rejects suspended, stale, and pre-password-change sessions', async () => {
    const cases = [
        [userRow({ status: 'suspended' }), /not active/],
        [userRow({ session_version: '5' }), /Invalid or expired session/],
        [userRow({ password_changed: String(Math.floor(Date.now() / 1000) + 30) }), /password was changed/],
    ];
    for (const [row, message] of cases) {
        const auth = createPostgresAuth({ db: mockDb(async (sql) => sql.includes('set_config') ? [] : [row]), jwtSecret: secret });
        const token = jwt.sign({ id: 19, version: 4 }, secret, { algorithm: 'HS256', expiresIn: '5m' });
        let forwarded;
        await auth.authenticate(request(token), {}, (error) => { forwarded = error; });
        assert.match(forwarded.message, message);
    }
});

test('PostgreSQL authorization middleware denies roles outside the allowlist', () => {
    const auth = createPostgresAuth({ db: mockDb(async () => []), jwtSecret: secret });
    let forwarded;
    auth.requireRole('admin')({ user: { role: 'recipient' } }, {}, (error) => { forwarded = error; });
    assert.equal(forwarded.status, 403);
});

test('PostgreSQL login normalizes email, checks bcrypt, audits, and preserves the public response', async () => {
    const hash = await bcrypt.hash('Synthetic-Password-493!', 4);
    const calls = [];
    const db = mockDb(async (sql, params) => {
        calls.push({ sql, params });
        if (sql.includes('set_config')) return [];
        return [userRow({ password_hash: hash, email: 'manager@example.test' })];
    });
    const auditEvents = [];
    const handler = createPostgresLoginHandler({ db, audit: async (...args) => auditEvents.push(args),
        setSession(_res, user) { assert.equal(user.id, '19'); return 'opaque-test-token'; } });
    let body;
    let forwarded;
    await handler({ body: { email: ' Manager@Example.Test ', password: 'Synthetic-Password-493!' }, lang: 'en' },
        { json(value) { body = value; } }, (error) => { forwarded = error; });
    assert.equal(forwarded, undefined);
    assert.equal(body.token, 'opaque-test-token');
    assert.equal(body.user.id, 19);
    assert.equal(body.user.password_hash, undefined);
    assert.equal(auditEvents[0][1], 'auth.login');
    const lookup = calls.find(({ sql }) => /FROM users WHERE email/.test(sql));
    assert.deepEqual(lookup.params, ['manager@example.test']);
    assert.match(lookup.sql, /WHERE email = \$1/);
});

test('PostgreSQL login audits invalid credentials without exposing the password', async () => {
    const auditCalls = [];
    const db = mockDb(async (sql, params) => {
        if (sql.includes('set_config')) return [];
        if (sql.includes('FROM users WHERE email')) return [];
        auditCalls.push({ sql, params });
        return [];
    });
    const handler = createPostgresLoginHandler({ db, audit: createPostgresAudit(db), setSession() { throw new Error('not reached'); } });
    let forwarded;
    await handler({ body: { email: 'not-found@example.test', password: 'Private-Password-1!' }, lang: 'en' }, { json() {} }, (error) => { forwarded = error; });
    assert.equal(forwarded.status, 401);
    assert.equal(JSON.stringify(auditCalls).includes('Private-Password-1!'), false);
    assert.equal(JSON.stringify(auditCalls[0].params).includes('not-found@example.test'), true);
});

test('PostgreSQL logout invalidates the session and audits in the same transaction', async () => {
    const calls = [];
    const db = mockDb(async (sql, params) => { calls.push({ sql, params }); return { insertId: undefined, affectedRows: 1, rowCount: 1, rows: [] }; });
    let cleared = false;
    let disconnected = false;
    let response;
    const handler = createPostgresLogoutHandler({ db, audit: async (_req, action, _data, tx) => {
        calls.push({ sql: `AUDIT ${action}`, sameTransaction: Boolean(tx) });
    }, clearSession() { cleared = true; }, disconnectUser() { disconnected = true; } });
    await handler({ user: { id: 19 } }, { json(body) { response = body; } }, (error) => { throw error; });
    const update = calls.find(({ sql }) => sql.includes('session_version = session_version + 1'));
    assert.deepEqual(update.params, [19]);
    assert.equal(calls.find(({ sameTransaction }) => sameTransaction).sameTransaction, true);
    assert.equal(cleared, true);
    assert.equal(disconnected, true);
    assert.deepEqual(response, { message: 'Logged out' });
});

test('PostgreSQL audit uses parameterized SQL and keeps details in JSONB', async () => {
    let call;
    const audit = createPostgresAudit({ async query(sql, params) { call = { sql, params }; } });
    await audit({ ip: '127.0.0.1' }, 'auth.login', { actor: { id: 19, name: 'Demo Manager', role: 'admin' }, details: { method: 'password' } });
    assert.match(call.sql, /VALUES \(\$1, \$2, \$3, \$4, \$5, \$6, \$7::jsonb, \$8\)/);
    assert.deepEqual(call.params.slice(0, 4), [19, 'Demo Manager', 'admin', 'auth.login']);
    assert.equal(call.params[6], '{"method":"password"}');
});

test('PostgreSQL public user conversion removes session and password fields', () => {
    const user = postgresPublicUser(userRow());
    assert.equal(user.password_hash, undefined);
    assert.equal(user.session_version, undefined);
    assert.equal(user.id, 19);
});

test('PostgreSQL public user projection uses the narrowly scoped confirmer helper', () => {
    assert.match(POSTGRES_PUBLIC_USER_FIELDS, /public\.auth_blood_type_confirmer_name\(\)/);
    assert.doesNotMatch(POSTGRES_PUBLIC_USER_FIELDS, /blood_type_confirmed_by\s*\)/);
});

test('PostgreSQL registration creates a synthetic recipient, stores only its bcrypt hash, and audits transactionally', async () => {
    const calls = [];
    const saved = userRow({ id: '41', role: 'recipient', status: 'approved', password_hash: 'hidden', password_changed: null });
    const db = mockDb(async (sql, params) => {
        calls.push({ sql, params });
        if (sql.includes('set_config')) return [];
        if (/SELECT id FROM users WHERE email/.test(sql)) return [];
        if (/INSERT INTO users/.test(sql)) return { rows: [{ id: '41' }] };
        if (sql.includes('FROM users WHERE id = $1')) return [saved];
        return { rows: [] };
    });
    let notice;
    let auditEvent;
    const handler = createPostgresRegisterHandler({ db,
        async audit(_req, action, data, tx) { auditEvent = { action, data, sameTransaction: typeof tx === 'function' }; },
        async notifyAdmins(payload, tx) { notice = { payload, sameTransaction: typeof tx === 'function' }; },
    });
    let response;
    let error;
    await handler({ body: { role: 'recipient', name: 'Synthetic Recipient', email: ' Recipient@Example.Test ', password: 'Synthetic-Password-493!' },
        lang: 'en', t: (message) => message }, { status(code) { this.statusCode = code; return this; }, json(body) { response = body; } }, (e) => { error = e; });
    assert.equal(error, undefined);
    assert.equal(response.user.id, 41);
    assert.equal(response.user.password_hash, undefined);
    assert.equal(response.message, 'Account created. You can now log in.');
    assert.equal(notice.payload.category, 'registration');
    assert.equal(notice.sameTransaction, true);
    assert.equal(auditEvent.action, 'auth.register');
    assert.equal(auditEvent.sameTransaction, true);
    assert.deepEqual(calls.find(({ sql }) => /INSERT INTO users/.test(sql)).params.slice(0, 4),
        ['recipient', 'approved', 'Synthetic Recipient', 'recipient@example.test']);
    assert.notEqual(calls.find(({ sql }) => /INSERT INTO users/.test(sql)).params[4], 'Synthetic-Password-493!');
    assert.match(calls.find(({ sql }) => /INSERT INTO users/.test(sql)).sql, /RETURNING id/);
});

test('PostgreSQL hospital registration creates a pending organization and administrator membership', async () => {
    const statements = [];
    const saved = userRow({ id: '52', role: 'hospital', status: 'pending', password_hash: 'hidden', password_changed: null });
    const db = mockDb(async (sql) => {
        statements.push(sql);
        if (sql.includes('set_config')) return [];
        if (/SELECT id FROM users WHERE email/.test(sql)) return [];
        if (/INSERT INTO users/.test(sql)) return { rows: [{ id: '52' }] };
        if (/INSERT INTO organizations/.test(sql)) return { rows: [{ id: '63' }] };
        if (sql.includes('FROM users WHERE id = $1')) return [saved];
        return { rows: [] };
    });
    const handler = createPostgresRegisterHandler({ db, async audit() {}, async notifyAdmins() {} });
    let response;
    await handler({ body: { role: 'hospital', name: 'Synthetic Hospital', email: 'hospital@example.test',
        password: 'Synthetic-Password-493!', region: 'Synthetic Region', registration_identifier: 'SYNTH-001' },
        lang: 'en', t: (message) => message }, { status() { return this; }, json(body) { response = body; } }, (error) => { throw error; });
    assert.equal(response.user.status, 'pending');
    assert.equal(response.message, 'Registration received. A platform administrator must approve this organization before you can log in.');
    assert.ok(statements.some((sql) => /INSERT INTO organizations/.test(sql)));
    assert.ok(statements.some((sql) => /INSERT INTO organization_memberships/.test(sql)));
});

test('PostgreSQL profile/password change is self-scoped, parameterized, and revokes other sessions', async () => {
    const currentHash = await bcrypt.hash('Synthetic-Old-Password-493!', 4);
    const statements = [];
    const db = mockDb(async (sql, params) => {
        statements.push({ sql, params });
        if (sql.includes('set_config')) return [];
        if (/SELECT password_hash FROM users/.test(sql)) return [{ password_hash: currentHash }];
        if (/SELECT .*FROM users WHERE id = \$1/s.test(sql)) return [userRow({ session_version: '5', name: 'Updated Recipient' })];
        return { rows: [] };
    });
    let auditAction;
    let issuedVersion;
    let disconnected = false;
    const handler = createPostgresProfileHandler({ db,
        async audit(_req, action) { auditAction = action; },
        auth: { setSession(_res, user) { issuedVersion = user.session_version; return 'synthetic-new-token'; } },
        disconnectUser() { disconnected = true; },
    });
    let response;
    await handler({ user: { id: 19, role: 'recipient' }, body: {
        name: 'Updated Recipient', currentPassword: 'Synthetic-Old-Password-493!', newPassword: 'Synthetic-New-Password-493!',
    }, t: (message) => message }, { json(body) { response = body; } }, (error) => { throw error; });
    const update = statements.find(({ sql }) => sql.startsWith('UPDATE users'));
    assert.match(update.sql, /name = \$1/);
    assert.match(update.sql, /password_hash = \$2/);
    assert.match(update.sql, /password_changed_at = to_timestamp\(\$3\)/);
    assert.match(update.sql, /session_version = session_version \+ 1/);
    assert.match(update.sql, /WHERE id = \$4/);
    assert.deepEqual(update.params.slice(0, 1), ['Updated Recipient']);
    assert.equal(auditAction, 'auth.password_changed');
    assert.equal(issuedVersion, '5');
    assert.equal(disconnected, true);
    assert.equal(response.token, 'synthetic-new-token');
    assert.equal(response.user.password_hash, undefined);
});

test('PostgreSQL forgot-password remains enumeration-safe and stores only a token hash', async () => {
    const calls = [];
    let finishMail;
    const mailFinished = new Promise((resolve) => { finishMail = resolve; });
    const db = mockDb(async (sql, params) => {
        calls.push({ sql, params });
        if (sql.includes('set_config')) return [];
        if (/SELECT id, name, email FROM users/.test(sql)) return [{ id: 31, name: 'Synthetic Reset User', email: 'reset@example.test' }];
        if (/SELECT id FROM password_resets/.test(sql)) return [];
        return { rows: [] };
    });
    let auditAction;
    let response;
    const handler = createPostgresForgotPasswordHandler({ db, minutes: 30,
        async audit(_req, action) { auditAction = action; }, link: (path) => `https://demo.invalid${path}`,
        async mail(message) { finishMail(message); } });
    await handler({ body: { email: 'Reset@Example.Test' }, t: (message, vars) => JSON.stringify({ message, vars }) },
        { json(body) { response = body; } }, (error) => { throw error; });
    const sent = await mailFinished;
    assert.match(response.message, /If an account exists/);
    assert.equal(auditAction, 'auth.password_reset_requested');
    assert.equal(sent.to, 'reset@example.test');
    assert.match(sent.text, /https:\/\/demo\.invalid\/reset-password\?token=/);
    const insert = calls.find(({ sql }) => /INSERT INTO password_resets/.test(sql));
    assert.match(insert.sql, /CURRENT_TIMESTAMP \+ \(\$3 \* INTERVAL '1 minute'\)/);
    assert.match(insert.params[1], /^[a-f0-9]{64}$/);
    assert.equal(insert.params.includes(sent.text.match(/token=([^\s]+)/)?.[1]), false);
    assert.equal(calls.find(({ sql }) => sql.includes("set_config('app.auth_lookup_email'" )).params[0], 'reset@example.test');
});

test('PostgreSQL reset consumes links, updates password/session version, and audits in one transaction', async () => {
    const calls = [];
    const db = mockDb(async (sql, params) => {
        calls.push({ sql, params });
        if (sql.includes('set_config')) return [];
        if (/SELECT user_id FROM password_resets/.test(sql)) return [{ user_id: 31 }];
        if (/SELECT name, role FROM users/.test(sql)) return [{ name: 'Synthetic Reset User', role: 'recipient' }];
        return { rows: [] };
    });
    let audit;
    let notice;
    let disconnected = false;
    let response;
    const handler = createPostgresResetPasswordHandler({ db,
        async audit(_req, action, _data, tx) { audit = { action, sameTransaction: typeof tx === 'function' }; },
        async notifyUser(id, message, tx) { notice = { id, message, sameTransaction: typeof tx === 'function' }; },
        disconnectUser() { disconnected = true; },
    });
    await handler({ body: { token: 'synthetic-one-time-token', password: 'Synthetic-New-Password-493!' },
        t: (message) => message }, { json(body) { response = body; } }, (error) => { throw error; });
    const userUpdate = calls.find(({ sql }) => /UPDATE users SET password_hash/.test(sql));
    const resetUpdate = calls.find(({ sql }) => /UPDATE password_resets SET used_at/.test(sql));
    const resetLookup = calls.find(({ sql }) => /SELECT user_id FROM password_resets/.test(sql));
    assert.match(resetLookup.sql, /used_at IS NULL AND expires_at > CURRENT_TIMESTAMP FOR UPDATE/);
    const resetContext = calls.find(({ sql }) => sql.includes("set_config('app.reset_token_hash'"));
    assert.match(resetContext.params[0], /^[a-f0-9]{64}$/);
    assert.notEqual(resetContext.params[0], 'synthetic-one-time-token');
    assert.match(userUpdate.sql, /session_version = session_version \+ 1/);
    assert.match(resetUpdate.sql, /WHERE user_id = \$1 AND used_at IS NULL/);
    assert.match(resetUpdate.sql, /SET used_at = CURRENT_TIMESTAMP/);
    assert.equal(notice.id, 31);
    assert.equal(notice.sameTransaction, true);
    assert.equal(audit.action, 'auth.password_reset');
    assert.equal(audit.sameTransaction, true);
    assert.equal(disconnected, true);
    assert.equal(response.message, 'Your password has been reset. You can now log in with the new password.');
});
