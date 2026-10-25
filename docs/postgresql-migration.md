# PostgreSQL migration status

The PostgreSQL work is an isolated foundation milestone. The live Express API still uses the MariaDB adapter in `server/db.js`; do not point it at PostgreSQL or change its `DB_*` settings. The project owner reports that `database/supabase_schema.sql` was successfully executed in a new Supabase project; this workspace has not independently verified that database.

## Foundation added

- `server/db/migrations/0001_initial_schema.sql` defines a fresh PostgreSQL schema from the checked-in MariaDB schema. It contains no legacy data backfills or synthetic records.
- `server/schema/required-objects.json` records tables, columns, types, nullability, constraint names/definitions, index definitions, and update triggers.
- `npm run db:migrate:postgres -- --target obbs_demo_clean` and `npm run db:verify:postgres -- --target obbs_demo_clean` are explicit PostgreSQL-only tools. They require matching `DATABASE_URL` and `PGDATABASE`, reject `obbs` and `obbs_demo`, and never create or drop a database. Do not run them until a separately approved disposable PostgreSQL target exists.
- The migration runner uses a version/checksum ledger and transaction-scoped advisory lock. The verifier checks the connected database name before inspecting catalog metadata.

The current verifier checks constraint names and kinds; although the manifest retains each definition for review, it does not yet prove every foreign-key action or check-expression is semantically identical. It is not a production launch gate until that verification is strengthened and exercised against PostgreSQL.

The Supabase Session Pooler was later verified from `server/config/db.js` with only `SELECT current_database() AS database_name`; it returned `postgres`. The check used the locally configured CA certificate with TLS verification enabled. This establishes connectivity only, not schema parity, permissions, RLS behavior, or application workflow compatibility.

## Active application compatibility audit

The active API still imports `server/db.js`, which creates a `mysql2/promise` pool. Routes and services rely on its `query()` returning arrays for reads and MySQL result objects for writes; callers use `insertId` and `affectedRows`. `withTransaction()` provides a connection-bound callback query, begin/commit/rollback, and after-commit callbacks. Auth middleware, audit, notifications, stock, reminders, routed blood and organ workflows, hourly jobs, and setup/maintenance scripts depend on this contract.

Confirmed MariaDB-specific SQL in active route/service callers includes `?` placeholders, array expansion in `IN (?)`, `INSERT IGNORE`, `ON DUPLICATE KEY UPDATE`, `VALUES(column)`, `DATE_FORMAT`, `DATE_SUB(... INTERVAL ...)`, `UTC_TIMESTAMP`, `UNIX_TIMESTAMP`, `TIMESTAMPDIFF`, `IFNULL`, boolean arithmetic, and MySQL JSON expressions in scripts. PostgreSQL needs caller-by-caller SQL changes, `RETURNING` for generated IDs, affected-row adaptation, array handling, and transaction/result tests; generic SQL rewriting is unsafe.

The PostgreSQL pool and auth helpers remain isolated and are not used by Express. `DB_DRIVER` now defaults to `mariadb`; choosing `postgres` fails closed in the active adapter until route, job, and script compatibility is implemented. This guard is not a PostgreSQL runtime adapter. No PostgreSQL application path or seeder exists yet.

The centre registry remains linked to user accounts, while requests and inventory use organizations. No source-centre or destination-centre relationship was invented. Matching stays disabled/unverified; no clinical allocation, approval, release, or real transport behavior is introduced.

## Runtime role and RLS gate

The Supabase schema enables RLS on application tables and defines no policies. This is a safe default for Supabase client APIs, but a non-owner backend role will also be denied until narrowly scoped policies are approved and installed. Do not use the table owner, `postgres`, or a `BYPASSRLS` role as the application identity to evade that denial.

Proposed direction for review, not implemented: use a dedicated non-owner, non-`BYPASSRLS` server role with only required table DML and sequence privileges; propagate the already authenticated application user ID and role as transaction-local database context; define table-specific policies that mirror the existing route authorization and organization membership rules. Public endpoints should receive explicit column-limited views or functions only where their existing response contract requires unauthenticated access. No blanket authenticated-user policy is acceptable.

### Authentication-specific access proposal (review only)

The current auth model stores no server-side session row: the `obbs_session` cookie contains an eight-hour HS256 JWT, while `users.session_version`, `status`, and `password_changed_at` are checked on every authenticated request. Login verifies the existing bcrypt hash and only issues a cookie for an approved account. Logout increments `session_version` and writes `auth.logout` in one transaction. The PostgreSQL auth adapter sets `app.auth_lookup_email` only in the pre-authentication email-lookup/audit transaction, and sets `app.user_id` only after JWT signature verification or successful password verification; both settings are transaction-local.

