-- 2026-11-30 WhatsApp Dai: server-side cart summary and cash-on-delivery order.
--
-- Why: the WhatsApp assistant (whatsapp-webhook) works for the person behind a
-- phone number, without a user JWT. quote_delivery_fee() reads auth.uid(), and
-- order placement lived only in the app (services/masterOrderService.ts), as
-- several separate PostgREST requests. This adds:
--
--   quote_delivery_fee_for_user(user, sellers, subtotal, units)
--       The body of quote_delivery_fee, for a given user. quote_delivery_fee
--       becomes a thin wrapper around it, so the fee rules stay in one place.
--   whatsapp_checkout_preview(user)
--       The user's cart at today's prices, with problems (unavailable items,
--       below minimum quantity, seller too far), the delivery fee and a hash
--       of exactly what will be ordered.
--   whatsapp_place_cod_order(user, cart_hash)
--       Places a cash-on-delivery order for that cart in ONE transaction, the
--       same rows the app's cart COD path writes: master_orders, one orders
--       row per seller, seller_notifications, a delivery batch. Then removes
--       the ordered rows from the cart. Refuses when the cart no longer
--       matches the hash the shop saw (cart_changed).
--
-- All three are service_role only. Nothing the app calls changes behaviour:
-- quote_delivery_fee keeps its signature, grants and results.
BEGIN;

-- Preflight: abort on drift.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
             WHERE n.nspname = 'public'
               AND p.proname IN ('quote_delivery_fee_for_user', 'whatsapp_checkout_preview', 'whatsapp_place_cod_order')) THEN
    RAISE EXCEPTION 'preflight: a whatsapp_dai function already exists';
  END IF;
  IF to_regprocedure('public.quote_delivery_fee(uuid[], numeric, integer)') IS NULL THEN
    RAISE EXCEPTION 'preflight: quote_delivery_fee(uuid[], numeric, integer) not found';
  END IF;
  IF md5(replace(pg_get_functiondef('public.quote_delivery_fee(uuid[], numeric, integer)'::regprocedure), E'\r', ''))
     <> '07c7cefe7de1d2de93f2f486ee6207d3' THEN
    RAISE EXCEPTION 'preflight: quote_delivery_fee body differs from the 2026-11-27 version';
  END IF;
  IF to_regprocedure('public.create_master_order(uuid, numeric, numeric, jsonb, character varying, text)') IS NULL
     OR to_regprocedure('public.create_delivery_batch(uuid, jsonb, jsonb, numeric, numeric, numeric)') IS NULL THEN
    RAISE EXCEPTION 'preflight: create_master_order / create_delivery_batch not found';
  END IF;
END $$;

