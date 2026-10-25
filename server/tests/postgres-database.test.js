import assert from 'node:assert/strict';
import test from 'node:test';
import { createPostgresDatabase, resolvePostgresConfig } from '../utils/postgresDatabase.js';

const database = 'obbs_demo_clean';
const env = { DATABASE_URL: `postgresql://offline@localhost/${database}`, PGDATABASE: database };

test('PostgreSQL configuration is explicit, consistent, and excludes protected databases', () => {
    assert.throws(() => resolvePostgresConfig({}), /explicitly/);
    assert.throws(() => resolvePostgresConfig({ ...env, PGDATABASE: 'other' }), /same PostgreSQL database/);
    for (const name of ['obbs', 'obbs_demo'])
        assert.throws(() => resolvePostgresConfig({ DATABASE_URL: `postgresql://offline@localhost/${name}`, PGDATABASE: name }), /protected/);
    assert.equal(resolvePostgresConfig(env).database, database);
});

test('invalid configuration fails before creating a pool', async () => {
    let attempts = 0;
    class FakePool { constructor() { attempts += 1; } }
    await assert.rejects(createPostgresDatabase({ env: {}, Pool: FakePool }), /explicitly/);
    assert.equal(attempts, 0);
});

test('queries preserve PostgreSQL results, row counts, and RETURNING rows', async () => {
    const calls = [];
    class FakePool {
        constructor(options) { assert.equal(options.connectionString, env.DATABASE_URL); }
        async query(sql, params) {
            calls.push({ sql, params });
            return { rows: [{ id: 42 }], rowCount: 1, command: 'INSERT' };
        }
        async end() {}
    }
    const db = await createPostgresDatabase({ env, Pool: FakePool });
    const result = await db.query('INSERT INTO users (email) VALUES ($1) RETURNING id', ['demo@example.test']);
    assert.deepEqual(result, { rows: [{ id: 42 }], rowCount: 1, command: 'INSERT' });
    assert.deepEqual(calls, [{ sql: 'INSERT INTO users (email) VALUES ($1) RETURNING id', params: ['demo@example.test'] }]);
});

test('MariaDB syntax is rejected before a query reaches the pool', async () => {
    let attempts = 0;
    class FakePool {
        async query() { attempts += 1; }
        async end() {}
    }
    const db = await createPostgresDatabase({ env, Pool: FakePool });
    for (const sql of ['SELECT * FROM users WHERE id = ?', 'INSERT IGNORE INTO users(id) VALUES ($1)',
        'INSERT INTO users(id) VALUES ($1) ON DUPLICATE KEY UPDATE id = VALUES(id)',
        'SELECT IFNULL(name, \'\') FROM users', 'SELECT * FROM `users`'])
        await assert.rejects(async () => db.query(sql), /PostgreSQL SQL/);
    assert.equal(attempts, 0);
});

test('database identity verification compares the connected database with PGDATABASE', async () => {
    class FakePool {
        constructor(name) { this.name = name; }
        async query() { return { rows: [{ database_name: this.name }] }; }
        async end() {}
    }
    const db = await createPostgresDatabase({ env, Pool: class extends FakePool { constructor() { super(database); } } });
    await db.verifyDatabase();
    const wrong = await createPostgresDatabase({ env, Pool: class extends FakePool { constructor() { super('wrong_database'); } } });
    await assert.rejects(wrong.verifyDatabase(), /does not match/);
});

test('transactions commit before after-commit callbacks and always release the client', async () => {
    const calls = [];
    const client = { async query(sql) { calls.push(sql); return { rows: [], rowCount: 1 }; }, release() { calls.push('RELEASE'); } };
    class FakePool { async connect() { return client; } async end() {} }
    const db = await createPostgresDatabase({ env, Pool: FakePool });
    let callbackRan = false;
    const result = await db.withTransaction(async (tx) => {
        await tx.query('UPDATE users SET status = $1 WHERE id = $2', ['approved', 3]);
        tx.afterCommit.push(() => { callbackRan = true; });
        return 'done';
    });
    assert.equal(result, 'done');
    assert.equal(callbackRan, true);
    assert.deepEqual(calls, ['BEGIN', 'UPDATE users SET status = $1 WHERE id = $2', 'COMMIT', 'RELEASE']);
});

test('after-commit hook failures cannot turn a committed transaction into a rollback failure', async () => {
    const calls = [];
    const client = { async query(sql) { calls.push(sql); }, release() { calls.push('RELEASE'); } };
    class FakePool { async connect() { return client; } async end() {} }
    const db = await createPostgresDatabase({ env, Pool: FakePool, onAfterCommitError() { throw new Error('logger failed'); } });
    const result = await db.withTransaction(async (tx) => {
        tx.afterCommit.push(() => { throw new Error('notification failed'); });
        return 'committed';
    });
    assert.equal(result, 'committed');
    assert.deepEqual(calls, ['BEGIN', 'COMMIT', 'RELEASE']);
});

test('transaction failures roll back, skip callbacks, preserve original errors, and release', async () => {
    const calls = [];
    const client = { async query(sql) { calls.push(sql); if (sql === 'ROLLBACK') throw new Error('rollback failed'); }, release() { calls.push('RELEASE'); } };
    class FakePool { async connect() { return client; } async end() {} }
    const db = await createPostgresDatabase({ env, Pool: FakePool });
    let callbackRan = false;
    const original = new Error('query failed');
    await assert.rejects(db.withTransaction(async (tx) => {
        tx.afterCommit.push(() => { callbackRan = true; });
        await tx.query('UPDATE users SET status = $1 WHERE id = $2', ['approved', 3]);
        throw original;
    }), (error) => error === original);
    assert.equal(callbackRan, false);
    assert.deepEqual(calls, ['BEGIN', 'UPDATE users SET status = $1 WHERE id = $2', 'ROLLBACK', 'RELEASE']);
});