Minimum privilege proposal for review, not executable SQL:

- Database role: `CONNECT` to the selected database and `USAGE` on `public`; no ownership, `BYPASSRLS`, schema creation, or unrestricted table grants.
- `users`: column-level `SELECT` for the exact login credentials and the existing public-user response fields (`id`, `role`, `status`, `name`, `email`, `phone`, `session_version`, blood-type fields, date of birth, region, address, verification, profile, language, notification preference, created time, password hash, and password-change timestamp). Restrict the login lookup policy to the exact `app.auth_lookup_email`; restrict authenticated row visibility to `app.user_id`. Column-level `UPDATE` only for `language` and `session_version` in this workflow. The public response's confirmer-name subquery and existing admin/organization user operations need a broader table-wide policy review before finalizing this policy.
- `audit_log`: `INSERT` only for the columns used by the auth audit writer and sequence usage for its identity column. Policy checks must distinguish `auth.login`/`auth.logout` rows whose `actor_id` matches `app.user_id` from `auth.login_failed`/`auth.login_blocked` events written under the matching login-lookup context. Audit failure must fail the login/logout transaction; no policy may permit arbitrary audit rows.
- Context settings are trusted only because the database role is private to the server. The proposed predicates and allowed audit actions require security review; no grants or policies have been applied.

Synthetic auth integration tests use temporary tables cloned from `public.users` and `public.audit_log`; they do not copy RLS policies. They verify adapter SQL, password/session behavior, and audit transaction flow, not the proposed RLS policies or runtime-role access.

Approval is required for the per-table role/action/row-scope matrix (including public endpoints, cross-hospital records, and organization membership), the transaction-local identity contract, and the exact Supabase connection principal/pooler mode. These decisions must be checked against existing authorization code before permissions or policies are applied. No permission SQL has been run.

## Workflow-to-schema map

This is a table-name mapping from existing workflows to the supplied schema; it does not certify full SQL parity or authorization equivalence.

| Workflow | Existing tables | Operations to port |
| --- | --- | --- |
| Login, session validation, accounts | `users`, `password_resets`, `audit_log` | Parameterized reads/updates, session-version invalidation, atomic audit writes |
| Blood requests and delivery | `blood_requests`, `blood_units`, `blood_stock`, `inter_bank_requests`, `notifications`, `audit_log` | Locked status transitions, inventory updates and related notifications/audits |
| Donations and appointments | `appointments`, `donations`, `deferrals`, `users`, `notifications`, `audit_log` | Eligibility reads, row locks, status transitions and transactional inserts |
| Campaigns and donor appeals | `campaigns`, `donor_appeals`, `appeal_recipients`, `appointments`, `users`, `notifications`, `audit_log` | Eligibility search, multi-row insertion, delivery and ownership checks |
| Organ registry and route preview | `organ_requests`, `organ_retrieval_events`, `organ_transplant_centres`, `organ_route_cache`, `organ_transports`, `organ_inventory`, `organizations`, `organization_memberships`, `audit_log` | Scoped reads, route-cache upsert and guarded simulated status updates; no allocation or release actions |
| Dashboards and reports | Workflow tables above plus `organ_matching_rule_sets`, `organ_matching_evaluations`, `organ_matching_decisions` | Aggregations, date arithmetic, bigint normalization and role-scoped reads |
| Demo setup and maintenance | `demo_seed_metadata` and selected workflow tables | Scripts must target an approved disposable PostgreSQL database; current scripts remain MariaDB-specific |

Existing organization membership and route ownership checks remain authoritative. This mapping does not create new centre or hospital relationships or widen access.

## Safe next stage

Prioritized blockers before cutover:

1. Port all route, middleware, scheduled job, and operational script SQL and result/transaction semantics; test workflows against an isolated PostgreSQL target.
2. Review and approve the per-table role/action/row-scope matrix and transaction-local identity design. Provision a dedicated non-owner, non-`BYPASSRLS` role and apply reviewed grants/policies only after approval.
3. Strengthen and run semantic schema verification against the actual Supabase schema, including constraints, indexes, triggers, identities, and RLS state.
4. Separately approve data export/import, count and relationship reconciliation, sequence alignment, rollback window, and cutover. No records have been migrated and traffic has not switched.

Keep `DB_DRIVER=mariadb` (or unset, which defaults to MariaDB) until all gates pass. The MariaDB databases remain the active application stores.
