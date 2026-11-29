-- Functional self-test for 01_apply.sql. It INSERTS test rows, so it must only
-- run inside a transaction that is rolled back. run.sh does that:
--   ./run.sh dry-run    01 (COMMIT removed) + this file + ROLLBACK
--   ./run.sh selftest   BEGIN + this file + ROLLBACK (after apply)
-- No BEGIN/COMMIT here on purpose. Any failed check raises and aborts.
-- Uses one existing buyer/seller pair (ids only, nothing is printed).

DO $setup$
DECLARE
  v_user uuid;
  v_seller uuid;
  v_partner uuid;
  v_m uuid;
  v_id uuid;
  v_tag text := 'HFTEST-' || substr(md5(random()::text), 1, 10);
BEGIN
  IF to_regprocedure('public.orders_after_child_cancelled()') IS NULL THEN
    RAISE EXCEPTION 'selftest: 01_apply.sql is not in effect';
  END IF;
  SELECT o.user_id, o.seller_id INTO v_user, v_seller
    FROM public.orders o
   WHERE o.user_id IS NOT NULL AND o.seller_id IS NOT NULL AND o.user_id <> o.seller_id
   ORDER BY o.created_at LIMIT 1;
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'selftest: no sample buyer/seller pair';
  END IF;
  SELECT user_id INTO v_partner FROM public.delivery_partners WHERE user_id IS NOT NULL LIMIT 1;
  PERFORM set_config('hf.user', v_user::text, true);
  PERFORM set_config('hf.partner', coalesce(v_partner::text, ''), true);

  -- M1: two live children, the fee sits on A.
  INSERT INTO public.master_orders (order_number, user_id, total_amount, delivery_fee, grand_total, delivery_address, payment_method)
  VALUES (v_tag || '-M1', v_user, 300, 40, 340, '{}'::jsonb, 'cod') RETURNING id INTO v_m;
  PERFORM set_config('hf.m1', v_m::text, true);
  INSERT INTO public.orders (order_number, seller_id, user_id, master_order_id, status, payment_method, payment_status, total_amount, delivery_fee, items)
  VALUES (v_tag || '-A', v_seller, v_user, v_m, 'pending', 'cod', 'pending', 100, 40, '[]'::jsonb) RETURNING id INTO v_id;
  PERFORM set_config('hf.a', v_id::text, true);
  INSERT INTO public.orders (order_number, seller_id, user_id, master_order_id, status, payment_method, payment_status, total_amount, delivery_fee, items)
  VALUES (v_tag || '-B', v_seller, v_user, v_m, 'pending', 'cod', 'pending', 200, 0, '[]'::jsonb) RETURNING id INTO v_id;
  PERFORM set_config('hf.b', v_id::text, true);
  INSERT INTO public.delivery_batches (batch_number, master_order_id, pickup_locations, delivery_address, total_amount, delivery_fee, status)
  VALUES (v_tag || '-B1', v_m, '[]'::jsonb, '{}'::jsonb, 300, 40, 'pending') RETURNING id INTO v_id;
  PERFORM set_config('hf.batch1', v_id::text, true);

  -- M2: one child C with the fee.
  INSERT INTO public.master_orders (order_number, user_id, total_amount, delivery_fee, grand_total, delivery_address, payment_method)
  VALUES (v_tag || '-M2', v_user, 50, 40, 90, '{}'::jsonb, 'cod') RETURNING id INTO v_m;
  PERFORM set_config('hf.m2', v_m::text, true);
  INSERT INTO public.orders (order_number, seller_id, user_id, master_order_id, status, payment_method, payment_status, total_amount, delivery_fee, items)
  VALUES (v_tag || '-C', v_seller, v_user, v_m, 'pending', 'cod', 'pending', 50, 40, '[]'::jsonb) RETURNING id INTO v_id;
  PERFORM set_config('hf.c', v_id::text, true);
  INSERT INTO public.delivery_batches (batch_number, master_order_id, pickup_locations, delivery_address, total_amount, delivery_fee, status)
  VALUES (v_tag || '-B2', v_m, '[]'::jsonb, '{}'::jsonb, 50, 40, 'pending') RETURNING id INTO v_id;
  PERFORM set_config('hf.batch2', v_id::text, true);

  -- M3: one live child D and one already-cancelled child E (inserted as
  -- cancelled, so no trigger fires), for accept_delivery_batch.
  INSERT INTO public.master_orders (order_number, user_id, total_amount, delivery_fee, grand_total, delivery_address, payment_method)
  VALUES (v_tag || '-M3', v_user, 70, 0, 70, '{}'::jsonb, 'cod') RETURNING id INTO v_m;
  PERFORM set_config('hf.m3', v_m::text, true);
  INSERT INTO public.orders (order_number, seller_id, user_id, master_order_id, status, payment_method, payment_status, total_amount, delivery_fee, items)
  VALUES (v_tag || '-D', v_seller, v_user, v_m, 'pending', 'cod', 'pending', 30, 0, '[]'::jsonb);
  INSERT INTO public.orders (order_number, seller_id, user_id, master_order_id, status, payment_method, payment_status, total_amount, delivery_fee, items)
  VALUES (v_tag || '-E', v_seller, v_user, v_m, 'cancelled', 'cod', 'pending', 40, 0, '[]'::jsonb) RETURNING id INTO v_id;
  PERFORM set_config('hf.e', v_id::text, true);
  INSERT INTO public.delivery_batches (batch_number, master_order_id, pickup_locations, delivery_address, total_amount, delivery_fee, status)
  VALUES (v_tag || '-B3', v_m, '[]'::jsonb, '{}'::jsonb, 30, 0, 'pending') RETURNING id INTO v_id;
  PERFORM set_config('hf.batch3', v_id::text, true);
