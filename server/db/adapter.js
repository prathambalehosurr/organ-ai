const MYSQL_SQL = /`|\?|\bINSERT\s+IGNORE\b|\bON\s+DUPLICATE\s+KEY\s+UPDATE\b|\b(?:IF|IFNULL|DATE|DATE_FORMAT|DATE_ADD|DATE_SUB|TIMESTAMPDIFF|UNIX_TIMESTAMP|UTC_TIMESTAMP|DATABASE|JSON_ARRAY|JSON_UNQUOTE|JSON_EXTRACT|GROUP_CONCAT)\s*\(/i;

function sqlFor(driver, statement) {
    const sql = typeof statement === 'string' ? statement : statement?.[driver];
    if (typeof sql !== 'string' || !sql.trim()) throw new Error(`A ${driver} SQL statement is required.`);
    if (driver === 'postgres' && MYSQL_SQL.test(sql))
        throw new Error('PostgreSQL statements must use PostgreSQL syntax and $n parameters.');
    return sql;
}

function postgresRows(result) {
    const int8Columns = (result.fields || []).flatMap((field, index) => field.dataTypeID === 20 ? [index] : []);
    if (!int8Columns.length) return result.rows;
    return result.rows.map((row) => {
        const normalized = { ...row };
        for (const index of int8Columns) {
            const name = result.fields[index].name;
            const value = normalized[name];
            if (typeof value === 'string' && /^-?\d+$/.test(value)) {
                const number = Number(value);
                if (Number.isSafeInteger(number)) normalized[name] = number;
            }
        }
        return normalized;
    });
}

function postgresResult(result) {
    const rows = postgresRows(result);
    if (result.command === 'SELECT' || result.command === 'SHOW' || result.command === 'EXPLAIN') return rows;
    const insertId = result.command === 'INSERT' && rows[0] && Object.hasOwn(rows[0], 'id') ? rows[0].id : undefined;
    return { insertId, affectedRows: result.rowCount ?? 0, rowCount: result.rowCount ?? 0, rows };
}

export function createDatabaseAdapter({ driver = 'mariadb', pool, onAfterCommitError = console.error } = {}) {
    if (!['mariadb', 'postgres'].includes(driver) || !pool) throw new Error('A supported database driver and pool are required.');

    async function execute(executor, statement, params) {
        const sql = sqlFor(driver, statement);
        if (driver === 'mariadb') {
            const [result] = await executor.query(sql, params);
            return result;
        }
        return postgresResult(await executor.query(sql, params));
    }

    async function query(statement, params = []) {
        if (driver === 'mariadb') {
            const sql = sqlFor(driver, statement);
            const [rows] = await pool.query(sql, params);
            return rows;
        }
        return execute(pool, statement, params);
    }

    async function withTransaction(fn) {
        const client = driver === 'mariadb' ? await pool.getConnection() : await pool.connect();
        const afterCommit = [];
        let committed = false;
        try {
            if (driver === 'mariadb') await client.beginTransaction();
            else await client.query('BEGIN');
            const tx = (statement, params = []) => execute(client, statement, params);
            tx.afterCommit = afterCommit;
            const result = await fn(tx);
            if (driver === 'mariadb') await client.commit();
            else await client.query('COMMIT');
            committed = true;
            for (const callback of afterCommit) {
                try { callback(); } catch (error) { try { onAfterCommitError(error); } catch { /* Commit already succeeded. */ } }
            }
            return result;
        } catch (error) {
            if (!committed) {
                try {
                    if (driver === 'mariadb') await client.rollback();
                    else await client.query('ROLLBACK');
                } catch { /* Preserve the original transaction error. */ }
            }
            throw error;
        } finally { client.release(); }
    }

    return { driver, query, withTransaction };
}
