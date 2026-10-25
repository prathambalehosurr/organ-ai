import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { Pool } from 'pg';

const required = ['SUPABASE_DB_HOST', 'SUPABASE_DB_USER', 'SUPABASE_DB_PASSWORD', 'SUPABASE_DB_NAME'];
const missing = required.filter((name) => !process.env[name]);
if (missing.length) throw new Error(`Missing Supabase database settings: ${missing.join(', ')}`);

const port = Number(process.env.SUPABASE_DB_PORT || 5432);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('SUPABASE_DB_PORT must be a valid TCP port.');
if (!process.env.SUPABASE_DB_CA_FILE) throw new Error('Missing Supabase database setting: SUPABASE_DB_CA_FILE');

export const pool = new Pool({
    host: process.env.SUPABASE_DB_HOST,
    port,
    database: process.env.SUPABASE_DB_NAME,
    user: process.env.SUPABASE_DB_USER,
    password: process.env.SUPABASE_DB_PASSWORD,
    ssl: { ca: readFileSync(process.env.SUPABASE_DB_CA_FILE, 'utf8'), rejectUnauthorized: true },
    max: 10,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 30000,
    application_name: 'organai-backend',
});

pool.on('error', (error) => {
    console.error('[supabase-db] idle connection error', error.code || 'unknown');
});

export async function checkSupabaseConnection() {
    try {
        const { rows } = await pool.query('SELECT current_database() AS database_name');
        return { ok: true, database: rows[0]?.database_name || null };
    } catch (error) {
        console.error('[supabase-db] health check failed', error.code || 'unknown');
        return { ok: false };
    }
}
