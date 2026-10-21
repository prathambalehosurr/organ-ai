# Organ AI demo setup

## Requirements

- Node.js 22.12 or newer with npm.
- MySQL listening on port 3306 with the synthetic `obbs_demo` database available.
- Project dependencies installed separately on each computer; never copy `node_modules` between Windows and macOS.

The frontend uses React 19 and Vite 8. The API uses Express 4 and `mysql2`. Install the versions pinned by the lockfiles:

```sh
npm ci
cd server
npm ci
cd ..
```

## Windows

1. Start MySQL in the XAMPP Control Panel. The launcher does not start XAMPP or change MySQL settings.
2. Open the project folder and double-click `start.bat` (or run it from Command Prompt).
3. It opens API and frontend terminal windows, waits for the API and frontend, then opens <http://127.0.0.1:5174>.

## macOS

1. Install and start a local MySQL server. XAMPP is optional; for Homebrew, install with `brew install mysql` and start it with `brew services start mysql`. An official MySQL installer is another option.
2. Install Node.js 22.12 or newer and the project dependencies above.
3. In Terminal, from the project folder, run `chmod +x ./start-mac.sh` once, then `./start-mac.sh`.
4. Allow Terminal to control Terminal if macOS asks. The launcher opens separate Terminal sessions and opens the browser after both services respond.

The Mac must have `obbs_demo` restored locally first; the launcher never imports a dump or creates a database.

## Local environment and database guard

The backend reads `DB_HOST`, `DB_PORT`, `DB_USER`, and `DB_PASSWORD` from `server/.env` when present. Keep those values local and do not copy a Windows `.env` file to the Mac. On a new computer, create `server/.env` from `server/.env.example` and set that computer's MySQL connection values. Do not put credentials in this document or in either launcher.

Both launchers set `DB_NAME=obbs_demo` only for the launched demo processes. `server/.env` remains unchanged. Before starting the API, the launcher checks the resolved database configuration and performs a read-only `SELECT DATABASE()`; the API refuses to listen unless the connected schema is exactly `obbs_demo`. It also refuses production mode. The demo API entrypoint does not run the regular startup expiry or reminder jobs. Neither launcher installs dependencies, seeds data, runs migrations, imports backups, or modifies database settings. SMTP and Geoapify are disabled for these demo processes.

The frontend uses `OBBS_WEB_PORT=5174` and `OBBS_API_PORT=5001`; the backend uses `HOST=127.0.0.1`, `PORT=5001`, and the matching local browser origin. The default MySQL port is 3306. Do not set `NODE_ENV=production` for this local demo.

## Transfer only the demo database to another computer

Make and transfer a backup of **`obbs_demo` only**. Never export `obbs` as the demo dataset, never transfer `.env` or credential files, and keep the dump outside the project in private storage. The dump contains synthetic demo records and should still be handled as private data.

On Windows, with XAMPP MySQL running, use a Command Prompt where `mysqldump` is available (for example, the XAMPP MySQL `bin` directory):

```bat
mysqldump --host=127.0.0.1 --port=3306 --password --single-transaction obbs_demo > obbs_demo-demo.sql
```

Enter the MySQL password at the prompt. Confirm the source argument is exactly `obbs_demo` before running. Transfer the resulting file privately to the Mac.

On the Mac, first confirm the target schema does not already exist. This query is read-only:

```sh
mysql --host=127.0.0.1 --port=3306 --password --batch --skip-column-names -e "SELECT SCHEMA_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = 'obbs_demo';"
```

If it returns `obbs_demo`, stop; do not overwrite it. If it returns no rows, create a new empty schema explicitly and restore into that schema:

```sh
mysql --host=127.0.0.1 --port=3306 --password -e "CREATE DATABASE obbs_demo CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"
mysql --host=127.0.0.1 --port=3306 --password obbs_demo < obbs_demo-demo.sql
```

Run these commands manually only after checking the host and schema. Never substitute `obbs`; do not use an import option that overwrites an existing schema. Remove the transferred dump securely after confirming the restored demo works.

## Troubleshooting

- **Port 5001 or 5174 is occupied:** close or identify the existing service yourself, then rerun. The launchers do not stop processes or attach to an existing server.
- **MySQL is unavailable:** start the local MySQL service manually and confirm it listens on port 3306.
- **Database guard fails:** verify that `obbs_demo` exists and the local `server/.env` MySQL connection settings are valid. The API will not start against `obbs` or any other schema.
- **Dependencies are missing:** run `npm ci` in the project root and in `server/` on that computer.
- **macOS permission or Terminal prompt:** run `chmod +x ./start-mac.sh` from the project folder and allow Terminal automation when prompted.
- Keep both service terminals open while presenting; their output contains startup errors.
