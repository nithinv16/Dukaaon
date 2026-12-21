-- 2026-12-21 Order service area (project xcpznnkpjgyrpbvpnvit).
--
-- Problem: trg_enforce_order_service_radius (BEFORE INSERT on orders) is meant
-- to refuse an order when the seller is more than 100 km from the buyer's shop.
-- Its function is SECURITY DEFINER and owned by postgres, so inside it
-- current_user is always 'postgres', and its first line returned early for
-- postgres. The check never ran. On 2026-12-12 a Varanasi retailer placed an
-- order with a Ranni (Kerala) seller 1,898 km away.
--
-- Fix:
--   * Decide who is calling from the request's JWT role (auth.role()), which
--     SECURITY DEFINER does not change. App users (authenticated / anon) are
--     checked. service_role (WhatsApp Dai, admin portal, edge functions) and
--     direct database sessions (no JWT) are not checked here.
--   * Fail closed for app users: no shop location -> SHOP_LOCATION_MISSING;
--     seller location unknown or farther than 100 km -> SELLER_OUT_OF_AREA.
--     The app matches these codes at the start of the message.
--   * The buyer falls back to auth.uid() when the row names no buyer.
-- Trigger definition, grants and the 100 km limit are unchanged.
--
-- Also: cleanup_pending_orders() (pg_cron, every 5 minutes) gets a step 3 that
-- cancels pending master orders left with no child order for 15 minutes. The
-- app creates the master order first; when the child insert is refused (as it
-- now will be for far sellers) older app builds leave the master behind.
-- Steps 1 and 2 are unchanged.
BEGIN;

-- Preflight: abort if the live function differs from the 2026-12-21 snapshot.
DO $pre$
DECLARE live text;
BEGIN
  SELECT md5(replace(pg_get_functiondef('public.enforce_order_service_radius()'::regprocedure), chr(13), ''))
    INTO live;
  IF live IS DISTINCT FROM '0d48c3c94ff3d659421f5c15eb7c77bc' THEN
    RAISE EXCEPTION 'preflight: enforce_order_service_radius changed since the snapshot (or this hotfix is already applied)';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger
                 WHERE tgrelid = 'public.orders'::regclass
                   AND tgname = 'trg_enforce_order_service_radius'
                   AND tgenabled = 'O') THEN
    RAISE EXCEPTION 'preflight: trg_enforce_order_service_radius is missing or disabled';
  END IF;
  SELECT md5(replace(pg_get_functiondef('public.cleanup_pending_orders()'::regprocedure), chr(13), ''))
    INTO live;
  IF live IS DISTINCT FROM '32c8c97f8d1f171207d344c7035bc746' THEN
    RAISE EXCEPTION 'preflight: cleanup_pending_orders changed since the snapshot (or this hotfix is already applied)';
  END IF;
END
$pre$;

CREATE OR REPLACE FUNCTION public.enforce_order_service_radius()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  -- Maximum retailer -> seller distance for a valid order, in kilometres.
  -- Kept in step with the app (store/location.ts MAX_DISTANCE_KM = 100).
  max_distance_km CONSTANT FLOAT := 100;
  earth_radius    CONSTANT FLOAT := 6371;
  caller_role TEXT := COALESCE(auth.role(), '');
  buyer_id    UUID;
  buyer_lat   FLOAT;
  buyer_lng   FLOAT;
  seller_lat  FLOAT;
  seller_lng  FLOAT;
  distance_km FLOAT;
