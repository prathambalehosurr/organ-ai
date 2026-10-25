import assert from 'node:assert/strict';
import test from 'node:test';
import { createDatabaseAdapter } from '../db/adapter.js';
import { getCachedOrganRoute, saveCachedOrganRoute } from '../utils/organRouteCache.js';

test('MariaDB adapter preserves query rows, result headers, and dialect-specific statements', async () => {
    const calls = [];
    const pool = { async query(sql, params) {
        calls.push({ sql, params });
        return sql.startsWith('SELECT') ? [[{ id: 7 }], []] : [{ insertId: 7, affectedRows: 1 }, []];
    } };
    const db = createDatabaseAdapter({ driver: 'mariadb', pool });
    assert.deepEqual(await db.query({ mariadb: 'SELECT id FROM t WHERE id = ?', postgres: 'SELECT id FROM t WHERE id = $1' }, [7]), [{ id: 7 }]);
    assert.deepEqual(await db.query('INSERT INTO t(id) VALUES (?)', [7]), { insertId: 7, affectedRows: 1 });
    assert.deepEqual(calls, [
        { sql: 'SELECT id FROM t WHERE id = ?', params: [7] },
        { sql: 'INSERT INTO t(id) VALUES (?)', params: [7] },
    ]);
});

test('PostgreSQL adapter binds native statements and maps generated IDs and affected rows', async () => {
    const calls = [];
    const pool = { async query(sql, params) {
        calls.push({ sql, params });
        if (sql.startsWith('INSERT')) return { command: 'INSERT', rowCount: 1, rows: [{ id: '42' }], fields: [{ name: 'id', dataTypeID: 20 }] };
        return { command: 'UPDATE', rowCount: 2, rows: [], fields: [] };
    } };
    const db = createDatabaseAdapter({ driver: 'postgres', pool });
    const insert = await db.query({ mariadb: 'INSERT INTO t(name) VALUES (?)', postgres: 'INSERT INTO t(name) VALUES ($1) RETURNING id' }, ['synthetic']);
    assert.equal(insert.insertId, 42);
    assert.equal(insert.affectedRows, 1);
    assert.deepEqual(await db.query('UPDATE t SET name = $1 WHERE id > $2', ['x', 0]), { insertId: undefined, affectedRows: 2, rowCount: 2, rows: [] });
    assert.deepEqual(calls, [
        { sql: 'INSERT INTO t(name) VALUES ($1) RETURNING id', params: ['synthetic'] },
        { sql: 'UPDATE t SET name = $1 WHERE id > $2', params: ['x', 0] },
    ]);
    await assert.rejects(db.query('SELECT * FROM t WHERE id = ?', [1]), /PostgreSQL statements must use/);
});

test('organ route-cache operations stay MariaDB-compatible through the shared adapter', async () => {
    const calls = [];
    const cached = { distance_meters: 8450, duration_seconds: 930, geometry: null, calculated_at: '2026-10-24T00:00:00Z' };
    const db = createDatabaseAdapter({ driver: 'mariadb', pool: { async query(sql, params) {
        calls.push({ sql, params });
        return sql.startsWith('SELECT') ? [[cached], []] : [{ affectedRows: 1 }, []];
    } } });
    assert.equal(await getCachedOrganRoute(db.query, 11, 12), cached);
    await saveCachedOrganRoute(db.query, 11, 12, { distance_meters: 9000, duration_seconds: 1000, geometry: null });
    assert.match(calls[0].sql, /DATE_SUB\(UTC_TIMESTAMP\(\), INTERVAL 15 MINUTE\)/);
    assert.deepEqual(calls[0].params, [11, 12]);
    assert.match(calls[1].sql, /ON DUPLICATE KEY UPDATE/);
    assert.deepEqual(calls[1].params, [11, 12, 9000, 1000, null]);
});

test('PostgreSQL BIGINT values become numbers only when safely representable', async () => {
    const pool = { async query() { return { command: 'SELECT', rowCount: 2, rows: [{ id: '4294967295' }, { id: '9007199254740992' }],
        fields: [{ name: 'id', dataTypeID: 20 }] }; } };
    const db = createDatabaseAdapter({ driver: 'postgres', pool });
    assert.deepEqual(await db.query('SELECT id FROM t'), [{ id: 4294967295 }, { id: '9007199254740992' }]);
});

test('transactions commit before callbacks and roll back without losing the original error', async () => {
    const calls = [];
    const client = { async query(sql, params) {
        calls.push({ sql, params });
        return { command: sql === 'INSERT INTO t(id) VALUES ($1) RETURNING id' ? 'INSERT' : 'UPDATE', rowCount: 1,
            rows: sql.startsWith('INSERT') ? [{ id: '12' }] : [], fields: sql.startsWith('INSERT') ? [{ name: 'id', dataTypeID: 20 }] : [] };
    }, release() { calls.push({ sql: 'RELEASE' }); } };
    const db = createDatabaseAdapter({ driver: 'postgres', pool: { async connect() { return client; } } });
    let callbackRan = false;
    await db.withTransaction(async (q) => {
        const result = await q('INSERT INTO t(id) VALUES ($1) RETURNING id', [12]);
        assert.equal(result.insertId, 12);
        q.afterCommit.push(() => { callbackRan = true; });
    });
    assert.equal(callbackRan, true);
    assert.deepEqual(calls.map(({ sql }) => sql), ['BEGIN', 'INSERT INTO t(id) VALUES ($1) RETURNING id', 'COMMIT', 'RELEASE']);

    calls.length = 0;
    const failure = new Error('synthetic failure');
    await assert.rejects(db.withTransaction(async () => { throw failure; }), (error) => error === failure);
    assert.deepEqual(calls.map(({ sql }) => sql), ['BEGIN', 'ROLLBACK', 'RELEASE']);
});

test('MariaDB transactions preserve connection-bound results and after-commit behavior', async () => {
    const calls = [];
    const client = {
        async beginTransaction() { calls.push('BEGIN'); },
        async query(sql, params) {
            calls.push({ sql, params });
            return sql.startsWith('SELECT') ? [[{ id: 9 }], []] : [{ insertId: 9, affectedRows: 1 }, []];
        },
        async commit() { calls.push('COMMIT'); },
        async rollback() { calls.push('ROLLBACK'); },
        release() { calls.push('RELEASE'); },
    };
    const db = createDatabaseAdapter({ driver: 'mariadb', pool: { async getConnection() { return client; } } });
    let notified = false;
    await db.withTransaction(async (q) => {
        assert.deepEqual(await q('SELECT id FROM t WHERE id = ?', [9]), [{ id: 9 }]);
        assert.deepEqual(await q('INSERT INTO t(id) VALUES (?)', [9]), { insertId: 9, affectedRows: 1 });
        q.afterCommit.push(() => { notified = true; });
    });
    assert.equal(notified, true);
    assert.deepEqual(calls.map((call) => typeof call === 'string' ? call : call.sql), [
        'BEGIN', 'SELECT id FROM t WHERE id = ?', 'INSERT INTO t(id) VALUES (?)', 'COMMIT', 'RELEASE',
    ]);
});
