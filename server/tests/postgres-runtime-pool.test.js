import assert from 'node:assert/strict';
import test from 'node:test';
import { postgresRuntimePoolOptions } from '../config/postgresRuntimePool.js';

const base = {
    SUPABASE_DB_HOST: 'pooler.example.test',
    SUPABASE_DB_PORT: '5432',
    SUPABASE_DB_NAME: 'postgres',
    SUPABASE_DB_USER: 'postgres.syntheticref',
    SUPABASE_DB_PASSWORD: 'postgres-password-must-not-be-used',
    SUPABASE_DB_CA_FILE: 'synthetic-ca-path',
    SUPABASE_RUNTIME_DB_USER: 'organai_runtime.syntheticref',
    SUPABASE_RUNTIME_DB_PASSWORD: 'synthetic-runtime-password',
};

test('runtime pool uses its own password and matching shared-pooler role identity with verified TLS', () => {
    const options = postgresRuntimePoolOptions(base, () => 'synthetic CA certificate');
    assert.equal(options.user, 'organai_runtime.syntheticref');
    assert.equal(options.password, 'synthetic-runtime-password');
    assert.equal(options.password === base.SUPABASE_DB_PASSWORD, false);
    assert.deepEqual(options.ssl, { ca: 'synthetic CA certificate', rejectUnauthorized: true });
    assert.equal(options.max, 1);
});

test('runtime pool fails closed when only the postgres password is configured', () => {
    const { SUPABASE_RUNTIME_DB_PASSWORD: _runtime, SUPABASE_RUNTIME_DB_USER: _runtimeUser, ...postgresOnly } = base;
    assert.throws(() => postgresRuntimePoolOptions(postgresOnly, () => 'unused'), /SUPABASE_RUNTIME_DB_USER, SUPABASE_RUNTIME_DB_PASSWORD/);
});

test('runtime pool rejects a pooler username from another project', () => {
    assert.throws(() => postgresRuntimePoolOptions({ ...base, SUPABASE_RUNTIME_DB_USER: 'organai_runtime.otherref' }, () => 'unused'), /matching Session Pooler usernames/);
});
