import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { rejectLegacyOrganStatusMutation } from '../utils/legacyOrganRequests.js';

test('legacy status mutation returns a conflict for every authenticated role without a success response', () => {
    for (const role of ['admin', 'bloodbank', 'hospital', 'organ_bank', 'recipient', 'donor']) {
        let passedError;
        rejectLegacyOrganStatusMutation({ user: { role } }, {
            status() { assert.fail('mutation policy must not send a success response'); },
            json() { assert.fail('mutation policy must not send a success response'); },
        }, (error) => { passedError = error; });

        assert.equal(passedError.status, 409, `${role} must receive a conflict`);
        assert.match(passedError.message, /temporarily unavailable/);
        assert.match(passedError.message, /historical records/);
    }
});

test('status route is authenticated and wired only to the read-only rejection policy', async () => {
    const source = await readFile(new URL('../routes/organs.js', import.meta.url), 'utf8');
    assert.match(source, /router\.use\(authenticate\)/);
    assert.match(source, /router\.put\('\/requests\/:id\/status', rejectLegacyOrganStatusMutation\)/);
    assert.doesNotMatch(source, /router\.put\('\/requests\/:id\/status', requireRole/);
});

test('manager request viewing and existing transport controls remain available while statuses stay visible', async () => {
    const route = await readFile(new URL('../routes/organs.js', import.meta.url), 'utf8');
    const ui = await readFile(new URL('../../src/components/OrganRegistryAdmin.jsx', import.meta.url), 'utf8');
    assert.match(route, /router\.get\('\/requests', ah\(async/);
    assert.match(route, /if \(req\.user\.role === 'admin'\)/);
    assert.match(route, /else if \(req\.user\.role === 'bloodbank'\)[\s\S]*?listLegacyBankRequests\(query\)/);
    assert.match(ui, /Legacy organ request status changes are temporarily unavailable/);
    assert.match(ui, /t\(r\.status\.charAt\(0\)\.toUpperCase\(\) \+ r\.status\.slice\(1\)\)/);
    assert.match(ui, /\['approved', 'matched'\]\.includes\(r\.status\)/);
    assert.match(ui, /t\('Show demo transport workspace'\)/);
    assert.doesNotMatch(ui, /\/organs\/requests\/\$\{[^}]+\}\/status|Update Request Status/);
});
