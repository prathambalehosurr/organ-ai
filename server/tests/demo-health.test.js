import assert from 'node:assert/strict';
import { test } from 'node:test';
import { registerDemoHealth } from '../routes/demoHealth.js';
import { resolveDemoDatabaseTarget } from '../utils/demoDatabase.js';

async function invokeHealth(pool, expectedDatabase = 'obbs_demo') {
    let handler;
    registerDemoHealth({ get: (_path, callback) => { handler = callback; } }, pool, expectedDatabase);
    let status = 200;
    let body;
    await handler({}, { status(code) { status = code; return this; }, json(value) { body = value; return this; } });
    return { status, body };
}

test('demo database selection preserves obbs_demo default and requires explicit clean target', () => {
    assert.equal(resolveDemoDatabaseTarget([]), 'obbs_demo');
    assert.equal(resolveDemoDatabaseTarget(['--target', 'obbs_demo_clean']), 'obbs_demo_clean');
    assert.throws(() => resolveDemoDatabaseTarget(['--target', 'obbs']), /Expected the default/);
    assert.throws(() => resolveDemoDatabaseTarget(['obbs_demo_clean']), /Expected the default/);
});

test('demo health handler checks the expected database without binding a network port', async () => {
    const poolFor = (name) => ({ query: async (sql) => {
        assert.equal(sql, 'SELECT DATABASE() AS database_name');
        return [[{ database_name: name }]];
    } });
    assert.deepEqual(await invokeHealth(poolFor('obbs_demo')), {
        status: 200, body: { status: 'ok', service: 'organ-ai-demo', database: 'obbs_demo' },
    });
    assert.deepEqual(await invokeHealth(poolFor('obbs_demo_clean'), 'obbs_demo_clean'), {
        status: 200, body: { status: 'ok', service: 'organ-ai-demo', database: 'obbs_demo_clean' },
    });
    assert.deepEqual(await invokeHealth(poolFor('obbs'), 'obbs_demo_clean'), { status: 503, body: { status: 'error' } });
    assert.deepEqual(await invokeHealth({ query: async () => { throw new Error('unavailable'); } }), {
        status: 503, body: { status: 'error' },
    });
});
