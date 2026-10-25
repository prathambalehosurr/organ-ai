import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const sqlFile = new URL('../../database/supabase_auth_runtime_access.sql', import.meta.url);

test('auth access SQL is separate from safe-target migrations and caps access with restrictive policies', async () => {
    const sql = await readFile(fileURLToPath(sqlFile), 'utf8');
    assert.match(sql, /organai_runtime/);
    assert.match(sql, /rolbypassrls/);
    assert.match(sql, /AS RESTRICTIVE FOR SELECT TO organai_runtime/);
    assert.match(sql, /AS RESTRICTIVE FOR INSERT TO organai_runtime/);
    assert.match(sql, /AS RESTRICTIVE FOR UPDATE TO organai_runtime/);
    assert.doesNotMatch(sql, /USING\s*\(\s*true\s*\)|WITH CHECK\s*\(\s*true\s*\)/i);
    assert.doesNotMatch(sql, /DISABLE ROW LEVEL SECURITY|GRANT\s+ALL\s+PRIVILEGES/i);
    assert.match(sql, /REVOKE ALL PRIVILEGES ON TABLE public\.users[\s\S]+FROM PUBLIC, anon, authenticated, organai_runtime/);
});

test('admin fanout and confirmer lookup are narrow owner functions, not runtime table-wide reads', async () => {
    const sql = await readFile(fileURLToPath(sqlFile), 'utf8');
    assert.match(sql, /FUNCTION public\.queue_registration_admin_notifications\(\)[\s\S]+RETURNS TABLE\(recipient_id bigint, notification_id bigint\)[\s\S]+SECURITY DEFINER SET search_path = pg_catalog, public/);
    assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.queue_registration_admin_notifications\(\) TO organai_runtime/);
    assert.match(sql, /FUNCTION public\.auth_blood_type_confirmer_name\(\)[\s\S]+SECURITY DEFINER SET search_path = pg_catalog, public/);
    assert.doesNotMatch(sql, /GRANT SELECT \([^\n]*blood_type_confirmed_by[^\n]*\) ON public\.users TO organai_runtime/);
    assert.match(sql, /GRANT SELECT \(id, role, status, name, email, password_hash/);
    assert.match(sql, /GRANT UPDATE \(name, phone, region, address, blood_type, language, email_notifications,[\s\S]+password_hash, password_changed_at, session_version/);
    assert.match(sql, /WHERE u\.role = 'admin' AND u\.status = 'approved'/);
    assert.match(sql, /RETURNS TABLE\(recipient_id bigint, notification_id bigint\)/);
    assert.match(sql, /REVOKE ALL ON FUNCTION public\.queue_registration_admin_notifications\(\) FROM PUBLIC, anon, authenticated, service_role/);
});

test('organization and membership RLS requires a same-transaction registration receipt', async () => {
    const sql = await readFile(fileURLToPath(sqlFile), 'utf8');
    assert.match(sql, /AFTER INSERT ON public\.users[\s\S]*?record_auth_registration\(\)/);
    assert.match(sql, /registration_receipts\(transaction_id, user_id\)[\s\S]*?VALUES \(txid_current\(\), NEW\.id\)/);
    assert.match(sql, /receipt\.transaction_id = txid_current\(\)[\s\S]*?p_user_id::text = NULLIF\(current_setting\('app\.user_id', true\), ''\)/);
    assert.match(sql, /WITH CHECK \(created_by::text[\s\S]*?auth_registration_user_context\(created_by, organization_type\)\)/);
    assert.match(sql, /auth_registration_user_context\(user_id, o\.organization_type\)/);
    assert.match(sql, /DELETE FROM organai_private\.registration_receipts[\s\S]*?transaction_id = txid_current\(\)/);
    assert.match(sql, /REVOKE ALL ON TABLE organai_private\.registration_receipts FROM PUBLIC, anon, authenticated, service_role, organai_runtime/);
    assert.match(sql, /ALTER TABLE organai_private\.registration_receipts ENABLE ROW LEVEL SECURITY/);
});
