-- Apply as the trusted Supabase database owner after reviewing the live catalog.
-- This is limited to the isolated PostgreSQL authentication router; it does not mount it.
BEGIN;
DO $guard$
DECLARE r record;
BEGIN
    SELECT * INTO r FROM pg_roles WHERE rolname = 'organai_runtime';
    IF NOT FOUND THEN
        RAISE EXCEPTION 'organai_runtime must exist before applying the auth access SQL';
    END IF;
    IF NOT r.rolcanlogin OR r.rolsuper OR r.rolcreatedb OR r.rolcreaterole
       OR r.rolinherit OR r.rolreplication OR r.rolbypassrls THEN
        RAISE EXCEPTION 'organai_runtime must be LOGIN, NOINHERIT, NOSUPERUSER, NOCREATEDB, NOCREATEROLE, NOREPLICATION, NOBYPASSRLS';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_auth_members m JOIN pg_roles x ON x.oid = m.roleid
               WHERE m.member = r.oid OR m.roleid = r.oid) THEN
        RAISE EXCEPTION 'organai_runtime must have no role memberships';
    END IF;
    IF has_schema_privilege('organai_runtime', 'public', 'CREATE') THEN
        RAISE EXCEPTION 'organai_runtime must not have CREATE on schema public';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
               WHERE n.nspname = 'public' AND c.relname IN
                 ('users','organizations','organization_memberships','notifications','password_resets','audit_log')
                 AND c.relowner = r.oid) THEN
        RAISE EXCEPTION 'organai_runtime must not own authentication tables';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
               WHERE n.nspname = 'public' AND c.relname = 'users' AND c.relforcerowsecurity) THEN
        RAISE EXCEPTION 'auth_blood_type_confirmer_name requires users FORCE RLS to remain disabled for the trusted owner';
    END IF;
    IF EXISTS (SELECT 1 FROM (VALUES ('users'),('organizations'),('organization_memberships'),('notifications'),('password_resets'),('audit_log')) v(name)
               LEFT JOIN pg_namespace n ON n.nspname = 'public'
               LEFT JOIN pg_class c ON c.relname = v.name AND c.relnamespace = n.oid
               WHERE c.oid IS NULL OR NOT c.relrowsecurity) THEN
        RAISE EXCEPTION 'All auth-scope tables must exist in public with RLS enabled';
    END IF;
    IF to_regnamespace('organai_private') IS NOT NULL THEN
        RAISE EXCEPTION 'organai_private already exists; inspect it before applying this migration';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres' AND (rolsuper OR rolbypassrls)) THEN
        RAISE EXCEPTION 'postgres must retain its existing trusted RLS-bypass capability for the helper owner';
    END IF;
END
$guard$;

CREATE SCHEMA organai_private AUTHORIZATION postgres;
REVOKE ALL ON SCHEMA organai_private FROM PUBLIC, anon, authenticated, service_role, organai_runtime;
GRANT USAGE ON SCHEMA organai_private TO organai_runtime;
CREATE TABLE organai_private.registration_receipts (
    transaction_id bigint NOT NULL,
    user_id bigint PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE
);
ALTER TABLE organai_private.registration_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE organai_private.registration_receipts FROM PUBLIC, anon, authenticated, service_role, organai_runtime;

DO $grant_connect$
BEGIN
    EXECUTE format('GRANT CONNECT ON DATABASE %I TO organai_runtime', current_database());
END
$grant_connect$;
GRANT USAGE ON SCHEMA public TO organai_runtime;
REVOKE CREATE ON SCHEMA public FROM organai_runtime;

-- Remove only privileges on the tables used by this auth path; no default ACLs are changed.
REVOKE ALL PRIVILEGES ON TABLE public.users, public.organizations, public.organization_memberships,
    public.notifications, public.password_resets, public.audit_log FROM PUBLIC, anon, authenticated, organai_runtime;
REVOKE ALL PRIVILEGES ON SEQUENCE public.users_id_seq, public.organizations_id_seq,
    public.organization_memberships_id_seq, public.notifications_id_seq,
    public.password_resets_id_seq, public.audit_log_id_seq FROM PUBLIC, anon, authenticated, organai_runtime;
