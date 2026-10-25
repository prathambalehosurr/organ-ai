import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import test from 'node:test';
import { createPostgresAuthRouter } from '../routes/postgresAuth.js';

const secret = 'router-test-secret-not-a-real-credential';

test('PostgreSQL auth router protects /me and logout, then revokes the issued session', async () => {
    const passwordHash = await bcrypt.hash('Synthetic-Router-Password-493!', 4);
    let sessionVersion = 2;
    const user = () => ({ id: 23, role: 'recipient', status: 'approved', name: 'Synthetic Recipient',
        email: 'synthetic-router@example.test', phone: null, session_version: sessionVersion,
        password_hash: passwordHash, language: 'en', verified: true, email_notifications: false,
        password_changed: null, profile: null });
    const query = async (sql) => {
        if (sql.includes('set_config')) return [];
        if (/SELECT id, role, status, name, email, password_hash/.test(sql)) return [user()];
        if (/SELECT id, role, status, name, email, phone/.test(sql)) return [user()];
        if (/UPDATE users SET session_version/.test(sql)) { sessionVersion += 1; return { affectedRows: 1 }; }
        return [];
    };
    const db = { query, async withTransaction(fn) { return fn(query); } };
    const router = createPostgresAuthRouter({ db, jwtSecret: secret, notifyAdmins: async () => {} });
    const loginRoute = router.stack.find((layer) => layer.route?.path === '/login').route;
    const meRoute = router.stack.find((layer) => layer.route?.path === '/me').route;
    const logoutRoute = router.stack.find((layer) => layer.route?.path === '/logout').route;
    const authenticate = router.stack.find((layer) => !layer.route).handle;
    const invoke = async (handler, req, res) => {
        let error;
        await handler(req, res, (nextError) => { error = nextError; });
        return error;
    };
    const loginResponse = { cookie() {}, json(body) { this.body = body; } };
    const loginError = await invoke(loginRoute.stack[0].handle,
        { body: { email: 'SYNTHETIC-ROUTER@example.test', password: 'Synthetic-Router-Password-493!' }, lang: 'en', ip: '127.0.0.1' }, loginResponse);
    assert.equal(loginError, undefined);
    const { token } = loginResponse.body;
    assert.ok(token);

    const req = { headers: { authorization: `Bearer ${token}` }, cookies: {}, ip: '127.0.0.1' };
    const denied = await invoke(authenticate, { headers: {}, cookies: {} }, {});
    assert.equal(denied.status, 401);
    assert.equal(await invoke(authenticate, req, {}), undefined);
    const meResponse = { json(body) { this.body = body; } };
    await invoke(meRoute.stack[0].handle, req, meResponse);
    assert.equal(meResponse.body.user.role, 'recipient');

    let cleared = false;
    const logoutResponse = { clearCookie() { cleared = true; }, json(body) { this.body = body; } };
    await invoke(logoutRoute.stack[0].handle, req, logoutResponse);
    assert.equal(logoutResponse.body.message, 'Logged out');
    assert.equal(cleared, true);

    const revoked = await invoke(authenticate, req, {});
    assert.equal(revoked.status, 401);
});