-- 1. Fee rules for a given user (was the body of quote_delivery_fee).
CREATE FUNCTION public.quote_delivery_fee_for_user(
  p_user_id uuid, p_seller_ids uuid[], p_subtotal numeric, p_units integer)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_cfg jsonb;
  v_lat double precision;
  v_lng double precision;
  v_distance double precision;
  v_missing integer;
  v_tier jsonb;
  v_vehicle text;
  v_fee numeric;
  v_free_min numeric;
  v_farthest uuid;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501';
  END IF;
  IF p_seller_ids IS NULL OR cardinality(p_seller_ids) = 0 THEN
    RETURN jsonb_build_object('status', 'no_sellers');
  END IF;
  SELECT value INTO v_cfg FROM app_config WHERE key = 'delivery_fee' AND is_active;
  IF v_cfg IS NULL THEN
    RETURN jsonb_build_object('status', 'not_configured');
  END IF;
  -- The user's saved shop location (the address orders are delivered to).
  SELECT latitude::double precision, longitude::double precision INTO v_lat, v_lng
  FROM profiles WHERE id = p_user_id;
  IF v_lat IS NULL OR v_lng IS NULL OR (v_lat = 0 AND v_lng = 0) THEN
    RETURN jsonb_build_object('status', 'no_location');
  END IF;
  SELECT count(*) INTO v_missing
  FROM unnest(p_seller_ids) AS s(id)
  LEFT JOIN seller_details sd ON sd.user_id = s.id
  WHERE sd.latitude IS NULL OR sd.longitude IS NULL;
  IF v_missing > 0 THEN
    RETURN jsonb_build_object('status', 'seller_location_missing');
  END IF;
  -- Haversine, km, farthest seller (that seller's order carries the fee).
  SELECT d.user_id, 6371 * 2 * atan2(sqrt(d.a), sqrt(1 - d.a))
  INTO v_farthest, v_distance
  FROM (
    SELECT sd.user_id,
           power(sin(radians(sd.latitude::double precision - v_lat) / 2), 2)
         + cos(radians(v_lat)) * cos(radians(sd.latitude::double precision))
         * power(sin(radians(sd.longitude::double precision - v_lng) / 2), 2) AS a
    FROM seller_details sd
    WHERE sd.user_id = ANY (p_seller_ids)
  ) d
  ORDER BY d.a DESC
  LIMIT 1;
  IF p_subtotal < (v_cfg #>> '{two_wheeler,below_subtotal}')::numeric
     OR p_units < (v_cfg #>> '{two_wheeler,below_units}')::numeric THEN
    v_vehicle := '2 wheeler'; v_tier := v_cfg -> 'two_wheeler';
  ELSIF p_subtotal <= (v_cfg #>> '{three_wheeler,max_subtotal}')::numeric
     OR p_units <= (v_cfg #>> '{three_wheeler,max_units}')::numeric THEN
    v_vehicle := '3 wheeler'; v_tier := v_cfg -> 'three_wheeler';
  ELSE
    v_vehicle := '4 wheeler'; v_tier := v_cfg -> 'four_wheeler';
  END IF;
  v_fee := (v_tier ->> 'base_fee')::numeric
         + greatest(0, v_distance - (v_tier ->> 'base_km')::numeric) * (v_tier ->> 'per_km')::numeric;
  v_fee := round(v_fee);
  v_free_min := nullif(v_cfg ->> 'free_delivery_min_subtotal', '')::numeric;
  IF v_free_min IS NOT NULL AND p_subtotal >= v_free_min THEN
    v_fee := 0;
  END IF;
  RETURN jsonb_build_object(
    'status', 'ok',
    'fee', v_fee,
    'vehicle_type', v_vehicle,
    'distance_km', round(v_distance::numeric, 2),
    'farthest_seller_id', v_farthest,
    'free_delivery_min_subtotal', v_free_min
  );
END;
$function$;

-- 2. The app's function keeps its signature, grants and results.
CREATE OR REPLACE FUNCTION public.quote_delivery_fee(p_seller_ids uuid[], p_subtotal numeric, p_units integer)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501';
  END IF;
  RETURN public.quote_delivery_fee_for_user(auth.uid(), p_seller_ids, p_subtotal, p_units);
END;
$function$;

-- 3. Cart summary at today's prices.
-- status: empty | needs_changes | no_location | fee_unavailable | too_far | ok
CREATE FUNCTION public.whatsapp_checkout_preview(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  -- Same limit as the orders trigger enforce_order_service_radius.
  c_max_km CONSTANT numeric := 100;
  v_lines jsonb;
  v_problems jsonb;
  v_subtotal numeric;
  v_units integer;
  v_sellers uuid[];
  v_quote jsonb;
  v_fee numeric;
  v_hash text;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'user required' USING ERRCODE = 'invalid_parameter_value';
  END IF;

  WITH lines AS (
    SELECT c.id AS cart_item_id,
           c.product_id,
           c.variant_id,
           c.quantity,
           p.name,
           p.unit,
           c.variant_details,
           coalesce(p.seller_id, c.seller_id) AS seller_id,
           coalesce(nullif(sd.business_name, ''), 'Seller') AS seller_name,
           coalesce(v.price, p.price) AS price,
           greatest(coalesce(p.min_quantity, 1), 1) AS min_quantity,
           CASE
             WHEN p.id IS NULL THEN 'unavailable'
             WHEN coalesce(p.is_active, true) = false OR coalesce(p.status, '') <> 'available' THEN 'unavailable'
             WHEN c.variant_id IS NOT NULL AND (v.id IS NULL OR coalesce(v.is_active, true) = false) THEN 'unavailable'
             WHEN coalesce(v.price, p.price) IS NULL OR coalesce(v.price, p.price) <= 0 THEN 'unavailable'
             WHEN c.quantity IS NULL OR c.quantity < greatest(coalesce(p.min_quantity, 1), 1) THEN 'below_minimum'
             ELSE NULL
           END AS problem
    FROM cart_items c
    LEFT JOIN products p ON p.id = c.product_id
    LEFT JOIN product_variants v ON v.id = c.variant_id
    LEFT JOIN seller_details sd ON sd.user_id = coalesce(p.seller_id, c.seller_id)
    WHERE c.retailer_id = p_user_id
  )
  SELECT
    coalesce(jsonb_agg(jsonb_build_object(
      'cart_item_id', cart_item_id, 'product_id', product_id, 'variant_id', variant_id,
      'name', coalesce(name, 'Item'), 'unit', coalesce(unit, ''), 'variant', variant_details,
      'quantity', quantity, 'price', price, 'line_total', price * quantity,
      'min_quantity', min_quantity, 'seller_id', seller_id, 'seller_name', seller_name,
      'problem', problem) ORDER BY seller_name, name), '[]'::jsonb),
    coalesce(jsonb_agg(jsonb_build_object('cart_item_id', cart_item_id, 'name', coalesce(name, 'Item'),
      'problem', problem, 'min_quantity', min_quantity, 'quantity', quantity)) FILTER (WHERE problem IS NOT NULL), '[]'::jsonb),
    sum(price * quantity) FILTER (WHERE problem IS NULL),
    sum(quantity) FILTER (WHERE problem IS NULL),
    array_agg(DISTINCT seller_id) FILTER (WHERE problem IS NULL AND seller_id IS NOT NULL),
    md5(string_agg(cart_item_id::text || ':' || coalesce(product_id::text, '-') || ':' || coalesce(variant_id::text, '-')
        || ':' || coalesce(quantity, 0)::text || ':' || coalesce(price, 0)::text, ',' ORDER BY cart_item_id))
  INTO v_lines, v_problems, v_subtotal, v_units, v_sellers, v_hash
  FROM lines;

  IF jsonb_array_length(v_lines) = 0 THEN
    RETURN jsonb_build_object('status', 'empty', 'lines', '[]'::jsonb);
  END IF;
  IF jsonb_array_length(v_problems) > 0 THEN
    RETURN jsonb_build_object('status', 'needs_changes', 'lines', v_lines, 'problems', v_problems);
  END IF;

  v_quote := public.quote_delivery_fee_for_user(p_user_id, v_sellers, v_subtotal, v_units);
  IF v_quote ->> 'status' = 'no_location' THEN
    RETURN jsonb_build_object('status', 'no_location', 'lines', v_lines);
  END IF;
  IF v_quote ->> 'status' <> 'ok' THEN
    RETURN jsonb_build_object('status', 'fee_unavailable', 'reason', v_quote ->> 'status', 'lines', v_lines);
  END IF;
  IF (v_quote ->> 'distance_km')::numeric > c_max_km THEN
    RETURN jsonb_build_object('status', 'too_far', 'lines', v_lines,
                              'distance_km', (v_quote ->> 'distance_km')::numeric,
                              'farthest_seller_id', v_quote ->> 'farthest_seller_id');
  END IF;

  v_fee := (v_quote ->> 'fee')::numeric;
  RETURN jsonb_build_object(
    'status', 'ok',
    'lines', v_lines,
    'subtotal', v_subtotal,
    'units', v_units,
    'delivery_fee', v_fee,
    'vehicle_type', v_quote ->> 'vehicle_type',
    'distance_km', (v_quote ->> 'distance_km')::numeric,
    'farthest_seller_id', v_quote ->> 'farthest_seller_id',
    'free_delivery_min_subtotal', v_quote -> 'free_delivery_min_subtotal',
    'total', v_subtotal + v_fee,
    'seller_count', cardinality(v_sellers),
    'cart_hash', md5(v_hash || ':' || v_fee::text)
  );
END;
$function$;

-- 4. Place the cash-on-delivery order the shop confirmed.
-- status: placed | cart_empty | cart_changed | not_retailer, or a preview status.
CREATE FUNCTION public.whatsapp_place_cod_order(p_user_id uuid, p_cart_hash text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_role text;
  v_bd jsonb;
  v_lat double precision;
  v_lng double precision;
  v_preview jsonb;
  v_address jsonb;
  v_shop_address text;
  v_master uuid;
  v_master_number text;
  v_fee numeric;
  v_farthest uuid;
  v_seller record;
  v_order_id uuid;
  v_order_number text;
  v_orders jsonb := '[]'::jsonb;
  v_pickups jsonb := '[]'::jsonb;
BEGIN
  IF p_user_id IS NULL OR coalesce(p_cart_hash, '') = '' THEN
    RAISE EXCEPTION 'user and cart hash required' USING ERRCODE = 'invalid_parameter_value';
  END IF;

  SELECT lower(coalesce(role, '')), coalesce(business_details, '{}'::jsonb),
         latitude::double precision, longitude::double precision
    INTO v_role, v_bd, v_lat, v_lng
  FROM profiles WHERE id = p_user_id;
  IF v_role IS DISTINCT FROM 'retailer' THEN
    RETURN jsonb_build_object('status', 'not_retailer');
  END IF;

  -- Serialise concurrent taps on the same cart: the second one waits here,
  -- then finds the rows gone (cart_empty) or changed (cart_changed).
  PERFORM 1 FROM cart_items WHERE retailer_id = p_user_id FOR UPDATE;

  v_preview := public.whatsapp_checkout_preview(p_user_id);
  IF v_preview ->> 'status' = 'empty' THEN
    RETURN jsonb_build_object('status', 'cart_empty');
  END IF;
  IF v_preview ->> 'status' <> 'ok' THEN
    RETURN v_preview;
  END IF;
  IF v_preview ->> 'cart_hash' IS DISTINCT FROM p_cart_hash THEN
    RETURN jsonb_build_object('status', 'cart_changed', 'preview', v_preview);
  END IF;

  v_fee := (v_preview ->> 'delivery_fee')::numeric;
  v_farthest := (v_preview ->> 'farthest_seller_id')::uuid;

  -- Same shapes the app's cart COD path writes (app/(main)/cart/index.tsx).
  v_address := jsonb_build_object(
    'street', coalesce(v_bd ->> 'address', ''), 'city', coalesce(v_bd ->> 'city', ''),
    'state', coalesce(v_bd ->> 'state', ''), 'postal_code', coalesce(v_bd ->> 'postal_code', ''),
    'address', coalesce(v_bd ->> 'address', ''), 'pincode', coalesce(v_bd ->> 'postal_code', ''),
    'country', 'India', 'latitude', v_lat, 'longitude', v_lng);
  v_shop_address := CASE WHEN coalesce(v_bd ->> 'shopName', '') <> ''
                         THEN (v_bd ->> 'shopName') || ', ' || coalesce(v_bd ->> 'address', '')
                         ELSE coalesce(v_bd ->> 'address', '') END;

  v_master := public.create_master_order(
    p_user_id, (v_preview ->> 'subtotal')::numeric, v_fee, v_address, 'cod', 'Placed on WhatsApp');
  SELECT order_number INTO v_master_number FROM master_orders WHERE id = v_master;

  FOR v_seller IN
    SELECT (l ->> 'seller_id')::uuid AS seller_id,
           min(l ->> 'seller_name') AS seller_name,
           sum((l ->> 'line_total')::numeric) AS subtotal,
           count(*) AS line_count,
           jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
             'product_id', l ->> 'product_id',
             'quantity', (l ->> 'quantity')::integer,
             'price', l ->> 'price',
             'name', l ->> 'name',
             'unit', l ->> 'unit',
             'variant_id', l ->> 'variant_id',
             'variant_details', l ->> 'variant'))) AS items
    FROM jsonb_array_elements(v_preview -> 'lines') AS l
    GROUP BY (l ->> 'seller_id')::uuid
  LOOP
    INSERT INTO orders (
      user_id, seller_id, master_order_id, items, total_amount, delivery_fee,
      status, payment_method, delivery_address, order_number, is_ai_order, notes)
    VALUES (
      p_user_id, v_seller.seller_id, v_master, v_seller.items, v_seller.subtotal,
      CASE WHEN v_seller.seller_id = v_farthest THEN v_fee ELSE 0 END,
      'pending', 'cod', to_jsonb(v_shop_address),
      'ORD' || (floor(extract(epoch FROM clock_timestamp()) * 1000))::bigint::text
            || lpad((floor(random() * 1000))::int::text, 3, '0'),
      true, 'Placed on WhatsApp')
    RETURNING id, order_number INTO v_order_id, v_order_number;

    INSERT INTO seller_notifications (seller_id, type, order_id, message, status)
    VALUES (v_seller.seller_id, 'new_order', v_order_id, 'New order received: ' || v_order_number, 'unread');

    v_orders := v_orders || jsonb_build_object(
      'id', v_order_id, 'order_number', v_order_number, 'seller_id', v_seller.seller_id,
      'seller_name', v_seller.seller_name, 'total_amount', v_seller.subtotal,
      'delivery_fee', CASE WHEN v_seller.seller_id = v_farthest THEN v_fee ELSE 0 END);
    v_pickups := v_pickups || jsonb_build_object(
      'seller_id', v_seller.seller_id, 'seller_name', v_seller.seller_name,
      'address', v_address, 'items_count', v_seller.line_count, 'order_value', v_seller.subtotal);
  END LOOP;

  PERFORM public.create_delivery_batch(
    v_master, v_pickups, v_address, (v_preview ->> 'subtotal')::numeric, v_fee,
    (v_preview ->> 'distance_km')::numeric);

  DELETE FROM cart_items
  WHERE retailer_id = p_user_id
    AND id IN (SELECT (l ->> 'cart_item_id')::uuid FROM jsonb_array_elements(v_preview -> 'lines') AS l);

  RETURN jsonb_build_object(
    'status', 'placed',
    'master_order_id', v_master,
    'master_order_number', v_master_number,
    'orders', v_orders,
    'subtotal', (v_preview ->> 'subtotal')::numeric,
    'delivery_fee', v_fee,
    'total', (v_preview ->> 'total')::numeric);
END;
$function$;

-- Service role only. Functions in public get EXECUTE for PUBLIC/anon/authenticated
-- by default, so revoke from all three.
REVOKE ALL ON FUNCTION public.quote_delivery_fee_for_user(uuid, uuid[], numeric, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.whatsapp_checkout_preview(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.whatsapp_place_cod_order(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.quote_delivery_fee_for_user(uuid, uuid[], numeric, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.whatsapp_checkout_preview(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.whatsapp_place_cod_order(uuid, text) TO service_role;

-- Self-test, inside this transaction.
DO $$
DECLARE
  v_retailer uuid;
  v_sellers uuid[];
  v_before jsonb;
  v_after jsonb;
  v_preview jsonb;
  v_placed jsonb;
BEGIN
  -- a. The wrapper returns exactly what the old body returned for a real
  --    retailer with a location and real sellers.
  SELECT id INTO v_retailer FROM profiles
  WHERE role = 'retailer' AND latitude IS NOT NULL AND longitude IS NOT NULL LIMIT 1;
  SELECT array_agg(user_id) INTO v_sellers FROM (
    SELECT user_id FROM seller_details WHERE latitude IS NOT NULL AND longitude IS NOT NULL LIMIT 2) s;
  v_before := public.quote_delivery_fee_for_user(v_retailer, v_sellers, 1200, 4);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_retailer, 'role', 'authenticated')::text, true);
  v_after := public.quote_delivery_fee(v_sellers, 1200, 4);
  PERFORM set_config('request.jwt.claims', '', true);
  IF v_before IS DISTINCT FROM v_after OR v_after ->> 'status' IS NULL THEN
    RAISE EXCEPTION 'self-test: wrapper differs (% vs %)', v_before, v_after;
  END IF;

  -- b. Grants.
  IF has_function_privilege('authenticated', 'public.whatsapp_place_cod_order(uuid, text)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.whatsapp_place_cod_order(uuid, text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.whatsapp_checkout_preview(uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.quote_delivery_fee_for_user(uuid, uuid[], numeric, integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'self-test: a whatsapp_dai function is callable by the app roles';
  END IF;
  IF NOT has_function_privilege('authenticated', 'public.quote_delivery_fee(uuid[], numeric, integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'self-test: the app lost quote_delivery_fee';
  END IF;

  -- c. A full placement for a retailer whose cart has items, rolled back by
  --    the inner block below so no order survives, even on apply.
  --    (Order-number sequences still advance by one.)
  v_preview := NULL;
  FOR v_retailer IN
    SELECT c.retailer_id
    FROM cart_items c JOIN profiles p ON p.id = c.retailer_id
    WHERE p.role = 'retailer' AND p.latitude IS NOT NULL
    GROUP BY c.retailer_id
  LOOP
    v_preview := public.whatsapp_checkout_preview(v_retailer);
    RAISE NOTICE 'self-test preview status: %', v_preview ->> 'status';
    EXIT WHEN v_preview ->> 'status' = 'ok';
  END LOOP;
  IF v_preview IS NULL OR v_preview ->> 'status' <> 'ok' THEN
    RAISE NOTICE 'self-test: no cart that can be ordered right now; placement not exercised';
  ELSE
      BEGIN
        IF (public.whatsapp_place_cod_order(v_retailer, 'stale-hash') ->> 'status') <> 'cart_changed' THEN
          RAISE EXCEPTION 'self-test: stale hash was not refused';
        END IF;
        v_placed := public.whatsapp_place_cod_order(v_retailer, v_preview ->> 'cart_hash');
        IF v_placed ->> 'status' <> 'placed'
           OR (SELECT count(*) FROM orders WHERE master_order_id = (v_placed ->> 'master_order_id')::uuid)
              <> jsonb_array_length(v_placed -> 'orders')
           OR NOT EXISTS (SELECT 1 FROM delivery_batches WHERE master_order_id = (v_placed ->> 'master_order_id')::uuid)
           OR EXISTS (SELECT 1 FROM cart_items WHERE retailer_id = v_retailer
                        AND id IN (SELECT (l ->> 'cart_item_id')::uuid FROM jsonb_array_elements(v_preview -> 'lines') l))
           OR (SELECT sum(total_amount) + sum(delivery_fee) FROM orders
                WHERE master_order_id = (v_placed ->> 'master_order_id')::uuid) <> (v_preview ->> 'total')::numeric THEN
          RAISE EXCEPTION 'self-test: placement wrong: %', v_placed;
        END IF;
        IF (public.whatsapp_place_cod_order(v_retailer, v_preview ->> 'cart_hash') ->> 'status') NOT IN ('cart_empty', 'cart_changed') THEN
          RAISE EXCEPTION 'self-test: a second tap placed again';
        END IF;
        RAISE EXCEPTION 'self_test_rollback';
      EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'self_test_rollback' THEN RAISE; END IF;
        RAISE NOTICE 'self-test placement ok (rolled back)';
      END;
  END IF;
END $$;

COMMIT;
