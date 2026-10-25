export function registerDemoHealth(router, pool, expectedDatabase = 'obbs_demo') {
    router.get('/', async (_req, res) => {
        try {
            const [[row]] = await pool.query('SELECT DATABASE() AS database_name');
            if (row.database_name !== expectedDatabase) throw new Error('Wrong database');
            res.json({ status: 'ok', service: 'organ-ai-demo', database: expectedDatabase });
        } catch {
            res.status(503).json({ status: 'error' });
        }
    });
}
