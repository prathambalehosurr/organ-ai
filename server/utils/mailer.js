import nodemailer from 'nodemailer';
import { config } from '../config.js';

export function smtpTransportOptions(smtp) {
    const host = typeof smtp?.host === 'string' ? smtp.host.trim() : '';
    const user = typeof smtp?.user === 'string' ? smtp.user.trim() : '';
    const password = typeof smtp?.password === 'string' ? smtp.password : '';
    const port = Number(smtp?.port);
    if (!host || !user || !password || !Number.isInteger(port) || port < 1 || port > 65535) return null;
    return {
        host,
        port,
        secure: port === 465,
        requireTLS: port !== 465,
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 20_000,
        from: typeof smtp.from === 'string' && smtp.from.trim() ? smtp.from.trim() : user,
        disableFileAccess: true,
        disableUrlAccess: true,
        auth: { user, pass: password },
        pool: true,
    };
}

export function createMailer({ smtp, transportFactory = nodemailer.createTransport }) {
    // Reuse a pooled SMTP connection for notifications and campaigns.
    const options = smtpTransportOptions(smtp);
    const transport = options ? transportFactory(options) : null;
    return {
        ready: () => Boolean(transport),
        async sendMail({ to, subject, text, html }) {
            if (!transport || !isDeliverable(to)) return false;
            await transport.sendMail({ from: options.from, to, subject, text, ...(html ? { html } : {}) });
            return true;
        },
    };
}

const mailer = createMailer({ smtp: config.smtp });

const SAFE_ERROR_CODES = new Set(['EAUTH', 'ECONNECTION', 'ECONNREFUSED', 'EDNS', 'EENVELOPE', 'ESOCKET', 'ETIMEDOUT', 'ETLS']);
export function safeMailErrorCode(error) {
    return SAFE_ERROR_CODES.has(error?.code) ? error.code : 'UNKNOWN';
}

// True when an email account is set in server/.env, so email can really be sent.
export function mailerReady() {
    return mailer.ready();
}

// Names reserved for tests and examples (RFC 2606, RFC 6761) and .local, used by the demo and test
// accounts. Mail to them could never arrive, so it is not sent.
const UNDELIVERABLE = /(?:@localhost|\.(local|test|example|invalid|localhost)|[@.]example\.(com|net|org))$/i;

export function isDeliverable(email) {
    return typeof email === 'string' && email.includes('@') && !UNDELIVERABLE.test(email.trim());
}

// Address of the web application, for links in emails.
export function appLink(path = '') {
    return `${config.clientOrigin.split(',')[0].trim()}${path}`;
}

/*
 * Sends an email (plain text, and HTML when given) through the account in server/.env (SMTP_*).
 * Without a deliverable SMTP account, return false without logging confidential message content.
 */
export async function sendMail({ to, subject, text, html }) {
    return mailer.sendMail({ to, subject, text, html });
}
