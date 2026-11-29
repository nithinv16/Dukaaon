-- Read-only checks for 01_cleanup_keep_bound_orders.sql. Every check row should
-- say ok = true after apply. The two count queries below are for monitoring.
set transaction read only;

select check_name, ok from (values
 ('cleanup_pending_orders has the 20261118 body',
   exists (select 1 from pg_proc where oid = 'public.cleanup_pending_orders()'::regprocedure
           and prosrc like '%hotfix 20261118_ux_payments%')),
 ('cleanup_pending_orders still SECURITY DEFINER',
   (select prosecdef from pg_proc where oid = 'public.cleanup_pending_orders()'::regprocedure)),
 ('cleanup_pending_orders return type unchanged',
   pg_get_function_result('public.cleanup_pending_orders()'::regprocedure)
     = 'TABLE(deleted_count integer, deleted_order_ids uuid[])'),
 ('cleanup cron still scheduled',
   exists (select 1 from cron.job where command ilike '%cleanup_pending_orders%' and active))
) v(check_name, ok);

-- Monitoring (counts only, no user rows).
-- Bound, unpaid, still open: these are what the old function would have deleted.
select count(*) as bound_unpaid_open_orders
from public.orders o
where o.payment_status = 'pending'
  and o.payment_method not in ('cod', 'cash')
  and o.status <> 'cancelled'
  and exists (select 1 from public.payment_intents pi
              where pi.razorpay_order_id is not null and pi.status = 'created'
                and (pi.order_id = o.id or (o.master_order_id is not null and pi.master_order_id = o.master_order_id)));

-- Paid but auto-cancelled: money captured more than 24 hours late. Refund or
-- reinstate each of these by hand.
select count(*) as paid_but_auto_cancelled_orders
from public.orders
where payment_status = 'paid'
  and status = 'cancelled'
  and cancellation_reason like 'Online payment was not completed within 24 hours%';
