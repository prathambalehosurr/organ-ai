import { app } from '../app.js';
import { config } from '../config.js';
import { pool } from '../db.js';

async function start() {
    if (process.env.DB_NAME !== 'obbs_demo' || config.db.database !== 'obbs_demo' || config.production) {
        console.error('Demo API refused to start: expected a non-production obbs_demo configuration.');
        process.exitCode = 1;
        return;
    }

    try {
        const [[row]] = await pool.query('SELECT DATABASE() AS database_name');
        if (row.database_name !== 'obbs_demo') throw new Error('Wrong database');
    } catch {
        console.error('Demo API refused to start: the obbs_demo database could not be verified.');
        await pool.end();
        process.exitCode = 1;
        return;
    }

    app.get('/api/demo-health', async (_req, res) => {
        try {
            const [[row]] = await pool.query('SELECT DATABASE() AS database_name');
            if (row.database_name !== 'obbs_demo') throw new Error('Wrong database');
            res.json({ status: 'ok', service: 'organ-ai-demo', database: 'obbs_demo' });
        } catch {
            res.status(503).json({ status: 'error' });
        }
    });

    console.log('Connected to obbs_demo. Automatic expiry and reminder jobs are disabled for this demo session.');
    app.listen(config.port, process.env.HOST || '127.0.0.1', () => {
        console.log(`Organ AI demo API running on http://127.0.0.1:${config.port}`);
    });
}

await start();
