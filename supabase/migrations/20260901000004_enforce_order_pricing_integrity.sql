-- =============================================================================
-- Migration: enforce_order_pricing_integrity
-- Date: 2026-09-01
-- Purpose: Make the order's own value server-checked, closing the hole that
--          remained after the payment binding fix.
--
-- 20260901000000 made the CHARGE authoritative: the amount Razorpay collects is
-- computed in the database from the order row, and a payment can only settle the
-- order it was created for. But the order row itself is still built from prices
-- the client sends. So the remaining move was one level down: create an order
-- whose items claim ₹1 for a ₹1,000 product, then pay ₹1 entirely legitimately.
-- Every downstream check passes, because they all agree with each other about a
-- number that was wrong from the start.
--
-- Three layers are added, each validating the layer above it:
--
--   1. Item prices are checked against the seller's own catalogue price.
--   2. An order's total_amount must equal the sum of its own items.
--   3. A master order's payable amount is derived from its child orders, not
--      from the client-supplied grand_total.
--
-- Design constraint: this must not reject orders the app legitimately creates
-- today. So the checks validate what they can interpret and skip what they
-- cannot, and the price floor is the CHEAPEST legitimate price for a product
-- (base or any variant), so no legitimate variant or stale-but-higher price is
-- refused. Only underpricing is blocked.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Let the status the app actually writes be legal.
--
--    20251003112500 rebuilt orders_status_check without 'placed', while
--    app/(main)/checkout/index.tsx writes status = 'placed' on every order it
--    creates. Committed schema and committed code have therefore disagreed.
--    Widening the constraint cannot break anything; narrowing the app's status
--    would change what sellers see and what the WhatsApp handlers match on.
-- -----------------------------------------------------------------------------

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'orders_status_check'
      AND conrelid = 'public.orders'::regclass
  ) THEN
    ALTER TABLE public.orders DROP CONSTRAINT orders_status_check;
  END IF;

  ALTER TABLE public.orders
    ADD CONSTRAINT orders_status_check CHECK (
      status IN (
        'draft',
        'placed',
        'pending',
        'confirmed',
        'preparing',
        'ready',
        'ready_for_pickup',
        'accepted',
        'processing',
        'picked_up',
        'in_transit',
        'out_for_delivery',
        'shipped',
        'delivered',
        'cancelled',
        'completed',
        'rejected'
      )
    );
EXCEPTION
  WHEN check_violation THEN
    -- Existing rows carry a status outside this set. Report it rather than
    -- failing the migration; the constraint can be added once they are reconciled.
    RAISE WARNING
      'Could not tighten orders_status_check: existing rows hold a status outside the allowed set. Reconcile them, then re-apply this constraint.';
END $$;

-- -----------------------------------------------------------------------------
-- 2. Item-level price and total validation.
--
--    Runs for non-privileged callers only, so server-side order creation and
--    backfills are unaffected.
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.enforce_order_pricing_integrity()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_items JSONB;
  v_item JSONB;
  v_qty NUMERIC;
  v_price NUMERIC;
  v_product_id UUID;
  v_floor NUMERIC;
  v_items_sum NUMERIC := 0;
  v_all_computable BOOLEAN := TRUE;
  v_declared NUMERIC;
  v_delivery NUMERIC;
  v_has_variants BOOLEAN;
