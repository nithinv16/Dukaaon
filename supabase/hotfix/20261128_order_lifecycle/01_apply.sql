-- Hotfix 20261128_order_lifecycle. See PLAN.md.
--
-- A. update_delivery_batch_status: never revives cancelled/rejected child
--    orders, accepts 'failed' (orders are left as they are), refuses to move a
--    cancelled batch or a batch with no live orders.
--    accept_delivery_batch: same one-line order filter (it had the same bug).
-- B. AFTER UPDATE trigger on orders: when the last live child of a master is
--    cancelled/rejected, cancel the master and its delivery batch (only before
--    pickup).
-- C. Same trigger: when a cancelled/rejected child carried the delivery fee and
--    other live children remain, move the fee to one of them.
-- D. AFTER UPDATE trigger on orders: keep delivery_batches.total_amount equal to
--    the goods total of the master's live children.
--
-- Single transaction. The preflight aborts if anything changed since the
-- 2026-11-28 snapshot; the postcheck aborts if the change did not take effect.
-- Run as postgres (the Supabase CLI does), so the SECURITY DEFINER functions
-- are owned by postgres.
BEGIN;

-- ------------------------------------------------------------------ preflight
DO $pre$
DECLARE
  v_md5 text;
  v_list text;
  v_def text;
  v_n bigint;
