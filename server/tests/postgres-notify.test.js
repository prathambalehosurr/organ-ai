import assert from 'node:assert/strict';
import test from 'node:test';
import { createDatabaseAdapter } from '../db/adapter.js';
import { notifyRegistrationAdmins, notifyRole } from '../utils/notify.js';

test('PostgreSQL registration fanout uses the restricted SQL function and defers browser delivery', async () => {
    const calls = [];
    const q = async (sql, params) => {
        calls.push({ sql, params });
        return [{ recipient_id: '8', notification_id: '91' }];
    };
    q.afterCommit = [];
    await notifyRegistrationAdmins({ ignored: 'payload is constructed in the database' }, q);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].sql, 'SELECT recipient_id, notification_id FROM public.queue_registration_admin_notifications()');
    assert.deepEqual(calls[0].params, undefined);
    assert.equal(q.afterCommit.length, 1);
});

test('notification role fanout uses PostgreSQL binding, RETURNING id, and defers delivery until commit', async () => {
    const calls = [];
    let inserted = 70;
    const pool = { async query(sql, params) {
        calls.push({ sql, params });
        if (/SELECT id FROM users/.test(sql)) return { command: 'SELECT', rows: [{ id: '21' }, { id: '22' }], rowCount: 2 };
        if (/SELECT email, email_notifications FROM users/.test(sql)) return { command: 'SELECT', rows: [{ email: 'synthetic@example.test', email_notifications: false }], rowCount: 1 };
        if (/INSERT INTO notifications/.test(sql)) return { command: 'INSERT', rows: [{ id: String(++inserted) }], rowCount: 1 };
        throw new Error(`Unexpected synthetic notification SQL: ${sql}`);
    } };
    const db = createDatabaseAdapter({ driver: 'postgres', pool });
    const tx = (statement, params) => db.query(statement, params);
    tx.afterCommit = [];
    await notifyRole('admin', { category: 'registration', title: 'Synthetic', message: 'Synthetic registration' }, tx);

    assert.equal(calls.filter(({ sql }) => /INSERT INTO notifications/.test(sql)).length, 2);
    assert.ok(calls.every(({ sql }) => !sql.includes('?')));
    assert.match(calls.find(({ sql }) => /INSERT INTO notifications/.test(sql)).sql, /RETURNING id/);
    assert.deepEqual(calls.filter(({ sql }) => /SELECT id FROM users/.test(sql))[0].params, ['admin']);
    assert.equal(tx.afterCommit.length, 2);
    assert.equal(calls.find(({ sql }) => /INSERT INTO notifications/.test(sql)).params[5], null);
});

test('MariaDB notification SQL branch remains selectable through the shared adapter contract', async () => {
    let sentSql;
    const pool = { async query(sql) { sentSql = sql; return [[{ id: 1 }], []]; } };
    const db = createDatabaseAdapter({ driver: 'mariadb', pool });
    await db.query({ mariadb: 'SELECT id FROM users WHERE role = ?', postgres: 'SELECT id FROM users WHERE role = $1' }, ['admin']);
    assert.equal(sentSql, 'SELECT id FROM users WHERE role = ?');
});
