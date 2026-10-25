import { app, demoHealthRouter } from '../app.js';
import { config } from '../config.js';
import { pool } from '../db.js';
import { registerDemoHealth } from '../routes/demoHealth.js';
import { startVerifiedDemoServer } from '../utils/demoServerStartup.js';

async function start() {
    try {
        const target = await startVerifiedDemoServer({ argv: process.argv.slice(2), processDbName: process.env.DB_NAME,
            configuredDatabase: config.db.database, production: config.production, pool,
            registerHealth: (target) => registerDemoHealth(demoHealthRouter, pool, target),
            listen: () => app.listen(config.port, process.env.HOST || '127.0.0.1', () => {
                console.log(`Organ AI demo API running on http://127.0.0.1:${config.port}`);
            }) });
        console.log(`Connected to ${target}. Automatic expiry and reminder jobs are disabled for this demo session.`);
    } catch {
        console.error('Demo API refused to start: target configuration or connected database could not be verified.');
        await pool.end();
        process.exitCode = 1;
    }
}

await start();