BEGIN
  -- hotfix 20261221: check every order an app user places. current_user is
  -- always the owner (postgres) inside SECURITY DEFINER, so use the JWT role.
  IF caller_role NOT IN ('authenticated', 'anon') THEN
    RETURN NEW;
  END IF;

  -- to_jsonb: works whether or not retailer_id exists on this deployment.
  buyer_id := COALESCE(
    NULLIF(to_jsonb(NEW) ->> 'retailer_id', ''),
    NULLIF(to_jsonb(NEW) ->> 'user_id', '')
  )::UUID;
  buyer_id := COALESCE(buyer_id, auth.uid());

  -- A seller recording their own order has no distance to check.
  IF NEW.seller_id IS NULL OR buyer_id = NEW.seller_id THEN
    RETURN NEW;
  END IF;

  SELECT p.latitude, p.longitude
    INTO buyer_lat, buyer_lng
  FROM public.profiles p
  WHERE p.id = buyer_id;

  IF buyer_lat IS NULL OR buyer_lng IS NULL THEN
    RAISE EXCEPTION 'SHOP_LOCATION_MISSING: the shop location is not set, so the seller distance cannot be checked.'
      USING ERRCODE = 'check_violation';
  END IF;

  -- Seller coordinates: seller_details first, profiles as fallback.
  SELECT COALESCE(sd.latitude,  p.latitude),
         COALESCE(sd.longitude, p.longitude)
    INTO seller_lat, seller_lng
  FROM public.profiles p
  LEFT JOIN public.seller_details sd ON sd.user_id = p.id
  WHERE p.id = NEW.seller_id;

  IF seller_lat IS NULL OR seller_lng IS NULL THEN
    RAISE EXCEPTION 'SELLER_OUT_OF_AREA: the seller location is unknown, so delivery to this shop cannot be confirmed.'
      USING ERRCODE = 'check_violation';
  END IF;

  distance_km := 2 * earth_radius * asin(LEAST(1.0, sqrt(
    pow(sin(radians(seller_lat - buyer_lat) / 2), 2) +
    cos(radians(buyer_lat)) * cos(radians(seller_lat)) *
    pow(sin(radians(seller_lng - buyer_lng) / 2), 2)
  )));

  IF distance_km > max_distance_km THEN
    RAISE EXCEPTION 'SELLER_OUT_OF_AREA: this seller is % km away and does not deliver to this shop (limit % km).',
      round(distance_km::numeric, 1), max_distance_km
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.cleanup_pending_orders()
 RETURNS TABLE(deleted_count integer, deleted_order_ids uuid[])
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
-- hotfix 20261118_ux_payments: never delete an order that has a Razorpay order
-- bound to it (it may be captured). See supabase/hotfix/20261118_ux_payments.
DECLARE
    v_deleted_count INTEGER;
    v_deleted_ids UUID[];
    v_cancelled_orders INTEGER;
    v_cancelled_masters INTEGER;
