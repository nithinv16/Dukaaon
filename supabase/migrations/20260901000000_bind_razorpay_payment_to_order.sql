-- =============================================================================
-- Migration: bind_razorpay_payment_to_order
-- Date: 2026-09-01
-- Purpose: Close the underpayment and cross-order replay holes in the online
--          payment flow.
--
-- The hole being closed
-- ---------------------
-- Before this migration the two halves of a payment were never tied together:
--
--   1. `razorpay-function` created a Razorpay order using an amount supplied by
--      the caller, with a caller-supplied receipt. Nothing recorded which
--      internal order that Razorpay order was for.
--   2. `verify-razorpay-payment` proved two things *separately*: the HMAC over
--      `razorpay_order_id|razorpay_payment_id` was genuine, and the internal
--      order named in the request belonged to the caller. It never checked that
--      the genuine payment was the payment *for that order*.
--   3. `mark_order_paid` then flipped `payment_status` to 'paid' using the
--      order id from the request, and only afterwards inserted the
--      `payment_transactions` row with `ON CONFLICT DO NOTHING`.
--
-- Two consequences followed, both reachable by an ordinary authenticated buyer:
--
--   * Underpayment. Create a 50,000 order, ask for a Razorpay order of 1,
--     pay 1, then submit the genuine triple together with the 50,000 order id.
--     Every individual check passed and the order was marked paid.
--   * Cross-order replay. One genuine triple could be submitted repeatedly
--     against different orders the same buyer owned. Because the status update
--     ran *before* the conflicting transaction insert, each replay marked
--     another order paid while the duplicate transaction row was silently
--     dropped.
--
-- The fix
-- -------
-- Introduce `payment_intents` as the single binding between an internal order,
-- the amount the server itself computed for it, and the Razorpay order id that
-- was created to collect exactly that amount. After this migration:
--
--   * The amount is derived from the order row inside the database. A caller
--     cannot propose, influence or round it.
--   * Settlement resolves the target order *from the Razorpay order id* via the
--     intent. The caller no longer names the order being paid, so choosing a
--     different one is not expressible.
--   * The captured amount and currency must equal the intent exactly.
--   * The idempotency claim happens BEFORE any paid write, so a replay can
--     never flip a second order.
--
-- Ordering note for deployment: apply this migration together with the updated
-- `razorpay-function` and `verify-razorpay-payment`. `mark_order_paid` is
-- retired here and now raises, so an older deployed function fails closed
-- (payments stop) rather than continuing to settle unbound payments.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. payment_intents — the binding record.
--
--    Exactly one of order_id / master_order_id is set, matching the two order
--    shapes the app creates (single-seller `orders` row, multi-seller
--    `master_orders` row with child `orders`).
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.payment_intents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  order_id UUID REFERENCES public.orders(id) ON DELETE CASCADE,
  master_order_id UUID REFERENCES public.master_orders(id) ON DELETE CASCADE,

  -- Server-computed, in the smallest currency unit. Never client-supplied.
  expected_amount_paise BIGINT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'INR',

  -- Razorpay side of the binding.
  razorpay_order_id TEXT,
  razorpay_payment_id TEXT,
  settled_amount_paise BIGINT,

  status TEXT NOT NULL DEFAULT 'created',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT payment_intents_amount_positive
    CHECK (expected_amount_paise > 0),
  CONSTRAINT payment_intents_status_valid
    CHECK (status IN ('created', 'paid')),
  CONSTRAINT payment_intents_exactly_one_target
    CHECK (
      (order_id IS NOT NULL AND master_order_id IS NULL)
      OR (order_id IS NULL AND master_order_id IS NOT NULL)
    )
);

-- One Razorpay order maps to exactly one intent. This index is what makes
-- "resolve the internal order from the Razorpay order id" well defined.
CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_intents_razorpay_order_id
  ON public.payment_intents (razorpay_order_id)
  WHERE razorpay_order_id IS NOT NULL;

-- A Razorpay payment can settle at most one intent, database-enforced. This is
-- the structural half of the replay fix: even a racing pair of calls cannot
-- apply the same payment to two orders.
CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_intents_razorpay_payment_id
  ON public.payment_intents (razorpay_payment_id)
  WHERE razorpay_payment_id IS NOT NULL;

