import { resolveDemoDatabaseTarget } from './demoDatabase.js';

export async function startVerifiedDemoServer({ argv, processDbName, configuredDatabase, production, pool, registerHealth, listen }) {
    const target = resolveDemoDatabaseTarget(argv);
    if (processDbName !== target || configuredDatabase !== target || production)
        throw new Error('Demo target configuration is invalid.');

    const [[row]] = await pool.query('SELECT DATABASE() AS database_name');
    if (row.database_name !== target) throw new Error('Connected demo database does not match the requested target.');

    registerHealth(target);
    listen();
    return target;
}
