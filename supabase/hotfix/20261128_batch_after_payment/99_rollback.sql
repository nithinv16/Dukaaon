BEGIN;
DROP TRIGGER IF EXISTS trg_master_paid_create_batch ON public.master_orders;
DROP FUNCTION IF EXISTS public.create_batch_for_paid_master();
COMMIT;
