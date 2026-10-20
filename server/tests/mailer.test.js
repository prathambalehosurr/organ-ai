import assert from 'node:assert/strict';
import test from 'node:test';
import { createMailer, isDeliverable, safeMailErrorCode, smtpTransportOptions } from '../utils/mailer.js';

const smtp = { host: 'smtp.test.invalid', port: 587, user: 'mailer@test.invalid', password: 'mock-password', from: '' };

test('SMTP config requires host, valid port, and a complete authentication pair', () => {
    assert.equal(smtpTransportOptions({ ...smtp, host: '' }), null);
    assert.equal(smtpTransportOptions({ ...smtp, user: '' }), null);
    assert.equal(smtpTransportOptions({ ...smtp, password: '' }), null);
    for (const port of [0, -1, 65536, Number.NaN, 25.5]) assert.equal(smtpTransportOptions({ ...smtp, port }), null);

    const startTls = smtpTransportOptions(smtp);
    assert.equal(startTls.secure, false);
    assert.equal(startTls.requireTLS, true);
    assert.deepEqual(startTls.auth, { user: smtp.user, pass: smtp.password });
    assert.equal(startTls.connectionTimeout, 10000);
    assert.equal(startTls.greetingTimeout, 10000);
    assert.equal(startTls.socketTimeout, 20000);
    assert.equal(startTls.from, smtp.user);

    const implicitTls = smtpTransportOptions({ ...smtp, port: 465 });
    assert.equal(implicitTls.secure, true);
    assert.equal(implicitTls.requireTLS, false);
});

test('mock SMTP delivery succeeds without exposing credentials to the message', async () => {
    let options, message;
    const mailer = createMailer({ smtp, transportFactory: (value) => {
        options = value;
        return { sendMail: async (value) => { message = value; return { messageId: 'mock-id' }; } };
    } });
    assert.equal(mailer.ready(), true);
    assert.equal(await mailer.sendMail({ to: 'controlled@example.invalid', subject: 'Test', text: 'Synthetic test' }), false);
    assert.equal(await mailer.sendMail({ to: 'controlled@obbs-mail-test.org', subject: 'Test', text: 'Synthetic test', html: '<p>Test</p>' }), true);
    assert.equal(options.requireTLS, true);
    assert.deepEqual(message, { from: smtp.user, to: 'controlled@obbs-mail-test.org', subject: 'Test', text: 'Synthetic test', html: '<p>Test</p>' });
    assert.equal(JSON.stringify(message).includes(smtp.password), false);
});

test('mock SMTP authentication and timeout failures propagate without logging message content', async () => {
    for (const code of ['EAUTH', 'ETIMEDOUT']) {
        const privateText = 'private provider response and password-like content';
        const mailer = createMailer({ smtp, transportFactory: () => ({
            sendMail: async () => { throw Object.assign(new Error(privateText), { code }); },
        }) });
        await assert.rejects(mailer.sendMail({ to: 'controlled@obbs-mail-test.org', subject: 'Test', text: 'private message' }), /private provider response/);
        assert.equal(safeMailErrorCode(Object.assign(new Error(privateText), { code })), code);
        assert.equal(safeMailErrorCode(Object.assign(new Error(privateText), { code: privateText })), 'UNKNOWN');
    }
});

test('demo, test, localhost, and example recipients are never passed to SMTP', async () => {
    let deliveries = 0;
    const mailer = createMailer({ smtp, transportFactory: () => ({ sendMail: async () => { deliveries++; } }) });
    for (const to of ['donor@demo.local', 'donor@test.local', 'donor@localhost', 'donor@example.com'])
        assert.equal(await mailer.sendMail({ to, subject: 'Test', text: 'Test' }), false);
    assert.equal(deliveries, 0);
    assert.equal(isDeliverable('controlled@obbs-mail-test.org'), true);
});
