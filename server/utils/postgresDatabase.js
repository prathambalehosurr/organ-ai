const PROTECTED_DATABASES = new Set(['obbs', 'obbs_demo']);
// shortcut: rejects common MariaDB markers only; expand as each query family is ported.
const MARIADB_SQL = /`|\?|\bINSERT\s+IGNORE\b|\bON\s+DUPLICATE\s+KEY\s+UPDATE\b|\b(?:IFNULL|DATE_ADD|DATE_SUB|TIMESTAMPDIFF|UNIX_TIMESTAMP|JSON_UNQUOTE|JSON_EXTRACT)\s*\(|\bAUTO_INCREMENT\b|\bENGINE\s*=/i;

export function resolvePostgresConfig(env = process.env) {
    if (!env.DATABASE_URL || !env.PGDATABASE) throw new Error('Set DATABASE_URL and PGDATABASE explicitly.');
    let url;
    try { url = new URL(env.DATABASE_URL); } catch { throw new Error('DATABASE_URL is not a valid PostgreSQL URL.'); }
    const database = decodeURIComponent(url.pathname.replace(/^\//, ''));
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname || !database || database !== env.PGDATABASE)
        throw new Error('DATABASE_URL and PGDATABASE must identify the same PostgreSQL database.');
    if (PROTECTED_DATABASES.has(database)) throw new Error('The configured PostgreSQL database is protected.');
    return { connectionString: env.DATABASE_URL, database };
}

function assertPostgresSql(sql) {
    if (typeof sql !== 'string' || !sql.trim() || MARIADB_SQL.test(sql))
        throw new Error('Query must use PostgreSQL SQL and $n parameters.');
}

export async function createPostgresDatabase({ env = process.env, Pool: PoolClass, onAfterCommitError = () => {} } = {}) {
    const config = resolvePostgresConfig(env);
    const Pool = PoolClass || (await import('pg')).Pool;
    const pool = new Pool({ connectionString: config.connectionString });
    const query = (sql, params = []) => {
        assertPostgresSql(sql);
        return pool.query(sql, params);
    };

    return {
        database: config.database,
        query,
        async verifyDatabase() {
            const result = await query('SELECT current_database() AS database_name');
            if (result.rows?.[0]?.database_name !== config.database)
                throw new Error('Connected PostgreSQL database does not match PGDATABASE.');
        },
        async withTransaction(fn) {
            const client = await pool.connect();
            const afterCommit = [];
            try {
                await client.query('BEGIN');
                const tx = { query: (sql, params = []) => {
                    assertPostgresSql(sql);
                    return client.query(sql, params);
                }, afterCommit };
                const result = await fn(tx);
                await client.query('COMMIT');
                for (const callback of afterCommit) {
                    try { await callback(); } catch (error) {
                        try { onAfterCommitError(error); } catch { /* A post-commit hook cannot change the committed result. */ }
                    }
                }
                return result;
            } catch (error) {
                try { await client.query('ROLLBACK'); } catch { /* Preserve the original transaction error. */ }
                throw error;
            } finally {
                client.release();
            }
        },
        async close() { await pool.end(); },
    };
}
