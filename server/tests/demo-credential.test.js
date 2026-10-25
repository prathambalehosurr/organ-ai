import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { CLEAN_DEMO_MANAGER_EMAIL } from '../scripts/setup-clean-demo.js';
import { recordDemoCredential } from '../utils/development.js';

test('refusing an existing manager credential preserves its file byte-for-byte', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'organai-credential-test-'));
    const file = join(directory, 'demo-credentials.json');
    const original = Buffer.from(`{\n  "${CLEAN_DEMO_MANAGER_EMAIL}": "existing-synthetic-value"\n}\n`);
    try {
        await writeFile(file, original);
        await assert.rejects(recordDemoCredential(CLEAN_DEMO_MANAGER_EMAIL, 'replacement-synthetic-value', file), /already exists/);
        assert.deepEqual(await readFile(file), original);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

test('new credential files and directories receive restrictive permissions where supported', async (t) => {
    if (process.platform === 'win32') return t.skip('POSIX mode bits are not a reliable Windows ACL check.');
    const directory = await mkdtemp(join(tmpdir(), 'organai-credential-mode-test-'));
    const credentialDirectory = join(directory, '.local');
    const file = join(credentialDirectory, 'demo-credentials.json');
    try {
        await recordDemoCredential(CLEAN_DEMO_MANAGER_EMAIL, 'synthetic-only-value', file);
        assert.equal((await stat(credentialDirectory)).mode & 0o777, 0o700);
        assert.equal((await stat(file)).mode & 0o777, 0o600);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});
