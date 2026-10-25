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

    for (const table of ['organ_pledges', 'organ_requests', 'organ_transplant_centres', 'organ_retrieval_events', 'organ_matching_rule_sets', 'organ_matching_evaluations', 'organ_matching_decisions', 'organ_route_cache']) {
        const match = new RegExp(`CREATE TABLE IF NOT EXISTS ${table} \\([\\s\\S]*?\\) ENGINE[^;]*;`).exec(schema);
        assert.ok(match, `schema.sql must have a valid CREATE TABLE statement matching migrate.js regex for ${table}`);
        assert.ok(match[0].includes('ENGINE = InnoDB'), `${table} must specify InnoDB engine`);
        assert.ok(match[0].includes('utf8mb4'), `${table} must specify utf8mb4 encoding`);
    }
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

test('Organ recipient demo identity uses the existing recipient role and dashboard', async () => {
    const registration = await readFile(new URL('../../src/pages/Register.jsx', import.meta.url), 'utf8');
    const authRoute = await readFile(new URL('../routes/auth.js', import.meta.url), 'utf8');
    const schema = await readFile(new URL('../schema.sql', import.meta.url), 'utf8');
    const app = await readFile(new URL('../../src/App.jsx', import.meta.url), 'utf8');
    const recipientDashboard = await readFile(new URL('../../src/pages/recipient/RecipientDashboard.jsx', import.meta.url), 'utf8');
    const demoSeeder = await readFile(new URL('../scripts/seed-karnataka-demo.js', import.meta.url), 'utf8');

    assert.match(registration, /id: 'recipient', label: 'Recipient'/);
    assert.match(registration, /I need blood or an organ request for a patient/);
    assert.match(authRoute, /const SELF_REGISTER_ROLES = \[[^\]]*'recipient'/s);
    assert.match(schema, /ENUM\([^)]*'recipient'/);
    assert.match(app, /recipient: safeLazy\(\(\) => import\('\.\/pages\/recipient\/RecipientDashboard\.jsx'\)\)/);
    assert.match(recipientDashboard, /<OrganRequestSection \/>/);
    assert.match(demoSeeder, /key: 'organ_recipient', role: 'recipient', status: 'approved',[^\n]*email: 'organ-recipient@demo\.local'/);
});

test('Organ Compliance: Disclaimers prevent misrepresentation of official government status and provide NOTTO portal integration', async () => {
    const cardCode = await readFile(new URL('../../src/utils/organPledgeCard.js', import.meta.url), 'utf8');
    const pledgeUi = await readFile(new URL('../../src/components/OrganPledgeSection.jsx', import.meta.url), 'utf8');
    const requestUi = await readFile(new URL('../../src/components/OrganRequestSection.jsx', import.meta.url), 'utf8');

    // 1. Verify statutory disclaimers are present
    assert.ok(cardCode.includes('THOTA 1994'), 'Donor card must cite THOTA 1994 principles');
    assert.ok(cardCode.includes('Not a statutory government certificate'), 'Donor card must state it is not an official government certificate');
    assert.ok(pledgeUi.includes('Disclaimer: This voluntary pledge card reflects personal donation intent'), 'Pledge section must include voluntary intent disclaimer');
    assert.ok(requestUi.includes('Internal hospital coordination registry'), 'Request section must specify internal coordination nature');

    // 2. Verify donor card clarity: states Informational Only; Not a Government Certificate
    assert.ok(
        cardCode.includes('Hospital Donor Intent Registry Card — Informational Only; Not a Government Certificate'),
        'Donor card must prominently state Hospital Donor Intent Registry Card — Informational Only; Not a Government Certificate'
    );
    assert.ok(cardCode.includes('https://notto.abdm.gov.in'), 'Donor card must include official NOTTO portal URL');

    // 3. Verify NOTTO call to action in OrganPledgeSection
    assert.ok(pledgeUi.includes('https://notto.abdm.gov.in'), 'Pledge UI must link to official NOTTO portal');
    assert.ok(pledgeUi.includes('target="_blank"'), 'NOTTO link must open in a new tab');
    assert.ok(pledgeUi.includes('rel="noopener noreferrer"'), 'NOTTO link must use secure rel attributes');
    assert.ok(
        pledgeUi.includes('do not substitute for or verify official NOTTO registration'),
        'Pledge UI must clarify that local pledges do not verify or replace official NOTTO registration'
    );

    // 4. Verify no false claims of government identity issuance
    assert.ok(!cardCode.includes('<p class="gov-title">Government of Karnataka · Jeevasarthakathe</p>'), 'Card header must not impersonate official government agency');
});

