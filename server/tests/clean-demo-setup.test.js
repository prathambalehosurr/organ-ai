import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
    CLEAN_DEMO_DATABASE, CLEAN_DEMO_MANAGER_EMAIL, CLEAN_DEMO_SCHEMA_TABLES, runCleanDemoSetupCli,
    setupCleanDemo, splitCleanDemoSqlStatements, validateCleanDemoSchema,
} from '../scripts/setup-clean-demo.js';

const dbConfig = { host: '127.0.0.1', port: 3306, user: 'offline-test', password: '', database: CLEAN_DEMO_DATABASE };
const argv = ['--target', CLEAN_DEMO_DATABASE];

test('clean-demo target is mandatory and rejected before opening a connection', async () => {
    for (const options of [
        { argv: [], processDbName: CLEAN_DEMO_DATABASE, dbConfig },
        { argv, processDbName: undefined, dbConfig },
        { argv, processDbName: 'obbs_demo', dbConfig },
        { argv, processDbName: CLEAN_DEMO_DATABASE, dbConfig: { ...dbConfig, database: 'obbs' } },
        { argv, processDbName: CLEAN_DEMO_DATABASE, dbConfig, production: true },
        { argv: ['--target', 'obbs_demo'], processDbName: CLEAN_DEMO_DATABASE, dbConfig },
    ]) {
        let connectCalls = 0;
        await assert.rejects(setupCleanDemo({ ...options, makeCredential: () => 'synthetic-test-only',
            saveCredential: async () => {}, connect: async () => { connectCalls += 1; } }), /requires --target/);
        assert.equal(connectCalls, 0);
    }
});

test('schema parser accepts only the complete checked-in table schema and safe statement envelope', async () => {
    const schema = await readFile(new URL('../schema.sql', import.meta.url), 'utf8');
    const statements = validateCleanDemoSchema(schema);
    assert.equal(statements.length, 28);
    assert.equal(statements[0], 'SET FOREIGN_KEY_CHECKS = 0');
    assert.equal(statements.at(-1), 'SET FOREIGN_KEY_CHECKS = 1');
    const requestTable = statements.find((sql) => sql.startsWith('CREATE TABLE IF NOT EXISTS organ_requests'));
    assert.deepEqual(statements.slice(1, -1).map((sql) => /^CREATE TABLE IF NOT EXISTS (\w+)/.exec(sql)?.[1]), CLEAN_DEMO_SCHEMA_TABLES);
    assert.match(requestTable, /organization_id\s+INT UNSIGNED NULL/);
    assert.match(requestTable, /FOREIGN KEY \(organization_id\) REFERENCES organizations \(id\) ON DELETE RESTRICT/);
    assert.match(requestTable, /UNIQUE KEY uq_organ_request_submission/);
    assert.throws(() => validateCleanDemoSchema(schema.replace('SET FOREIGN_KEY_CHECKS = 1;', 'DROP TABLE users;\nSET FOREIGN_KEY_CHECKS = 1;')), /outside the clean setup allowlist/);
    assert.throws(() => validateCleanDemoSchema(schema.replace('CREATE TABLE IF NOT EXISTS users', 'CREATE TABLE users')), /outside the clean setup allowlist/);
});

test('the actual setup CLI guard rejects invalid and mismatched targets before loading runtime or setup', async () => {
    let runtimeLoads = 0;
    let setupCalls = 0;
    const options = { loadRuntime: async () => { runtimeLoads += 1; return { config: { db: dbConfig, production: false } }; },
        setup: async () => { setupCalls += 1; } };
    for (const [cliArgv, processDbName] of [
        [[], CLEAN_DEMO_DATABASE],
        [['--target', CLEAN_DEMO_DATABASE], undefined],
        [['--target', CLEAN_DEMO_DATABASE], 'obbs_demo'],
        [['--target', 'obbs_demo'], CLEAN_DEMO_DATABASE],
    ]) {
        await assert.rejects(runCleanDemoSetupCli({ ...options, argv: cliArgv, processDbName }), /requires --target/);
    }
    assert.equal(runtimeLoads, 0);
    assert.equal(setupCalls, 0);

    await assert.rejects(runCleanDemoSetupCli({ ...options, argv, processDbName: CLEAN_DEMO_DATABASE,
        loadRuntime: async () => ({ config: { db: { ...dbConfig, database: 'obbs' }, production: false } }) }), /requires --target/);
    assert.equal(setupCalls, 0);
});