BEGIN
  IF current_user <> 'postgres' THEN
    RAISE EXCEPTION 'preflight: run as postgres (current_user is %)', current_user;
  END IF;

  -- Functions this script replaces or depends on, as snapshotted 2026-11-28
  -- (md5 of pg_get_functiondef with \r removed).
  SELECT md5(replace(pg_get_functiondef('public.update_delivery_batch_status(uuid,text,text)'::regprocedure), chr(13), '')) INTO v_md5;
  IF v_md5 IS DISTINCT FROM 'e6274373c34611cb53d1835243fdb153' THEN
    RAISE EXCEPTION 'preflight: update_delivery_batch_status differs from the snapshot (md5 %)', v_md5;
  END IF;
  SELECT md5(replace(pg_get_functiondef('public.accept_delivery_batch(uuid,uuid)'::regprocedure), chr(13), '')) INTO v_md5;
  IF v_md5 IS DISTINCT FROM 'a7adfb35510f186e0c4f055ac08b7bfc' THEN
    RAISE EXCEPTION 'preflight: accept_delivery_batch differs from the snapshot (md5 %)', v_md5;
  END IF;
  -- The new triggers rely on this guard letting postgres through (current_user check).
  SELECT md5(replace(pg_get_functiondef('public.enforce_retailer_order_changes()'::regprocedure), chr(13), '')) INTO v_md5;
  IF v_md5 IS DISTINCT FROM '69c690e3e52ea15a6c55b3512d66ebd5' THEN
    RAISE EXCEPTION 'preflight: enforce_retailer_order_changes differs from the snapshot (md5 %)', v_md5;
  END IF;
  SELECT md5(replace(pg_get_functiondef('public.retailer_edit_order(uuid,jsonb)'::regprocedure), chr(13), '')) INTO v_md5;
  IF v_md5 IS DISTINCT FROM 'ebc4730c323eb81019d0416324bafd83' THEN
    RAISE EXCEPTION 'preflight: retailer_edit_order differs from the snapshot (md5 %)', v_md5;
  END IF;
  SELECT count(*) INTO v_n FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname IN ('update_delivery_batch_status', 'accept_delivery_batch');
  IF v_n <> 2 THEN
    RAISE EXCEPTION 'preflight: expected one overload each of update_delivery_batch_status/accept_delivery_batch, found %', v_n;
  END IF;

  IF to_regprocedure('public.orders_after_child_cancelled()') IS NOT NULL
     OR to_regprocedure('public.orders_sync_delivery_batch_total()') IS NOT NULL THEN
    RAISE EXCEPTION 'preflight: new functions already exist';
  END IF;

  -- Existing triggers, so the new ones do not meet anything unexpected.
  SELECT string_agg(tgname::text, ',' ORDER BY tgname::text COLLATE "C") INTO v_list
    FROM pg_trigger WHERE tgrelid = 'public.orders'::regclass AND NOT tgisinternal;
  IF v_list IS DISTINCT FROM 'handle_orders_updated_at,on_order_created_track_purchase,trg_enforce_order_service_radius,trg_enforce_payment_status_authority,trg_enforce_retailer_order_changes,trigger_set_order_number,trigger_update_customer_stats,trigger_update_stock_on_order_confirm' THEN
    RAISE EXCEPTION 'preflight: triggers on orders differ from the snapshot: %', v_list;
  END IF;
  SELECT coalesce(string_agg(tgname::text, ',' ORDER BY tgname::text COLLATE "C"), '') INTO v_list
    FROM pg_trigger WHERE tgrelid = 'public.master_orders'::regclass AND NOT tgisinternal;
  IF v_list IS DISTINCT FROM 'trg_enforce_payment_status_authority' THEN
    RAISE EXCEPTION 'preflight: triggers on master_orders differ from the snapshot: %', v_list;
  END IF;
  SELECT coalesce(string_agg(tgname::text, ',' ORDER BY tgname::text COLLATE "C"), '') INTO v_list
    FROM pg_trigger WHERE tgrelid = 'public.delivery_batches'::regclass AND NOT tgisinternal;
  IF v_list <> '' THEN
    RAISE EXCEPTION 'preflight: delivery_batches has triggers (none expected): %', v_list;
  END IF;

  -- Status values the new code writes.
  SELECT pg_get_constraintdef(oid) INTO v_def FROM pg_constraint
   WHERE conrelid = 'public.orders'::regclass AND conname = 'orders_status_check';
  IF v_def IS NULL OR position('''cancelled''' IN v_def) = 0 OR position('''rejected''' IN v_def) = 0
     OR position('''failed''' IN v_def) > 0 THEN
    RAISE EXCEPTION 'preflight: orders_status_check differs from the snapshot: %', v_def;
  END IF;
  SELECT pg_get_constraintdef(oid) INTO v_def FROM pg_constraint
   WHERE conrelid = 'public.master_orders'::regclass AND conname = 'master_orders_status_check';
  IF v_def IS NULL OR position('''cancelled''' IN v_def) = 0 OR position('''failed''' IN v_def) = 0 THEN
    RAISE EXCEPTION 'preflight: master_orders_status_check differs from the snapshot: %', v_def;
  END IF;
  SELECT pg_get_constraintdef(oid) INTO v_def FROM pg_constraint
   WHERE conrelid = 'public.delivery_batches'::regclass AND conname = 'delivery_batches_status_check';
  IF v_def IS NULL OR position('''cancelled''' IN v_def) = 0 OR position('''failed''' IN v_def) = 0 THEN
    RAISE EXCEPTION 'preflight: delivery_batches_status_check differs from the snapshot: %', v_def;
  END IF;

  -- Report (counts only). 01 does not change existing rows; 02_repair_existing.sql does.
  SELECT count(*) INTO v_n FROM master_orders m
   WHERE coalesce(m.status, 'pending') IN ('pending', 'assigned', 'accepted')
     AND EXISTS (SELECT 1 FROM orders o WHERE o.master_order_id = m.id)
     AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.master_order_id = m.id
                      AND coalesce(o.status, '') NOT IN ('cancelled', 'rejected'));
  RAISE NOTICE 'preflight: % open master order(s) whose child orders are all cancelled/rejected (2026-11-28: 5)', v_n;
  SELECT count(*) INTO v_n FROM delivery_batches b
   WHERE coalesce(b.status, 'pending') IN ('pending', 'assigned', 'accepted')
     AND EXISTS (SELECT 1 FROM orders o WHERE o.master_order_id = b.master_order_id)
     AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.master_order_id = b.master_order_id
                      AND coalesce(o.status, '') NOT IN ('cancelled', 'rejected'));
  RAISE NOTICE 'preflight: % open delivery batch(es) with no live orders (2026-11-28: 5)', v_n;
END
$pre$;

