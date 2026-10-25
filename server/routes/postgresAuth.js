import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { Router } from 'express';
import { config } from '../config.js';
import { appLink, safeMailErrorCode, sendMail } from '../utils/mailer.js';
import { notify, notifyRegistrationAdmins } from '../utils/notify.js';
import { HttpError, ah } from '../utils/http.js';
import { disconnect } from '../utils/live.js';
import { createPostgresAudit } from '../utils/postgresAudit.js';
import { createPostgresAuth, POSTGRES_PUBLIC_USER_FIELDS, postgresPublicUser } from '../middleware/postgresAuth.js';
import { isBloodType, parseDate, today } from '../utils/rules.js';
import { CREDENTIAL_RULE, cleanText, isEmail, isStrongPassword, phoneNumber } from '../utils/validate.js';

const SELF_REGISTER_ROLES = ['donor', 'recipient', 'bloodbank', 'hospital', 'organ_bank'];
const PROFILE_COLUMNS = {
    name: 'name', phone: 'phone', region: 'region', address: 'address', blood_type: 'blood_type',
    language: 'language', email_notifications: 'email_notifications', date_of_birth: 'date_of_birth', password_hash: 'password_hash',
};
const REGISTRATION_NOTICE = {
    bloodbank: { title: 'Blood bank awaiting approval', message: '{name} registered as a blood bank and is waiting for your approval.' },
    hospital: { title: 'Hospital awaiting approval', message: '{name} registered as a hospital and is waiting for your approval.' },
    organ_bank: { title: 'Organ bank awaiting approval', message: '{name} registered as an organ bank and is waiting for your approval.' },
    donor: { title: 'New user registered', message: '{name} registered as a donor.' },
    recipient: { title: 'New user registered', message: '{name} registered as a recipient.' },
};

