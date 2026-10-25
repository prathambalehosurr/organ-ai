import { query } from '../db.js';
import { publish } from './live.js';
import { isDeliverable, mailerReady } from './mailer.js';

// Started by utils/emailOutbox.js (from index.js) when an email account is set; sends waiting emails.
let wakeMailer = () => {};
export function onEmailQueued(fn) {
    wakeMailer = fn;
}

/*
 * A notification is also emailed when an email account is set, the receiver keeps email
 * notifications on and has a real address. The manager's announcements are emailed only when
 * sent with the email method.
 */
async function emailStatus(recipientId, category, method, q) {
    if (!mailerReady() || (category === 'announcement' && method !== 'email')) return null;
    const [user] = await q({
        mariadb: 'SELECT email, email_notifications FROM users WHERE id = ?',
        postgres: 'SELECT email, email_notifications FROM users WHERE id = $1',
    }, [recipientId]);
    return user?.email_notifications && isDeliverable(user.email) ? 'pending' : null;
}

/*
 * Stores one notification row per receiver, so each user has their own read/unread state,
 * and pushes it to the receiver's open browser tabs.
 * title and message are English templates; vars fills their {placeholders} and is stored
 * in params, so each reader sees the notification in their current language.
 * q is the transaction query function when called inside withTransaction; the push and the
 * email then wait until the transaction commits.
 */
export async function notify(recipientId, { category = 'general', title, message, vars = null, method = 'in_app', senderId = null }, q = query) {
    const email = await emailStatus(recipientId, category, method, q);
    const result = await q({
        mariadb: 'INSERT INTO notifications (recipient_id, sender_id, category, title, message, params, method, email_status) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        postgres: 'INSERT INTO notifications (recipient_id, sender_id, category, title, message, params, method, email_status) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8) RETURNING id',
    }, [recipientId, senderId, category, title, message, vars ? JSON.stringify(vars) : null, method, email]);

    const deliver = () => {
        const id = Number(result.insertId ?? result.rows?.[0]?.id);
        if (!Number.isSafeInteger(id) || id < 1) throw new Error('Invalid notification identifier');
        publish(recipientId, 'notification', { id, category });
        if (email) wakeMailer();
    };
    if (q.afterCommit) q.afterCommit.push(deliver);
    else deliver();
}

export async function notifyRole(role, payload, q = query) {
    const users = await q({
        mariadb: "SELECT id FROM users WHERE role = ? AND status = 'approved'",
        postgres: "SELECT id FROM users WHERE role = $1 AND status = 'approved'",
    }, [role]);
    for (const user of users) {
        await notify(user.id, payload, q);
    }
}

// This SECURITY DEFINER entry point resolves approved admins without exposing their user rows.
export async function notifyRegistrationAdmins(_payload, q) {
    const rows = await q('SELECT recipient_id, notification_id FROM public.queue_registration_admin_notifications()');
    for (const row of rows) {
        const recipientId = Number(row.recipient_id);
        const id = Number(row.notification_id);
        if (!Number.isSafeInteger(recipientId) || recipientId < 1 || !Number.isSafeInteger(id) || id < 1)
            throw new Error('Invalid registration notification identifier');
        const deliver = () => {
            publish(recipientId, 'notification', { id, category: 'registration' });
        };
        if (q.afterCommit) q.afterCommit.push(deliver);
        else deliver();
    }
}