BEGIN
    -- 1. Abandoned online orders that never had a Razorpay order bound: nothing
    --    can have been captured, so delete after 15 minutes (as before). The
    --    window counts from the latest attempt on the order or its master order.
    WITH candidates AS (
        SELECT o.id
        FROM orders o
        LEFT JOIN master_orders m ON m.id = o.master_order_id
        WHERE o.payment_status = 'pending'
          AND o.payment_method NOT IN ('cod', 'cash')
          AND o.payment_initiated_at IS NOT NULL
          AND GREATEST(o.payment_initiated_at, m.payment_initiated_at) < NOW() - INTERVAL '15 minutes'
          AND NOT EXISTS (
              SELECT 1 FROM payment_intents pi
              WHERE pi.razorpay_order_id IS NOT NULL
                AND (pi.order_id = o.id
                     OR (o.master_order_id IS NOT NULL AND pi.master_order_id = o.master_order_id))
          )
          -- seller_notifications.order_id has no ON DELETE action; deleting a
          -- referenced row would abort the whole statement.
          AND NOT EXISTS (SELECT 1 FROM seller_notifications sn WHERE sn.order_id = o.id)
        FOR UPDATE OF o SKIP LOCKED
    ),
    deleted_orders AS (
        DELETE FROM orders d
        USING candidates c
        WHERE d.id = c.id
        RETURNING d.id
    )
    SELECT
        COUNT(*)::INTEGER,
        ARRAY_AGG(id)
    INTO v_deleted_count, v_deleted_ids
    FROM deleted_orders;

    -- 2. Orders with a bound Razorpay order whose intent is still open 24 hours
    --    after the latest attempt: cancel, keep the row and the intent so a late
    --    capture can still settle and be refunded.
    WITH stale AS (
        SELECT o.id
        FROM orders o
        LEFT JOIN master_orders m ON m.id = o.master_order_id
        WHERE o.payment_status = 'pending'
          AND o.payment_method NOT IN ('cod', 'cash')
          AND o.payment_initiated_at IS NOT NULL
          AND o.status NOT IN ('cancelled', 'rejected', 'delivered', 'completed')
          AND GREATEST(o.payment_initiated_at, m.payment_initiated_at) < NOW() - INTERVAL '24 hours'
          AND EXISTS (
              SELECT 1 FROM payment_intents pi
              WHERE pi.razorpay_order_id IS NOT NULL
                AND pi.status = 'created'
                AND (pi.order_id = o.id
                     OR (o.master_order_id IS NOT NULL AND pi.master_order_id = o.master_order_id))
          )
        FOR UPDATE OF o SKIP LOCKED
    ),
    cancelled AS (
        UPDATE orders u
        SET status = 'cancelled',
            cancellation_reason = COALESCE(u.cancellation_reason,
                'Online payment was not completed within 24 hours (auto-cancelled)'),
            updated_at = NOW()
        FROM stale s
        WHERE u.id = s.id
        RETURNING u.id, u.master_order_id
    ),
    cancelled_masters AS (
        UPDATE master_orders mm
        SET status = 'cancelled',
            payment_status = 'failed',
            updated_at = NOW()
        WHERE mm.id IN (SELECT c.master_order_id FROM cancelled c WHERE c.master_order_id IS NOT NULL)
          AND mm.payment_status = 'pending'
          -- Only when no child stays active (CTE updates are not visible to this
          -- subquery, so exclude the rows cancelled above explicitly).
          AND NOT EXISTS (
              SELECT 1 FROM orders oo
              WHERE oo.master_order_id = mm.id
                AND oo.status <> 'cancelled'
                AND oo.id NOT IN (SELECT c2.id FROM cancelled c2)
          )
        RETURNING mm.id
    )
    SELECT
        (SELECT COUNT(*)::INTEGER FROM cancelled),
        (SELECT COUNT(*)::INTEGER FROM cancelled_masters)
    INTO v_cancelled_orders, v_cancelled_masters;

    IF v_cancelled_orders > 0 OR v_cancelled_masters > 0 THEN
        RAISE LOG 'cleanup_pending_orders: cancelled % unpaid bound order(s), % master order(s)',
            v_cancelled_orders, v_cancelled_masters;
    END IF;

    -- 3. hotfix 20261221: master orders left with no child order (the app
    --    creates the master first; if the child insert is refused, e.g. a
    --    seller outside the service area, older app builds leave the master
    --    behind). Cancel them 15 minutes after creation; nothing to deliver.
    UPDATE master_orders mm
       SET status = 'cancelled', updated_at = NOW()
     WHERE coalesce(mm.status, 'pending') = 'pending'
       AND mm.payment_status = 'pending'
       AND mm.created_at < NOW() - INTERVAL '15 minutes'
       AND NOT EXISTS (SELECT 1 FROM orders oo WHERE oo.master_order_id = mm.id)
       AND NOT EXISTS (SELECT 1 FROM delivery_batches db WHERE db.master_order_id = mm.id)
       AND NOT EXISTS (SELECT 1 FROM payment_intents pi WHERE pi.master_order_id = mm.id);
    RETURN QUERY SELECT v_deleted_count, v_deleted_ids;
END;
$function$
;

