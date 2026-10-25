import assert from 'node:assert/strict';
import test from 'node:test';
import { startVerifiedDemoServer } from '../utils/demoServerStartup.js';

const base = { argv: ['--target', 'obbs_demo_clean'], processDbName: 'obbs_demo_clean',
    configuredDatabase: 'obbs_demo_clean', production: false };

test('demo startup rejects invalid or mismatched targets before database query or listen', async () => {
    for (const options of [
        { ...base, argv: ['--target', 'obbs'] },
        { ...base, processDbName: 'obbs_demo' },
        { ...base, configuredDatabase: 'obbs' },
        { ...base, production: true },
    ]) {
        let queries = 0;
        let listens = 0;
        await assert.rejects(startVerifiedDemoServer({ ...options,
            pool: { query: async () => { queries += 1; return [[{ database_name: 'obbs_demo_clean' }]]; } },
            registerHealth() {}, listen() { listens += 1; } }));
        assert.equal(queries, 0);
        assert.equal(listens, 0);
    }
});

test('demo startup verifies the connected database before registering health or listening', async () => {
    for (const actualDatabase of ['obbs', 'obbs_demo']) {
        const calls = [];
        await assert.rejects(startVerifiedDemoServer({ ...base,
            pool: { query: async () => { calls.push('query'); return [[{ database_name: actualDatabase }]]; } },
            registerHealth() { calls.push('health'); }, listen() { calls.push('listen'); } }));
        assert.deepEqual(calls, ['query']);
    }

    const calls = [];
    const target = await startVerifiedDemoServer({ ...base,
        pool: { query: async (sql) => { calls.push(['query', sql]); return [[{ database_name: 'obbs_demo_clean' }]]; } },
        registerHealth(value) { calls.push(['health', value]); }, listen() { calls.push(['listen']); } });
    assert.equal(target, 'obbs_demo_clean');
    assert.deepEqual(calls, [
        ['query', 'SELECT DATABASE() AS database_name'],
        ['health', 'obbs_demo_clean'],
        ['listen'],
    ]);
});
