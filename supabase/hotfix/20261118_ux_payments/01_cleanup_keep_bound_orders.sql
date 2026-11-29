-- =============================================================================
-- Hotfix 2026-11-18 (ux_payments): stop cleanup_pending_orders() from deleting
-- orders that might have been paid.
-- Target: project xcpznnkpjgyrpbvpnvit. Written against the LIVE definition read
-- on 2026-11-18 (md5(prosrc) = 4b071474fa4d97cfa4de3b697ff097e6). Single
-- transaction: all or nothing.
-- NOT a migration. Do not move into supabase/migrations or run `db push`.
--
-- WHY
--   The live function deletes every pending non-COD order whose
--   payment_initiated_at is older than 15 minutes. payment_intents.order_id and
--   payment_intents.master_order_id are ON DELETE CASCADE, so deleting the order
--   also deletes the intent that binds it to its Razorpay order. A payment that
--   is captured after minute 15 (slow UPI, app killed before verification, a
--   retry of "Check payment status") can then never settle:
--   settle_razorpay_payment raises "No payment intent is bound to Razorpay
--   order", the buyer's money is taken, and the order no longer exists.
--   Multi-seller child orders were worse: their payment_initiated_at is written
--   once by the app and never refreshed, so a retry on the master order did not
--   protect them.
--
-- WHAT CHANGES (return type, owner, SECURITY DEFINER, search_path and grants are
-- unchanged; CREATE OR REPLACE keeps the ACL, so this composes with wave 1)
--   1. Orders with NO Razorpay order bound (no payment_intents row with a
--      razorpay_order_id for the order or its master order) are still deleted
--      after 15 minutes. Nothing can be captured against them: the app only
--      opens Razorpay with a server-created, bound Razorpay order.
--      - The 15 minutes now count from the LATEST of the order's and its master
--        order's payment_initiated_at, so a retry on a master order protects its
--        child orders too.
--      - Orders referenced by seller_notifications are skipped. That foreign key
--        has no ON DELETE action, so one such row made the whole DELETE fail and
--        blocked every cleanup run.
--      - Rows locked by a concurrent settlement are skipped (SKIP LOCKED) and
--        retried on the next run.
--   2. Orders WITH a bound Razorpay order are never deleted. If the intent is
--      still open 24 hours after the latest payment_initiated_at, the order is
--      set to status 'cancelled' with a cancellation_reason, and its master
--      order (once every child is cancelled) to status 'cancelled',
--      payment_status 'failed'. orders.payment_status stays 'pending' because
--      orders_payment_status_check does not allow 'failed'.
--      The row and the intent survive, so a very late capture still settles
--      (settle_razorpay_payment does not look at status) and is visible for a
--      refund instead of disappearing.
--
-- EFFECTS BY CLIENT
--   Mobile app (retailer): abandoned unpaid orders keep disappearing after 15
--     minutes as today. Orders where the Razorpay sheet was opened now stay
--     "Payment pending" for up to 24 hours (the app's "Check payment status"
--     and pending-payment banner rely on this), then show as Cancelled.
--   Mobile app (seller): sellers can see such an order as payment-pending for up
--     to 24 hours instead of 15 minutes, then as cancelled.
--   Admin portal / website / delivery app: no change (they do not call this).
--   Cron: job 1 keeps calling `SELECT cleanup_pending_orders();` as postgres.
--   Known residual: a capture more than 24 hours late settles onto a cancelled
--     order (payment_status 'paid', status 'cancelled'). Find those with the
--     query in 90_verify.sql and refund or reinstate them by hand.
--
-- Production had 0 payment_intents and 0 pending online orders on 2026-11-18,
-- so applying this changes no existing row.
-- =============================================================================
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- Preflight: refuse to run if production differs from what this was written for.
DO $pre$
DECLARE
  v_src_md5 TEXT;