-- Self-test. Inserts test orders as real callers, then undoes them (P0099
-- rolls back the sub-block even on apply, so no test rows are ever kept).
DO $test$
DECLARE
  v_seller  uuid;
  v_product jsonb;
  v_near    uuid;
  v_far     uuid;
  v_nocoord uuid;
  v_msg     text;
  v_items   jsonb;
BEGIN
  -- A seller with a location and a sellable product.
  SELECT sd.user_id INTO v_seller
  FROM seller_details sd
  WHERE sd.latitude IS NOT NULL AND sd.longitude IS NOT NULL
    AND EXISTS (SELECT 1 FROM products pr WHERE pr.seller_id = sd.user_id
                AND pr.status IN ('available', 'active'))
  ORDER BY sd.user_id LIMIT 1;
  IF v_seller IS NULL THEN RAISE EXCEPTION 'selftest: no seller with location and products'; END IF;

  SELECT jsonb_build_object('product_id', pr.id, 'name', pr.name, 'unit', coalesce(pr.unit, 'unit'),
                            'price', pr.price::text, 'quantity', 1, 'seller_id', v_seller)
    INTO v_product
  FROM products pr WHERE pr.seller_id = v_seller AND pr.status IN ('available', 'active')
  ORDER BY pr.id LIMIT 1;
  v_items := jsonb_build_array(v_product);

  -- Retailers near (< 50 km) and far (> 500 km) from that seller, and one with no location.
  SELECT p.id INTO v_near FROM profiles p, seller_details sd
  WHERE sd.user_id = v_seller AND p.role = 'retailer' AND p.latitude IS NOT NULL
    AND 2 * 6371 * asin(least(1.0, sqrt(pow(sin(radians(sd.latitude - p.latitude) / 2), 2)
        + cos(radians(p.latitude)) * cos(radians(sd.latitude)) * pow(sin(radians(sd.longitude - p.longitude) / 2), 2)))) < 50
  ORDER BY p.id LIMIT 1;
  SELECT p.id INTO v_far FROM profiles p, seller_details sd
  WHERE sd.user_id = v_seller AND p.role = 'retailer' AND p.latitude IS NOT NULL
    AND 2 * 6371 * asin(least(1.0, sqrt(pow(sin(radians(sd.latitude - p.latitude) / 2), 2)
        + cos(radians(p.latitude)) * cos(radians(sd.latitude)) * pow(sin(radians(sd.longitude - p.longitude) / 2), 2)))) > 500
  ORDER BY p.id LIMIT 1;
  SELECT p.id INTO v_nocoord FROM profiles p
  WHERE p.role = 'retailer' AND p.latitude IS NULL ORDER BY p.id LIMIT 1;
  IF v_near IS NULL OR v_far IS NULL OR v_nocoord IS NULL THEN
    RAISE EXCEPTION 'selftest: test retailers not found (near %, far %, no location %)', v_near, v_far, v_nocoord;
  END IF;

  BEGIN
    -- 0. cleanup_pending_orders (runs first, as the script owner) cancels a childless master older than 15 minutes
    --    and leaves a fresh one alone.
    DECLARE v_old uuid; v_new uuid;
    BEGIN
      INSERT INTO master_orders (order_number, user_id, total_amount, delivery_fee, grand_total, payment_method, delivery_address, created_at)
      VALUES (generate_master_order_number(), v_far, 1, 0, 1, 'cod', '{}'::jsonb, now() - interval '1 hour')
      RETURNING id INTO v_old;
      INSERT INTO master_orders (order_number, user_id, total_amount, delivery_fee, grand_total, payment_method, delivery_address)
      VALUES (generate_master_order_number(), v_far, 1, 0, 1, 'cod', '{}'::jsonb)
      RETURNING id INTO v_new;
      PERFORM * FROM public.cleanup_pending_orders();
      IF (SELECT status FROM master_orders WHERE id = v_old) IS DISTINCT FROM 'cancelled' THEN
        RAISE EXCEPTION 'selftest: old childless master was not cancelled';
      END IF;
      IF (SELECT coalesce(status, 'pending') FROM master_orders WHERE id = v_new) <> 'pending' THEN
        RAISE EXCEPTION 'selftest: fresh childless master was touched';
      END IF;
    END;

    -- 1. App user far away: refused with SELLER_OUT_OF_AREA.
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_far, 'role', 'authenticated')::text, true);
    PERFORM set_config('role', 'authenticated', true);
    BEGIN
      INSERT INTO orders (user_id, seller_id, items, total_amount, delivery_fee, status, payment_status, payment_method, order_number)
      VALUES (v_far, v_seller, v_items, 1, 0, 'pending', 'pending', 'cod', 'SELFTEST-FAR');
      RAISE EXCEPTION 'selftest: far order was accepted';
    EXCEPTION WHEN check_violation THEN
      GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
      IF v_msg NOT LIKE 'SELLER_OUT_OF_AREA:%' THEN
        RAISE EXCEPTION 'selftest: far order refused for another reason: %', v_msg;
      END IF;
    END;

    -- 2. App user with no shop location: refused with SHOP_LOCATION_MISSING.
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_nocoord, 'role', 'authenticated')::text, true);
    BEGIN
      INSERT INTO orders (user_id, seller_id, items, total_amount, delivery_fee, status, payment_status, payment_method, order_number)
      VALUES (v_nocoord, v_seller, v_items, 1, 0, 'pending', 'pending', 'cod', 'SELFTEST-NOLOC');
      RAISE EXCEPTION 'selftest: order without shop location was accepted';
    EXCEPTION WHEN check_violation THEN
      GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
      IF v_msg NOT LIKE 'SHOP_LOCATION_MISSING:%' THEN
        RAISE EXCEPTION 'selftest: no-location order refused for another reason: %', v_msg;
      END IF;
    END;

    -- 3. App user nearby: accepted.
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_near, 'role', 'authenticated')::text, true);
    INSERT INTO orders (user_id, seller_id, items, total_amount, delivery_fee, status, payment_status, payment_method, order_number)
    VALUES (v_near, v_seller, v_items, 1, 0, 'pending', 'pending', 'cod', 'SELFTEST-NEAR');

    -- 4. Server-side caller (service_role JWT): not checked here.
    PERFORM set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
    PERFORM set_config('role', 'service_role', true);
    INSERT INTO orders (user_id, seller_id, items, total_amount, delivery_fee, status, payment_status, payment_method, order_number)
    VALUES (v_far, v_seller, v_items, 1, 0, 'pending', 'pending', 'cod', 'SELFTEST-SERVICE');

    RAISE EXCEPTION USING ERRCODE = 'P0099';
  EXCEPTION WHEN SQLSTATE 'P0099' THEN
    NULL; -- all test rows and role/claim settings undone
  END;
END
$test$;

-- Postcheck: new body live, trigger still enabled, no self-test rows left.
DO $post$
BEGIN
  IF position('hotfix 20261221' in pg_get_functiondef('public.enforce_order_service_radius()'::regprocedure)) = 0 THEN
    RAISE EXCEPTION 'postcheck: new function body not in place';
  END IF;
  IF position('hotfix 20261221' in pg_get_functiondef('public.cleanup_pending_orders()'::regprocedure)) = 0 THEN
    RAISE EXCEPTION 'postcheck: new cleanup_pending_orders body not in place';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger
                 WHERE tgrelid = 'public.orders'::regclass
                   AND tgname = 'trg_enforce_order_service_radius'
                   AND tgenabled = 'O') THEN
    RAISE EXCEPTION 'postcheck: trigger missing or disabled';
  END IF;
  IF EXISTS (SELECT 1 FROM orders WHERE order_number LIKE 'SELFTEST-%') THEN
    RAISE EXCEPTION 'postcheck: self-test orders were left behind';
  END IF;
END
$post$;

COMMIT;
