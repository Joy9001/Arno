-- The daily dump connects as `app`, so the `backup` role keeps no login and no grants here. The
-- baseline still creates it, and `arno restore` recreates it so older dumps' grants apply; the role
-- is cluster-wide, so it is disabled rather than dropped.
ALTER ROLE backup NOLOGIN PASSWORD NULL;
ALTER DEFAULT PRIVILEGES FOR ROLE app IN SCHEMA public REVOKE SELECT ON TABLES FROM backup;
ALTER DEFAULT PRIVILEGES FOR ROLE app IN SCHEMA public REVOKE SELECT ON SEQUENCES FROM backup;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM backup;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM backup;
REVOKE USAGE ON SCHEMA public FROM backup;

DO $$
BEGIN
    EXECUTE format('REVOKE CONNECT ON DATABASE %I FROM backup', current_database());
END
$$;

-- Nothing has set this since outside-text tainting was removed.
ALTER TABLE conversations DROP COLUMN outside_text_at;

COMMENT ON COLUMN imports.categorize IS 'Where categorization stands: done or partial, with its counts and finish time.';
COMMENT ON COLUMN imports.categorize_groups IS 'Write groups that rules and categorize_import answers made from this import, oldest first.';