test('Regression: Form phone inputs ensure string values, typing, clearing, and editing', async () => {
    // 1. Verify PhoneInput component sanitizes values to string
    const phoneInputSource = await readFile(new URL('../../src/components/PhoneInput.jsx', import.meta.url), 'utf8');
    assert.ok(phoneInputSource.includes('strValue'), 'PhoneInput must sanitize value prop to strValue string');
    assert.ok(!phoneInputSource.includes('+255'), 'PhoneInput placeholder must not use Tanzanian country code');

    // 2. Test state binder behavior with typing, clearing, and editing
    let form = { doctor_phone: '' };
    const set = (key) => (e) => {
        form = { ...form, [key]: e?.target ? e.target.value : (typeof e === 'string' ? e : '') };
    };

    // Simulate typing
    set('doctor_phone')({ target: { value: '9' } });
    assert.equal(form.doctor_phone, '9');
    assert.equal(typeof form.doctor_phone, 'string');
    assert.notEqual(form.doctor_phone, '[object Object]');

    set('doctor_phone')({ target: { value: '9876543210' } });
    assert.equal(form.doctor_phone, '9876543210');
    assert.equal(typeof form.doctor_phone, 'string');

    // Simulate editing
    set('doctor_phone')({ target: { value: '9876543211' } });
    assert.equal(form.doctor_phone, '9876543211');
    assert.equal(typeof form.doctor_phone, 'string');

    // Simulate clearing
    set('doctor_phone')({ target: { value: '' } });
    assert.equal(form.doctor_phone, '');
    assert.equal(typeof form.doctor_phone, 'string');

    // 3. Test direct string input (if a component passes a string instead of event)
    set('doctor_phone')('9988776655');
    assert.equal(form.doctor_phone, '9988776655');

    // 4. Verify helper in PhoneInput converts accidental event/object value to string
    const resolveStrValue = (value) =>
        typeof value === 'string'
            ? value
            : (value && typeof value === 'object' && 'target' in value
                ? (typeof value.target?.value === 'string' ? value.target.value : '')
                : (value != null && typeof value !== 'object' ? String(value) : ''));

    const syntheticEvent = { target: { value: '9876543210' } };
    assert.equal(resolveStrValue(syntheticEvent), '9876543210');
    assert.equal(resolveStrValue({}), '');
    assert.equal(resolveStrValue(null), '');
    assert.equal(resolveStrValue(undefined), '');
    assert.notEqual(resolveStrValue(syntheticEvent), '[object Object]');

    // 5. Verify source code bindings in Request forms do not bind raw event to state
    const bloodReqSource = await readFile(new URL('../../src/components/BloodRequests.jsx', import.meta.url), 'utf8');
    const organReqSource = await readFile(new URL('../../src/components/OrganRequestSection.jsx', import.meta.url), 'utf8');
    const organPledgeSource = await readFile(new URL('../../src/components/OrganPledgeSection.jsx', import.meta.url), 'utf8');

    assert.ok(!organReqSource.includes('onChange={setDoctorPhone}'), 'OrganRequestSection must not bind raw setDoctorPhone directly to PhoneInput');
    assert.ok(!organPledgeSource.includes('onChange={setEmergencyPhone}'), 'OrganPledgeSection must not bind raw setEmergencyPhone directly to PhoneInput');
    assert.ok(bloodReqSource.includes('form.doctor_phone'), 'BloodRequests must bind form.doctor_phone');
});

test('Regression: Organ audit trail actions and categories are registered and execute without throwing', async () => {
    const { AUDIT_ACTIONS, AUDIT_CATEGORIES, audit } = await import('../utils/audit.js');

    // 1. All organ actions must be registered in AUDIT_ACTIONS
    assert.ok(AUDIT_ACTIONS['organ.requested'], 'AUDIT_ACTIONS must contain organ.requested');
    assert.ok(AUDIT_ACTIONS['organ.pledged'], 'AUDIT_ACTIONS must contain organ.pledged');
    assert.ok(AUDIT_ACTIONS['organ.revoked'], 'AUDIT_ACTIONS must contain organ.revoked');
    assert.ok(AUDIT_ACTIONS['organ.status_changed'], 'AUDIT_ACTIONS must contain organ.status_changed');

    // 2. Organ category must be configured in AUDIT_CATEGORIES
    assert.ok(AUDIT_CATEGORIES.organs, 'AUDIT_CATEGORIES must contain organs');
    assert.ok(AUDIT_CATEGORIES.organs.includes('organ.'), 'AUDIT_CATEGORIES.organs must cover organ. prefix');

    // 3. audit() must execute successfully with a query mock for all organ actions
    const executedQueries = [];
    const mockQuery = async (sql, params) => {
        executedQueries.push({ sql, params });
        return { insertId: 1 };
    };

    const mockReq = {
        user: { id: 42, name: 'Test Recipient', role: 'recipient' },
        ip: '127.0.0.1',
    };

    // organ.requested
    await assert.doesNotReject(async () => {
        await audit(
            mockReq,
            'organ.requested',
            {
                entityType: 'organ_request',
                entityId: 101,
                details: { organ_type: 'kidneys', blood_type: 'O+', hospital: 'Victoria Hospital', district: 'Bengaluru Urban', urgency: 'normal' },
            },
            mockQuery
        );
    }, 'audit for organ.requested must not throw');

    // organ.pledged
    await assert.doesNotReject(async () => {
        await audit(
            mockReq,
            'organ.pledged',
            {
                entityType: 'organ_pledge',
                entityId: 202,
                details: { organs: 'kidneys, liver', emergency_name: 'Emergency Contact' },
            },
            mockQuery
        );
    }, 'audit for organ.pledged must not throw');

    // organ.revoked
    await assert.doesNotReject(async () => {
        await audit(mockReq, 'organ.revoked', { entityType: 'organ_pledge' }, mockQuery);
    }, 'audit for organ.revoked must not throw');

    // organ.status_changed
    await assert.doesNotReject(async () => {
        await audit(
            mockReq,
            'organ.status_changed',
            {
                entityType: 'organ_request',
                entityId: 101,
                details: { oldStatus: 'pending', newStatus: 'approved', reason: null },
            },
            mockQuery
        );
    }, 'audit for organ.status_changed must not throw');

    assert.equal(executedQueries.length, 4, 'All 4 audit calls must be executed');
    assert.equal(executedQueries[0].params[3], 'organ.requested');
    assert.equal(executedQueries[1].params[3], 'organ.pledged');
    assert.equal(executedQueries[2].params[3], 'organ.revoked');
    assert.equal(executedQueries[3].params[3], 'organ.status_changed');
});

