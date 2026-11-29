-- =============================================================================
-- Migration: harden_whatsapp_privileges
-- Date: 2026-09-01
-- Purpose: Database half of the WhatsApp webhook fix (Critical 2).
--
-- 20260125_whatsapp_messages.sql created five tables and gave each one:
--
--   CREATE POLICY "Service role full access on X" ON X FOR ALL USING (true);
--
-- The name says service role; the policy says everyone. `FOR ALL USING (true)`
-- with no `TO` clause applies to PUBLIC, so any authenticated app user could read
-- every WhatsApp message and conversation in the system — other merchants' phone
-- numbers, order contents and message bodies — and could insert or update rows in
-- the order-response table that the webhook acts on. service_role never needed a
-- policy at all: it bypasses RLS.
--
-- This migration scopes those policies to service_role and removes the direct
-- table privileges from anon and authenticated.
--
-- Workflow impact: none. The app reaches WhatsApp data only through
-- update_whatsapp_opt_in / get_whatsapp_stats (SECURITY DEFINER, unaffected) and
-- through the edge functions (service_role, unaffected). The one client-side
-- writer, services/whatsapp/whatsappBusinessAPI.ts, logs messages on a
-- best-effort path that ignores its own errors, so a denied insert changes
-- nothing a user can observe. Client-side message logging is not something a
-- client should be trusted with in any case.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Replace the allow-everyone policies with service_role-scoped ones.
-- -----------------------------------------------------------------------------

DO $$
DECLARE
  v_table TEXT;
  v_policy TEXT;
  v_tables TEXT[] := ARRAY[
    'whatsapp_template_config',
    'whatsapp_messages',
    'whatsapp_conversations',
    'whatsapp_order_responses',
    'whatsapp_template_sends'
  ];
BEGIN
  FOREACH v_table IN ARRAY v_tables LOOP
    IF NOT EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = v_table
    ) THEN
      RAISE NOTICE 'Skipping %: table does not exist', v_table;
      CONTINUE;
    END IF;

    -- Drop every existing policy on the table. They are all variations of the
    -- same allow-all shape, and leaving any one of them in place would keep the
    -- exposure open regardless of what is added afterwards.
    FOR v_policy IN
      SELECT policyname FROM pg_policies
      WHERE schemaname = 'public' AND tablename = v_table
    LOOP
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_policy, v_table);
    END LOOP;

    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_table);

    -- Explicit service_role policy. Not strictly required, since service_role
    -- bypasses RLS, but it documents the intended sole writer and keeps the
    -- table usable if RLS is ever forced.
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR ALL TO service_role USING (true) WITH CHECK (true)',
      'service_role_manages_' || v_table, v_table
    );

    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', v_table);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', v_table);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM authenticated', v_table);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', v_table);
  END LOOP;
END $$;

-- -----------------------------------------------------------------------------
-- 2. Support the webhook's replay guard.
--
--    The webhook now refuses to process an inbound provider message id it has
--    already seen. That check needs an index to be cheap, and a unique
--    constraint to be airtight under concurrency.
--
--    The unique index is attempted rather than asserted: a database that already
--    contains duplicate inbound ids cannot take the constraint, and failing the
--    whole migration over historical rows would be worse than running with the
--    application-level check alone.
-- -----------------------------------------------------------------------------

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'whatsapp_messages'
  ) THEN
    RAISE NOTICE 'Skipping whatsapp_messages indexes: table does not exist';
    RETURN;
  END IF;

  CREATE INDEX IF NOT EXISTS idx_whatsapp_messages_authkey_id
    ON public.whatsapp_messages (authkey_message_id)
    WHERE authkey_message_id IS NOT NULL;

  BEGIN
    CREATE UNIQUE INDEX IF NOT EXISTS uq_whatsapp_messages_inbound_authkey_id
      ON public.whatsapp_messages (authkey_message_id)
      WHERE authkey_message_id IS NOT NULL AND direction = 'inbound';
  EXCEPTION
    WHEN unique_violation THEN
      RAISE WARNING
        'Could not create uq_whatsapp_messages_inbound_authkey_id: duplicate inbound authkey_message_id values already exist. De-duplicate them and re-run this index creation to get database-level replay protection.';
  END;
END $$;

COMMENT ON TABLE public.whatsapp_messages IS
  'Inbound and outbound WhatsApp message log. Written only by the WhatsApp edge '
  'functions using service_role. Clients have no direct access: the previous '
  'allow-all policy exposed every merchant''s phone numbers and message bodies '
  'to any authenticated user.';
