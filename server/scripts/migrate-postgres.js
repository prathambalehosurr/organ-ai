import { pathToFileURL } from 'node:url';
import { readPostgresMigrations, resolvePostgresTarget, applyPostgresMigrations } from '../utils/postgresMigration.js';
import { verifyPostgresSchema } from '../utils/postgresSchema.js';
import { readFile } from 'node:fs/promises';

export async function runPostgresMigrationCli({ argv, env, connectClient } = {}) {
    const target = resolvePostgresTarget(argv, env);
    const migrations = await readPostgresMigrations(new URL('../db/migrations/', import.meta.url));
    const manifest = JSON.parse(await readFile(new URL('../schema/required-objects.json', import.meta.url), 'utf8'));
    const makeClient = connectClient || (async (connectionString) => {
        const { Client } = await import('pg');
        return new Client({ connectionString });
    });
    const client = await makeClient(env.DATABASE_URL);
    try {
        await client.connect();
        const applied = await applyPostgresMigrations(client, target, migrations);
        await verifyPostgresSchema(client, target, manifest, migrations);
        return { target, applied };
    } finally {
        await client.end();
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    try {
        const result = await runPostgresMigrationCli({ argv: process.argv.slice(2), env: process.env });
        console.log(`PostgreSQL schema verified for ${result.target}; applied ${result.applied.length} migration(s).`);
    } catch (error) {
        console.error(`PostgreSQL migration stopped: ${error.message}`);
        process.exitCode = 1;
    }
}