-- At most one open intent per order, so retries reuse the same Razorpay order
-- instead of accumulating collectable orders for one cart.
CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_intents_open_order
  ON public.payment_intents (order_id)
  WHERE order_id IS NOT NULL AND status = 'created';

CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_intents_open_master_order
  ON public.payment_intents (master_order_id)
  WHERE master_order_id IS NOT NULL AND status = 'created';

CREATE INDEX IF NOT EXISTS idx_payment_intents_user_id
  ON public.payment_intents (user_id);

-- Clients never touch this table. RLS is enabled with no permissive policy, so
-- anon and authenticated are denied; service_role bypasses RLS and reaches it
-- only through the functions below.
ALTER TABLE public.payment_intents ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.payment_intents FROM PUBLIC;
REVOKE ALL ON TABLE public.payment_intents FROM anon;
REVOKE ALL ON TABLE public.payment_intents FROM authenticated;
GRANT ALL ON TABLE public.payment_intents TO service_role;

-- -----------------------------------------------------------------------------
-- 2. create_payment_intent — the ONLY place a payable amount is decided.
--
--    Computes the amount from the order row, verifies the order belongs to the
--    named user, refuses orders that are already paid, and returns an open
--    intent. Reuses an existing open intent so a retry does not create a second
--    Razorpay order; if the order total changed underneath, the amount is
--    corrected and the stale Razorpay binding is dropped so a fresh Razorpay
--    order is created for the corrected amount.
--
--    Ownership is re-checked here against p_user_id rather than trusted from
--    the caller, so this does not depend on the edge function having done it.
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.create_payment_intent(
  p_user_id UUID,
  p_order_id UUID DEFAULT NULL,
  p_master_order_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_intent public.payment_intents;
  v_owner UUID;
  v_payment_status TEXT;
  v_amount_paise BIGINT;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'p_user_id is required'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  IF (p_order_id IS NULL) = (p_master_order_id IS NULL) THEN
    RAISE EXCEPTION 'Exactly one of p_order_id or p_master_order_id must be provided'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  -- Lock the order row and compute the amount from it. `total_amount` holds the
  -- goods subtotal and `delivery_fee` the shipping component; the payable total
  -- is their sum. For master orders `grand_total` already carries that sum.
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
    SELECT
      m.user_id,
      m.payment_status,
      ROUND(
        COALESCE(
          m.grand_total,
          COALESCE(m.total_amount, 0) + COALESCE(m.delivery_fee, 0)
        ) * 100
      )::BIGINT
    INTO v_owner, v_payment_status, v_amount_paise
    FROM public.master_orders m
    WHERE m.id = p_master_order_id
    FOR UPDATE;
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

  -- Reuse an open intent for this order if one exists.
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
      -- The order total moved. Drop the stale Razorpay binding so a new
      -- Razorpay order is created for the corrected amount.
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

  -- Mark the payment as in flight. This is the same signal the stale-order
  -- cleanup job keys on, and it does not touch payment_status.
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

-- -----------------------------------------------------------------------------
-- 3. attach_razorpay_order — records which Razorpay order collects this intent.
--
--    Separate from creation because the Razorpay order id only exists after the
--    Razorpay API call succeeds. Rebinding an intent to a different Razorpay
--    order is refused: that would let one collectable amount be pointed at a
--    different payment after the fact.
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.attach_razorpay_order(
  p_intent_id UUID,
  p_razorpay_order_id TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_intent public.payment_intents;
BEGIN
  IF p_intent_id IS NULL OR COALESCE(BTRIM(p_razorpay_order_id), '') = '' THEN
    RAISE EXCEPTION 'p_intent_id and p_razorpay_order_id are required'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  SELECT pi.* INTO v_intent
  FROM public.payment_intents pi
  WHERE pi.id = p_intent_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment intent % not found', p_intent_id
      USING ERRCODE = 'no_data_found';
  END IF;

  IF v_intent.status <> 'created' THEN
    RAISE EXCEPTION 'Payment intent % is not open (status %)', p_intent_id, v_intent.status
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  IF v_intent.razorpay_order_id IS NOT NULL
     AND v_intent.razorpay_order_id <> p_razorpay_order_id THEN
    RAISE EXCEPTION 'Payment intent % is already bound to Razorpay order %',
      p_intent_id, v_intent.razorpay_order_id
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  BEGIN
    UPDATE public.payment_intents
    SET razorpay_order_id = p_razorpay_order_id,
        updated_at = NOW()
    WHERE id = p_intent_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'Razorpay order % is already bound to another payment intent',
      p_razorpay_order_id
      USING ERRCODE = 'insufficient_privilege';
  END;

  RETURN TRUE;
END;
$$;

-- -----------------------------------------------------------------------------
-- 4. settle_razorpay_payment — the ONLY writer of payment_status = 'paid'.
--
--    The caller passes what Razorpay reported, not what it wants to happen:
--    the Razorpay order id, the payment id, and the captured amount and
--    currency as read back from the Razorpay API. The target order comes from
--    the intent bound to that Razorpay order, so "which order gets paid" is not
--    a caller input.
--
--    Order of operations matters and is deliberate:
--      a. resolve + lock the intent by razorpay_order_id
--      b. verify amount and currency exactly
--      c. CLAIM the payment id on the intent (unique index enforced)
--      d. only then record the transaction and flip the order rows
--
--    Step (c) before (d) is the replay fix. Previously the flip came first and
--    the duplicate-detecting insert came second with ON CONFLICT DO NOTHING,
--    so each replay marked another order paid and then discarded the evidence.
--
--    p_expected_order_id / p_expected_master_order_id are optional cross-checks:
--    when the caller believes it knows the order, a disagreement with the
--    binding is treated as tampering rather than silently preferring one.
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.settle_razorpay_payment(
  p_razorpay_order_id TEXT,
  p_razorpay_payment_id TEXT,
  p_amount_paise BIGINT,
  p_currency TEXT DEFAULT 'INR',
  p_expected_order_id UUID DEFAULT NULL,
  p_expected_master_order_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_intent public.payment_intents;
  v_already_settled BOOLEAN := FALSE;
  v_transaction_order_id UUID;
BEGIN
  IF COALESCE(BTRIM(p_razorpay_order_id), '') = ''
     OR COALESCE(BTRIM(p_razorpay_payment_id), '') = '' THEN
    RAISE EXCEPTION 'p_razorpay_order_id and p_razorpay_payment_id are required'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  IF p_amount_paise IS NULL OR p_amount_paise <= 0 THEN
    RAISE EXCEPTION 'Captured amount must be a positive number of paise'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  -- (a) The binding decides the target order.
  SELECT pi.* INTO v_intent
  FROM public.payment_intents pi
  WHERE pi.razorpay_order_id = p_razorpay_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No payment intent is bound to Razorpay order %', p_razorpay_order_id
      USING ERRCODE = 'no_data_found';
  END IF;

  -- Optional cross-checks. A mismatch means the caller and the binding disagree
  -- about what is being paid, which is exactly the replay shape.
  IF p_expected_order_id IS NOT NULL
     AND v_intent.order_id IS DISTINCT FROM p_expected_order_id THEN
    RAISE EXCEPTION 'Razorpay order % is not bound to order %',
      p_razorpay_order_id, p_expected_order_id
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF p_expected_master_order_id IS NOT NULL
     AND v_intent.master_order_id IS DISTINCT FROM p_expected_master_order_id THEN
    RAISE EXCEPTION 'Razorpay order % is not bound to master order %',
      p_razorpay_order_id, p_expected_master_order_id
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- (b) Amount and currency must match what the server asked Razorpay to collect.
  IF UPPER(COALESCE(BTRIM(p_currency), 'INR')) <> UPPER(v_intent.currency) THEN
    RAISE EXCEPTION 'Currency mismatch for Razorpay order %: captured %, expected %',
      p_razorpay_order_id, p_currency, v_intent.currency
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  IF p_amount_paise <> v_intent.expected_amount_paise THEN
    RAISE EXCEPTION
      'Captured amount % paise does not match the % paise owed on this order',
      p_amount_paise, v_intent.expected_amount_paise
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  -- (c) Claim the payment BEFORE writing any paid state.
  IF v_intent.razorpay_payment_id IS NOT NULL THEN
    IF v_intent.razorpay_payment_id <> p_razorpay_payment_id THEN
      RAISE EXCEPTION 'This order was already settled by Razorpay payment %',
        v_intent.razorpay_payment_id
        USING ERRCODE = 'invalid_parameter_value';
    END IF;
    -- Same payment arriving again: idempotent retry, safe to continue so a
    -- half-finished settlement completes.
    v_already_settled := TRUE;
  ELSE
    BEGIN
      UPDATE public.payment_intents
      SET razorpay_payment_id = p_razorpay_payment_id,
          settled_amount_paise = p_amount_paise,
          status = 'paid',
          updated_at = NOW()
      WHERE id = v_intent.id
      RETURNING * INTO v_intent;
    EXCEPTION WHEN unique_violation THEN
      RAISE EXCEPTION 'Razorpay payment % has already been applied to another order',
        p_razorpay_payment_id
        USING ERRCODE = 'insufficient_privilege';
    END;
  END IF;

  -- (d) Record the transaction, then flip the order rows.
  --
  -- payment_transactions.order_id references orders(id) — the cleanup job in
  -- 20250128000000 relies on that cascade. So for a multi-seller payment the
  -- transaction is attached to a child order rather than the master order id,
  -- which is what the retired mark_order_paid wrote and which a foreign key
  -- would have rejected.
  IF v_intent.order_id IS NOT NULL THEN
    v_transaction_order_id := v_intent.order_id;
  ELSE
    SELECT o.id INTO v_transaction_order_id
    FROM public.orders o
    WHERE o.master_order_id = v_intent.master_order_id
    ORDER BY o.created_at, o.id
    LIMIT 1;
  END IF;

  -- The authoritative replay guard is the claim in step (c); this row is the
  -- accounting record. If a master order somehow has no child rows there is
  -- nothing valid to reference, and losing the record is preferable to failing a
  -- settlement for money that was genuinely captured.
  IF v_transaction_order_id IS NOT NULL THEN
    INSERT INTO public.payment_transactions (
      id,
      order_id,
      amount,
      status,
      transaction_id,
      payment_method,
      created_at,
      updated_at
    ) VALUES (
      gen_random_uuid(),
      v_transaction_order_id,
      (p_amount_paise::NUMERIC / 100),
      'completed',
      p_razorpay_payment_id,
      'razorpay',
      NOW(),
      NOW()
    )
    ON CONFLICT (transaction_id) WHERE transaction_id IS NOT NULL
    DO NOTHING;
  ELSE
    RAISE WARNING 'Settled payment % with no child order to attach the transaction record to (master order %)',
      p_razorpay_payment_id, v_intent.master_order_id;
  END IF;

  IF v_intent.order_id IS NOT NULL THEN
    UPDATE public.orders
    SET payment_status = 'paid',
        payment_initiated_at = NULL,
        updated_at = NOW()
    WHERE id = v_intent.order_id
      AND payment_status IS DISTINCT FROM 'paid';
  ELSE
    UPDATE public.master_orders
    SET payment_status = 'paid',
        payment_initiated_at = NULL,
        updated_at = NOW()
    WHERE id = v_intent.master_order_id
      AND payment_status IS DISTINCT FROM 'paid';

    UPDATE public.orders
    SET payment_status = 'paid',
        payment_initiated_at = NULL,
        updated_at = NOW()
    WHERE master_order_id = v_intent.master_order_id
      AND payment_status IS DISTINCT FROM 'paid';
  END IF;

  RETURN jsonb_build_object(
    'settled', TRUE,
    'already_settled', v_already_settled,
    'intent_id', v_intent.id,
    'order_id', v_intent.order_id,
    'master_order_id', v_intent.master_order_id,
    'amount_paise', p_amount_paise,
    'currency', v_intent.currency
  );
END;
$$;

-- -----------------------------------------------------------------------------
-- 5. Retire mark_order_paid.
--
--    Its signature carried no Razorpay order id, so it could not tell whether
--    the payment it was told about was the payment for the order it was told to
--    mark. That is precisely the vulnerability, and it is not fixable without
--    changing the contract.
--
--    It is kept as a raising stub rather than dropped so that an older deployed
--    edge function fails loudly and safely instead of hitting a
--    "function does not exist" error that reads like an infrastructure fault.
--    Either way no unbound settlement can occur.
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.mark_order_paid(
  p_order_id UUID DEFAULT NULL,
  p_master_order_id UUID DEFAULT NULL,
  p_razorpay_payment_id TEXT DEFAULT NULL,
  p_amount DECIMAL DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RAISE EXCEPTION
    'mark_order_paid is retired: it cannot bind a Razorpay payment to the amount owed on an order. Deploy the current verify-razorpay-payment function, which calls settle_razorpay_payment().'
    USING ERRCODE = 'insufficient_privilege';
END;
$$;

-- -----------------------------------------------------------------------------
-- 6. Privileges. Every function here is service_role only, so the edge
--    functions remain the sole entry point and no client can reach them.
-- -----------------------------------------------------------------------------

ALTER FUNCTION public.create_payment_intent(UUID, UUID, UUID) OWNER TO postgres;
ALTER FUNCTION public.attach_razorpay_order(UUID, TEXT) OWNER TO postgres;
ALTER FUNCTION public.settle_razorpay_payment(TEXT, TEXT, BIGINT, TEXT, UUID, UUID) OWNER TO postgres;
ALTER FUNCTION public.mark_order_paid(UUID, UUID, TEXT, DECIMAL) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.create_payment_intent(UUID, UUID, UUID)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.attach_razorpay_order(UUID, TEXT)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.settle_razorpay_payment(TEXT, TEXT, BIGINT, TEXT, UUID, UUID)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mark_order_paid(UUID, UUID, TEXT, DECIMAL)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.create_payment_intent(UUID, UUID, UUID)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.attach_razorpay_order(UUID, TEXT)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.settle_razorpay_payment(TEXT, TEXT, BIGINT, TEXT, UUID, UUID)
  TO service_role;

-- -----------------------------------------------------------------------------
-- 7. Documentation
-- -----------------------------------------------------------------------------

COMMENT ON TABLE public.payment_intents IS
  'Binds an internal order to the server-computed amount owed on it and to the '
  'Razorpay order created to collect exactly that amount. Settlement resolves '
  'the target order from razorpay_order_id, so a caller cannot choose which '
  'order a payment applies to. Clients have no access.';

COMMENT ON FUNCTION public.create_payment_intent IS
  'Computes the payable amount from the order row (never from caller input), '
  'verifies ownership and that the order is not already paid, and returns an '
  'open payment intent. Reuses an open intent so retries do not create extra '
  'collectable Razorpay orders. service_role only.';

COMMENT ON FUNCTION public.attach_razorpay_order IS
  'Binds a created Razorpay order id to an open payment intent. Rebinding to a '
  'different Razorpay order is refused. service_role only.';

COMMENT ON FUNCTION public.settle_razorpay_payment IS
  'The ONLY authorized path to payment_status = ''paid''. Resolves the order '
  'from the Razorpay order id via payment_intents, requires the captured amount '
  'and currency to match the intent exactly, claims the payment id before any '
  'paid write (blocking cross-order replay), then records the transaction and '
  'marks the order and any child orders paid. Idempotent for a repeat of the '
  'same payment. service_role only.';

COMMENT ON FUNCTION public.mark_order_paid IS
  'RETIRED. Raises insufficient_privilege. It could not bind a Razorpay payment '
  'to the amount owed on an order, which allowed underpayment and cross-order '
  'replay. Use settle_razorpay_payment().';

-- =============================================================================
-- Done. No SELECT policies were added, altered or dropped, and the
-- enforce_payment_status_authority trigger from 20250712000000 is unchanged:
-- settle_razorpay_payment runs SECURITY DEFINER as postgres, so it passes that
-- gate while clients still cannot write payment_status themselves.
-- =============================================================================