DO $column_revoke$
DECLARE t text; c record;
BEGIN
    FOREACH t IN ARRAY ARRAY['users','organizations','organization_memberships','notifications','password_resets','audit_log'] LOOP
        FOR c IN SELECT attname FROM pg_attribute
                 WHERE attrelid = format('public.%I', t)::regclass AND attnum > 0 AND NOT attisdropped LOOP
            EXECUTE format('REVOKE SELECT (%1$I), INSERT (%1$I), UPDATE (%1$I), REFERENCES (%1$I) ON TABLE public.%2$I FROM PUBLIC, anon, authenticated, organai_runtime', c.attname, t);
        END LOOP;
    END LOOP;
END
$column_revoke$;

GRANT SELECT (id, role, status, name, email, password_hash, phone, session_version, blood_type,
    blood_type_confirmed_at, date_of_birth, region, address, verified, profile, password_changed_at,
    language, email_notifications, created_at) ON public.users TO organai_runtime;
GRANT INSERT (role, status, name, email, password_hash, phone, blood_type, date_of_birth, region,
    address, profile, language) ON public.users TO organai_runtime;
GRANT UPDATE (name, phone, region, address, blood_type, language, email_notifications,
    date_of_birth, password_hash, password_changed_at, session_version) ON public.users TO organai_runtime;
GRANT SELECT (id, created_by) ON public.organizations TO organai_runtime;
GRANT INSERT (organization_type, name, registration_identifier, region, address, created_by)
    ON public.organizations TO organai_runtime;
GRANT INSERT (organization_id, user_id, staff_role) ON public.organization_memberships TO organai_runtime;
GRANT INSERT (recipient_id, sender_id, category, title, message, params, method, email_status)
    ON public.notifications TO organai_runtime;
GRANT SELECT (id, user_id, token_hash, expires_at, used_at, created_at),
    INSERT (user_id, token_hash, expires_at), UPDATE (used_at)
    ON public.password_resets TO organai_runtime;
GRANT INSERT (actor_id, actor_name, actor_role, action, subject_id, subject_name, details, ip_address)
    ON public.audit_log TO organai_runtime;
GRANT USAGE ON SEQUENCE public.users_id_seq, public.organizations_id_seq,
    public.organization_memberships_id_seq, public.notifications_id_seq,
    public.password_resets_id_seq, public.audit_log_id_seq TO organai_runtime;
-- Explicitly bound what the trusted function owner needs if it is not already the table owner.
GRANT SELECT (id, role, status, name, email, blood_type_confirmed_by) ON public.users TO postgres;
GRANT INSERT (recipient_id, category, title, message, params, method) ON public.notifications TO postgres;
GRANT USAGE ON SEQUENCE public.notifications_id_seq TO postgres;

-- Pair each permissive policy with a restrictive cap so unrelated permissive policies
-- cannot OR-expand the runtime role's access.
CREATE POLICY organai_auth_v1_users_read ON public.users AS PERMISSIVE FOR SELECT TO organai_runtime
    USING (id::text = NULLIF(current_setting('app.user_id', true), '') OR
           email = NULLIF(current_setting('app.auth_lookup_email', true), ''));
CREATE POLICY organai_auth_v1_users_read_cap ON public.users AS RESTRICTIVE FOR SELECT TO organai_runtime
    USING (id::text = NULLIF(current_setting('app.user_id', true), '') OR
           email = NULLIF(current_setting('app.auth_lookup_email', true), ''));
CREATE POLICY organai_auth_v1_users_register ON public.users AS PERMISSIVE FOR INSERT TO organai_runtime
    WITH CHECK (
      email = NULLIF(current_setting('app.auth_lookup_email', true), '') AND verified = false
      AND session_version = 0 AND password_changed_at IS NULL AND blood_type_confirmed_at IS NULL
      AND blood_type_confirmed_by IS NULL AND
      ((role IN ('donor','recipient') AND status = 'approved') OR
       (role IN ('bloodbank','hospital','organ_bank') AND status = 'pending'))
      AND (role <> 'donor' OR (date_of_birth IS NOT NULL AND blood_type IS NOT NULL))
    );
CREATE POLICY organai_auth_v1_users_register_cap ON public.users AS RESTRICTIVE FOR INSERT TO organai_runtime
    WITH CHECK (
      email = NULLIF(current_setting('app.auth_lookup_email', true), '') AND verified = false
      AND session_version = 0 AND password_changed_at IS NULL AND blood_type_confirmed_at IS NULL
      AND blood_type_confirmed_by IS NULL AND
      ((role IN ('donor','recipient') AND status = 'approved') OR
       (role IN ('bloodbank','hospital','organ_bank') AND status = 'pending'))
      AND (role <> 'donor' OR (date_of_birth IS NOT NULL AND blood_type IS NOT NULL))
    );
