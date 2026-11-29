-- 2026-11-29 Cart banners (cart_nudges) become read-only for app users.
-- Before: RLS policies let ANY signed-in user insert, update or delete the
-- banners every shop sees in its cart, and anon/authenticated held every table
-- privilege. Live traffic since 2026-06-17 (pg_stat_statements): authenticated
-- only SELECTs (2 queries, 94 calls each, the cart screen); anon 1 SELECT; no
-- writes from either. No other repo (admin console, ERP) references the table.
-- After: authenticated can still read (policy unchanged); nobody but
-- postgres/service_role (dashboard, SQL, admin tools) can change banners.
BEGIN;
DO $$
BEGIN
  IF (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename = 'cart_nudges'
        AND policyname IN ('Allow authenticated users to delete cart nudges',
                           'Allow authenticated users to insert cart nudges',
                           'Allow authenticated users to update cart nudges')) <> 3 THEN
    RAISE EXCEPTION 'preflight: the three write policies are not all present (drift)';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'cart_nudges'
                   AND policyname = 'Allow all authenticated users to view cart nudges' AND cmd = 'SELECT') THEN
    RAISE EXCEPTION 'preflight: read policy missing';
  END IF;
END $$;

DROP POLICY "Allow authenticated users to delete cart nudges" ON public.cart_nudges;
DROP POLICY "Allow authenticated users to insert cart nudges" ON public.cart_nudges;
DROP POLICY "Allow authenticated users to update cart nudges" ON public.cart_nudges;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.cart_nudges FROM anon, authenticated;

-- Self-test as an app user, inside this transaction.
SELECT set_config('request.jwt.claims',
  json_build_object('sub', (SELECT id FROM public.profiles WHERE role = 'retailer' LIMIT 1), 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE n integer;
BEGIN
  SELECT count(*) INTO n FROM public.cart_nudges WHERE is_active;
  IF n = 0 THEN RAISE EXCEPTION 'self-test: the app can no longer read banners'; END IF;
  BEGIN
    UPDATE public.cart_nudges SET title = 'x' WHERE nudge_id = 'price-pending-cod';
    RAISE EXCEPTION 'self-test: update was allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    DELETE FROM public.cart_nudges WHERE nudge_id = 'price-pending-cod';
    RAISE EXCEPTION 'self-test: delete was allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    INSERT INTO public.cart_nudges (nudge_id, type, title, message, condition_type, storage_key)
    VALUES ('x-test', 'info', 'x', 'x', 'always', 'x-test');
    RAISE EXCEPTION 'self-test: insert was allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;
DO $$
BEGIN
  IF has_table_privilege('authenticated', 'public.cart_nudges', 'INSERT')
     OR has_table_privilege('anon', 'public.cart_nudges', 'UPDATE')
     OR NOT has_table_privilege('authenticated', 'public.cart_nudges', 'SELECT')
     OR NOT has_table_privilege('service_role', 'public.cart_nudges', 'UPDATE') THEN
    RAISE EXCEPTION 'self-test: grants wrong';
  END IF;
END $$;
COMMIT;