test('an existing clean target is refused without issuing create or seed statements', async () => {
    const schemaSql = await readFile(new URL('../schema.sql', import.meta.url), 'utf8');
    const statements = [];
    let connectionCount = 0;
    const connect = async () => {
        connectionCount += 1;
        return {
            async query(sql) {
                statements.push(sql);
                if (sql === 'SELECT DATABASE() AS selected_database') return [[{ selected_database: null }]];
                if (sql.includes('information_schema.SCHEMATA')) return [[{ SCHEMA_NAME: CLEAN_DEMO_DATABASE }]];
                throw new Error(`Unexpected SQL in existing-target test: ${sql}`);
            },
            async end() {},
        };
    };
    await assert.rejects(setupCleanDemo({ argv, processDbName: CLEAN_DEMO_DATABASE, dbConfig, connect, schemaSql,
        makeCredential: () => 'synthetic-test-only', assertCredentialAvailable: async () => {}, saveCredential: async () => {},
        hashPassword: async () => 'offline-hash' }), /already exists/);
    assert.equal(connectionCount, 1);
    assert.ok(!statements.some((sql) => /^(CREATE|INSERT|ALTER|DROP)\b/i.test(sql.trim())));
});

test('a credential collision refuses before creating the database', async () => {
    let connectionAttempts = 0;
    let saveAttempts = 0;
    await assert.rejects(setupCleanDemo({ argv, processDbName: CLEAN_DEMO_DATABASE, dbConfig,
        connect: async () => { connectionAttempts += 1; throw new Error('Connection must not be opened.'); },
        makeCredential: () => 'synthetic-test-only',
        assertCredentialAvailable: async (email) => {
            assert.equal(email, CLEAN_DEMO_MANAGER_EMAIL);
            throw new Error('A private credential entry already exists for this demo account.');
        },
        saveCredential: async () => { saveAttempts += 1; } }), /already exists/);
    assert.equal(connectionAttempts, 0);
    assert.equal(saveAttempts, 0);
});

test('a mismatched actual database is refused before any schema or seed statement', async () => {
    const schemaSql = await readFile(new URL('../schema.sql', import.meta.url), 'utf8');
    let connections = 0;
    let wrongTargetQueries = 0;
    const connect = async () => {
        connections += 1;
        if (connections === 1) return {
            async query(sql) {
                if (sql === 'SELECT DATABASE() AS selected_database') return [[{ selected_database: null }]];
                if (sql.includes('information_schema.SCHEMATA')) return [[]];
                if (sql.startsWith('CREATE DATABASE')) return [{}];
                throw new Error(`Unexpected administrative SQL: ${sql}`);
            }, async end() {},
        };
        return {
            async query(sql) {
                if (sql === 'SELECT DATABASE() AS selected_database') return [[{ selected_database: 'obbs' }]];
                wrongTargetQueries += 1;
                throw new Error(`Operation reached a mismatched database: ${sql}`);
            }, async end() {},
        };
    };
    await assert.rejects(setupCleanDemo({ argv, processDbName: CLEAN_DEMO_DATABASE, dbConfig, connect, schemaSql,
        makeCredential: () => 'synthetic-test-only', assertCredentialAvailable: async () => {},
        saveCredential: async () => {}, hashPassword: async () => 'offline-hash' }), /not obbs_demo_clean/);
    assert.equal(connections, 2);
    assert.equal(wrongTargetQueries, 0);
});