END
$setup$;

-- The retailer cancels A (partial) and C (last child), exactly as the app does:
-- a plain UPDATE as the buyer, through enforce_retailer_order_changes.
SELECT set_config('request.jwt.claims',
                  json_build_object('sub', current_setting('hf.user'), 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
UPDATE public.orders SET status = 'cancelled', cancellation_reason = 'hotfix selftest'
 WHERE id = current_setting('hf.a')::uuid;
UPDATE public.orders SET status = 'cancelled', cancellation_reason = 'hotfix selftest'
 WHERE id = current_setting('hf.c')::uuid;
RESET ROLE;

DO $check$
DECLARE
  r record;
  v_ok boolean;
BEGIN
  -- C: fee moved from A to B; master fee unchanged; master/batch stay open.
  SELECT status, delivery_fee INTO r FROM public.orders WHERE id = current_setting('hf.a')::uuid;
  IF r.status <> 'cancelled' OR r.delivery_fee <> 0 THEN
    RAISE EXCEPTION 'selftest C: cancelled child A is % / fee %', r.status, r.delivery_fee;
  END IF;
  SELECT status, delivery_fee INTO r FROM public.orders WHERE id = current_setting('hf.b')::uuid;
  IF r.status <> 'pending' OR r.delivery_fee <> 40 THEN
    RAISE EXCEPTION 'selftest C: live child B is % / fee %', r.status, r.delivery_fee;
  END IF;
  SELECT status, delivery_fee INTO r FROM public.master_orders WHERE id = current_setting('hf.m1')::uuid;
  IF r.status <> 'pending' OR r.delivery_fee <> 40 THEN
    RAISE EXCEPTION 'selftest B/C: M1 is % / fee %', r.status, r.delivery_fee;
  END IF;
  -- D: batch total follows the live goods (200, not 300).
  SELECT status, total_amount INTO r FROM public.delivery_batches WHERE id = current_setting('hf.batch1')::uuid;
  IF r.status <> 'pending' OR r.total_amount <> 200 THEN
    RAISE EXCEPTION 'selftest D: batch1 is % / total %', r.status, r.total_amount;
  END IF;

  -- B: last child cancelled -> master and batch cancelled; fee stays on C.
  SELECT status INTO r FROM public.master_orders WHERE id = current_setting('hf.m2')::uuid;
  IF r.status <> 'cancelled' THEN RAISE EXCEPTION 'selftest B: M2 is %', r.status; END IF;
  SELECT status, total_amount INTO r FROM public.delivery_batches WHERE id = current_setting('hf.batch2')::uuid;
  IF r.status <> 'cancelled' OR r.total_amount <> 50 THEN
    RAISE EXCEPTION 'selftest B: batch2 is % / total %', r.status, r.total_amount;
  END IF;
  SELECT delivery_fee INTO r FROM public.orders WHERE id = current_setting('hf.c')::uuid;
  IF r.delivery_fee <> 40 THEN RAISE EXCEPTION 'selftest B: C fee %', r.delivery_fee; END IF;

  -- A: a cancelled batch cannot be moved forward or accepted.
  IF public.update_delivery_batch_status(current_setting('hf.batch2')::uuid, 'accepted', NULL) THEN
    RAISE EXCEPTION 'selftest A: cancelled batch2 accepted a status change';
  END IF;
  IF public.accept_delivery_batch(current_setting('hf.batch2')::uuid, current_setting('hf.user')::uuid) THEN
    RAISE EXCEPTION 'selftest A: cancelled batch2 was accepted';
  END IF;

  -- D: a seller-style edit of total_amount updates the batch.
  UPDATE public.orders SET total_amount = 150 WHERE id = current_setting('hf.b')::uuid;
  SELECT total_amount INTO r FROM public.delivery_batches WHERE id = current_setting('hf.batch1')::uuid;
  IF r.total_amount <> 150 THEN RAISE EXCEPTION 'selftest D: batch1 total % after edit', r.total_amount; END IF;

  -- A: picked_up moves B but not the cancelled A.
  IF NOT public.update_delivery_batch_status(current_setting('hf.batch1')::uuid, 'picked_up', NULL) THEN
    RAISE EXCEPTION 'selftest A: picked_up returned false';
  END IF;
  SELECT status INTO r FROM public.orders WHERE id = current_setting('hf.a')::uuid;
  IF r.status <> 'cancelled' THEN RAISE EXCEPTION 'selftest A: cancelled A revived to %', r.status; END IF;
  SELECT status INTO r FROM public.orders WHERE id = current_setting('hf.b')::uuid;
  IF r.status <> 'picked_up' THEN RAISE EXCEPTION 'selftest A: B is % after picked_up', r.status; END IF;

  -- A: 'failed' works; batch and master 'failed', orders unchanged.
  IF NOT public.update_delivery_batch_status(current_setting('hf.batch1')::uuid, 'failed', 'selftest') THEN
    RAISE EXCEPTION 'selftest A: failed returned false';
  END IF;
  SELECT status INTO r FROM public.delivery_batches WHERE id = current_setting('hf.batch1')::uuid;
  IF r.status <> 'failed' THEN RAISE EXCEPTION 'selftest A: batch1 is % after failed', r.status; END IF;
  SELECT status INTO r FROM public.master_orders WHERE id = current_setting('hf.m1')::uuid;
  IF r.status <> 'failed' THEN RAISE EXCEPTION 'selftest A: M1 is % after failed', r.status; END IF;
  SELECT status INTO r FROM public.orders WHERE id = current_setting('hf.b')::uuid;
  IF r.status <> 'picked_up' THEN RAISE EXCEPTION 'selftest A: B is % after failed', r.status; END IF;

  -- accept_delivery_batch leaves the cancelled child E alone (needs a real
  -- delivery partner because of the FK; skipped if there is none).
  IF current_setting('hf.partner') <> '' THEN
    IF NOT public.accept_delivery_batch(current_setting('hf.batch3')::uuid, current_setting('hf.partner')::uuid) THEN
      RAISE EXCEPTION 'selftest A: accept_delivery_batch(batch3) returned false';
    END IF;
    SELECT status INTO r FROM public.orders WHERE id = current_setting('hf.e')::uuid;
    IF r.status <> 'cancelled' THEN RAISE EXCEPTION 'selftest A: accept revived E to %', r.status; END IF;
    SELECT (count(*) = 1) INTO v_ok FROM public.orders
     WHERE master_order_id = current_setting('hf.m3')::uuid AND status = 'accepted';
    IF NOT v_ok THEN RAISE EXCEPTION 'selftest A: accept did not move the live child D'; END IF;
  ELSE
    RAISE NOTICE 'selftest: no delivery partner row, accept_delivery_batch check skipped';
  END IF;

  RAISE NOTICE 'selftest: all checks passed';
END
$check$;