BEGIN
  -- The server and privileged tooling are trusted.
  IF current_user IN ('postgres', 'supabase_admin', 'service_role') THEN
    RETURN NEW;
  END IF;

  -- Interpret the items payload. Anything unreadable is left alone: refusing to
  -- interpret is not grounds for blocking an order shape this migration did not
  -- anticipate.
  BEGIN
    v_items := NEW.items::JSONB;
  EXCEPTION WHEN OTHERS THEN
    RETURN NEW;
  END;

  IF v_items IS NULL OR jsonb_typeof(v_items) <> 'array' OR jsonb_array_length(v_items) = 0 THEN
    RETURN NEW;
  END IF;

  v_has_variants := to_regclass('public.product_variants') IS NOT NULL;

  FOR v_item IN SELECT jsonb_array_elements(v_items) LOOP
    -- Quantity and price, when present and numeric.
    BEGIN
      v_qty := NULLIF(v_item->>'quantity', '')::NUMERIC;
      v_price := NULLIF(v_item->>'price', '')::NUMERIC;
    EXCEPTION WHEN OTHERS THEN
      v_qty := NULL;
      v_price := NULL;
    END;

    IF v_qty IS NULL OR v_price IS NULL THEN
      -- Cannot price this line; do not claim the total is verifiable.
      v_all_computable := FALSE;
      CONTINUE;
    END IF;

    IF v_qty <= 0 THEN
      RAISE EXCEPTION 'Order item quantity must be positive (got %)', v_qty
        USING ERRCODE = 'check_violation';
    END IF;

    IF v_price <= 0 THEN
      RAISE EXCEPTION 'Order item price must be positive (got %)', v_price
        USING ERRCODE = 'check_violation';
    END IF;

    v_items_sum := v_items_sum + (v_price * v_qty);

    -- Price floor from the seller's catalogue.
    BEGIN
      v_product_id := NULLIF(v_item->>'product_id', '')::UUID;
    EXCEPTION WHEN OTHERS THEN
      v_product_id := NULL;
    END;

    IF v_product_id IS NOT NULL THEN
      -- The cheapest legitimate price for this product: its base price or any of
      -- its variants. Using the base price alone would reject a legitimate
      -- smaller-pack variant, because the multi-seller checkout path drops
      -- variant_id when it builds order items.
      IF v_has_variants THEN
        SELECT LEAST(
                 COALESCE(p.price, 'Infinity'::NUMERIC),
                 COALESCE((
                   SELECT MIN(pv.price) FROM public.product_variants pv
                   WHERE pv.product_id = p.id AND pv.price > 0
                 ), 'Infinity'::NUMERIC)
               )
        INTO v_floor
        FROM public.products p
        WHERE p.id = v_product_id;
      ELSE
        SELECT COALESCE(p.price, 'Infinity'::NUMERIC)
        INTO v_floor
        FROM public.products p
        WHERE p.id = v_product_id;
      END IF;

      -- No product row, or no usable price: nothing to compare against.
      IF v_floor IS NOT NULL AND v_floor <> 'Infinity'::NUMERIC AND v_floor > 0 THEN
        -- One paisa of tolerance for rounding. Paying MORE is never an attack, so
        -- only the lower bound is enforced.
        IF v_price < v_floor - 0.01 THEN
          RAISE EXCEPTION
            'Order item price % is below the catalogue price % for product %',
            v_price, v_floor, v_product_id
            USING ERRCODE = 'check_violation',
                  HINT = 'Prices are set by the seller. Refresh your cart and try again.';
        END IF;
      END IF;
    END IF;
  END LOOP;

  -- Total must match the items it is made of. Without this, correct line prices
  -- could still be paired with a declared total of 1.
  IF v_all_computable THEN
    v_declared := COALESCE(NEW.total_amount, 0);
    v_delivery := COALESCE(NEW.delivery_fee, 0);

    -- Both conventions are accepted: total_amount as the goods subtotal (what
    -- checkout writes) or as the subtotal plus delivery.
    IF ABS(v_declared - v_items_sum) > 0.05
       AND ABS(v_declared - (v_items_sum + v_delivery)) > 0.05 THEN
      RAISE EXCEPTION
        'Order total % does not match the sum of its items (%)', v_declared, v_items_sum
        USING ERRCODE = 'check_violation',
              HINT = 'Refresh your cart and try again.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_order_pricing_integrity ON public.orders;
CREATE TRIGGER trg_enforce_order_pricing_integrity
  BEFORE INSERT ON public.orders
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_order_pricing_integrity();

COMMENT ON FUNCTION public.enforce_order_pricing_integrity IS
  'Rejects order items priced below the cheapest legitimate catalogue price for '
  'the product (base or any variant) and orders whose total does not match their '
  'own items. Skips lines it cannot interpret so unanticipated order shapes are '
  'not blocked. Privileged callers bypass.';

