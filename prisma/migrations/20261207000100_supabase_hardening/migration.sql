-- Supabase hardening.
--
-- Every table in `public` is reachable through Supabase's auto-generated Data
-- API (PostgREST) with the public anon key unless it is locked down. This app
-- never uses that API: it talks to Postgres directly. So:
--   1. Row-level security is ON for every table, with NO policy for anon or
--      authenticated, which means they can read and write nothing.
--   2. All privileges are revoked from anon and authenticated, now and for
--      tables created in the future.
--   3. A least-privilege role `leave_app` (no DDL, append-only audit log) is the
--      role the running app should connect as. Run `npm run db:provision-app-role`
--      once to give it a password and login.

-- 1. Lock the Data API out --------------------------------------------------

DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', r.tablename);
  END LOOP;
END $$;

DO $$
DECLARE api_role text;
BEGIN
  FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
      EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %I', api_role);
      EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM %I', api_role);
      EXECUTE format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM %I', api_role);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM %I', api_role);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM %I', api_role);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM %I', api_role);
    END IF;
  END LOOP;
END $$;

-- 2. The application role ---------------------------------------------------

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'leave_app') THEN
    CREATE ROLE leave_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE;
  END IF;
END $$;

-- The migration owner must be able to grant to the role in hosted environments.
GRANT leave_app TO CURRENT_USER;

GRANT USAGE ON SCHEMA public TO leave_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO leave_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO leave_app;
-- Audit log is append-only for the app; migration history is not its business.
REVOKE UPDATE, DELETE, TRUNCATE ON public.audit_log FROM leave_app;
REVOKE ALL ON public."_prisma_migrations" FROM leave_app;

-- 3. RLS policies for the app role (RLS is on, so it needs explicit access) --

DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT tablename FROM pg_tables
     WHERE schemaname = 'public' AND tablename NOT IN ('audit_log', '_prisma_migrations')
  LOOP
    EXECUTE format(
      'CREATE POLICY app_full_access ON public.%I FOR ALL TO leave_app USING (true) WITH CHECK (true)',
      r.tablename);
  END LOOP;
END $$;

CREATE POLICY app_read ON public.audit_log FOR SELECT TO leave_app USING (true);
CREATE POLICY app_append ON public.audit_log FOR INSERT TO leave_app WITH CHECK (true);
