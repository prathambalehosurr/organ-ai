import mysql from 'mysql2/promise';
import { config } from '../config.js';

// Fixed database name, fixed dataset marker, and no user-supplied identifier.
const TARGET = 'obbs_demo';
const DATASET_KEY = 'karnataka-platform-demo-v1';
const MARKER_TABLE = 'demo_seed_metadata';

async function main() {
    if (config.production || config.db.database === TARGET || TARGET === 'obbs') {
        throw new Error('Refusing demo cleanup because the environment is production or the target is configured as the application database.');
    }
    const admin = await mysql.createConnection({ ...config.db, database: undefined });
    try {
        const [[schema]] = await admin.query('SELECT SCHEMA_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?', [TARGET]);
        if (!schema) {
            console.log(`${TARGET} does not exist; nothing to clean up.`);
            return;
        }
        const [[markerTable]] = await admin.query('SELECT COUNT(*) AS count FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?', [TARGET, MARKER_TABLE]);
        if (!Number(markerTable.count)) throw new Error(`Refusing to remove ${TARGET}: the demo marker table is absent.`);
        const [markers] = await admin.query(`SELECT dataset_key FROM ${mysql.escapeId(TARGET)}.${mysql.escapeId(MARKER_TABLE)}`);
        if (markers.length !== 1 || markers[0].dataset_key !== DATASET_KEY) {
            throw new Error(`Refusing to remove ${TARGET}: the dataset marker does not match this seeder.`);
        }
        await admin.query(`DROP DATABASE ${mysql.escapeId(TARGET)}`);
        console.log(`Removed only the marked demo database ${TARGET}. The local credential file was preserved.`);
    } finally {
        await admin.end();
    }
}

main().catch((error) => {
    console.error(`Karnataka demo cleanup stopped: ${error.message}`);
    process.exitCode = 1;
});
