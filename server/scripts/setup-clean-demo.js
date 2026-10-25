import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import mysql from 'mysql2/promise';
import bcrypt from 'bcryptjs';

const PROCESS_DB_NAME = process.env.DB_NAME;

export const CLEAN_DEMO_DATABASE = 'obbs_demo_clean';
export const CLEAN_DEMO_DATASET = 'organai-clean-demo-v1';
export const CLEAN_DEMO_MANAGER_EMAIL = 'clean-manager@demo.local';

export const CLEAN_DEMO_SCHEMA_TABLES = [
    'users', 'appointments', 'donations', 'blood_stock', 'blood_requests', 'inter_bank_requests', 'blood_units',
    'notifications', 'deferrals', 'donor_appeals', 'campaigns', 'appeal_recipients', 'password_resets', 'audit_log',
    'organ_pledges', 'organizations', 'organization_memberships', 'organ_requests', 'organ_inventory',
    'organ_transplant_centres', 'organ_retrieval_events', 'organ_matching_rule_sets', 'organ_matching_evaluations',
    'organ_matching_decisions', 'organ_route_cache', 'organ_transports',
];

export function splitCleanDemoSqlStatements(source) {
    const statements = [];
    let current = '';
    let quote = null;
    let lineComment = false;
    let blockComment = false;

    for (let i = 0; i < source.length; i += 1) {
        const char = source[i];
        const next = source[i + 1];
        if (lineComment) {
            if (char === '\n') { lineComment = false; current += '\n'; }
            continue;
        }
        if (blockComment) {
            if (char === '*' && next === '/') { blockComment = false; i += 1; }
            continue;
        }
        if (quote) {
            current += char;
            if (char === '\\' && next) { current += next; i += 1; }
            else if (char === quote) {
                if (next === quote) { current += next; i += 1; }
                else quote = null;
            }
            continue;
        }
        if (char === '-' && next === '-' && /\s/.test(source[i + 2] || '')) { lineComment = true; i += 1; continue; }
        if (char === '#') { lineComment = true; continue; }
        if (char === '/' && next === '*') { blockComment = true; i += 1; continue; }
        if (char === "'" || char === '"' || char === '`') { quote = char; current += char; continue; }
        if (char === ';') {
            if (current.trim()) statements.push(current.trim());
            current = '';
            continue;
        }
        current += char;
    }
    if (quote || blockComment) throw new Error('The checked-in schema contains an unterminated SQL quote or comment.');
    if (current.trim()) throw new Error('The checked-in schema must terminate every SQL statement with a semicolon.');
    return statements;
}

export function validateCleanDemoSchema(source) {
    const statements = splitCleanDemoSqlStatements(source);
    if (statements[0]?.replace(/\s+/g, ' ').toUpperCase() !== 'SET FOREIGN_KEY_CHECKS = 0' ||
        statements.at(-1)?.replace(/\s+/g, ' ').toUpperCase() !== 'SET FOREIGN_KEY_CHECKS = 1') {
        throw new Error('The checked-in schema must bracket table creation with foreign-key checks.');
    }
    const createStatements = statements.slice(1, -1);
    const names = createStatements.map((statement) => {
        const match = /^CREATE TABLE IF NOT EXISTS ([a-z][a-z0-9_]*)\s*\([\s\S]*\) ENGINE\s*=\s*InnoDB\s+DEFAULT CHARSET\s*=\s*utf8mb4$/i.exec(statement);
        if (!match) throw new Error('The checked-in schema contains a statement outside the clean setup allowlist.');
        return match[1];
    });
    if (new Set(names).size !== CLEAN_DEMO_SCHEMA_TABLES.length || CLEAN_DEMO_SCHEMA_TABLES.some((table) => !names.includes(table)))
        throw new Error('The checked-in schema table list changed; review it before clean-demo setup.');
    return statements;
}