BEGIN
  SELECT md5(prosrc) INTO v_src_md5
  FROM pg_proc WHERE oid = 'public.cleanup_pending_orders()'::regprocedure;

  IF v_src_md5 IS NULL THEN
    RAISE EXCEPTION 'Preflight: public.cleanup_pending_orders() does not exist.';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc WHERE oid = 'public.cleanup_pending_orders()'::regprocedure
             AND prosrc LIKE '%hotfix 20261118_ux_payments%') THEN
    RAISE EXCEPTION 'Preflight: hotfix 20261118_ux_payments is already applied.';
  END IF;
  IF v_src_md5 <> '4b071474fa4d97cfa4de3b697ff097e6' THEN
    RAISE EXCEPTION 'Preflight: cleanup_pending_orders() body differs from the 2026-11-18 snapshot (md5 %). Re-read the live definition before applying.', v_src_md5;
  END IF;
  IF pg_get_function_result('public.cleanup_pending_orders()'::regprocedure)
     <> 'TABLE(deleted_count integer, deleted_order_ids uuid[])' THEN
    RAISE EXCEPTION 'Preflight: cleanup_pending_orders() return type changed.';
  END IF;

  -- Columns and constraint values this version relies on.
  IF (SELECT count(*) FROM information_schema.columns
      WHERE table_schema = 'public' AND (
            (table_name = 'payment_intents' AND column_name IN ('order_id', 'master_order_id', 'razorpay_order_id', 'status'))
         OR (table_name = 'orders' AND column_name IN ('cancellation_reason', 'master_order_id', 'payment_initiated_at', 'status'))
         OR (table_name = 'master_orders' AND column_name IN ('payment_initiated_at', 'payment_status', 'status')))) <> 11 THEN
    RAISE EXCEPTION 'Preflight: expected columns on payment_intents / orders / master_orders are missing.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.orders'::regclass
                 AND conname = 'orders_status_check' AND pg_get_constraintdef(oid) LIKE '%''cancelled''%') THEN
    RAISE EXCEPTION 'Preflight: orders_status_check no longer allows cancelled.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.master_orders'::regclass
                 AND conname = 'master_orders_status_check' AND pg_get_constraintdef(oid) LIKE '%''cancelled''%') THEN
    RAISE EXCEPTION 'Preflight: master_orders_status_check no longer allows cancelled.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.master_orders'::regclass
                 AND conname = 'master_orders_payment_status_check' AND pg_get_constraintdef(oid) LIKE '%''failed''%') THEN
    RAISE EXCEPTION 'Preflight: master_orders_payment_status_check no longer allows failed.';
  END IF;
END
$pre$;

-- Remember the grants so the postcheck can prove they did not change.
CREATE TEMP TABLE hotfix_20261118_acl ON COMMIT DROP AS
  SELECT proacl::text AS acl FROM pg_proc WHERE oid = 'public.cleanup_pending_orders()'::regprocedure;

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

    RETURN QUERY SELECT v_deleted_count, v_deleted_ids;
END;
$function$;

-- Post-condition: fail the whole transaction if anything did not take effect.
DO $post$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid = 'public.cleanup_pending_orders()'::regprocedure
                 AND prosrc LIKE '%hotfix 20261118_ux_payments%') THEN
    RAISE EXCEPTION 'Postcheck: new cleanup_pending_orders() body not installed.';
  END IF;
  IF NOT (SELECT prosecdef FROM pg_proc WHERE oid = 'public.cleanup_pending_orders()'::regprocedure) THEN
    RAISE EXCEPTION 'Postcheck: cleanup_pending_orders() is no longer SECURITY DEFINER.';
  END IF;
  IF pg_get_function_result('public.cleanup_pending_orders()'::regprocedure)
     <> 'TABLE(deleted_count integer, deleted_order_ids uuid[])' THEN
    RAISE EXCEPTION 'Postcheck: return type changed.';
  END IF;
  IF (SELECT proacl::text FROM pg_proc WHERE oid = 'public.cleanup_pending_orders()'::regprocedure)
     IS DISTINCT FROM (SELECT acl FROM hotfix_20261118_acl) THEN
    RAISE EXCEPTION 'Postcheck: grants on cleanup_pending_orders() changed.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM cron.job WHERE command ILIKE '%cleanup_pending_orders%' AND active) THEN
    RAISE EXCEPTION 'Postcheck: the cleanup cron job is missing or inactive.';
  END IF;
END
$post$;

COMMIT;
