-- 2026-11-29 WhatsApp Dai, part 2 (owner decision): products whose price is
-- still a placeholder (products.price_review_required = true, 661 products at
-- Rs 1) can be ordered on WhatsApp as "price not confirmed yet, pay the price on
-- delivery", cash on delivery only (WhatsApp orders are always COD).
--   * cart summary: those lines show no price and count as 0 in the totals;
--     pending_count says how many there are
--   * order rows: those items are written with price "0" and price_pending true,
--     so items and total_amount agree; orders.notes says prices are set at delivery
-- Also: products with status 'active' are sellable, as in the app
-- (screens/product/[id].tsx treats 'available' and 'active' alike).
-- Only the two WhatsApp functions change (service_role only). The app, website,
-- admin portal and delivery app do not call them.
BEGIN;

DO $$
BEGIN
  IF md5(replace(pg_get_functiondef('public.whatsapp_checkout_preview(uuid)'::regprocedure), E'\r', '')) <> '25287ba17ec13aa788add7bbb96e92b1'
     OR md5(replace(pg_get_functiondef('public.whatsapp_place_cod_order(uuid, text)'::regprocedure), E'\r', '')) <> '0ef222a5e29061ebf1cdef1afd1c365a' THEN
    RAISE EXCEPTION 'preflight: WhatsApp functions differ from the 01_apply.sql versions';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.whatsapp_checkout_preview(p_user_id uuid)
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
  v_pending integer;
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
           -- Placeholder price the seller still has to confirm: shown as "price on
           -- delivery", counted as 0 in the totals, paid in cash at delivery.
           coalesce(p.price_review_required, false) AS price_pending,
           greatest(coalesce(p.min_quantity, 1), 1) AS min_quantity,
           CASE
             WHEN p.id IS NULL THEN 'unavailable'
             WHEN coalesce(p.is_active, true) = false OR coalesce(p.status, '') NOT IN ('available', 'active') THEN 'unavailable'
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
      'quantity', quantity, 'price', price, 'price_pending', price_pending,
      'line_total', CASE WHEN price_pending THEN 0 ELSE price * quantity END,
      'min_quantity', min_quantity, 'seller_id', seller_id, 'seller_name', seller_name,
      'problem', problem) ORDER BY seller_name, name), '[]'::jsonb),
    coalesce(jsonb_agg(jsonb_build_object('cart_item_id', cart_item_id, 'name', coalesce(name, 'Item'),
      'problem', problem, 'min_quantity', min_quantity, 'quantity', quantity)) FILTER (WHERE problem IS NOT NULL), '[]'::jsonb),
    sum(CASE WHEN price_pending THEN 0 ELSE price * quantity END) FILTER (WHERE problem IS NULL),
    sum(quantity) FILTER (WHERE problem IS NULL),
    array_agg(DISTINCT seller_id) FILTER (WHERE problem IS NULL AND seller_id IS NOT NULL),
    md5(string_agg(cart_item_id::text || ':' || coalesce(product_id::text, '-') || ':' || coalesce(variant_id::text, '-')
        || ':' || coalesce(quantity, 0)::text || ':' || coalesce(price, 0)::text || ':' || price_pending::text, ',' ORDER BY cart_item_id)),
    count(*) FILTER (WHERE problem IS NULL AND price_pending)
  INTO v_lines, v_problems, v_subtotal, v_units, v_sellers, v_hash, v_pending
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
    'pending_count', v_pending,
    'cart_hash', md5(v_hash || ':' || v_fee::text)
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.whatsapp_place_cod_order(p_user_id uuid, p_cart_hash text)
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
           bool_or((l ->> 'price_pending')::boolean) AS pending,
           jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
             'product_id', l ->> 'product_id',
             'quantity', (l ->> 'quantity')::integer,
             'price', CASE WHEN (l ->> 'price_pending')::boolean THEN '0' ELSE l ->> 'price' END,
             'price_pending', CASE WHEN (l ->> 'price_pending')::boolean THEN true END,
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
      true, CASE WHEN v_seller.pending THEN 'Placed on WhatsApp. Some prices are set at delivery (cash).'
                 ELSE 'Placed on WhatsApp' END)
    RETURNING id, order_number INTO v_order_id, v_order_number;

    INSERT INTO seller_notifications (seller_id, type, order_id, message, status)
    VALUES (v_seller.seller_id, 'new_order', v_order_id, 'New order received: ' || v_order_number, 'unread');

    v_orders := v_orders || jsonb_build_object(
      'id', v_order_id, 'order_number', v_order_number, 'seller_id', v_seller.seller_id,
      'seller_name', v_seller.seller_name, 'total_amount', v_seller.subtotal,
      'delivery_fee', CASE WHEN v_seller.seller_id = v_farthest THEN v_fee ELSE 0 END,
      'price_pending', coalesce(v_seller.pending, false));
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
    'total', (v_preview ->> 'total')::numeric,
    'pending_count', coalesce((v_preview ->> 'pending_count')::integer, 0));