CREATE POLICY organai_auth_v1_users_update ON public.users AS PERMISSIVE FOR UPDATE TO organai_runtime
    USING (id::text = NULLIF(current_setting('app.user_id', true), ''))
    WITH CHECK (id::text = NULLIF(current_setting('app.user_id', true), ''));
CREATE POLICY organai_auth_v1_users_update_cap ON public.users AS RESTRICTIVE FOR UPDATE TO organai_runtime
    USING (id::text = NULLIF(current_setting('app.user_id', true), ''))
    WITH CHECK (id::text = NULLIF(current_setting('app.user_id', true), ''));

CREATE FUNCTION organai_private.record_auth_registration() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, organai_private AS $function$
BEGIN
    IF NEW.email = NULLIF(current_setting('app.auth_lookup_email', true), '') AND
       ((NEW.role IN ('donor','recipient') AND NEW.status = 'approved') OR
        (NEW.role IN ('bloodbank','hospital','organ_bank') AND NEW.status = 'pending')) THEN
        INSERT INTO organai_private.registration_receipts(transaction_id, user_id)
        VALUES (txid_current(), NEW.id);
    END IF;
    RETURN NEW;
END
$function$;
ALTER FUNCTION organai_private.record_auth_registration() OWNER TO postgres;
REVOKE ALL ON FUNCTION organai_private.record_auth_registration() FROM PUBLIC, anon, authenticated, service_role, organai_runtime;
CREATE TRIGGER organai_auth_registration_receipt AFTER INSERT ON public.users
FOR EACH ROW EXECUTE FUNCTION organai_private.record_auth_registration();
GRANT EXECUTE ON FUNCTION organai_private.record_auth_registration() TO organai_runtime;

CREATE FUNCTION public.auth_registration_user_context(p_user_id bigint, p_organization_type text DEFAULT NULL)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, organai_private AS $function$
    SELECT EXISTS (
      SELECT 1 FROM organai_private.registration_receipts receipt
      JOIN public.users u ON u.id = receipt.user_id
      WHERE receipt.transaction_id = txid_current()
        AND receipt.user_id = p_user_id
        AND p_user_id::text = NULLIF(current_setting('app.user_id', true), '')
        AND u.email = NULLIF(current_setting('app.auth_lookup_email', true), '')
        AND (p_organization_type IS NULL OR
          (p_organization_type = u.role AND u.role IN ('hospital','organ_bank') AND u.status = 'pending'))
    )
