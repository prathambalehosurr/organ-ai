import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import test from 'node:test';
import { createDatabaseAdapter } from '../db/adapter.js';
import { createPostgresAuth } from '../middleware/postgresAuth.js';
import { createPostgresLoginHandler, createPostgresLogoutHandler } from '../routes/postgresAuth.js';
import { createPostgresAudit } from '../utils/postgresAudit.js';

const enabled = process.env.RUN_SUPABASE_PG_INTEGRATION === '1';
const secret = 'temporary-integration-only-secret-value';

test('PostgreSQL auth lifecycle uses synthetic temp users, sessions, and audit rows', { skip: !enabled }, async () => {
    const { pool } = await import('../config/db.js');
    const client = await pool.connect();
    const pinnedPool = { query: client.query.bind(client), connect: async () => ({
        query: client.query.bind(client),
        release() {},
    }) };
    const db = createDatabaseAdapter({ driver: 'postgres', pool: pinnedPool });
    const auth = createPostgresAuth({ db, jwtSecret: secret });
    const audit = createPostgresAudit(db);

    const call = async (handler, req, res = {}) => {
        let error;
        await handler(req, res, (nextError) => { error = nextError; });
        return { error, res };
    };

    try {
        const { rows } = await client.query('SELECT current_database() AS database_name');
        const actual = rows[0]?.database_name;
        assert.equal(actual, process.env.SUPABASE_DB_NAME, 'connected database must match SUPABASE_DB_NAME');
        assert.ok(!['obbs', 'obbs_demo'].includes(actual), 'refusing protected MariaDB database names');

        await client.query('CREATE TEMP TABLE users (LIKE public.users INCLUDING ALL)');
        await client.query('CREATE TEMP TABLE audit_log (LIKE public.audit_log INCLUDING ALL)');
        const password = 'Synthetic-Integration-Password-493!';
        const passwordHash = await bcrypt.hash(password, 4);
        const { rows: [inserted] } = await client.query(
            `INSERT INTO users (role, status, name, email, password_hash, session_version, language, verified)
             VALUES ('admin', 'approved', 'Synthetic Auth User', 'synthetic-auth@example.test', $1, 0, 'en', TRUE)
             RETURNING id`, [passwordHash]);

        const login = createPostgresLoginHandler({ db, audit, setSession: auth.setSession });
        const loginResponse = { cookies: [], cookie(...args) { this.cookies.push(args); }, json(body) { this.body = body; } };
        const { error: loginError } = await call(login, {
            body: { email: ' Synthetic-Auth@Example.Test ', password }, lang: 'en', ip: '127.0.0.1',
        }, loginResponse);
        assert.equal(loginError, undefined);
        assert.ok(loginResponse.body.token);
        assert.equal(loginResponse.body.user.id, Number(inserted.id));
        assert.equal(loginResponse.body.user.password_hash, undefined);
        assert.deepEqual(loginResponse.cookies[0][2], { httpOnly: true, secure: false, sameSite: 'lax', path: '/', maxAge: 8 * 3600000 });

        const failedResponse = { json(body) { this.body = body; } };
        const { error: failedLogin } = await call(login, {
            body: { email: 'synthetic-auth@example.test', password: 'Incorrect-Synthetic-Password!' }, lang: 'en', ip: '127.0.0.1',
        }, failedResponse);
        assert.equal(failedLogin.status, 401);

        const req = { headers: { authorization: `Bearer ${loginResponse.body.token}` }, cookies: {}, ip: '127.0.0.1' };
        let authError;
        await auth.authenticate(req, {}, (error) => { authError = error; });
        assert.equal(authError, undefined);
        assert.equal(req.user.id, Number(inserted.id));
        assert.equal(req.user.role, 'admin');

        let invalidTokenError;
        await auth.authenticate({ headers: { authorization: 'Bearer invalid.synthetic.token' }, cookies: {} }, {}, (error) => { invalidTokenError = error; });
        assert.match(invalidTokenError.message, /Invalid or expired session/);

        let denied;
        auth.requireRole('recipient')(req, {}, (error) => { denied = error; });
        assert.equal(denied.status, 403);

        const expiredToken = jwt.sign({ id: Number(inserted.id), version: 0 }, secret, { algorithm: 'HS256', expiresIn: -1 });
        let expiredError;
        await auth.authenticate({ headers: { authorization: `Bearer ${expiredToken}` }, cookies: {} }, {}, (error) => { expiredError = error; });
        assert.match(expiredError.message, /Invalid or expired session/);

        let disconnected = false;
        let cleared = false;
        const logout = createPostgresLogoutHandler({ db, audit, disconnectUser() { disconnected = true; }, clearSession() { cleared = true; } });
        const logoutResponse = { json(body) { this.body = body; } };
        const { error: logoutError } = await call(logout, { user: req.user, ip: '127.0.0.1' }, logoutResponse);
        assert.equal(logoutError, undefined);
        assert.deepEqual(logoutResponse.body, { message: 'Logged out' });
        assert.equal(disconnected, true);
        assert.equal(cleared, true);

        let revokedError;
        await auth.authenticate(req, {}, (error) => { revokedError = error; });
        assert.match(revokedError.message, /Invalid or expired session/);

        const { rows: auditRows } = await client.query("SELECT action FROM audit_log ORDER BY id");
        assert.deepEqual(auditRows.map(({ action }) => action), ['auth.login', 'auth.login_failed', 'auth.logout']);
    } finally {
        try { await client.query('DROP TABLE IF EXISTS pg_temp.audit_log, pg_temp.users'); } catch { /* Session cleanup removes temporary tables. */ }
        client.release();
        await pool.end();
    }
});
