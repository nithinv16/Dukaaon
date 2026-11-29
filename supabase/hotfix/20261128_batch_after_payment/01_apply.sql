-- 2026-11-28 Online orders get their delivery job (delivery_batches row) only
-- after payment. The app (services/masterOrderService.ts placeCompleteOrder)
-- now creates the batch at placement only for cash/COD/credit; for online
-- payment this trigger creates it when settle_razorpay_payment marks the master
-- order paid. Before, the batch existed before payment, so an abandoned payment
-- left a delivery job a partner could accept. Cash orders are unchanged.
BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'create_batch_for_paid_master'
             AND pronamespace = 'public'::regnamespace) THEN
    RAISE EXCEPTION 'preflight: create_batch_for_paid_master already exists';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'create_delivery_batch'
                 AND pronamespace = 'public'::regnamespace) THEN
    RAISE EXCEPTION 'preflight: create_delivery_batch missing';
  END IF;
END $$;

CREATE FUNCTION public.create_batch_for_paid_master()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_pickups jsonb;
  v_goods numeric;
BEGIN
  IF NEW.payment_status IS DISTINCT FROM 'paid'
     OR OLD.payment_status IS NOT DISTINCT FROM 'paid'
     OR COALESCE(NEW.status, '') IN ('cancelled', 'failed', 'rejected') THEN
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM delivery_batches WHERE master_order_id = NEW.id) THEN
    RETURN NEW;  -- cash flow, or already created
  END IF;

  -- Same shape the app builds (pickup_locations per seller).
  SELECT
    COALESCE(jsonb_agg(jsonb_build_object(
      'seller_id', o.seller_id,
      'seller_name', COALESCE(sd.business_name, 'Seller'),
      'address', NEW.delivery_address,
      'contact_phone', p.phone_number,
      'items_count', COALESCE(jsonb_array_length(o.items::jsonb), 0),
      'order_value', COALESCE(o.total_amount, 0)
    )), '[]'::jsonb),
    COALESCE(sum(o.total_amount), 0)
  INTO v_pickups, v_goods
  FROM orders o
  LEFT JOIN seller_details sd ON sd.user_id = o.seller_id
  LEFT JOIN profiles p ON p.id = o.seller_id
  WHERE o.master_order_id = NEW.id
    AND o.status NOT IN ('cancelled', 'rejected');

  IF v_pickups = '[]'::jsonb THEN
    RETURN NEW;  -- nothing live to deliver
  END IF;

  -- total_amount = goods only, matching trg_orders_sync_batch_total.
  PERFORM create_delivery_batch(NEW.id, v_pickups, NEW.delivery_address, v_goods, COALESCE(NEW.delivery_fee, 0));
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.create_batch_for_paid_master() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_master_paid_create_batch
AFTER UPDATE OF payment_status ON public.master_orders
FOR EACH ROW
EXECUTE FUNCTION public.create_batch_for_paid_master();

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_master_paid_create_batch' AND tgenabled = 'O') THEN
    RAISE EXCEPTION 'postcheck: trigger missing';
  END IF;
END $$;

COMMIT;
