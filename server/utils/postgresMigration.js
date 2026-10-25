import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const MIGRATION_NAME = /^(\d{4})_([a-z0-9_]+)\.sql$/;
const PROTECTED_DATABASES = new Set(['obbs', 'obbs_demo']);

export function resolvePostgresTarget(argv, env) {
    if (!Array.isArray(argv) || argv.length !== 2 || argv[0] !== '--target')
        throw new Error('Pass an explicit --target database name.');
    const target = argv[1];
    if (!/^[a-z][a-z0-9_]{0,62}$/.test(target) || PROTECTED_DATABASES.has(target))
        throw new Error('The requested PostgreSQL target is invalid or protected.');
    if (target !== 'obbs_demo_clean' && !/^obbs_test_[a-z0-9_]+$/.test(target))
        throw new Error('PostgreSQL migrations are limited to obbs_demo_clean and generated obbs_test_* targets.');
    if (!env?.DATABASE_URL || !env?.PGDATABASE)
        throw new Error('Set DATABASE_URL and PGDATABASE explicitly for the requested target.');
    let parsed;
    try { parsed = new URL(env.DATABASE_URL); } catch { throw new Error('DATABASE_URL is not a valid PostgreSQL URL.'); }
    const urlDatabase = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
    if (!['postgres:', 'postgresql:'].includes(parsed.protocol) || urlDatabase !== target || env.PGDATABASE !== target)
        throw new Error('The URL database, PGDATABASE, and --target must match.');
    return target;
}

export async function readPostgresMigrations(directory) {
    const directoryPath = directory instanceof URL ? fileURLToPath(directory) : directory;
    const files = (await readdir(directoryPath)).filter((file) => file.endsWith('.sql')).sort();
    const migrations = [];
    for (const [index, file] of files.entries()) {
        const match = MIGRATION_NAME.exec(file);
        if (!match || Number(match[1]) !== index + 1) throw new Error(`Migration sequence is invalid at ${file}.`);
        const sql = await readFile(resolve(directoryPath, file), 'utf8');
        if (!sql.trim()) throw new Error(`Migration ${file} is empty.`);
        migrations.push({ version: Number(match[1]), name: match[2], file, sql,
            checksum: createHash('sha256').update(sql).digest('hex') });
    }
    if (!migrations.length) throw new Error('No PostgreSQL migrations were found.');
    return migrations;
}

export function validatePostgresMigrationHistory(applied, migrations) {
    if (applied.length > migrations.length) throw new Error('Database migration history is ahead of this checkout.');
    for (let i = 0; i < applied.length; i += 1) {
        const current = applied[i], expected = migrations[i];
        if (Number(current.version) !== expected.version || current.name !== expected.name || current.checksum !== expected.checksum)
            throw new Error(`Migration history conflict at version ${current.version}.`);
    }
}

async function assertDatabase(client, target) {
    const result = await client.query('SELECT current_database() AS database_name');
    if (result.rows?.[0]?.database_name !== target) throw new Error('Connected PostgreSQL database does not match --target.');
}

export async function applyPostgresMigrations(client, target, migrations) {
    await assertDatabase(client, target);
    await client.query('BEGIN');
    try {
        await assertDatabase(client, target);
        await client.query("SELECT pg_advisory_xact_lock(hashtext('organai_schema_migrations'))");
        await assertDatabase(client, target);
        await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
            version integer PRIMARY KEY,
            name text NOT NULL,
            checksum character(64) NOT NULL,
            applied_at timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP
        )`);
        await assertDatabase(client, target);
        const ledgerColumns = await client.query(`SELECT a.attname AS column_name,
            format_type(a.atttypid, a.atttypmod) AS data_type, NOT a.attnotnull AS nullable
            FROM pg_attribute a JOIN pg_class t ON t.oid = a.attrelid
            JOIN pg_namespace n ON n.oid = t.relnamespace
            WHERE n.nspname = 'public' AND t.relname = 'schema_migrations' AND t.relkind = 'r'
              AND a.attnum > 0 AND NOT a.attisdropped`);
        const expectedLedger = [
            ['version', 'integer', false], ['name', 'text', false], ['checksum', 'character(64)', false],
            ['applied_at', 'timestamp with time zone', false],
        ];
        if (ledgerColumns.rows?.length !== expectedLedger.length || expectedLedger.some(([name, type, nullable]) => {
            const column = ledgerColumns.rows.find((row) => row.column_name === name);
            return !column || column.data_type !== type || column.nullable !== nullable;
        })) throw new Error('The existing PostgreSQL migration ledger has an unexpected structure.');
        await assertDatabase(client, target);
        const ledgerKey = await client.query(`SELECT c.conname FROM pg_constraint c
            JOIN pg_class t ON t.oid = c.conrelid JOIN pg_namespace n ON n.oid = t.relnamespace
            WHERE n.nspname = 'public' AND t.relname = 'schema_migrations' AND c.contype = 'p'`);
        if (!ledgerKey.rows?.some((row) => row.conname === 'schema_migrations_pkey'))
            throw new Error('The PostgreSQL migration ledger has no expected primary key.');
        await assertDatabase(client, target);
        const history = await client.query('SELECT version, name, checksum FROM schema_migrations ORDER BY version');
        validatePostgresMigrationHistory(history.rows, migrations);
        const applied = [];
        for (const migration of migrations.slice(history.rows.length)) {
            await assertDatabase(client, target);
            await client.query(migration.sql);
            await assertDatabase(client, target);
            await client.query('INSERT INTO schema_migrations (version, name, checksum) VALUES ($1, $2, $3)',
                [migration.version, migration.name, migration.checksum]);
            applied.push(migration.version);
        }
        await assertDatabase(client, target);
        await client.query('COMMIT');
        return applied;
    } catch (error) {
        await client.query('ROLLBACK');
        throw error;
    }
}
