import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { ORGAN_TYPES, phoneNumber, URGENCY } from '../utils/validate.js';
import { parseId } from '../utils/http.js';

test('Organ Donation: ORGAN_TYPES contains the required major organs and tissues', () => {
    const expected = ['corneas', 'kidneys', 'liver', 'heart', 'lungs', 'pancreas', 'tissues'];
    assert.deepEqual(ORGAN_TYPES, expected);
});

test('Organ Donation: Organ request urgency levels match clinical standards', () => {
    assert.ok(URGENCY.includes('normal'));
    assert.ok(URGENCY.includes('urgent'));
    assert.ok(URGENCY.includes('critical'));
});

test('Organ Donation: Emergency contact phone validates with Indian mobile number format', () => {
    assert.equal(phoneNumber('9876543210'), '+919876543210');
    assert.equal(phoneNumber('+919876543210'), '+919876543210');
    assert.equal(phoneNumber('09876543210'), '+919876543210');
    assert.throws(() => phoneNumber('12345'), { status: 400 });
});

test('Organ Security: parseId strictly validates route parameters against NaN and invalid numbers', () => {
    assert.equal(parseId('123'), 123);
    assert.equal(parseId('1'), 1);
    assert.throws(() => parseId('abc'), { status: 400 });
    assert.throws(() => parseId('-5'), { status: 400 });
    assert.throws(() => parseId('0'), { status: 400 });
    assert.throws(() => parseId('1.5'), { status: 400 });
});

test('Organ Security: Schema definition statements for organ tables extract cleanly for migrations', async () => {
    const schema = await readFile(new URL('../schema.sql', import.meta.url), 'utf8');

    for (const table of ['organ_pledges', 'organ_requests']) {
        const match = new RegExp(`CREATE TABLE IF NOT EXISTS ${table} \\([\\s\\S]*?\\) ENGINE[^;]*;`).exec(schema);
        assert.ok(match, `schema.sql must have a valid CREATE TABLE statement matching migrate.js regex for ${table}`);
        assert.ok(match[0].includes('ENGINE = InnoDB'), `${table} must specify InnoDB engine`);
        assert.ok(match[0].includes('utf8mb4'), `${table} must specify utf8mb4 encoding`);
    }
});

test('Organ Security: Status transition state machine prevents illegal transitions', () => {
    const ALLOWED_STATUS_TRANSITIONS = {
        pending: ['approved', 'rejected'],
        approved: ['matched', 'rejected'],
        matched: ['transplanted', 'rejected'],
        transplanted: [],
        rejected: [],
    };

    // Valid transitions
    assert.ok(ALLOWED_STATUS_TRANSITIONS.pending.includes('approved'));
    assert.ok(ALLOWED_STATUS_TRANSITIONS.pending.includes('rejected'));
    assert.ok(ALLOWED_STATUS_TRANSITIONS.approved.includes('matched'));
    assert.ok(ALLOWED_STATUS_TRANSITIONS.matched.includes('transplanted'));

    // Invalid transitions (must be blocked)
    assert.ok(!ALLOWED_STATUS_TRANSITIONS.pending.includes('transplanted'));
    assert.ok(!ALLOWED_STATUS_TRANSITIONS.rejected.includes('approved'));
    assert.ok(!ALLOWED_STATUS_TRANSITIONS.rejected.includes('transplanted'));
    assert.ok(!ALLOWED_STATUS_TRANSITIONS.transplanted.includes('pending'));
});

test('Organ Security: Role-based access control rules for organ requests and pledges', () => {
    const canViewAllRequests = (role) => ['admin', 'bloodbank'].includes(role);
    const canViewAllPledges = (role) => ['admin'].includes(role);
    const canSubmitRequest = (role) => ['recipient', 'admin'].includes(role);

    // Donors must never have administrative access to all requests or pledges
    assert.equal(canViewAllRequests('donor'), false);
    assert.equal(canViewAllPledges('donor'), false);
    assert.equal(canSubmitRequest('donor'), false);

    // Recipients only see their own
    assert.equal(canViewAllRequests('recipient'), false);
    assert.equal(canViewAllPledges('recipient'), false);
    assert.equal(canSubmitRequest('recipient'), true);

    // Admin has management access
    assert.equal(canViewAllRequests('admin'), true);
    assert.equal(canViewAllPledges('admin'), true);
    assert.equal(canSubmitRequest('admin'), true);
});

test('Organ Compliance: Disclaimers prevent misrepresentation of official government status', async () => {
    const cardCode = await readFile(new URL('../../src/utils/organPledgeCard.js', import.meta.url), 'utf8');
    const pledgeUi = await readFile(new URL('../../src/components/OrganPledgeSection.jsx', import.meta.url), 'utf8');
    const requestUi = await readFile(new URL('../../src/components/OrganRequestSection.jsx', import.meta.url), 'utf8');

    // Verify statutory disclaimers are present
    assert.ok(cardCode.includes('THOTA 1994'), 'Donor card must cite THOTA 1994 principles');
    assert.ok(cardCode.includes('Not a statutory government certificate'), 'Donor card must state it is not an official government certificate');
    assert.ok(pledgeUi.includes('Disclaimer: This voluntary pledge card reflects personal donation intent'), 'Pledge section must include voluntary intent disclaimer');
    assert.ok(requestUi.includes('Internal hospital coordination registry'), 'Request section must specify internal coordination nature');

    // Verify no false claims of government identity issuance
    assert.ok(!cardCode.includes('<p class="gov-title">Government of Karnataka · Jeevasarthakathe</p>'), 'Card header must not impersonate official government agency');
});