export function validateCleanDemoTarget(argv, processDbName, dbConfig, production) {
    if (argv.length !== 2 || argv[0] !== '--target' || argv[1] !== CLEAN_DEMO_DATABASE ||
        processDbName !== CLEAN_DEMO_DATABASE || dbConfig.database !== CLEAN_DEMO_DATABASE || production) {
        throw new Error('Clean-demo setup requires --target obbs_demo_clean and process-scoped DB_NAME=obbs_demo_clean in non-production mode.');
    }
    if (!['localhost', '127.0.0.1', '::1'].includes(String(dbConfig.host).toLowerCase()))
        throw new Error('Clean-demo setup requires a loopback MySQL host.');
}

async function assertNoSelectedDatabase(connection) {
    const [[row]] = await connection.query('SELECT DATABASE() AS selected_database');
    if (row.selected_database !== null) throw new Error('Setup connection unexpectedly selected a database.');
}

async function assertCleanDemoSelected(connection) {
    const [[row]] = await connection.query('SELECT DATABASE() AS selected_database');
    if (row.selected_database !== CLEAN_DEMO_DATABASE) throw new Error('Selected database is not obbs_demo_clean.');
}

async function adminQuery(connection, sql, params = []) {
    await assertNoSelectedDatabase(connection);
    return connection.query(sql, params);
}

async function targetQuery(connection, sql, params = []) {
    await assertCleanDemoSelected(connection);
    return connection.query(sql, params);
}

