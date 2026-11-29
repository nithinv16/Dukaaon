-- Fix for retailer_edit_order: products without a variant failed with
-- 'record "v_variant" is not assigned yet'. Same function, plain variables.
-- Signature, owner and grants are unchanged (CREATE OR REPLACE keeps them).
BEGIN;
CREATE OR REPLACE FUNCTION public.retailer_edit_order(p_order_id uuid, p_items jsonb)
RETURNS numeric
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_order public.orders%ROWTYPE;
  v_entry jsonb;
  v_product record;
  v_variant_id uuid;
  v_variant_sku text;
  v_variant_details text;
  v_variant_price numeric;
  v_qty integer;
  v_min integer;
  v_price numeric;
  v_items jsonb := '[]'::jsonb;
  v_total numeric := 0;
  v_seen text[] := ARRAY[]::text[];
  v_key text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'NOT_SIGNED_IN' USING ERRCODE = 'insufficient_privilege';
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND OR v_order.user_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'ORDER_NOT_FOUND' USING ERRCODE = 'no_data_found';
  END IF;
  IF NOT public.retailer_order_changeable(p_order_id) THEN
    RAISE EXCEPTION 'ORDER_PICKED_UP: the order can no longer be changed' USING ERRCODE = 'check_violation';
  END IF;
  IF coalesce(v_order.payment_method, 'cod') NOT IN ('cod', 'cash', 'credit') OR v_order.payment_status = 'paid' THEN
    RAISE EXCEPTION 'ORDER_NOT_CASH: only cash on delivery orders can be edited' USING ERRCODE = 'check_violation';
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'ORDER_EMPTY: cancel the order instead of removing every item' USING ERRCODE = 'check_violation';
  END IF;
  IF jsonb_array_length(p_items) > 200 THEN
    RAISE EXCEPTION 'ORDER_TOO_LARGE' USING ERRCODE = 'check_violation';
  END IF;

  FOR v_entry IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    IF NOT (v_entry ? 'product_id') OR NOT (v_entry ? 'quantity') THEN
      RAISE EXCEPTION 'ITEM_INVALID' USING ERRCODE = 'check_violation';
    END IF;
    v_qty := (v_entry->>'quantity')::integer;

    SELECT id, name, unit, price, seller_id, status, is_active,
           greatest(coalesce(min_quantity, 1), coalesce(min_order_quantity, 1), 1) AS min_qty
      INTO v_product
      FROM public.products WHERE id = (v_entry->>'product_id')::uuid;
    IF NOT FOUND OR v_product.seller_id IS DISTINCT FROM v_order.seller_id THEN
      RAISE EXCEPTION 'ITEM_NOT_FROM_SELLER' USING ERRCODE = 'check_violation';
    END IF;
    IF v_product.is_active IS FALSE OR coalesce(v_product.status, 'available') NOT IN ('available', 'active') THEN
      RAISE EXCEPTION 'ITEM_UNAVAILABLE: %', v_product.name USING ERRCODE = 'check_violation';
    END IF;
    v_min := v_product.min_qty;
    IF v_qty IS NULL OR v_qty < v_min OR v_qty > 100000 THEN
      RAISE EXCEPTION 'ITEM_QUANTITY: % needs at least %', v_product.name, v_min USING ERRCODE = 'check_violation';
    END IF;

    v_price := v_product.price;
    v_variant_id := NULL;
    v_variant_sku := NULL;
    v_variant_details := NULL;
    v_variant_price := NULL;
    IF v_entry ? 'variant_id' AND nullif(v_entry->>'variant_id', '') IS NOT NULL THEN
      SELECT id, price, sku, concat_ws(' ', variant_value, variant_type)
        INTO v_variant_id, v_variant_price, v_variant_sku, v_variant_details
        FROM public.product_variants
       WHERE id = (v_entry->>'variant_id')::uuid AND product_id = v_product.id AND is_active IS NOT FALSE;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'ITEM_VARIANT_INVALID: %', v_product.name USING ERRCODE = 'check_violation';
      END IF;
      v_price := coalesce(v_variant_price, v_product.price);
    END IF;

    v_key := v_product.id::text || ':' || coalesce(v_entry->>'variant_id', '');
    IF v_key = ANY (v_seen) THEN
      RAISE EXCEPTION 'ITEM_DUPLICATE: %', v_product.name USING ERRCODE = 'check_violation';
    END IF;
    v_seen := v_seen || v_key;

    -- Same shape as the items the app writes at checkout.
    v_items := v_items || jsonb_strip_nulls(jsonb_build_object(
      'product_id', v_product.id,
      'name', v_product.name,
      'unit', v_product.unit,
      'price', v_price::text,
      'quantity', v_qty,
      'variant_id', v_variant_id,
      'variant_sku', v_variant_sku,
      'variant_details', v_variant_details
    ));
    v_total := v_total + v_price * v_qty;
  END LOOP;

  UPDATE public.orders
     SET items = v_items,
         total_amount = round(v_total, 2),
         updated_at = now()
   WHERE id = p_order_id;

  IF v_order.master_order_id IS NOT NULL THEN
    UPDATE public.master_orders m
       SET total_amount = t.goods,
           grand_total = t.goods + coalesce(m.delivery_fee, 0),
           updated_at = now()
      FROM (SELECT coalesce(sum(total_amount), 0) AS goods
              FROM public.orders
             WHERE master_order_id = v_order.master_order_id
               AND status NOT IN ('cancelled', 'rejected')) t
     WHERE m.id = v_order.master_order_id;
  END IF;

  INSERT INTO public.seller_notifications (seller_id, type, order_id, message, status)
  VALUES (v_order.seller_id, 'order_updated', p_order_id,
          'The retailer changed order #' || coalesce(v_order.order_number, p_order_id::text)
            || '. New total: Rs ' || round(v_total, 2)::text,
          'unread');

  RETURN round(v_total, 2);
END;
$fn$;

ALTER FUNCTION public.retailer_edit_order(uuid, jsonb) OWNER TO postgres;
COMMIT;