$function$;
ALTER FUNCTION public.auth_registration_user_context(bigint, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.auth_registration_user_context(bigint, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.auth_registration_user_context(bigint, text) TO organai_runtime;

CREATE FUNCTION public.auth_prevent_confirmed_blood_type_change() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $function$
BEGIN
    IF OLD.blood_type_confirmed_at IS NOT NULL AND NEW.blood_type IS DISTINCT FROM OLD.blood_type THEN
        RAISE EXCEPTION 'A confirmed blood type cannot be changed';
    END IF;
    RETURN NEW;
END
$function$;
ALTER FUNCTION public.auth_prevent_confirmed_blood_type_change() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.auth_prevent_confirmed_blood_type_change() FROM PUBLIC, anon, authenticated, service_role;
DO $trigger_guard$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'organai_auth_prevent_confirmed_blood_type_change'
               AND NOT tgisinternal) THEN
        RAISE EXCEPTION 'The auth blood-type guard trigger already exists; inspect it before applying this migration';
    END IF;
END
$trigger_guard$;
CREATE TRIGGER organai_auth_prevent_confirmed_blood_type_change BEFORE UPDATE OF blood_type ON public.users
FOR EACH ROW EXECUTE FUNCTION public.auth_prevent_confirmed_blood_type_change();

CREATE POLICY organai_auth_v1_org_read ON public.organizations AS PERMISSIVE FOR SELECT TO organai_runtime
    USING (created_by::text = NULLIF(current_setting('app.user_id', true), ''));
CREATE POLICY organai_auth_v1_org_read_cap ON public.organizations AS RESTRICTIVE FOR SELECT TO organai_runtime
    USING (created_by::text = NULLIF(current_setting('app.user_id', true), ''));
CREATE POLICY organai_auth_v1_org_insert ON public.organizations AS PERMISSIVE FOR INSERT TO organai_runtime
    WITH CHECK (created_by::text = NULLIF(current_setting('app.user_id', true), '') AND status = 'pending'
      AND approved_by IS NULL AND approved_at IS NULL
      AND public.auth_registration_user_context(created_by, organization_type));
CREATE POLICY organai_auth_v1_org_insert_cap ON public.organizations AS RESTRICTIVE FOR INSERT TO organai_runtime
    WITH CHECK (created_by::text = NULLIF(current_setting('app.user_id', true), '') AND status = 'pending'
      AND approved_by IS NULL AND approved_at IS NULL
      AND public.auth_registration_user_context(created_by, organization_type));
CREATE POLICY organai_auth_v1_membership_insert ON public.organization_memberships AS PERMISSIVE FOR INSERT TO organai_runtime
    WITH CHECK (user_id::text = NULLIF(current_setting('app.user_id', true), '') AND staff_role = 'administrator'
      AND status = 'pending' AND EXISTS (SELECT 1 FROM public.organizations o
        WHERE o.id = organization_id AND o.created_by = user_id AND o.status = 'pending'
          AND public.auth_registration_user_context(user_id, o.organization_type)));
CREATE POLICY organai_auth_v1_membership_insert_cap ON public.organization_memberships AS RESTRICTIVE FOR INSERT TO organai_runtime
    WITH CHECK (user_id::text = NULLIF(current_setting('app.user_id', true), '') AND staff_role = 'administrator'
      AND status = 'pending' AND EXISTS (SELECT 1 FROM public.organizations o
        WHERE o.id = organization_id AND o.created_by = user_id AND o.status = 'pending'
          AND public.auth_registration_user_context(user_id, o.organization_type)));

CREATE POLICY organai_auth_v1_notification_insert ON public.notifications AS PERMISSIVE FOR INSERT TO organai_runtime
    WITH CHECK (recipient_id::text = NULLIF(current_setting('app.user_id', true), '')
      AND (sender_id IS NULL OR sender_id::text = NULLIF(current_setting('app.user_id', true), ''))
      AND email_status IS DISTINCT FROM 'sent');
CREATE POLICY organai_auth_v1_notification_insert_cap ON public.notifications AS RESTRICTIVE FOR INSERT TO organai_runtime
    WITH CHECK (recipient_id::text = NULLIF(current_setting('app.user_id', true), '')
      AND (sender_id IS NULL OR sender_id::text = NULLIF(current_setting('app.user_id', true), ''))
      AND email_status IS DISTINCT FROM 'sent');
CREATE UNIQUE INDEX IF NOT EXISTS uq_notifications_registration_recipient
    ON public.notifications (recipient_id, (params->>'registration_user_id'))
    WHERE category = 'registration' AND params ? 'registration_user_id';
CREATE POLICY organai_auth_v1_reset_read ON public.password_resets AS PERMISSIVE FOR SELECT TO organai_runtime
    USING (token_hash = NULLIF(current_setting('app.reset_token_hash', true), '') OR
      user_id::text = NULLIF(current_setting('app.user_id', true), '') OR EXISTS
      (SELECT 1 FROM public.users u WHERE u.id = user_id
        AND u.email = NULLIF(current_setting('app.auth_lookup_email', true), '')));
CREATE POLICY organai_auth_v1_reset_read_cap ON public.password_resets AS RESTRICTIVE FOR SELECT TO organai_runtime
    USING (token_hash = NULLIF(current_setting('app.reset_token_hash', true), '') OR
      user_id::text = NULLIF(current_setting('app.user_id', true), '') OR EXISTS
      (SELECT 1 FROM public.users u WHERE u.id = user_id
        AND u.email = NULLIF(current_setting('app.auth_lookup_email', true), '')));
CREATE POLICY organai_auth_v1_reset_insert ON public.password_resets AS PERMISSIVE FOR INSERT TO organai_runtime
    WITH CHECK (EXISTS (SELECT 1 FROM public.users u WHERE u.id = user_id
      AND u.email = NULLIF(current_setting('app.auth_lookup_email', true), '')));
CREATE POLICY organai_auth_v1_reset_insert_cap ON public.password_resets AS RESTRICTIVE FOR INSERT TO organai_runtime
    WITH CHECK (EXISTS (SELECT 1 FROM public.users u WHERE u.id = user_id
      AND u.email = NULLIF(current_setting('app.auth_lookup_email', true), '')));
CREATE POLICY organai_auth_v1_reset_update ON public.password_resets AS PERMISSIVE FOR UPDATE TO organai_runtime
    USING (user_id::text = NULLIF(current_setting('app.user_id', true), '') AND used_at IS NULL)
    WITH CHECK (user_id::text = NULLIF(current_setting('app.user_id', true), '') AND used_at IS NOT NULL);
CREATE POLICY organai_auth_v1_reset_update_cap ON public.password_resets AS RESTRICTIVE FOR UPDATE TO organai_runtime
    USING (user_id::text = NULLIF(current_setting('app.user_id', true), '') AND used_at IS NULL)
    WITH CHECK (user_id::text = NULLIF(current_setting('app.user_id', true), '') AND used_at IS NOT NULL);

CREATE POLICY organai_auth_v1_audit_insert ON public.audit_log AS PERMISSIVE FOR INSERT TO organai_runtime
    WITH CHECK (
      entity_type IS NULL AND entity_id IS NULL AND
      ((action = 'auth.register' AND actor_id::text = NULLIF(current_setting('app.user_id', true), '')
        AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = actor_id AND u.email = NULLIF(current_setting('app.auth_lookup_email', true), '')
          AND u.name = actor_name AND u.role = actor_role AND actor_role IN ('donor','recipient','bloodbank','hospital','organ_bank'))
        AND details = jsonb_build_object('role', actor_role) AND subject_id IS NULL AND subject_name IS NULL)
       OR (action IN ('auth.login','auth.logout','auth.password_changed','auth.password_reset')
        AND actor_id::text = NULLIF(current_setting('app.user_id', true), '') AND details IS NULL
        AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = actor_id AND u.name = actor_name AND u.role = actor_role)
        AND subject_id IS NULL AND subject_name IS NULL)
       OR (action = 'auth.login_failed' AND actor_id IS NULL AND actor_name IS NULL AND actor_role IS NULL
        AND details = jsonb_build_object('email', NULLIF(current_setting('app.auth_lookup_email', true), ''))
        AND ((subject_id IS NULL AND NOT EXISTS (SELECT 1 FROM public.users u WHERE u.email = NULLIF(current_setting('app.auth_lookup_email', true), '')))
          OR EXISTS (SELECT 1 FROM public.users u WHERE u.id = subject_id
            AND u.email = NULLIF(current_setting('app.auth_lookup_email', true), '') AND u.name = subject_name)))
       OR (action = 'auth.login_blocked' AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = actor_id
        AND u.email = NULLIF(current_setting('app.auth_lookup_email', true), '') AND u.name = actor_name
        AND u.role = actor_role AND u.status IN ('pending','rejected','suspended')
        AND details = jsonb_build_object('status', u.status)) AND subject_id IS NULL AND subject_name IS NULL)
       OR (action = 'auth.password_reset_requested' AND actor_id IS NULL AND actor_name IS NULL AND actor_role IS NULL
        AND details = jsonb_build_object('email', NULLIF(current_setting('app.auth_lookup_email', true), ''))
        AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = subject_id
          AND u.email = NULLIF(current_setting('app.auth_lookup_email', true), '') AND u.name = subject_name))
      ));
