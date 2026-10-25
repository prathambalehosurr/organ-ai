import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { resolveDatabaseDriver } from '../config.js';

test('database driver defaults to MariaDB and accepts only explicit supported names', () => {
    assert.equal(resolveDatabaseDriver(undefined), 'mariadb');
    assert.equal(resolveDatabaseDriver(''), 'mariadb');
    assert.equal(resolveDatabaseDriver(' MariaDB '), 'mariadb');
    assert.equal(resolveDatabaseDriver('POSTGRES'), 'postgres');
    assert.throws(() => resolveDatabaseDriver('mysql'), /DB_DRIVER must be mariadb or postgres/);
});

test('requesting PostgreSQL cannot silently start the MariaDB-backed application', () => {
    const serverDir = fileURLToPath(new URL('..', import.meta.url));
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', "import('./db.js')"], {
        cwd: serverDir,
        env: { ...process.env, DB_DRIVER: 'postgres' },
        encoding: 'utf8',
        timeout: 10000,
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /DB_DRIVER=postgres is not enabled/);
});
