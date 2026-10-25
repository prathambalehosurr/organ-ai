import { readFile } from 'node:fs/promises';
import bcrypt from 'bcryptjs';
import mysql from 'mysql2/promise';
import { config } from '../config.js';
import { demoCredential, recordDemoCredential } from '../utils/development.js';
import { isStrongPassword } from '../utils/validate.js';

const DATABASE = 'obbs_demo';
const DATASET = 'karnataka-platform-demo-v1';
const EMAIL = 'organ-recipient@demo.local';

async function savedCredential() {
    try {
        const entries = JSON.parse(await readFile(new URL('../../.local/demo-credentials.json', import.meta.url), 'utf8'));
        const value = entries?.[EMAIL];
        return isStrongPassword(value) ? value : null;
    } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
    }
}

async function main() {
    if (process.argv.slice(2).join(' ') !== '--apply') throw new Error('Explicit --apply is required.');
    if (config.production) throw new Error('Demo account repair is disabled in production.');
    if (process.env.DB_NAME !== DATABASE || config.db.database !== DATABASE) throw new Error('Set process-scoped DB_NAME=obbs_demo; no other database is allowed.');
    if (!['localhost', '127.0.0.1', '::1'].includes(config.db.host.toLowerCase())) throw new Error('Only a loopback MySQL host is allowed.');

    const db = await mysql.createConnection({ ...config.db, database: DATABASE });
    try {
        const [markers] = await db.execute(
            'SELECT schema_version FROM demo_seed_metadata WHERE dataset_key = ?', [DATASET]);
        if (markers.length !== 1 || Number(markers[0].schema_version) !== 1) {
            throw new Error('The expected Karnataka demo marker is missing; no changes were made.');
        }

        await db.beginTransaction();
        try {
            const [users] = await db.execute('SELECT id FROM users WHERE email = ? FOR UPDATE', [EMAIL]);
            if (users.length) {
                await db.rollback();
                console.log('The demo account already exists; no account fields were changed.');
                return;
            }

            const credential = await savedCredential() ?? demoCredential();
            const passwordHash = await bcrypt.hash(credential, 10);
            await db.execute(
                `INSERT INTO users (role, status, name, email, password_hash, blood_type, region, address, verified, email_notifications)
                 VALUES ('recipient', 'approved', 'DEMO — Organ Recipient', ?, ?, 'O+', 'Bengaluru Urban',
                         'FICTIONAL DEMO PROFILE — not a real person or facility', 0, 0)`,
                [EMAIL, passwordHash]);
            await recordDemoCredential(EMAIL, credential);
            await db.commit();
            console.log('Added the synthetic recipient account to obbs_demo. Credentials were not printed.');
        } catch (error) {
            await db.rollback();
            if (error.code === 'ER_DUP_ENTRY') {
                console.log('The account was created concurrently; no existing account fields were changed.');
                return;
            }
            throw error;
        }
    } finally {
        await db.end();
    }
}

main().catch((error) => {
    console.error(`Organ recipient account repair stopped: ${error.message}`);
    process.exitCode = 1;
});