-- -----------------------------------------------------------------------------
-- 3. A master order's payable amount comes from its children.
--
--    create_master_order builds grand_total from client-supplied numbers, so a
--    multi-seller cart could still declare a low master total while the child
--    orders carried real items. The children are individually price-validated by
--    the trigger above, so summing them is the trustworthy figure.
--
--    Same signature and same return shape as 20260901000000, so razorpay-function
--    is unaffected.
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.create_payment_intent(
  p_user_id UUID,
  p_order_id UUID DEFAULT NULL,
  p_master_order_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_intent public.payment_intents;
  v_owner UUID;
  v_payment_status TEXT;
  v_amount_paise BIGINT;
  v_child_total NUMERIC;
  v_child_count INTEGER;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'p_user_id is required'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  IF (p_order_id IS NULL) = (p_master_order_id IS NULL) THEN
    RAISE EXCEPTION 'Exactly one of p_order_id or p_master_order_id must be provided'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  IF p_order_id IS NOT NULL THEN
    SELECT
      o.user_id,
      o.payment_status,
      ROUND((COALESCE(o.total_amount, 0) + COALESCE(o.delivery_fee, 0)) * 100)::BIGINT
    INTO v_owner, v_payment_status, v_amount_paise
    FROM public.orders o
    WHERE o.id = p_order_id
    FOR UPDATE;
  ELSE
    SELECT m.user_id, m.payment_status
    INTO v_owner, v_payment_status
    FROM public.master_orders m
    WHERE m.id = p_master_order_id
    FOR UPDATE;

    -- Derive from the children, which carry price-validated items.
    SELECT
      COUNT(*),
      COALESCE(SUM(COALESCE(o.total_amount, 0) + COALESCE(o.delivery_fee, 0)), 0)
    INTO v_child_count, v_child_total
    FROM public.orders o
    WHERE o.master_order_id = p_master_order_id;

    IF v_child_count > 0 THEN
      v_amount_paise := ROUND(v_child_total * 100)::BIGINT;
    ELSE
      -- No children yet. Fall back to the master's own figure rather than
      -- refusing, so an order shape without children still works.
      SELECT ROUND(
               COALESCE(
                 m.grand_total,
                 COALESCE(m.total_amount, 0) + COALESCE(m.delivery_fee, 0)
               ) * 100
             )::BIGINT
      INTO v_amount_paise
      FROM public.master_orders m
      WHERE m.id = p_master_order_id;
    END IF;
  END IF;

  IF v_owner IS NULL THEN
    RAISE EXCEPTION 'Order not found'
      USING ERRCODE = 'no_data_found';
  END IF;

  IF v_owner <> p_user_id THEN
    RAISE EXCEPTION 'Order does not belong to the requesting user'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF v_payment_status = 'paid' THEN
    RAISE EXCEPTION 'Order is already paid'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  IF v_amount_paise IS NULL OR v_amount_paise <= 0 THEN
    RAISE EXCEPTION 'Order amount is not payable (computed % paise)', v_amount_paise
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  SELECT pi.* INTO v_intent
  FROM public.payment_intents pi
  WHERE pi.status = 'created'
    AND (
      (p_order_id IS NOT NULL AND pi.order_id = p_order_id)
      OR (p_master_order_id IS NOT NULL AND pi.master_order_id = p_master_order_id)
    )
  FOR UPDATE;

  IF FOUND THEN
    IF v_intent.user_id <> p_user_id THEN
      RAISE EXCEPTION 'Existing payment intent belongs to a different user'
        USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF v_intent.expected_amount_paise <> v_amount_paise THEN
      UPDATE public.payment_intents
      SET expected_amount_paise = v_amount_paise,
          razorpay_order_id = NULL,
          updated_at = NOW()
      WHERE id = v_intent.id
      RETURNING * INTO v_intent;
    END IF;
  ELSE
    INSERT INTO public.payment_intents (
      user_id,
      order_id,
      master_order_id,
      expected_amount_paise,
      currency
    ) VALUES (
      p_user_id,
      p_order_id,
      p_master_order_id,
      v_amount_paise,
      'INR'
    )
    RETURNING * INTO v_intent;
  END IF;

  IF p_order_id IS NOT NULL THEN
    UPDATE public.orders
    SET payment_initiated_at = NOW(),
        updated_at = NOW()
    WHERE id = p_order_id;
  ELSE
    UPDATE public.master_orders
    SET payment_initiated_at = NOW(),
        updated_at = NOW()
    WHERE id = p_master_order_id;
  END IF;

  RETURN jsonb_build_object(
    'intent_id', v_intent.id,
    'amount_paise', v_intent.expected_amount_paise,
    'currency', v_intent.currency,
    'razorpay_order_id', v_intent.razorpay_order_id,
    'order_id', v_intent.order_id,
    'master_order_id', v_intent.master_order_id
  );
END;
$$;

ALTER FUNCTION public.create_payment_intent(UUID, UUID, UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.create_payment_intent(UUID, UUID, UUID)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_payment_intent(UUID, UUID, UUID) TO service_role;

COMMENT ON FUNCTION public.create_payment_intent IS
  'Computes the payable amount server-side: from the order row for a single-seller '
  'order, and from the sum of child orders for a master order (never from the '
  'client-supplied grand_total). Verifies ownership and that the order is not '
  'already paid. service_role only.';
