function equalStrings(actual, expected) {
    return actual.length === expected.length && [...actual].sort().every((value, index) => value === [...expected].sort()[index]);
}

export async function verifyPostgresSchema(client, target, manifest, migrations) {
    const identity = await client.query('SELECT current_database() AS database_name');
    if (identity.rows?.[0]?.database_name !== target) throw new Error('Connected PostgreSQL database does not match --target.');

    const expectedTables = [...Object.keys(manifest.tables), manifest.migrationLedger.table].sort();
    const tableRows = await client.query("SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'");
    if (!equalStrings(tableRows.rows.map((row) => row.table_name), expectedTables))
        throw new Error('PostgreSQL table set does not match the required-object manifest.');

    const expectedColumns = { ...manifest.tables, [manifest.migrationLedger.table]: manifest.migrationLedger };
    const columns = await client.query(`SELECT c.table_name, c.column_name,
        format_type(a.atttypid, a.atttypmod) AS data_type, NOT a.attnotnull AS nullable
        FROM pg_attribute a JOIN pg_class t ON t.oid = a.attrelid
        JOIN pg_namespace n ON n.oid = t.relnamespace
        JOIN information_schema.columns c ON c.table_schema = n.nspname AND c.table_name = t.relname AND c.ordinal_position = a.attnum
        WHERE n.nspname = 'public' AND t.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped`);
    for (const [table, definition] of Object.entries(expectedColumns)) {
        const actual = columns.rows.filter((row) => row.table_name === table);
        const expected = Object.entries(definition.columns).map(([name, column]) => ({ name, ...column }));
        if (actual.length !== expected.length) throw new Error(`PostgreSQL columns do not match the manifest for ${table}.`);
        for (const column of expected) {
            const found = actual.find((row) => row.column_name === column.name);
            if (!found || found.data_type !== column.type || found.nullable !== column.nullable)
                throw new Error(`PostgreSQL column definition does not match the manifest: ${table}.${column.name}.`);
        }
    }

    const constraintRows = await client.query(`SELECT t.relname AS table_name, c.conname AS constraint_name, c.contype AS constraint_type
        FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid
        JOIN pg_namespace n ON n.oid = t.relnamespace WHERE n.nspname = 'public'`);
    for (const [table, definition] of Object.entries(expectedColumns)) {
        const actual = constraintRows.rows.filter((row) => row.table_name === table);
        if (actual.length !== definition.constraints.length || definition.constraints.some((expected) => {
            const found = actual.find((row) => row.constraint_name === expected.name);
            const type = expected.definition.startsWith('PRIMARY KEY') ? 'p'
                : expected.definition.startsWith('UNIQUE') ? 'u'
                    : expected.definition.startsWith('FOREIGN KEY') ? 'f' : 'c';
            return !found || found.constraint_type !== type;
        })) throw new Error(`PostgreSQL constraints do not match the manifest for ${table}.`);
    }

    const indexRows = await client.query(`SELECT t.relname AS table_name, ix.relname AS index_name,
        i.indisunique AS is_unique, array_agg(a.attname ORDER BY k.ordinality)
            FILTER (WHERE k.ordinality <= i.indnkeyatts) AS columns
        FROM pg_index i JOIN pg_class ix ON ix.oid = i.indexrelid
        JOIN pg_class t ON t.oid = i.indrelid JOIN pg_namespace n ON n.oid = t.relnamespace
        CROSS JOIN LATERAL unnest(i.indkey::smallint[]) WITH ORDINALITY AS k(attnum, ordinality)
        JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = k.attnum
        WHERE n.nspname = 'public' GROUP BY t.relname, ix.relname, i.indisunique`);
    for (const [table, definition] of Object.entries(expectedColumns)) {
        const actual = indexRows.rows.filter((row) => row.table_name === table);
        if (actual.length !== definition.indexes.length || definition.indexes.some((expected) => {
            const found = actual.find((row) => row.index_name === expected.name);
            return !found || found.is_unique !== expected.unique || !equalStrings(found.columns || [], expected.columns);
        })) throw new Error(`PostgreSQL indexes do not match the manifest for ${table}.`);
    }

    const triggerRows = await client.query(`SELECT event_object_table AS table_name, trigger_name
        FROM information_schema.triggers WHERE trigger_schema = 'public'`);
    if (!equalStrings(triggerRows.rows.map((row) => row.trigger_name), manifest.triggers))
        throw new Error('PostgreSQL triggers do not match the required-object manifest.');

    const history = await client.query('SELECT version, name, checksum FROM schema_migrations ORDER BY version');
    if (history.rows.length !== migrations.length || migrations.some((migration, index) => {
        const row = history.rows[index];
        return !row || Number(row.version) !== migration.version || row.name !== migration.name || row.checksum !== migration.checksum;
    })) throw new Error('PostgreSQL migration history does not match the checked-in migration files.');

    return { tables: expectedTables.length, migrations: migrations.length };
}
