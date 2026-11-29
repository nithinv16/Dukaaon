-- Hotfix 20261120_order_changes_whatsapp
--
-- 1. Retailers may cancel or edit their own order until it is picked up by the
--    delivery partner (previously the app allowed cancel only while 'pending'
--    or 'placed', and the database allowed anything because of the blanket
--    "Authenticated users can update orders" policy).
--      - public.retailer_order_changeable(order_id): true while the order is
--        pending/placed/confirmed/accepted/processing AND no delivery batch for
--        its master order has been picked up.
--      - public.retailer_edit_order(order_id, items): replaces the order's items.
--        Prices, names and units are re-read from products/product_variants on
--        the server; the client sends only product ids and quantities. Cash /
--        COD / credit orders only (an online-paid order's amount is fixed).
--        Updates the order total, the master order totals, and tells the seller.
--      - trigger enforce_retailer_order_changes on orders: the buyer can no
--        longer cancel after pickup, cancel a paid order, or write items /
--        total_amount / delivery_fee directly (edits must use the function).
--        Sellers, delivery partners, anon and service_role are not affected.
-- 2. WhatsApp on/off switch: user_notification_settings.whatsapp_enabled
--    (default true, so everyone stays opted in).
--
-- Single transaction. Preflight aborts on drift; postcheck aborts if anything
-- did not take effect. Rollback: 99_rollback.sql.

BEGIN;

-- ---------------------------------------------------------------- preflight
DO $pre$
BEGIN
  IF to_regprocedure('public.retailer_order_changeable(uuid)') IS NOT NULL
     OR to_regprocedure('public.retailer_edit_order(uuid,jsonb)') IS NOT NULL
     OR to_regprocedure('public.enforce_retailer_order_changes()') IS NOT NULL THEN
    RAISE EXCEPTION 'preflight: hotfix objects already exist';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema='public' AND table_name='user_notification_settings'
               AND column_name='whatsapp_enabled') THEN
    RAISE EXCEPTION 'preflight: user_notification_settings.whatsapp_enabled already exists';
  END IF;
  IF (SELECT count(*) FROM information_schema.columns
      WHERE table_schema='public' AND table_name='orders'
        AND column_name IN ('user_id','seller_id','master_order_id','status','items','total_amount',
                            'delivery_fee','payment_status','payment_method','updated_at')) <> 10 THEN
    RAISE EXCEPTION 'preflight: orders columns differ from the snapshot';
  END IF;
  IF (SELECT count(*) FROM information_schema.columns
      WHERE table_schema='public' AND table_name='delivery_batches'
        AND column_name IN ('master_order_id','status','actual_pickup_time')) <> 3 THEN
    RAISE EXCEPTION 'preflight: delivery_batches columns differ from the snapshot';
  END IF;
  IF to_regclass('public.user_notification_settings') IS NULL THEN
    RAISE EXCEPTION 'preflight: user_notification_settings missing';
  END IF;
END
$pre$;

-- ------------------------------------------------- 1a. changeable-before-pickup
CREATE FUNCTION public.retailer_order_changeable(p_order_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $fn$
  SELECT EXISTS (
    SELECT 1
    FROM public.orders o
    WHERE o.id = p_order_id
      AND o.status IN ('pending', 'placed', 'confirmed', 'accepted', 'processing')
      AND NOT EXISTS (
        SELECT 1 FROM public.delivery_batches b
        WHERE o.master_order_id IS NOT NULL
          AND b.master_order_id = o.master_order_id
          AND (b.status IN ('picked_up', 'in_transit', 'delivered') OR b.actual_pickup_time IS NOT NULL)
      )
  );
$fn$;

ALTER FUNCTION public.retailer_order_changeable(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.retailer_order_changeable(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.retailer_order_changeable(uuid) TO authenticated, service_role;

-- ---------------------------------------------------------- 1b. guard trigger
-- Deliberately NOT security definer: current_user identifies privileged
-- callers (postgres-owned SECURITY DEFINER functions such as
-- retailer_edit_order run as postgres and pass), like
-- enforce_payment_status_authority.
CREATE FUNCTION public.enforce_retailer_order_changes()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $fn$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF current_user IN ('postgres', 'supabase_admin', 'service_role') THEN
    RETURN NEW;
  END IF;
  -- Only the buyer is restricted here; sellers and delivery partners are not.
  IF v_uid IS NULL OR v_uid IS DISTINCT FROM OLD.user_id OR v_uid IS NOT DISTINCT FROM OLD.seller_id THEN
    RETURN NEW;
  END IF;

  IF NEW.items IS DISTINCT FROM OLD.items
     OR NEW.total_amount IS DISTINCT FROM OLD.total_amount
     OR NEW.delivery_fee IS DISTINCT FROM OLD.delivery_fee THEN
    RAISE EXCEPTION 'ORDER_EDIT_REQUIRES_FUNCTION: order contents can only be changed with retailer_edit_order()'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF NEW.status = 'cancelled' AND OLD.status IS DISTINCT FROM 'cancelled' THEN
    IF OLD.payment_status = 'paid' THEN
      RAISE EXCEPTION 'ORDER_PAID: a paid order is cancelled by support'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NOT public.retailer_order_changeable(OLD.id) THEN
      RAISE EXCEPTION 'ORDER_PICKED_UP: the order can no longer be cancelled'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  RETURN NEW;
END;
$fn$;

CREATE TRIGGER trg_enforce_retailer_order_changes
  BEFORE UPDATE ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.enforce_retailer_order_changes();

-- ------------------------------------------------------------- 1c. edit order
-- p_items: [{ "product_id": uuid, "quantity": int, "variant_id": uuid? }, ...]
-- Returns the new goods total (orders.total_amount; delivery_fee is unchanged).
CREATE FUNCTION public.retailer_edit_order(p_order_id uuid, p_items jsonb)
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

-- Owned by postgres so its UPDATE passes enforce_retailer_order_changes.
ALTER FUNCTION public.retailer_edit_order(uuid, jsonb) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.retailer_edit_order(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.retailer_edit_order(uuid, jsonb) TO authenticated, service_role;

-- ---------------------------------------------------- 2. WhatsApp on/off switch
ALTER TABLE public.user_notification_settings
  ADD COLUMN whatsapp_enabled boolean NOT NULL DEFAULT true;

-- ---------------------------------------------------------------- postcheck
DO $post$
BEGIN
  IF to_regprocedure('public.retailer_order_changeable(uuid)') IS NULL
     OR to_regprocedure('public.retailer_edit_order(uuid,jsonb)') IS NULL
     OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_enforce_retailer_order_changes'
                    AND tgrelid = 'public.orders'::regclass) THEN
    RAISE EXCEPTION 'postcheck: order functions or trigger missing';
  END IF;
  IF has_function_privilege('anon', 'public.retailer_edit_order(uuid,jsonb)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.retailer_edit_order(uuid,jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION 'postcheck: retailer_edit_order grants wrong';
  END IF;
  IF (SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE oid = 'public.retailer_edit_order(uuid,jsonb)'::regprocedure) <> 'postgres' THEN
    RAISE EXCEPTION 'postcheck: retailer_edit_order must be owned by postgres';
  END IF;
  IF EXISTS (SELECT 1 FROM public.user_notification_settings WHERE whatsapp_enabled IS DISTINCT FROM true) THEN
    RAISE EXCEPTION 'postcheck: whatsapp_enabled did not default to true';
  END IF;
END
$post$;

COMMIT;