export async function setupCleanDemo({
    argv = process.argv.slice(2), processDbName = PROCESS_DB_NAME, dbConfig, production = false,
    connect = mysql.createConnection, schemaSql, makeCredential, assertCredentialAvailable, saveCredential,
    hashPassword = (value) => bcrypt.hash(value, 10),
} = {}) {
    validateCleanDemoTarget(argv, processDbName, dbConfig || {}, production);
    if (typeof makeCredential !== 'function' || typeof assertCredentialAvailable !== 'function' || typeof saveCredential !== 'function')
        throw new Error('Clean-demo credential helpers are unavailable.');
    await assertCredentialAvailable(CLEAN_DEMO_MANAGER_EMAIL);
    const schema = schemaSql ?? await readFile(new URL('../schema.sql', import.meta.url), 'utf8');
    const statements = validateCleanDemoSchema(schema);
    const credential = makeCredential();
    const passwordHash = await hashPassword(credential);

    const admin = await connect({ ...dbConfig, database: undefined, multipleStatements: false });
    let database;
    try {
        const [rows] = await adminQuery(admin,
            'SELECT SCHEMA_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?', [CLEAN_DEMO_DATABASE]);
        if (rows.length) throw new Error('obbs_demo_clean already exists; refusing to reuse or change it.');
        await adminQuery(admin, `CREATE DATABASE ${mysql.escapeId(CLEAN_DEMO_DATABASE)} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    } finally {
        await admin.end();
    }

    try {
        database = await connect({ ...dbConfig, database: CLEAN_DEMO_DATABASE, multipleStatements: false });
        for (const statement of statements) await targetQuery(database, statement);

        await targetQuery(database, `CREATE TABLE demo_seed_metadata (
            dataset_key VARCHAR(80) PRIMARY KEY,
            schema_version INT UNSIGNED NOT NULL,
            record_summary JSON NOT NULL,
            seeded_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);

        await targetQuery(database,
            `INSERT INTO organ_matching_rule_sets (rule_version, source_reference, definition, approval_status, effective_date, change_history)
             VALUES (?, ?, ?, 'disabled', NULL, ?)`,
            ['prototype-disabled-v1', 'NOTTO kidney policy (current applicability unverified); see docs/organ-matching-evidence.md',
                JSON.stringify({ centreChecks: ['approved-account', 'verified-centre', 'current-authorization', 'organ-service', 'valid-coordinates'], clinicalRules: [], clinicalStatus: 'UNVERIFIED' }),
                JSON.stringify(['Initial clean demo setup; no clinical eligibility rules enabled'])]);

        await targetQuery(database,
            `INSERT INTO users (role, status, name, email, password_hash, verified, email_notifications)
             VALUES ('admin', 'approved', 'DEMO — Clean Database Manager', ?, ?, 1, 0)`,
            [CLEAN_DEMO_MANAGER_EMAIL, passwordHash]);

        await targetQuery(database,
            'INSERT INTO demo_seed_metadata (dataset_key, schema_version, record_summary) VALUES (?, 1, ?)',
            [CLEAN_DEMO_DATASET, JSON.stringify({ users: 1, organizations: 0, memberships: 0, organ_requests: 0, organ_inventory: 0 })]);

        const [tables] = await targetQuery(database,
            'SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME', [CLEAN_DEMO_DATABASE]);
        const expectedTables = [...CLEAN_DEMO_SCHEMA_TABLES, 'demo_seed_metadata'].sort();
        if (tables.map(({ TABLE_NAME }) => TABLE_NAME).sort().join('\n') !== expectedTables.join('\n'))
            throw new Error('Clean-demo schema verification found an unexpected table set.');
        const [[rule]] = await targetQuery(database,
            'SELECT approval_status, definition FROM organ_matching_rule_sets WHERE rule_version = ?', ['prototype-disabled-v1']);
        const definition = typeof rule?.definition === 'string' ? JSON.parse(rule.definition) : rule?.definition;
        if (rule?.approval_status !== 'disabled' || definition?.clinicalStatus !== 'UNVERIFIED' || definition?.clinicalRules?.length !== 0)
            throw new Error('Clean-demo matching configuration verification failed.');
        const [[manager]] = await targetQuery(database,
            'SELECT role, status FROM users WHERE email = ?', [CLEAN_DEMO_MANAGER_EMAIL]);
        const [[marker]] = await targetQuery(database,
            'SELECT dataset_key, schema_version FROM demo_seed_metadata WHERE dataset_key = ?', [CLEAN_DEMO_DATASET]);
        if (manager?.role !== 'admin' || manager?.status !== 'approved' || marker?.schema_version !== 1)
            throw new Error('Clean-demo seed verification failed.');
        await saveCredential(CLEAN_DEMO_MANAGER_EMAIL, credential);
        return { database: CLEAN_DEMO_DATABASE, tables: expectedTables.length, manager: CLEAN_DEMO_MANAGER_EMAIL,
            matching: 'disabled', clinical_rules: 0, organizations: 0, requests: 0, inventory: 0 };
    } finally {
        await database?.end();
    }
}

export async function runCleanDemoSetupCli({ argv, processDbName, loadRuntime, setup = setupCleanDemo }) {
    if (argv.length !== 2 || argv[0] !== '--target' || argv[1] !== CLEAN_DEMO_DATABASE ||
        processDbName !== CLEAN_DEMO_DATABASE) {
        throw new Error('Clean-demo setup requires --target obbs_demo_clean and process-scoped DB_NAME=obbs_demo_clean.');
    }
    const { config, demoCredential, assertDemoCredentialAvailable, recordDemoCredential } = await loadRuntime();
    validateCleanDemoTarget(argv, processDbName, config.db, config.production);
    return setup({ argv, processDbName, dbConfig: config.db, production: config.production,
        makeCredential: demoCredential, assertCredentialAvailable: assertDemoCredentialAvailable,
        saveCredential: recordDemoCredential });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    try {
        const result = await runCleanDemoSetupCli({ argv: process.argv.slice(2), processDbName: PROCESS_DB_NAME,
            loadRuntime: async () => {
                const [{ config }, development] = await Promise.all([import('../config.js'), import('../utils/development.js')]);
                return { config, ...development };
            } });
        console.log(JSON.stringify({ status: 'ready', ...result, credentials: 'stored privately; not printed' }));
    } catch (error) {
        const safeMessage = error.code ? `Database operation stopped (driver code ${error.code}).` : error.message;
        console.error(`Clean-demo setup stopped: ${safeMessage}`);
        process.exitCode = 1;
    }
}
