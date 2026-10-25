# Supabase schema setup

This prepares a **new, empty Supabase PostgreSQL project**. It does not import or migrate any records, and it does not change the application's current MariaDB connection.

## 1. Create the Supabase project

Create a project in the Supabase dashboard and choose the required region. Keep the database password private. For a long-running Node.js server, obtain the **session pooler** connection settings from the project's Connect panel if direct database connectivity is unavailable. Use TLS.

## 2. Create the schema

Open **SQL Editor** in the new project, paste the contents of [`supabase_schema.sql`](./supabase_schema.sql), and run it once. The script creates the application tables, checks, keys, indexes, foreign keys, and update triggers from the checked-in schema foundation. It inserts no application records or credentials. Row-level security is enabled on the public application tables with no client policies; keep database access on the server.

The schema includes the project's six existing application roles (`donor`, `recipient`, `bloodbank`, `hospital`, `organ_bank`, `admin`) and the `demo_seed_metadata` table used by existing demo setup/repair scripts. Role names and table relationships are taken from the repository; this script does not add accounts or infer new centre relationships.

## 3. Set backend variables locally

The new connection module reads these variables from the process environment (and, following the existing server convention, dotenv-loaded local configuration):

```dotenv
SUPABASE_DB_HOST=your-project-or-pooler-host
SUPABASE_DB_PORT=5432
SUPABASE_DB_NAME=postgres
SUPABASE_DB_USER=your-server-database-user
SUPABASE_DB_PASSWORD=your-private-database-password
```

`SUPABASE_DB_PORT` defaults to `5432`; TLS certificate verification is required. Use the exact host, port, database, and user shown in Supabase's Connect panel. Keep the password server-side. Do not put it in frontend variables, source files, or commits. Do not overwrite existing `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, or `DB_PASSWORD`; the running application still uses those MariaDB settings and this module is not wired into startup.

## 4. Verify the connection

After setting the new variables in a private local server environment, run this from `server/`:

```powershell
node --input-type=module -e "import('./config/db.js').then(async ({pool,checkSupabaseConnection})=>{const result=await checkSupabaseConnection();console.log(result.ok?'Supabase connection OK':'Supabase connection failed');await pool.end();if(!result.ok)process.exitCode=1})"
```

This check performs only `SELECT current_database()`. It does not create, alter, or seed data. It has not been run as part of preparing these files; no Supabase project or credentials were accessed.

## 5. Import data later

Schema creation is separate from data migration. If records must be moved, plan a separately reviewed export/import that maps MariaDB types and identifiers to PostgreSQL, preserves foreign-key order and identity sequences, handles password hashes without exposing them, and verifies counts and relationships. Test with a disposable copy first. No existing users or records have been copied.

## Before the application can switch

The Express application still uses `mysql2`, MariaDB placeholders and result shapes, and MariaDB-specific SQL. `server/config/db.js` is deliberately not imported by the active app, and adding these variables does not switch its connection. The existing PostgreSQL migration foundation has not been exercised against a live Supabase/PostgreSQL server; its verifier does not yet validate every constraint definition semantically. Before cutover, the query/transaction layer, authentication/session paths, route queries, jobs, and tests must be ported and verified. Privilege boundaries and any row-level security policies must also be reviewed before exposing records to clients.
