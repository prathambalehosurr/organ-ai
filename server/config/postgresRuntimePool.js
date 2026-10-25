import { readFileSync } from 'node:fs';
import { Pool } from 'pg';

export function postgresRuntimePoolOptions(env = process.env, readCertificate = (path) => readFileSync(path, 'utf8')) {
    const missing = ['SUPABASE_DB_HOST', 'SUPABASE_DB_NAME', 'SUPABASE_DB_USER', 'SUPABASE_DB_CA_FILE',
        'SUPABASE_RUNTIME_DB_USER', 'SUPABASE_RUNTIME_DB_PASSWORD'].filter((name) => !env[name]);
    if (missing.length) throw new Error(`Missing runtime PostgreSQL settings: ${missing.join(', ')}`);

    const configuredPoolerUser = /^postgres\.([a-z0-9]+)$/i.exec(env.SUPABASE_DB_USER);
    const runtimePoolerUser = /^organai_runtime\.([a-z0-9]+)$/i.exec(env.SUPABASE_RUNTIME_DB_USER);
    if (!configuredPoolerUser || !runtimePoolerUser || configuredPoolerUser[1] !== runtimePoolerUser[1])
        throw new Error('Use matching Session Pooler usernames postgres.<project-ref> and organai_runtime.<project-ref>.');

    const port = Number(env.SUPABASE_DB_PORT || 5432);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('SUPABASE_DB_PORT must be a valid TCP port.');
    return {
        host: env.SUPABASE_DB_HOST,
        port,
        database: env.SUPABASE_DB_NAME,
        user: env.SUPABASE_RUNTIME_DB_USER,
        password: env.SUPABASE_RUNTIME_DB_PASSWORD,
        ssl: { ca: readCertificate(env.SUPABASE_DB_CA_FILE), rejectUnauthorized: true },
        max: 1,
        connectionTimeoutMillis: 5000,
        application_name: 'organai-runtime-readonly-check',
    };
}

export function createPostgresRuntimePool(env = process.env) {
    return new Pool(postgresRuntimePoolOptions(env));
}