END;
$function$;

-- Self-test, inside this transaction.
DO $$
DECLARE
  v_retailer uuid;
  v_preview jsonb;
  v_placed jsonb;
  v_bad integer;
BEGIN
  IF has_function_privilege('authenticated', 'public.whatsapp_place_cod_order(uuid, text)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.whatsapp_checkout_preview(uuid)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.whatsapp_place_cod_order(uuid, text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'self-test: grants changed';
  END IF;
  -- Every line of every retailer cart: pending lines total 0, others price x qty.
  FOR v_retailer IN SELECT DISTINCT retailer_id FROM cart_items LOOP
    v_preview := public.whatsapp_checkout_preview(v_retailer);
    SELECT count(*) INTO v_bad FROM jsonb_array_elements(coalesce(v_preview -> 'lines', '[]'::jsonb)) l
    WHERE ((l ->> 'price_pending')::boolean AND (l ->> 'line_total')::numeric <> 0)
       OR (NOT (l ->> 'price_pending')::boolean
           AND (l ->> 'line_total')::numeric <> (l ->> 'price')::numeric * (l ->> 'quantity')::numeric);
    IF v_bad > 0 THEN RAISE EXCEPTION 'self-test: line totals wrong for a cart'; END IF;
  END LOOP;
  -- One full placement, rolled back by the inner block.
  v_preview := NULL;
  FOR v_retailer IN
    SELECT c.retailer_id FROM cart_items c JOIN profiles p ON p.id = c.retailer_id
    WHERE p.role = 'retailer' AND p.latitude IS NOT NULL GROUP BY c.retailer_id
    ORDER BY bool_or(EXISTS (SELECT 1 FROM products pr WHERE pr.id = c.product_id AND pr.price_review_required)) DESC
  LOOP
    v_preview := public.whatsapp_checkout_preview(v_retailer);
    EXIT WHEN v_preview ->> 'status' = 'ok';
  END LOOP;
  IF v_preview IS NULL OR v_preview ->> 'status' <> 'ok' THEN
    RAISE EXCEPTION 'self-test: no cart that can be ordered; placement not exercised';
  END IF;
  BEGIN
    v_placed := public.whatsapp_place_cod_order(v_retailer, v_preview ->> 'cart_hash');
    IF v_placed ->> 'status' <> 'placed'
       OR (SELECT sum(total_amount) + sum(delivery_fee) FROM orders
            WHERE master_order_id = (v_placed ->> 'master_order_id')::uuid) <> (v_preview ->> 'total')::numeric
       OR EXISTS (SELECT 1 FROM orders o, jsonb_array_elements(o.items) i
                  WHERE o.master_order_id = (v_placed ->> 'master_order_id')::uuid
                    AND (i ->> 'price_pending')::boolean AND (i ->> 'price') <> '0')
       OR (SELECT count(*) FROM orders o, jsonb_array_elements(o.items) i
            WHERE o.master_order_id = (v_placed ->> 'master_order_id')::uuid AND (i ->> 'price_pending')::boolean)
          <> (v_preview ->> 'pending_count')::integer THEN
      RAISE EXCEPTION 'self-test: placement wrong: % / %', v_placed, v_preview;
    END IF;
    RAISE EXCEPTION 'self_test_rollback %', coalesce(v_preview ->> 'pending_count', '0');
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE 'self_test_rollback%' THEN RAISE; END IF;
    RAISE NOTICE 'self-test placement ok (rolled back), pending lines: %', split_part(SQLERRM, ' ', 2);
  END;
END $$;

COMMIT;
