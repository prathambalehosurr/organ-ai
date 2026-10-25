import { randomBytes } from 'node:crypto';
import { chmod, mkdir, open, readFile, unlink, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../config.js';
import { isStrongPassword } from './validate.js';

export function demoCredential() {
    if (config.production) throw new Error('Demo seeding is disabled in production.');
    const value = process.env.DEMO_PASSWORD || `Aa1-${randomBytes(24).toString('hex')}`;
    if (!isStrongPassword(value)) throw new Error('DEMO_PASSWORD must meet the account password requirements.');
    return value;
}

const defaultCredentialFile = fileURLToPath(new URL('../../.local/demo-credentials.json', import.meta.url));

async function readSavedCredentials(file) {
    let saved = {};
    try { saved = JSON.parse(await readFile(file, 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) throw new Error('Invalid private demo credential file');
    return saved;
}

export async function assertDemoCredentialAvailable(address, file = defaultCredentialFile) {
    const saved = await readSavedCredentials(file);
    if (Object.hasOwn(saved, address)) throw new Error('A private credential entry already exists for this demo account.');
}

export async function recordDemoCredential(address, value, file = defaultCredentialFile) {
    const directory = dirname(file);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    await chmod(directory, 0o700).catch((error) => {
        if (!['EPERM', 'ENOSYS', 'ENOTSUP', 'EINVAL'].includes(error.code)) throw error;
    });
    const lockPath = `${file}.lock`;
    let lock;
    try { lock = await open(lockPath, 'wx', 0o600); }
    catch (error) {
        if (error.code === 'EEXIST') throw new Error('Demo credential storage is busy; no credential was changed.');
        throw error;
    }
    try {
        await chmod(lockPath, 0o600).catch((error) => {
            if (!['EPERM', 'ENOSYS', 'ENOTSUP', 'EINVAL'].includes(error.code)) throw error;
        });
        const saved = await readSavedCredentials(file);
        if (Object.hasOwn(saved, address)) throw new Error('A private credential entry already exists for this demo account.');
        saved[address] = value;
        await writeFile(file, JSON.stringify(saved, null, 2), { mode: 0o600 });
        await chmod(file, 0o600).catch((error) => {
            if (!['EPERM', 'ENOSYS', 'ENOTSUP', 'EINVAL'].includes(error.code)) throw error;
        });
    } finally {
        await lock.close();
        await unlink(lockPath);
    }
}
