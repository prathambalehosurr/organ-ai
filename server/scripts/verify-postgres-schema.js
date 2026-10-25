import { pathToFileURL } from 'node:url';
import { readFile } from 'node:fs/promises';
import { readPostgresMigrations, resolvePostgresTarget } from '../utils/postgresMigration.js';
import { verifyPostgresSchema } from '../utils/postgresSchema.js';

export async function runPostgresSchemaVerifier({ argv, env, connectClient } = {}) {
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
        return await verifyPostgresSchema(client, target, manifest, migrations);
    } finally {
        await client.end();
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    try {
        const result = await runPostgresSchemaVerifier({ argv: process.argv.slice(2), env: process.env });
        console.log(`PostgreSQL schema verified: ${result.tables} tables and ${result.migrations} migration(s).`);
    } catch (error) {
        console.error(`PostgreSQL schema verification failed: ${error.message}`);
        process.exitCode = 1;
    }
}
