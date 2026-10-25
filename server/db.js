import mysql from 'mysql2/promise';
import { config } from './config.js';
import { createDatabaseAdapter } from './db/adapter.js';

if (config.databaseDriver !== 'mariadb') {
    throw new Error('DB_DRIVER=postgres is not enabled: active routes, jobs, and scripts still require MariaDB compatibility.');
}

export const pool = mysql.createPool({
    ...config.db,
    connectionLimit: 10,
    waitForConnections: true,
    dateStrings: true,
});

const adapter = createDatabaseAdapter({ driver: 'mariadb', pool });
export const { query, withTransaction } = adapter;