CREATE POLICY organai_auth_v1_audit_insert_cap ON public.audit_log AS RESTRICTIVE FOR INSERT TO organai_runtime
    WITH CHECK (
      entity_type IS NULL AND entity_id IS NULL AND
      ((action = 'auth.register' AND actor_id::text = NULLIF(current_setting('app.user_id', true), '')
        AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = actor_id AND u.email = NULLIF(current_setting('app.auth_lookup_email', true), '')
          AND u.name = actor_name AND u.role = actor_role AND actor_role IN ('donor','recipient','bloodbank','hospital','organ_bank'))
        AND details = jsonb_build_object('role', actor_role) AND subject_id IS NULL AND subject_name IS NULL)
       OR (action IN ('auth.login','auth.logout','auth.password_changed','auth.password_reset')
        AND actor_id::text = NULLIF(current_setting('app.user_id', true), '') AND details IS NULL
        AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = actor_id AND u.name = actor_name AND u.role = actor_role)
        AND subject_id IS NULL AND subject_name IS NULL)
       OR (action = 'auth.login_failed' AND actor_id IS NULL AND actor_name IS NULL AND actor_role IS NULL
        AND details = jsonb_build_object('email', NULLIF(current_setting('app.auth_lookup_email', true), ''))
        AND ((subject_id IS NULL AND NOT EXISTS (SELECT 1 FROM public.users u WHERE u.email = NULLIF(current_setting('app.auth_lookup_email', true), '')))
          OR EXISTS (SELECT 1 FROM public.users u WHERE u.id = subject_id
            AND u.email = NULLIF(current_setting('app.auth_lookup_email', true), '') AND u.name = subject_name)))
       OR (action = 'auth.login_blocked' AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = actor_id
        AND u.email = NULLIF(current_setting('app.auth_lookup_email', true), '') AND u.name = actor_name
        AND u.role = actor_role AND u.status IN ('pending','rejected','suspended')
        AND details = jsonb_build_object('status', u.status)) AND subject_id IS NULL AND subject_name IS NULL)
       OR (action = 'auth.password_reset_requested' AND actor_id IS NULL AND actor_name IS NULL AND actor_role IS NULL
        AND details = jsonb_build_object('email', NULLIF(current_setting('app.auth_lookup_email', true), ''))
        AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = subject_id
          AND u.email = NULLIF(current_setting('app.auth_lookup_email', true), '') AND u.name = subject_name))
      ));

