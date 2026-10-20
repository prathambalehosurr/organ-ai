import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFile, mkdir } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import net from 'node:net';
import { chromium } from 'playwright';
import { testEnvironment } from '../server/scripts/test-environment.js';
import { apiClient } from '../server/tests/http-client.js';

const port = await new Promise((resolve) => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1', () => { const value = server.address().port; server.close(() => resolve(value)); });
});
const origin = `http://127.0.0.1:${port}`;
const environment = await testEnvironment({ clientOrigin: origin });
let web, browser;
const errors = [];
let checks = 0;
const check = (label) => { checks++; console.log(label + ': passed'); };
const output = 'node_modules/.cache/security-ui';
await mkdir(output, { recursive: true });
try {
    const webEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(DB_|SMTP_|JWT_SECRET|ADMIN_|SNYK_|INTERNAL_OAUTH)/.test(key)));
    web = spawn(process.execPath, ['node_modules/vite/bin/vite.js'], {
        env: { ...webEnv, OBBS_WEB_PORT: String(port), OBBS_API_PORT: new URL(environment.base).port },
        windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    });
    web.stdout.on('data', () => {}); web.stderr.on('data', () => {});
    const deadline = Date.now() + 20000;
    let ready = false;
    while (Date.now() < deadline) {
        try { if ((await fetch(origin)).ok) { ready = true; break; } } catch { /* starting */ }
        await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.ok(ready, 'Test frontend did not start');
    const api = apiClient(() => environment.base);
    const email = `ui-${randomBytes(6).toString('hex')}@test.local`;
    const credential = `Aa1-${randomBytes(24).toString('hex')}`;
    const registered = await api('POST', '/auth/register', { body: {
        role: 'donor', name: 'Security Browser User', email, password: credential,
        blood_type: 'O+', date_of_birth: '1996-01-01', region: 'Bengaluru Urban', phone: '9876543210',
    } });
    assert.equal(registered.status, 201);
    const bankEmail = `ui-bank-${randomBytes(6).toString('hex')}@test.local`;
    const bankCredential = `Aa1-${randomBytes(24).toString('hex')}`;
    const bank = await api('POST', '/auth/register', { body: {
        role: 'bloodbank', name: 'Security Browser Bank', email: bankEmail, password: bankCredential,
        region: 'Bengaluru Urban', phone: '9876543210',
    } });
    assert.equal(bank.status, 201);
    const manager = await api('POST', '/auth/login', { body: { email: environment.adminEmail, password: environment.adminCredential } });
    assert.equal(manager.status, 200);
    assert.equal((await api('PATCH', `/users/${bank.data.user.id}/status`, { token: manager.data.token, body: { status: 'approved' } })).status, 200);

    const destinationEmail = `ui-route-${randomBytes(6).toString('hex')}@test.local`;
    const destination = await api('POST', '/auth/register', { body: {
        role: 'bloodbank', name: 'Fictional UI Transplant Centre', email: destinationEmail,
        password: `Aa1-${randomBytes(24).toString('hex')}`, region: 'Bengaluru Urban', phone: '9876543210',
    } });
    assert.equal(destination.status, 201);
    assert.equal((await api('PATCH', `/users/${destination.data.user.id}/status`, { token: manager.data.token, body: { status: 'approved' } })).status, 200);
    const [originCentre] = await environment.db.query(
        `INSERT INTO organ_transplant_centres (user_id, latitude, longitude, requested_services, organ_services, is_verified,
         retrieval_authorized, verification_reference, authorization_reference, authorization_expires_on, verified_by, verified_at)
         VALUES (?, 12.9716, 77.5946, JSON_ARRAY('kidneys'), JSON_ARRAY(), 1, 1, 'fictional UI verification', 'fictional UI authorization', DATE_ADD(CURRENT_DATE(), INTERVAL 30 DAY), ?, UTC_TIMESTAMP())`,
        [bank.data.user.id, manager.data.user.id]);
    const [destinationCentre] = await environment.db.query(
        `INSERT INTO organ_transplant_centres (user_id, latitude, longitude, requested_services, organ_services, is_verified,
         transplant_authorized, verification_reference, authorization_reference, authorization_expires_on, verified_by, verified_at)
         VALUES (?, 12.9166, 77.6101, JSON_ARRAY('kidneys'), JSON_ARRAY('kidneys'), 1, 1, 'fictional UI verification', 'fictional UI authorization', DATE_ADD(CURRENT_DATE(), INTERVAL 30 DAY), ?, UTC_TIMESTAMP())`,
        [destination.data.user.id, manager.data.user.id]);
    const organRequest = await api('POST', '/organs/requests', { token: manager.data.token, body: {
        hospital: 'Fictional UI Test Hospital', district: 'Bengaluru Urban', organ_type: 'kidneys', blood_type: 'O+',
        patient_name: 'Synthetic UI Patient', doctor_name: 'Synthetic UI Clinician', doctor_phone: '9876543210',
    } });
    assert.equal(organRequest.status, 200);
    assert.equal((await api('PUT', `/organs/requests/${organRequest.data.request.id}/status`, {
        token: manager.data.token, body: { status: 'approved' },
    })).status, 200);
    const transport = await api('POST', '/organs/transports', { token: manager.data.token, body: {
        request_id: organRequest.data.request.id, origin_centre_id: originCentre.insertId,
        destination_centre_id: destinationCentre.insertId, notes: 'Synthetic route display check',
    } });
    assert.equal(transport.status, 201);
    const mockGeometry = JSON.stringify({ type: 'LineString', coordinates: [[77.5946, 12.9716], [77.6101, 12.9166]] });
    await environment.db.query(
        `INSERT INTO organ_route_cache (origin_centre_id, destination_centre_id, provider, distance_meters, duration_seconds, geometry, calculated_at)
         VALUES (?, ?, 'Geoapify', 18136, 1141, ?, UTC_TIMESTAMP())`,
        [originCentre.insertId, destinationCentre.insertId, mockGeometry]);
    const bankSession = await api('POST', '/auth/login', { body: { email: bankEmail, password: bankCredential } });
    assert.equal(bankSession.status, 200);
    const donorSession = await api('POST', '/auth/login', { body: { email, password: credential } });
    assert.equal(donorSession.status, 200);
    const routePath = `/organs/transports/${transport.data.transport_id}/route`;
    const managerRoute = await api('GET', routePath, { token: manager.data.token });
    const bankRoute = await api('GET', routePath, { token: bankSession.data.token });
    assert.deepEqual([managerRoute.status, bankRoute.status], [200, 200]);
    assert.equal((await api('GET', routePath, { token: donorSession.data.token })).status, 403);
    assert.deepEqual([managerRoute.data.route.provider, managerRoute.data.route.distance_meters,
        managerRoute.data.route.duration_seconds, managerRoute.data.route.geometry.type], ['Geoapify', 18136, 1141, 'LineString']);
    assert.equal((await api('GET', routePath, { token: manager.data.token })).data.route.calculated_at, managerRoute.data.route.calculated_at);
    assert.equal(managerRoute.data.transport_status, 'authorized');
    const [[unchangedRequest]] = await environment.db.query('SELECT status FROM organ_requests WHERE id = ?', [organRequest.data.request.id]);
    assert.equal(unchangedRequest.status, 'approved');
    check('Authenticated logistics API serves cached route only to staff and involved hospitals without changing workflow status');

    browser = await chromium.launch({ headless: true, ...(process.platform === 'win32' ? { channel: 'chrome' } : {}) });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(origin + '/login');
    await page.getByLabel('Email', { exact: true }).fill(email);
    await page.getByLabel('Account password', { exact: true }).fill(credential);
    await page.getByRole('button', { name: 'Log in', exact: true }).click();
    await page.waitForURL('**/dashboard');
    await page.getByRole('heading', { name: /Welcome,/ }).waitFor();
    const cookie = (await context.cookies()).find((item) => item.name === 'obbs_session');
    assert.ok(cookie?.httpOnly);
    assert.equal(await page.evaluate(() => localStorage.getItem('obbs_token')), null);
    assert.ok(!(await page.evaluate(() => document.cookie)).includes('obbs_session'));
    check('Login uses an HttpOnly cookie without a stored bearer token');
    await page.reload();
    await page.getByRole('heading', { name: /Welcome,/ }).waitFor();
    check('Session survives a browser reload');

    await page.goto(origin + '/profile');
    await page.getByRole('heading', { name: 'My profile', exact: true, level: 1 }).waitFor();
    await page.evaluate(async () => {
        const { api } = await import('/src/api.js');
        await api('/auth/me', { method: 'PUT', body: {} });
    });
    await context.clearCookies({ name: 'obbs_csrf' });
    const statuses = [];
    page.on('response', (response) => {
        if (response.url().endsWith('/api/auth/me') && response.request().method() === 'PUT') statuses.push(response.status());
    });
    await page.getByRole('button', { name: 'Save changes', exact: true }).click();
    await page.getByText('Profile updated', { exact: true }).waitFor();
    assert.deepEqual(statuses.slice(-2), [403, 200]);
    check('Expired CSRF state refreshes once and completes the rejected change');

    const newCredential = `Aa1-${randomBytes(24).toString('hex')}`;
    await page.getByLabel('Current password', { exact: true }).fill(credential);
    await page.getByLabel(/^New password/).fill(newCredential);
    await page.getByLabel('Confirm new password', { exact: true }).fill(newCredential);
    await page.getByRole('button', { name: 'Change password', exact: true }).click();
    await page.getByText('Password changed', { exact: true }).waitFor();
    await page.reload();
    await page.getByRole('heading', { name: 'My profile', exact: true, level: 1 }).waitFor();
    check('Password changes keep the new cookie session');

    for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(origin + '/dashboard');
        await page.getByRole('heading', { name: /Welcome,/ }).waitFor();
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
        await page.screenshot({ path: `${output}/donor-${width}.png`, fullPage: true });
        check(`Donor dashboard at ${width}px`);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(origin + '/dashboard/book');
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    const appointmentDate = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(tomorrow.getDate()).padStart(2, '0')}`;
    await page.getByLabel('Date', { exact: true }).fill(appointmentDate);
    assert.equal(await page.locator('input[type="date"]').inputValue(), appointmentDate);
    check('Donor appointment date input accepts and retains a valid future date');

    const payload = '</title><script>window.__security_xss=1</script><img src=x onerror=window.__security_xss=1>';
    for (const type of ['certificate', 'card']) {
        const pending = page.waitForEvent('download');
        await page.evaluate(async ({ type, payload }) => {
            if (type === 'certificate') {
                const { downloadCertificate } = await import('/src/utils/certificate.js');
                downloadCertificate({ id: 7, donation_date: '2026-10-10', blood_type: 'O+', units: 1, volume_ml: 450, bank_name: payload }, payload);
            } else {
                const { downloadDonorCard } = await import('/src/utils/donorCard.js');
                downloadDonorCard({ donorNumber: 'OBBS-000007', name: payload, blood_type: 'O+', donations: 1, member_since: '2026-01-01', blood_type_confirmed_at: '2026-10-10', badge: { label: 'First donation' } });
            }
        }, { type, payload });
        const download = await pending;
        const html = await readFile(await download.path(), 'utf8');
        assert.ok(html.includes('Content-Security-Policy'));
        assert.ok(!html.includes('<script>'));
        assert.ok(html.includes('&lt;script&gt;'));
        const view = await context.newPage();
        await view.setContent(html);
        assert.equal(await view.evaluate(() => window.__security_xss), undefined);
        await view.close();
        check(`${type} download preserves layout and escapes executable text`);
    }
    await page.getByRole('button', { name: 'Log out', exact: true }).click();
    await page.waitForURL('**/login');
    await page.reload();
    assert.ok(!(await context.cookies()).some((item) => item.name === 'obbs_session'));
    check('Server logout removes the cookie and prevents session restoration');

    await page.getByLabel('Email', { exact: true }).fill(bankEmail);
    await page.getByLabel('Account password', { exact: true }).fill(bankCredential);
    await page.getByRole('button', { name: 'Log in', exact: true }).click();
    await page.waitForURL('**/dashboard');
    await page.getByRole('link', { name: 'Stock', exact: true }).click();
    await page.waitForURL('**/dashboard/stock');
    await page.getByRole('heading', { name: 'Receive blood bags', exact: true }).waitFor();
    check('Hospital Stock navigation opens the stock form');
    await page.getByRole('button', { name: 'Log out', exact: true }).click();
    await page.waitForURL('**/login');

    await page.getByLabel('Email', { exact: true }).fill(environment.adminEmail);
    await page.getByLabel('Account password', { exact: true }).fill(environment.adminCredential);
    await page.getByRole('button', { name: 'Log in', exact: true }).click();
    await page.waitForURL('**/dashboard');
    await page.goto(origin + '/dashboard/reports');
    await page.getByRole('button', { name: 'Download PDF', exact: true }).waitFor();
    const pdfPending = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download PDF', exact: true }).click();
    const pdf = await pdfPending;
    assert.match(pdf.suggestedFilename(), /\.pdf$/);
    assert.equal((await readFile(await pdf.path())).subarray(0, 5).toString(), '%PDF-');
    check('Manager PDF export works with the patched PDF library');

    const routeUrl = `${origin}/api${routePath}`;
    const routeStatuses = [];
    page.on('response', (response) => { if (response.url() === routeUrl) routeStatuses.push(response.status()); });
    await page.goto(origin + '/dashboard/organs');
    await page.route(routeUrl, async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 350));
        await route.continue();
    });
    await page.getByRole('button', { name: 'Organ Transports & Routing', exact: true }).click();
    await page.getByText('Loading…', { exact: true }).last().waitFor({ state: 'visible' });
    await page.getByRole('heading', { name: /Road Route & Transit Details/ }).waitFor();
    await page.getByText('18.1 km road', { exact: true }).waitFor();
    await page.getByText('20 min estimated', { exact: true }).waitFor();
    await page.getByText('Geoapify', { exact: true }).last().waitFor();
    await page.locator('.leaflet-overlay-pane path').first().waitFor({ state: 'visible' });
    assert.equal(routeStatuses.at(-1), 200);
    await page.unroute(routeUrl);
    check('Hospital transport UI loads cached road metrics, provider, timestamp and route geometry');

    await environment.db.query('DELETE FROM organ_route_cache WHERE origin_centre_id = ? AND destination_centre_id = ?',
        [originCentre.insertId, destinationCentre.insertId]);
    const unavailable = await api('GET', routePath, { token: manager.data.token });
    assert.equal(unavailable.status, 200);
    assert.equal(unavailable.data.route.status, 'unavailable');
    assert.equal(unavailable.data.route.distance_meters, undefined);
    assert.equal(unavailable.data.route.duration_seconds, undefined);
    assert.ok(unavailable.data.straight_line_meters > 0);
    assert.equal(unavailable.data.transport_status, 'authorized');
    await page.getByRole('button', { name: 'View Route', exact: true }).click();
    await page.getByText('Road routing unavailable', { exact: true }).waitFor();
    await page.getByText(/Approximate straight-line distance:/).waitFor();
    assert.equal(await page.getByText('Road Distance', { exact: true }).count(), 0);
    assert.equal(await page.getByText('Estimated Road Duration', { exact: true }).count(), 0);
    assert.equal(routeStatuses.at(-1), 200);
    const [[unchangedTransport]] = await environment.db.query('SELECT status FROM organ_transports WHERE id = ?', [transport.data.transport_id]);
    const [[stillApproved]] = await environment.db.query('SELECT status FROM organ_requests WHERE id = ?', [organRequest.data.request.id]);
    assert.deepEqual([unchangedTransport.status, stillApproved.status], ['authorized', 'approved']);
    check('Unavailable routing shows straight-line-only fallback, no road ETA/distance, and no workflow transition');
    assert.deepEqual(errors, []);
    console.log(`${checks} browser security checks passed in a disposable database.`);
} finally {
    await browser?.close();
    if (web && web.exitCode == null) {
        const ended = new Promise((resolve) => web.once('exit', resolve)); web.kill(); await ended;
    }
    await environment.cleanup();
}
