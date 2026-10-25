import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const organsRoute = new URL('../routes/organs.js', import.meta.url);

test('route lookup checks current centre authorization and participant ownership before routing', async () => {
    const source = await readFile(organsRoute, 'utf8');
    const route = source.slice(source.indexOf("router.post('/matching/route'"), source.indexOf("router.get('/transports'"));
    assert.match(route, /c\.retrieval_authorized/);
    assert.match(route, /c\.transplant_authorized/);
    assert.match(route, /authorization_current/);
    assert.match(route, /account_status !== 'approved'/);
    assert.match(route, /isTransportParticipant\(req\.user\.role, req\.user\.id, origin\.user_id, destination\.user_id\)/);
    assert.ok(route.indexOf('isTransportParticipant') < route.indexOf('routeFor('));
});

test('bank users can evaluate and reload only evaluations sourced from their own centre and legacy requests', async () => {
    const source = await readFile(organsRoute, 'utf8');
    const events = source.slice(source.indexOf("router.get('/matching/events'"), source.indexOf("router.post('/matching/events'"));
    const evaluate = source.slice(source.indexOf("router.post('/matching/requests/:id/evaluate'"), source.indexOf("router.get('/matching/evaluations'"));
    const evaluations = source.slice(source.indexOf("router.get('/matching/evaluations'"), source.indexOf("router.get('/matching/rules'"));
    assert.match(events, /c\.user_id = \?/);
    assert.match(evaluate, /legacyRequestPredicate/);
    assert.match(evaluate, /c\.user_id = \?/);
    assert.match(evaluations, /legacyRequestPredicate\('r'\)/);
});

test('transport creation serializes by request and rejects an existing active record', async () => {
    const source = await readFile(organsRoute, 'utf8');
    const route = source.slice(source.indexOf("router.post('/transports'"), source.indexOf("router.patch('/transports/:id/status'"));
    assert.match(route, /SELECT id, organ_type, status, organization_id FROM organ_requests WHERE id = \? FOR UPDATE/);
    assert.match(route, /status IN \('authorized', 'in_transit'\)/);
    assert.match(route, /ORDER BY c\.id FOR UPDATE/);
    assert.match(route, /An active simulated transport record already exists/);
    assert.match(route, /!\['approved', 'matched'\]\.includes\(request\.status\)/);
    assert.match(route, /audit\(req, 'organ\.transport_authorized'[\s\S]*?\}, q\)/);
});

test('transport status updates lock before checking the real transition helper and auditing', async () => {
    const source = await readFile(organsRoute, 'utf8');
    const route = source.slice(source.indexOf("router.patch('/transports/:id/status'"), source.indexOf("router.get('/transports/:id/route'"));
    assert.match(route, /WHERE t\.id = \? FOR UPDATE/);
    assert.match(route, /isTransportParticipant\(/);
    assert.match(route, /expected_status: expectedStatus/);
    assert.match(route, /canTransitionTransport\(transport\.status, status, expectedStatus\)/);
    assert.match(route, /UPDATE organ_transports SET status = \?, status_history = \?[^`]+WHERE id = \? AND status = \?/);
    assert.match(route, /audit\(req, 'organ\.transport_status_changed'[\s\S]*?\}, q\)/);
});

test('matching candidate selection requests server-resolved route data and labels it as a demo', async () => {
    const ui = await readFile(new URL('../../src/components/OrganMatching.jsx', import.meta.url), 'utf8');
    const map = await readFile(new URL('../../src/components/OrganTransportMap.jsx', import.meta.url), 'utf8');
    assert.match(ui, /origin_centre_id: event\.centre_id/);
    assert.match(ui, /destination_centre_id: candidate\.centre_id/);
    assert.match(ui, /<OrganTransportMap origin=\{selectedRoute\.origin\} destination=\{selectedRoute\.destination\}/);
    assert.match(ui, /software demonstration only/);
    assert.match(map, /aria-label=\{t\('Interactive demo road route map'\)\}/);
    assert.doesNotMatch(map, /patient_name|doctor_phone|donor_phone/);
});

test('evaluation reports unavailable configuration before attempting the foreign-keyed insert', async () => {
    const source = await readFile(organsRoute, 'utf8');
    const route = source.slice(source.indexOf("router.post('/matching/requests/:id/evaluate'"), source.indexOf("router.get('/matching/evaluations'"));
    assert.match(route, /const ruleSet = requireMatchingRuleSet\(ruleSets, RULE_VERSION\)/);
    assert.ok(route.indexOf('requireMatchingRuleSet') < route.indexOf('INSERT INTO organ_matching_evaluations'));
});

test('organization-scoped evaluation queries use the request column present in schema and migrations', async () => {
    const source = await readFile(organsRoute, 'utf8');
    const schema = await readFile(new URL('../schema.sql', import.meta.url), 'utf8');
    const migration = await readFile(new URL('../scripts/migrate.js', import.meta.url), 'utf8');
    const requestEvaluation = source.slice(source.indexOf("router.post('/matching/requests/:id/evaluate'"), source.indexOf("router.get('/matching/evaluations'"));
    const evaluationList = source.slice(source.indexOf("router.get('/matching/evaluations'"), source.indexOf("router.get('/matching/evaluations/:id'"));

    assert.match(requestEvaluation, /legacyRequestPredicate\(\)/);
    assert.match(evaluationList, /legacyRequestPredicate\('r'\)/);
    assert.match(source, /information_schema\.COLUMNS[\s\S]*COLUMN_NAME = 'organization_id'/);
    assert.match(schema, /organization_id\s+INT UNSIGNED NULL/);
    assert.match(migration, /table: 'organ_requests', column: 'organization_id'/);
});

test('organ tables do not nest a table inside TableWrap', async () => {
    for (const path of ['../../src/components/OrganRegistryAdmin.jsx', '../../src/components/OrganTransportSection.jsx']) {
        const ui = await readFile(new URL(path, import.meta.url), 'utf8');
        assert.doesNotMatch(ui, /<TableWrap>\s*<table>/);
    }
});

test('centre IDs have an admin-only PATCH route but no GET detail route or UI caller', async () => {
    const source = await readFile(organsRoute, 'utf8');
    const ui = await readFile(new URL('../../src/components/OrganMatching.jsx', import.meta.url), 'utf8');
    assert.match(source, /router\.patch\('\/matching\/centres\/:id', requireRole\('admin'\)/);
    assert.doesNotMatch(source, /router\.get\('\/matching\/centres\/:id'/);
    assert.match(ui, /api\(`\/organs\/matching\/centres\/\$\{centre\.id\}`, \{ method: 'PATCH'/);
    assert.doesNotMatch(ui, /method: 'GET'[^\n]*matching\/centres/);
});
