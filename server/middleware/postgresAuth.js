import jwt from 'jsonwebtoken';
import { HttpError, ah } from '../utils/http.js';

export const POSTGRES_PUBLIC_USER_FIELDS = `id, role, status, name, email, phone, session_version, blood_type,
    blood_type_confirmed_at, public.auth_blood_type_confirmer_name() AS blood_type_confirmed_by_name,
    date_of_birth, region, address, verified, profile, language, email_notifications, created_at`;

export function postgresPublicUser(user) {
    if (!user) return user;
    const { password_hash: _hash, session_version: _version, password_changed: _changed, ...rest } = user;
    if (rest.profile && typeof rest.profile === 'string') {
        try { rest.profile = JSON.parse(rest.profile); } catch { rest.profile = null; }
    }
    const id = Number(rest.id);
    if (!Number.isSafeInteger(id) || id < 1) throw new Error('Database returned an invalid user ID.');
    rest.id = id;
    rest.verified = Boolean(rest.verified);
    if ('email_notifications' in rest) rest.email_notifications = Boolean(rest.email_notifications);
    return rest;
}

export function createPostgresAuth({ db, jwtSecret, jwtExpiresIn = '8h', production = false }) {
    if (!db?.query || !jwtSecret) throw new Error('PostgreSQL auth requires a database and JWT secret.');

    function signToken(user) {
        const id = Number(user.id);
        const version = Number(user.session_version);
        if (!Number.isSafeInteger(id) || id < 1 || !Number.isSafeInteger(version) || version < 0)
            throw new Error('Database returned invalid session values.');
        return jwt.sign({ id, role: user.role, version }, jwtSecret,
            { algorithm: 'HS256', expiresIn: jwtExpiresIn });
    }
    function setSession(res, user) {
        const token = signToken(user);
        res.cookie('obbs_session', token, { httpOnly: true, secure: production, sameSite: 'lax', path: '/', maxAge: 8 * 3600000 });
        return token;
    }
    function clearSession(res) {
        res.clearCookie('obbs_session', { httpOnly: true, secure: production, sameSite: 'lax', path: '/' });
    }

    const authenticate = ah(async (req, _res, next) => {
        const header = req.headers.authorization || '';
        const token = header ? (header.startsWith('Bearer ') ? header.slice(7) : null) : req.cookies?.obbs_session;
        if (!token) throw new HttpError(401, 'Login required');
        let payload;
        try {
            payload = jwt.verify(token, jwtSecret, { algorithms: ['HS256'] });
            if (!Number.isSafeInteger(payload.id) || payload.id < 1 || !Number.isSafeInteger(payload.version) || payload.version < 0 ||
                !Number.isSafeInteger(payload.iat) || !Number.isSafeInteger(payload.exp)) throw new Error('Invalid session claims');
        } catch {
            throw new HttpError(401, 'Invalid or expired session. Please log in again.');
        }

        const [row] = await db.withTransaction(async (tx) => {
            await tx("SELECT set_config('app.user_id', $1, true)", [String(payload.id)]);
            return tx(
                `SELECT ${POSTGRES_PUBLIC_USER_FIELDS},
                        EXTRACT(EPOCH FROM password_changed_at)::bigint AS password_changed
                 FROM users WHERE id = $1`, [payload.id]);
        });
        if (!row || row.status !== 'approved') throw new HttpError(401, 'This account is not active');
        if (Number(row.session_version) !== payload.version) throw new HttpError(401, 'Invalid or expired session. Please log in again.');
        if (row.password_changed && payload.iat < Number(row.password_changed))
            throw new HttpError(401, 'Your password was changed. Please log in again.');
        req.user = postgresPublicUser(row);
        req.sessionVersion = payload.version;
        req.sessionExpiresAt = payload.exp * 1000;
        next();
    });

    const requireRole = (...roles) => (req, _res, next) => {
        if (!roles.includes(req.user?.role)) return next(new HttpError(403, 'You do not have permission for this action'));
        next();
    };
    return { authenticate, requireRole, signToken, setSession, clearSession };
}