export function createPostgresRegisterHandler({ db, audit, notifyAdmins }) {
    if (typeof notifyAdmins !== 'function') throw new Error('PostgreSQL registration requires an admin notifier.');
    return ah(async (req, res) => {
        const body = req.body ?? {};
        const role = body.role;
        const name = cleanText(body.name, 120);
        const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
        if (!SELF_REGISTER_ROLES.includes(role)) throw new HttpError(400, 'Invalid registration role');
        if (!name) throw new HttpError(400, 'Name is required');
        if (!isEmail(email)) throw new HttpError(400, 'A valid email address is required');
        if (!isStrongPassword(body.password)) throw new HttpError(400, CREDENTIAL_RULE);
        const phone = phoneNumber(body.phone);
        if (body.blood_type && !isBloodType(body.blood_type)) throw new HttpError(400, 'Invalid blood type');
        if (role === 'donor') {
            if (!body.blood_type) throw new HttpError(400, 'Blood type is required for donors');
            if (!parseDate(body.date_of_birth) || body.date_of_birth >= today())
                throw new HttpError(400, 'A valid date of birth is required for donors');
        }
        if (['bloodbank', 'hospital', 'organ_bank'].includes(role) && !cleanText(body.region))
            throw new HttpError(400, 'Region is required for organizations');
        if (['hospital', 'organ_bank'].includes(role) && !cleanText(body.registration_identifier ?? body.license_number, 80))
            throw new HttpError(400, 'Organization registration identifier is required');

        const passwordHash = await bcrypt.hash(body.password, 10);
        const organizationRole = ['hospital', 'organ_bank'].includes(role);
        const status = role === 'bloodbank' || organizationRole ? 'pending' : 'approved';
        const profile = role === 'bloodbank' && body.license_number
            ? JSON.stringify({ license_number: cleanText(body.license_number, 60) }) : null;
        let user;
        try {
            user = await db.withTransaction(async (tx) => {
                await tx("SELECT set_config('app.auth_lookup_email', $1, true)", [email]);
                const [existing] = await tx('SELECT id FROM users WHERE email = $1', [email]);
                if (existing) throw new HttpError(409, 'An account with this email already exists');
                const inserted = await tx(`INSERT INTO users
                    (role, status, name, email, password_hash, phone, blood_type, date_of_birth, region, address, profile, language)
                    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12) RETURNING id`,
                [role, status, name, email, passwordHash, phone, body.blood_type || null,
                    role === 'donor' ? body.date_of_birth : (parseDate(body.date_of_birth) ? body.date_of_birth : null),
                    cleanText(body.region, 80), cleanText(body.address, 200), profile, req.lang]);
                const id = inserted.rows[0].id;
                await tx("SELECT set_config('app.user_id', $1, true)", [String(id)]);
                if (organizationRole) {
                    const organization = await tx(`INSERT INTO organizations
                        (organization_type, name, registration_identifier, region, address, created_by)
                        VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
                    [role, name, cleanText(body.registration_identifier ?? body.license_number, 80),
                        cleanText(body.region, 80), cleanText(body.address, 200), id]);
                    await tx(`INSERT INTO organization_memberships (organization_id, user_id, staff_role)
                        VALUES ($1,$2,$3)`, [organization.rows[0].id, id, 'administrator']);
                }
                await notifyAdmins(REGISTRATION_NOTICE[role] && { category: 'registration', ...REGISTRATION_NOTICE[role], vars: { name } }, tx);
                await audit(req, 'auth.register', { actor: { id, name, role }, details: { role } }, tx);
                const [created] = await tx(`SELECT ${POSTGRES_PUBLIC_USER_FIELDS} FROM users WHERE id = $1`, [id]);
                return created;
            });
        } catch (error) {
            if (error.code === '23505') throw new HttpError(409, 'This record already exists');
            throw error;
        }
        res.status(201).json({
            user: postgresPublicUser(user),
            message: req.t(status === 'pending'
                ? 'Registration received. A platform administrator must approve this organization before you can log in.'
                : 'Account created. You can now log in.'),
        });
    });
}

const BLOCKED = {
    pending: 'Your account is waiting for approval by the Blood Bank Manager',
    rejected: 'Your registration was rejected. Contact the Blood Bank Manager.',
    suspended: 'Your account has been suspended. Contact the Blood Bank Manager.',
};
const RESET_SENT = 'If an account exists for this email, a link to reset the password has been sent to it. The link works once, for {minutes} minutes.';
const RESET_INVALID = 'This reset link is invalid, already used or expired. Ask for a new one.';
const RESET_EMAIL = `Hello {name},\n\nWe received a request to reset the password of your Online Blood Banking System account. Open this link to choose a new password:\n\n{link}\n\nThe link works once, for {minutes} minutes. If you did not ask for this, ignore this email; your password stays the same.`;
const hashResetToken = (token) => crypto.createHash('sha256').update(token).digest('hex');

export function createPostgresLoginHandler({ db, audit, setSession }) {
    return ah(async (req, res) => {
        const { email, password } = req.body ?? {};
        if (typeof email !== 'string' || typeof password !== 'string' || !email || !password)
            throw new HttpError(400, 'Email and password are required');
        const normalizedEmail = email.trim().toLowerCase();
        const [user] = await db.withTransaction(async (tx) => {
            await tx("SELECT set_config('app.auth_lookup_email', $1, true)", [normalizedEmail]);
            return tx(
                `SELECT id, role, status, name, email, password_hash, session_version, language,
                        EXTRACT(EPOCH FROM password_changed_at)::bigint AS password_changed
                 FROM users WHERE email = $1`, [normalizedEmail]);
        });
        const valid = user && !bcrypt.truncates(password) ? await bcrypt.compare(password, user.password_hash) : false;
        if (!valid) {
            await db.withTransaction(async (tx) => {
                await tx("SELECT set_config('app.auth_lookup_email', $1, true)", [normalizedEmail]);
                await audit(req, 'auth.login_failed', { subject: user ?? null, details: { email: normalizedEmail } }, tx);
            });
            throw new HttpError(401, 'Invalid email or password');
        }
        if (BLOCKED[user.status]) {
            await db.withTransaction(async (tx) => {
                await tx("SELECT set_config('app.auth_lookup_email', $1, true)", [normalizedEmail]);
                await audit(req, 'auth.login_blocked', { actor: user, details: { status: user.status } }, tx);
            });
            throw new HttpError(403, BLOCKED[user.status]);
        }
        const authenticatedUser = await db.withTransaction(async (tx) => {
            await tx("SELECT set_config('app.user_id', $1, true)", [String(user.id)]);
            if (user.language !== req.lang) await tx('UPDATE users SET language = $1 WHERE id = $2', [req.lang, user.id]);
            const [current] = await tx(`SELECT ${POSTGRES_PUBLIC_USER_FIELDS},
                    EXTRACT(EPOCH FROM password_changed_at)::bigint AS password_changed
                FROM users WHERE id = $1`, [user.id]);
            if (!current || current.status !== 'approved') throw new HttpError(403, BLOCKED[current?.status] || 'This account is not active');
            if (Number(current.session_version) !== Number(user.session_version) ||
                (current.password_changed && Number(current.password_changed) > Number(user.password_changed || 0)))
                throw new HttpError(401, 'Invalid or expired session. Please log in again.');
            await audit(req, 'auth.login', { actor: current }, tx);
            return current;
        });
        res.json({ token: setSession(res, authenticatedUser), user: postgresPublicUser(authenticatedUser) });
    });
}

export function createPostgresLogoutHandler({ db, audit, clearSession, disconnectUser = disconnect }) {
    return ah(async (req, res) => {
        await db.withTransaction(async (tx) => {
            await tx("SELECT set_config('app.user_id', $1, true)", [String(req.user.id)]);
            await tx('UPDATE users SET session_version = session_version + 1 WHERE id = $1', [req.user.id]);
            await audit(req, 'auth.logout', {}, tx);
        });
        disconnectUser(req.user.id);
        clearSession(res);
        res.json({ message: 'Logged out' });
    });
}

export function createPostgresProfileHandler({ db, audit, auth, disconnectUser = disconnect }) {
    return ah(async (req, res) => {
        const body = req.body ?? {};
        const updates = {};
        if (body.name !== undefined) {
            const name = cleanText(body.name, 120);
            if (!name) throw new HttpError(400, 'Name cannot be empty');
            updates.name = name;
        }
        if (body.phone !== undefined) updates.phone = phoneNumber(body.phone);
        if (body.region !== undefined) updates.region = cleanText(body.region, 80);
        if (body.address !== undefined) updates.address = cleanText(body.address, 200);
        if (body.blood_type !== undefined && req.user.role !== 'bloodbank' && req.user.role !== 'admin') {
            if (body.blood_type && !isBloodType(body.blood_type)) throw new HttpError(400, 'Invalid blood type');
            if (req.user.role === 'donor' && req.user.blood_type_confirmed_at && body.blood_type !== req.user.blood_type)
                throw new HttpError(400, 'Blood type is confirmed by the blood bank after a donation and cannot be changed');
            updates.blood_type = body.blood_type || null;
        }
        if (body.language !== undefined) {
            if (!['en', 'kn'].includes(body.language)) throw new HttpError(400, 'Language must be en or kn');
            updates.language = body.language;
        }
        if (body.email_notifications !== undefined) updates.email_notifications = Boolean(body.email_notifications);
        if (body.date_of_birth !== undefined && req.user.role !== 'bloodbank') {
            if (!parseDate(body.date_of_birth) || body.date_of_birth >= today()) throw new HttpError(400, 'Invalid date of birth');
            updates.date_of_birth = body.date_of_birth;
        }

        const changingPassword = Boolean(body.newPassword);
        if (changingPassword) {
            const minimum = req.user.role === 'admin' ? 12 : 8;
            if (!isStrongPassword(body.newPassword, minimum))
                throw new HttpError(400, req.user.role === 'admin'
                    ? 'Use at least 12 characters with letters and numbers, and at most 72 UTF-8 bytes' : CREDENTIAL_RULE);
        }
        const user = await db.withTransaction(async (tx) => {
            await tx("SELECT set_config('app.user_id', $1, true)", [String(req.user.id)]);
            let passwordHash;
            if (changingPassword) {
                const [row] = await tx('SELECT password_hash FROM users WHERE id = $1', [req.user.id]);
                const valid = typeof body.currentPassword === 'string' && !bcrypt.truncates(body.currentPassword) &&
                    await bcrypt.compare(body.currentPassword, row?.password_hash || '');
                if (!valid) throw new HttpError(400, 'Current password is incorrect');
                passwordHash = await bcrypt.hash(body.newPassword, 10);
                updates.password_hash = passwordHash;
            }
            const entries = Object.entries(updates);
            const values = entries.map(([, value]) => value);
            const setters = entries.map(([column], index) => `${PROFILE_COLUMNS[column]} = $${index + 1}`);
            if (changingPassword) {
                setters.push(`password_changed_at = to_timestamp($${values.length + 1})`);
                values.push(Math.floor(Date.now() / 1000));
                setters.push('session_version = session_version + 1');
            }
            if (setters.length) {
                values.push(req.user.id);
                await tx(`UPDATE users SET ${setters.join(', ')} WHERE id = $${values.length}`, values);
            }
            if (changingPassword) await audit(req, 'auth.password_changed', {}, tx);
            const [current] = await tx(`SELECT ${POSTGRES_PUBLIC_USER_FIELDS} FROM users WHERE id = $1`, [req.user.id]);
            return current;
        });
        if (changingPassword) disconnectUser(req.user.id);
        res.json({
            user: postgresPublicUser(user),
            ...(changingPassword ? { token: auth.setSession(res, user) } : {}),
            message: req.t(changingPassword ? 'Password changed' : 'Profile updated'),
        });
    });
}

export function createPostgresForgotPasswordHandler({ db, audit, minutes = config.passwordResetMinutes,
    mail = sendMail, link = appLink, logMailFailure = (error) => console.error(`Password reset email failed (${safeMailErrorCode(error)}).`) }) {
    return ah(async (req, res) => {
        const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
        if (!isEmail(email)) throw new HttpError(400, 'A valid email address is required');
        res.json({ message: req.t(RESET_SENT, { minutes }) });
        void (async () => {
            try {
                const reset = await db.withTransaction(async (tx) => {
                    await tx("SELECT set_config('app.auth_lookup_email', $1, true)", [email]);
                    const [user] = await tx('SELECT id, name, email FROM users WHERE email = $1', [email]);
                    if (!user) return null;
                    const [recent] = await tx(`SELECT id FROM password_resets
                        WHERE user_id = $1 AND created_at > CURRENT_TIMESTAMP - INTERVAL '2 minutes'`, [user.id]);
                    if (recent) return null;
                    const token = crypto.randomBytes(32).toString('base64url');
                    await tx(`INSERT INTO password_resets (user_id, token_hash, expires_at)
                        VALUES ($1, $2, CURRENT_TIMESTAMP + ($3 * INTERVAL '1 minute'))`,
                    [user.id, hashResetToken(token), minutes]);
                    await audit(req, 'auth.password_reset_requested', { actor: null, subject: user, details: { email } }, tx);
                    return { user, token };
                });
                if (!reset) return;
                const resetLink = link(`/reset-password?token=${reset.token}`);
                await mail({ to: reset.user.email, subject: req.t('Reset your password'),
                    text: req.t(RESET_EMAIL, { name: reset.user.name, link: resetLink, minutes }) });
            } catch (error) { logMailFailure(error); }
        })();
    });
}

export function createPostgresResetPasswordHandler({ db, audit, notifyUser = notify, disconnectUser = disconnect }) {
    return ah(async (req, res) => {
        const { token, password } = req.body ?? {};
        if (typeof token !== 'string' || !token || token.length > 128) throw new HttpError(400, RESET_INVALID);
        if (!isStrongPassword(password)) throw new HttpError(400, CREDENTIAL_RULE);
        const passwordHash = await bcrypt.hash(password, 10);
        const tokenHash = hashResetToken(token);
        const userId = await db.withTransaction(async (tx) => {
            await tx("SELECT set_config('app.reset_token_hash', $1, true)", [tokenHash]);
            const [reset] = await tx(`SELECT user_id FROM password_resets
                WHERE token_hash = $1 AND used_at IS NULL AND expires_at > CURRENT_TIMESTAMP FOR UPDATE`, [tokenHash]);
            if (!reset) throw new HttpError(400, RESET_INVALID);
            await tx("SELECT set_config('app.user_id', $1, true)", [String(reset.user_id)]);
            const [user] = await tx('SELECT name, role FROM users WHERE id = $1', [reset.user_id]);
            if (!user) throw new HttpError(400, RESET_INVALID);
            if (!isStrongPassword(password, user.role === 'admin' ? 12 : 8))
                throw new HttpError(400, 'Use at least 12 characters with letters and numbers, and at most 72 UTF-8 bytes');
            await tx(`UPDATE users SET password_hash = $1, password_changed_at = CURRENT_TIMESTAMP,
                session_version = session_version + 1 WHERE id = $2`, [passwordHash, reset.user_id]);
            await tx(`UPDATE password_resets SET used_at = CURRENT_TIMESTAMP
                WHERE user_id = $1 AND used_at IS NULL`, [reset.user_id]);
            await notifyUser(reset.user_id, {
                category: 'security', title: 'Your password was changed',
                message: 'Your password was reset with a link sent to your email. If this was not you, contact the Blood Bank Manager at once.',
            }, tx);
            await audit(req, 'auth.password_reset', { actor: { id: reset.user_id, name: user.name, role: user.role } }, tx);
            return reset.user_id;
        });
        disconnectUser(userId);
        res.json({ message: req.t('Your password has been reset. You can now log in with the new password.') });
    });
}

export function createPostgresAuthRouter({ db, jwtSecret, jwtExpiresIn, production = false, notifyAdmins = notifyRegistrationAdmins }) {
    const router = Router();
    const auth = createPostgresAuth({ db, jwtSecret, jwtExpiresIn, production });
    const audit = createPostgresAudit(db);
    const profile = createPostgresProfileHandler({ db, audit, auth });
    router.post('/register', createPostgresRegisterHandler({ db, audit, notifyAdmins }));
    router.post('/login', createPostgresLoginHandler({ db, audit, setSession: auth.setSession }));
    router.post('/forgot-password', createPostgresForgotPasswordHandler({ db, audit }));
    router.post('/reset-password', createPostgresResetPasswordHandler({ db, audit }));
    router.use(auth.authenticate);
    router.post('/logout', createPostgresLogoutHandler({ db, audit, clearSession: auth.clearSession }));
    router.get('/me', (req, res) => res.json({ user: req.user }));
    router.put('/me', profile);
    return router;
}