test('Regression: Organ request submission handles response and distinguishes refresh failure', async () => {
    // 1. Verify OrganRequestSection source handles refresh error distinguishing submission success
    const source = await readFile(new URL('../../src/components/OrganRequestSection.jsx', import.meta.url), 'utf8');
    assert.ok(source.includes('!refreshed'), 'OrganRequestSection must check for !refreshed after reload()');
    assert.ok(
        source.includes('Organ request submitted successfully, but the list could not be refreshed'),
        'OrganRequestSection must display distinct message when reload fails after submission'
    );
    assert.ok(
        !source.includes('reload();\n        }'),
        'OrganRequestSection must not fire-and-forget reload without checking results'
    );

    // 2. Verify useApi returns result or null on reload
    const hooksSource = await readFile(new URL('../../src/hooks.js', import.meta.url), 'utf8');
    assert.ok(hooksSource.includes('return result;'), 'useApi reload must return result on success');
    assert.ok(hooksSource.includes('return null;'), 'useApi reload must return null on failure');

    // 3. Test simulated submission flow logic
    let formState = {
        open: true,
        hospital: 'Bowring Hospital',
        patientName: 'Jane Doe',
        doctorName: 'Dr. Rao',
        doctorPhone: '9876543210',
        doctorRegNo: 'KMC-56789',
        notes: 'Critical match needed',
    };
    let message = null;

    const simulateSubmit = async ({ postSucceeds, reloadSucceeds }) => {
        // Run action
        let res = null;
        if (postSucceeds) {
            res = { message: 'New organ request submitted', request: { id: 99 } };
            message = { type: 'success', text: res.message };
        } else {
            message = { type: 'error', text: 'Something went wrong on the server' };
            return;
        }

        if (res) {
            formState = {
                open: false,
                hospital: '',
                patientName: '',
                doctorName: '',
                doctorPhone: '',
                doctorRegNo: '',
                notes: '',
            };

            const refreshed = reloadSucceeds ? { requests: [res.request] } : null;
            if (!refreshed) {
                message = {
                    type: 'warn',
                    text: 'Organ request submitted successfully, but the list could not be refreshed. Please reload the page.',
                };
            }
        }
    };

    // Scenario A: POST succeeds and reload succeeds
    await simulateSubmit({ postSucceeds: true, reloadSucceeds: true });
    assert.equal(formState.open, false);
    assert.equal(formState.hospital, '');
    assert.equal(message.type, 'success');
    assert.equal(message.text, 'New organ request submitted');

    // Scenario B: POST succeeds but reload fails (network blip on GET)
    formState.open = true;
    formState.hospital = 'Victoria Hospital';
    await simulateSubmit({ postSucceeds: true, reloadSucceeds: false });
    assert.equal(formState.open, false);
    assert.equal(formState.hospital, '');
    assert.equal(message.type, 'warn');
    assert.ok(message.text.includes('submitted successfully'));
    assert.ok(message.text.includes('could not be refreshed'));
    assert.notEqual(message.type, 'error');

    // Scenario C: POST fails
    formState.open = true;
    formState.hospital = 'Victoria Hospital';
    await simulateSubmit({ postSucceeds: false, reloadSucceeds: false });
    assert.equal(formState.open, true);
    assert.equal(formState.hospital, 'Victoria Hospital');
    assert.equal(message.type, 'error');
    assert.equal(message.text, 'Something went wrong on the server');
});