test('fresh setup verifies the selected database before each operation and seeds only disabled config and manager', async () => {
    const schemaSql = await readFile(new URL('../schema.sql', import.meta.url), 'utf8');
    const expectedNames = validateCleanDemoSchema(schemaSql).slice(1, -1).map((sql) => /^CREATE TABLE IF NOT EXISTS (\w+)/.exec(sql)[1]);
    const targetOperations = [];
    const configInsert = [];
    const credentials = [];
    let connections = 0;
    let targetCheckPending = false;
    let adminCheckPending = false;

    const connect = async (options) => {
        connections += 1;
        if (connections === 1) {
            assert.equal(options.database, undefined);
            return {
                async query(sql) {
                    if (sql === 'SELECT DATABASE() AS selected_database') {
                        adminCheckPending = true;
                        return [[{ selected_database: null }]];
                    }
                    assert.equal(adminCheckPending, true, `Missing unselected-database check before: ${sql}`);
                    adminCheckPending = false;
                    if (sql.includes('information_schema.SCHEMATA')) return [[]];
                    if (sql.startsWith('CREATE DATABASE')) return [{}];
                    throw new Error(`Unexpected administrative SQL: ${sql}`);
                },
                async end() {},
            };
        }
        assert.equal(options.database, CLEAN_DEMO_DATABASE);
        return {
            async query(sql, params = []) {
                if (sql === 'SELECT DATABASE() AS selected_database') {
                    targetCheckPending = true;
                    return [[{ selected_database: CLEAN_DEMO_DATABASE }]];
                }
                assert.equal(targetCheckPending, true, `Missing selected-database check before: ${sql}`);
                targetCheckPending = false;
                targetOperations.push(sql);
                if (sql.startsWith('INSERT INTO organ_matching_rule_sets')) { configInsert.push({ sql, params }); return [{}]; }
                if (sql.startsWith('SELECT TABLE_NAME FROM information_schema.TABLES'))
                    return [expectedNames.concat('demo_seed_metadata').map((TABLE_NAME) => ({ TABLE_NAME }))];
                if (sql.startsWith('SELECT approval_status, definition'))
                    return [[{ approval_status: 'disabled', definition: JSON.stringify({ clinicalStatus: 'UNVERIFIED', clinicalRules: [] }) }]];
                if (sql.startsWith('SELECT role, status FROM users')) return [[{ role: 'admin', status: 'approved' }]];
                if (sql.startsWith('SELECT dataset_key, schema_version')) return [[{ dataset_key: 'organai-clean-demo-v1', schema_version: 1 }]];
                return [{}];
            },
            async end() {},
        };
    };

    const result = await setupCleanDemo({ argv, processDbName: CLEAN_DEMO_DATABASE, dbConfig, connect, schemaSql,
        makeCredential: () => 'synthetic-test-only', hashPassword: async (value) => `hashed:${value}`,
        assertCredentialAvailable: async (email) => assert.equal(email, CLEAN_DEMO_MANAGER_EMAIL),
        saveCredential: async (...args) => credentials.push(args) });

    assert.equal(connections, 2);
    assert.equal(result.database, CLEAN_DEMO_DATABASE);
    assert.equal(result.matching, 'disabled');
    assert.deepEqual(result, { database: CLEAN_DEMO_DATABASE, tables: 27, manager: CLEAN_DEMO_MANAGER_EMAIL,
        matching: 'disabled', clinical_rules: 0, organizations: 0, requests: 0, inventory: 0 });
    assert.equal(targetOperations.filter((sql) => sql.startsWith('CREATE TABLE IF NOT EXISTS')).length, 26);
    assert.ok(targetOperations.some((sql) => sql.startsWith('CREATE TABLE demo_seed_metadata')));
    assert.equal(targetOperations.filter((sql) => sql.startsWith('INSERT INTO users')).length, 1);
    assert.equal(targetOperations.filter((sql) => sql.startsWith('INSERT INTO organ_matching_rule_sets')).length, 1);
    assert.equal(configInsert[0].params[0], 'prototype-disabled-v1');
    assert.match(configInsert[0].sql, /'disabled'/);
    assert.deepEqual(JSON.parse(configInsert[0].params[2]), {
        centreChecks: ['approved-account', 'verified-centre', 'current-authorization', 'organ-service', 'valid-coordinates'],
        clinicalRules: [], clinicalStatus: 'UNVERIFIED',
    });
    assert.deepEqual(credentials, [[CLEAN_DEMO_MANAGER_EMAIL, 'synthetic-test-only']]);
    const schemaEnd = targetOperations.findIndex((sql) => sql === 'SET FOREIGN_KEY_CHECKS = 1');
    const markerDdl = targetOperations.findIndex((sql) => sql.startsWith('CREATE TABLE demo_seed_metadata'));
    const configWrite = targetOperations.findIndex((sql) => sql.startsWith('INSERT INTO organ_matching_rule_sets'));
    const managerWrite = targetOperations.findIndex((sql) => sql.startsWith('INSERT INTO users'));
    const markerWrite = targetOperations.findIndex((sql) => sql.startsWith('INSERT INTO demo_seed_metadata'));
    assert.ok(schemaEnd < markerDdl && markerDdl < configWrite && configWrite < managerWrite && managerWrite < markerWrite);
});

test('SQL statement splitting preserves quoted semicolons and ignores SQL comments', () => {
    const statements = splitCleanDemoSqlStatements(`SET FOREIGN_KEY_CHECKS=0;\n-- semicolon ; in a comment\nCREATE TABLE IF NOT EXISTS demo (id INT, note VARCHAR(10) DEFAULT 'a;b') ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;\nSET FOREIGN_KEY_CHECKS=1;`);
    assert.equal(statements.length, 3);
    assert.match(statements[1], /DEFAULT 'a;b'/);
});