-- --------------------------------------------------------- A. batch status RPC
CREATE OR REPLACE FUNCTION public.update_delivery_batch_status(p_batch_id uuid, p_status text, p_notes text DEFAULT NULL::text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public, pg_temp
AS $function$
-- hotfix 20261128_order_lifecycle: cancelled/rejected child orders are never
-- revived; 'failed' no longer writes an invalid order status; a cancelled batch,
-- or one with no live orders, cannot be moved forward.
DECLARE
    v_master_order_id UUID;
    v_batch_status TEXT;
    v_master_status TEXT;
    v_order_status TEXT;
BEGIN
    RAISE NOTICE 'update_delivery_batch_status called with batch_id: %, status: %', p_batch_id, p_status;
    -- Batch status -> master order status (master_orders_status_check allows all of these).
    v_master_status := CASE p_status
        WHEN 'accepted' THEN 'accepted'
        WHEN 'picked_up' THEN 'picked_up'
        WHEN 'in_transit' THEN 'in_transit'
        WHEN 'delivered' THEN 'delivered'
        WHEN 'cancelled' THEN 'cancelled'
        WHEN 'failed' THEN 'failed'
        ELSE 'pending'
    END;
    -- Batch status -> child order status. orders_status_check has no 'failed'.
    -- A failed delivery attempt is not a cancellation: the orders keep their
    -- status (NULL = leave unchanged) so support can retry or cancel them.
    v_order_status := CASE WHEN p_status = 'failed' THEN NULL ELSE v_master_status END;
    RAISE NOTICE 'Mapped status % to master status % / order status %', p_status, v_master_status, v_order_status;

    SELECT status, master_order_id INTO v_batch_status, v_master_order_id
    FROM delivery_batches
    WHERE id = p_batch_id
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE NOTICE 'Failed to update delivery batch: %', p_batch_id;
        RETURN FALSE;
    END IF;

    IF p_status IS DISTINCT FROM 'cancelled' AND v_batch_status = 'cancelled' THEN
        RAISE NOTICE 'Delivery batch % is cancelled; status not changed', p_batch_id;
        RETURN FALSE;
    END IF;
    IF p_status NOT IN ('cancelled', 'failed') AND NOT EXISTS (
        SELECT 1 FROM orders
        WHERE master_order_id = v_master_order_id
          AND coalesce(status, '') NOT IN ('cancelled', 'rejected')
    ) THEN
        RAISE NOTICE 'Delivery batch % has no live orders; status not changed', p_batch_id;
        RETURN FALSE;
    END IF;

    -- Update delivery batch
    UPDATE delivery_batches
    SET
        status = p_status,
        notes = COALESCE(p_notes, notes),
        actual_pickup_time = CASE WHEN p_status = 'picked_up' THEN NOW() ELSE actual_pickup_time END,
        actual_delivery_time = CASE WHEN p_status = 'delivered' THEN NOW() ELSE actual_delivery_time END,
        updated_at = NOW()
    WHERE id = p_batch_id;

    -- Update master order status
    UPDATE master_orders
    SET
        status = v_master_status,
        actual_delivery_time = CASE WHEN p_status = 'delivered' THEN NOW() ELSE actual_delivery_time END,
        updated_at = NOW()
    WHERE id = v_master_order_id;

    -- Update the live child orders only; cancelled/rejected ones stay as they are.
    IF v_order_status IS NOT NULL THEN
        UPDATE orders
        SET
            status = v_order_status,
            updated_at = NOW()
        WHERE master_order_id = v_master_order_id
          AND coalesce(status, '') NOT IN ('cancelled', 'rejected');
    END IF;

    RAISE NOTICE 'Updated master order % to % and live orders to %', v_master_order_id, v_master_status, coalesce(v_order_status, '(unchanged)');
    RETURN TRUE;
END;
$function$;

CREATE OR REPLACE FUNCTION public.accept_delivery_batch(p_batch_id uuid, p_user_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public, pg_temp
AS $function$
-- hotfix 20261128_order_lifecycle: cancelled/rejected child orders are no
-- longer set back to 'accepted'. Otherwise unchanged.
DECLARE
    v_master_order_id UUID;
BEGIN
    RAISE NOTICE 'accept_delivery_batch called with batch_id: %, user_id: %', p_batch_id, p_user_id;
    -- Validate inputs
    IF p_batch_id IS NULL OR p_user_id IS NULL THEN
        RAISE NOTICE 'Invalid input parameters';
        RETURN FALSE;
    END IF;
    -- Update delivery batch with delivery_partner_id (NOT user_id) and set status to accepted
    UPDATE delivery_batches
    SET
        status = 'accepted',
        delivery_partner_id = p_user_id,
        accepted_at = NOW(),
        updated_at = NOW()
    WHERE id = p_batch_id AND status = 'pending'
    RETURNING master_order_id INTO v_master_order_id;
    -- Check if update was successful
    IF v_master_order_id IS NULL THEN
        RAISE NOTICE 'Failed to update delivery batch: %', p_batch_id;
        RETURN FALSE;
    END IF;
    RAISE NOTICE 'Updated delivery batch % to accepted with delivery_partner_id %', p_batch_id, p_user_id;
    -- Update master order status to 'accepted'
    UPDATE master_orders
    SET
        status = 'accepted',
        updated_at = NOW()
    WHERE id = v_master_order_id;
    RAISE NOTICE 'Updated master order % to accepted', v_master_order_id;
    -- Update the live individual orders in this master order to 'accepted'
    UPDATE orders
    SET
        status = 'accepted',
        updated_at = NOW()
    WHERE master_order_id = v_master_order_id
      AND coalesce(status, '') NOT IN ('cancelled', 'rejected');
    RAISE NOTICE 'Updated individual orders for master order % to accepted', v_master_order_id;
    RETURN TRUE;
END;
$function$;

-- ------------------------------------------- B + C. child cancelled / rejected
-- SECURITY DEFINER owned by postgres: inside it current_user = 'postgres', so
-- the BEFORE UPDATE guard enforce_retailer_order_changes lets the fee move
-- through (it blocks buyers from writing delivery_fee), and RLS does not apply.
CREATE OR REPLACE FUNCTION public.orders_after_child_cancelled()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_live integer;
  v_fee numeric;
  v_target uuid;
BEGIN
  -- The WHEN clause already filters; repeated here so a direct call is harmless.
  -- Depth ceiling: this trigger only writes delivery_fee on orders, which does
  -- not re-fire it, so depth stays at 1 (2 when called from another trigger).
  IF NEW.master_order_id IS NULL
     OR coalesce(NEW.status, '') NOT IN ('cancelled', 'rejected')
     OR coalesce(OLD.status, '') IN ('cancelled', 'rejected')
     OR pg_trigger_depth() > 3 THEN
    RETURN NULL;
  END IF;

  -- Serialise with other cancels of the same master, so two children cancelled
  -- at the same moment cannot both still see the other one as live.
  PERFORM 1 FROM master_orders WHERE id = NEW.master_order_id FOR UPDATE;

  SELECT count(*) INTO v_live
    FROM orders
   WHERE master_order_id = NEW.master_order_id
     AND coalesce(status, '') NOT IN ('cancelled', 'rejected');

  IF v_live = 0 THEN
    -- B. Nothing left to deliver: close the master and the batch, unless the
    -- delivery partner has already picked it up (support handles that case).
    UPDATE master_orders
       SET status = 'cancelled', updated_at = now()
     WHERE id = NEW.master_order_id
       AND coalesce(status, 'pending') IN ('pending', 'assigned', 'accepted');
    UPDATE delivery_batches
       SET status = 'cancelled', updated_at = now()
     WHERE master_order_id = NEW.master_order_id
       AND coalesce(status, 'pending') IN ('pending', 'assigned', 'accepted')
       AND actual_pickup_time IS NULL;
    RETURN NULL;
  END IF;

  -- C. Move the delivery fee to a remaining live child so the retailer still
  -- sees (and pays) it on the order that will be delivered. master_orders.
  -- delivery_fee is not touched. Paid orders are left to support: the fee was
  -- collected online and any refund is a support decision.
  v_fee := coalesce(NEW.delivery_fee, 0);
  IF v_fee > 0 AND NEW.payment_status IS DISTINCT FROM 'paid' THEN
    SELECT id INTO v_target
      FROM orders
     WHERE master_order_id = NEW.master_order_id
       AND id <> NEW.id
       AND coalesce(status, '') NOT IN ('cancelled', 'rejected')
       AND payment_status IS DISTINCT FROM 'paid'
     ORDER BY (coalesce(status, '') IN ('delivered', 'completed')), created_at, id
     LIMIT 1
     FOR UPDATE SKIP LOCKED;  -- a row locked by a concurrent cancel is skipped (no deadlock)
    IF v_target IS NOT NULL THEN
      UPDATE orders SET delivery_fee = coalesce(delivery_fee, 0) + v_fee, updated_at = now()
       WHERE id = v_target;
      UPDATE orders SET delivery_fee = 0, updated_at = now()
       WHERE id = NEW.id;
    END IF;
  END IF;
  RETURN NULL;
END;
$function$;

ALTER FUNCTION public.orders_after_child_cancelled() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.orders_after_child_cancelled() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_orders_cancel_cascade
AFTER UPDATE OF status ON public.orders
FOR EACH ROW
WHEN (NEW.master_order_id IS NOT NULL
      AND NEW.status IN ('cancelled', 'rejected')
      AND OLD.status IS DISTINCT FROM NEW.status
      AND coalesce(OLD.status, '') NOT IN ('cancelled', 'rejected'))
EXECUTE FUNCTION public.orders_after_child_cancelled();

-- ------------------------------------------------------ D. batch total in sync
-- delivery_batches.total_amount is the GOODS total; the fee is in
-- delivery_batches.delivery_fee (see PLAN.md: all 40 live batches follow this,
-- and the delivery_partner_batches view shows the two side by side).
CREATE OR REPLACE FUNCTION public.orders_sync_delivery_batch_total()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
BEGIN
  -- Writes delivery_batches only (no triggers there), so it cannot recurse.
  IF NEW.master_order_id IS NULL THEN
    RETURN NULL;
  END IF;
  UPDATE delivery_batches b
     SET total_amount = t.goods, updated_at = now()
    FROM (SELECT coalesce(sum(o.total_amount), 0) AS goods
            FROM orders o
           WHERE o.master_order_id = NEW.master_order_id
             AND coalesce(o.status, '') NOT IN ('cancelled', 'rejected')) t
   WHERE b.master_order_id = NEW.master_order_id
     AND coalesce(b.status, 'pending') NOT IN ('delivered', 'cancelled', 'failed')
     AND b.total_amount IS DISTINCT FROM t.goods;
  RETURN NULL;
END;
$function$;

ALTER FUNCTION public.orders_sync_delivery_batch_total() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.orders_sync_delivery_batch_total() FROM PUBLIC, anon, authenticated;

-- Fires after trg_orders_cancel_cascade (same event, name order), so a batch the
-- cascade just cancelled keeps the total it was ordered with.
CREATE TRIGGER trg_orders_sync_batch_total
AFTER UPDATE OF status, total_amount, delivery_fee ON public.orders
FOR EACH ROW
WHEN (NEW.master_order_id IS NOT NULL
      AND (OLD.status IS DISTINCT FROM NEW.status
           OR OLD.total_amount IS DISTINCT FROM NEW.total_amount
           OR OLD.delivery_fee IS DISTINCT FROM NEW.delivery_fee))
EXECUTE FUNCTION public.orders_sync_delivery_batch_total();

-- ------------------------------------------------------------------ postcheck
DO $post$
DECLARE
  v_fn text;
BEGIN
  IF md5(replace(pg_get_functiondef('public.update_delivery_batch_status(uuid,text,text)'::regprocedure), chr(13), '')) = 'e6274373c34611cb53d1835243fdb153'
     OR md5(replace(pg_get_functiondef('public.accept_delivery_batch(uuid,uuid)'::regprocedure), chr(13), '')) = 'a7adfb35510f186e0c4f055ac08b7bfc' THEN
    RAISE EXCEPTION 'postcheck: a replaced function still has its old body';
  END IF;
  -- CREATE OR REPLACE keeps grants; they must be exactly as before.
  IF (SELECT proacl::text FROM pg_proc WHERE oid = 'public.update_delivery_batch_status(uuid,text,text)'::regprocedure)
       IS DISTINCT FROM '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}'
     OR (SELECT proacl::text FROM pg_proc WHERE oid = 'public.accept_delivery_batch(uuid,uuid)'::regprocedure)
       IS DISTINCT FROM '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}' THEN
    RAISE EXCEPTION 'postcheck: grants on the replaced functions changed';
  END IF;
  FOREACH v_fn IN ARRAY ARRAY['public.orders_after_child_cancelled()', 'public.orders_sync_delivery_batch_total()',
                              'public.update_delivery_batch_status(uuid,text,text)', 'public.accept_delivery_batch(uuid,uuid)'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid = v_fn::regprocedure AND prosecdef
                     AND pg_get_userbyid(proowner) = 'postgres'
                     AND proconfig @> ARRAY['search_path=public, pg_temp']) THEN
      RAISE EXCEPTION 'postcheck: % is not SECURITY DEFINER / owned by postgres / search_path pinned', v_fn;
    END IF;
  END LOOP;
  IF has_function_privilege('anon', 'public.orders_after_child_cancelled()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.orders_after_child_cancelled()', 'EXECUTE')
     OR has_function_privilege('anon', 'public.orders_sync_delivery_batch_total()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.orders_sync_delivery_batch_total()', 'EXECUTE') THEN
    RAISE EXCEPTION 'postcheck: client roles can execute the trigger functions';
  END IF;
  IF (SELECT count(*) FROM pg_trigger
       WHERE tgrelid = 'public.orders'::regclass AND tgenabled = 'O'
         AND tgname IN ('trg_orders_cancel_cascade', 'trg_orders_sync_batch_total')) <> 2 THEN
    RAISE EXCEPTION 'postcheck: new triggers missing or disabled';
  END IF;
END
$post$;

COMMIT;
