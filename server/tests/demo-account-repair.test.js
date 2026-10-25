import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

test('demo account repair refuses any configured database other than obbs_demo before connecting', () => {
    const result = spawnSync(process.execPath, ['scripts/repair-organ-recipient.js', '--apply'], {
        cwd: new URL('..', import.meta.url),
        encoding: 'utf8',
        env: { ...process.env, NODE_ENV: 'test', DB_NAME: 'obbs' },
    });

    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Set process-scoped DB_NAME=obbs_demo/);
});