-- The registration function alone may enumerate approved admin IDs; emails and user rows never leave it.
CREATE OR REPLACE FUNCTION public.queue_registration_admin_notifications()
RETURNS TABLE(recipient_id bigint, notification_id bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $function$
DECLARE registered_id bigint; registered_role text; registered_status text; registered_name text;
        admin_row record; new_id bigint; title_text text; message_text text;
BEGIN
    SELECT u.id, u.role, u.status, u.name INTO registered_id, registered_role, registered_status, registered_name
    FROM public.users u
    WHERE u.id::text = NULLIF(current_setting('app.user_id', true), '')
      AND u.email = NULLIF(current_setting('app.auth_lookup_email', true), '')
      AND ((u.role IN ('donor','recipient') AND u.status = 'approved') OR
           (u.role IN ('bloodbank','hospital','organ_bank') AND u.status = 'pending'));
    IF NOT FOUND THEN RAISE EXCEPTION 'Registration notification context is invalid'; END IF;
    title_text := CASE WHEN registered_status = 'pending' THEN 'Organization awaiting approval' ELSE 'New user registered' END;
    message_text := registered_name || CASE WHEN registered_status = 'pending'
      THEN ' registered and is waiting for your approval.' ELSE ' registered as a ' || registered_role || '.' END;
    FOR admin_row IN SELECT u.id FROM public.users u WHERE u.role = 'admin' AND u.status = 'approved' LOOP
        INSERT INTO public.notifications (recipient_id, category, title, message, params, method)
        VALUES (admin_row.id, 'registration', title_text, message_text,
          jsonb_build_object('registration_user_id', registered_id::text), 'in_app')
        ON CONFLICT DO NOTHING RETURNING id INTO new_id;
        IF new_id IS NOT NULL THEN
            recipient_id := admin_row.id; notification_id := new_id; RETURN NEXT;
        END IF;
        new_id := NULL;
    END LOOP;
    DELETE FROM organai_private.registration_receipts
    WHERE transaction_id = txid_current() AND user_id = registered_id;
END
$function$;
ALTER FUNCTION public.queue_registration_admin_notifications() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.queue_registration_admin_notifications() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.queue_registration_admin_notifications() TO organai_runtime;

CREATE OR REPLACE FUNCTION public.auth_blood_type_confirmer_name()
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $function$
    SELECT confirmer.name FROM public.users subject
    JOIN public.users confirmer ON confirmer.id = subject.blood_type_confirmed_by
    WHERE subject.id::text = NULLIF(current_setting('app.user_id', true), '')
$function$;
ALTER FUNCTION public.auth_blood_type_confirmer_name() OWNER TO postgres;
DO $confirmer_acl$
DECLARE g record;
BEGIN
    FOR g IN
      SELECT DISTINCT a.grantee, r.rolname
      FROM pg_proc p
      CROSS JOIN LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
      LEFT JOIN pg_roles r ON r.oid = a.grantee
      WHERE p.oid = 'public.auth_blood_type_confirmer_name()'::regprocedure
        AND a.grantee <> p.proowner
    LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION public.auth_blood_type_confirmer_name() FROM %s',
            CASE WHEN g.grantee = 0 THEN 'PUBLIC' ELSE format('%I', g.rolname) END);
    END LOOP;
END
$confirmer_acl$;
GRANT EXECUTE ON FUNCTION public.auth_blood_type_confirmer_name() TO organai_runtime;
COMMIT;
