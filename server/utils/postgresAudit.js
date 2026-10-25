const ACTIONS = new Set([
    'auth.register', 'auth.login', 'auth.logout', 'auth.login_failed', 'auth.login_blocked',
    'auth.password_changed', 'auth.password_reset_requested', 'auth.password_reset',
]);

export function createPostgresAudit(db) {
    if (!db?.query) throw new Error('PostgreSQL audit requires a database.');
    return async function audit(req, action, { actor = req?.user ?? null, subject = null, details = null } = {}, tx = db) {
        if (!ACTIONS.has(action)) throw new Error(`Unknown PostgreSQL auth audit action ${action}`);
        const query = typeof tx === 'function' ? tx : tx.query.bind(tx);
        await query(`INSERT INTO audit_log
            (actor_id, actor_name, actor_role, action, subject_id, subject_name, details, ip_address)
            VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)`,
        [actor?.id ?? null, actor?.name ?? null, actor?.role ?? null, action,
            subject?.id ?? null, subject?.name ?? null, details ? JSON.stringify(details) : null, req?.ip ?? null]);
    };
}
