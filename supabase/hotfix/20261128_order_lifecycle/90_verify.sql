-- Read-only checks after apply (and after 02_repair_existing.sql).
set transaction read only;
with kids as (
  select m.id, m.status as mstatus,
         count(o.id) as n_kids,
         count(o.id) filter (where coalesce(o.status, '') not in ('cancelled', 'rejected')) as n_live,
         coalesce(sum(o.total_amount) filter (where coalesce(o.status, '') not in ('cancelled', 'rejected')), 0) as live_goods
  from public.master_orders m
  left join public.orders o on o.master_order_id = m.id
  group by m.id
)
select json_build_object(
  'triggers_enabled', (select coalesce(json_agg(tgname::text order by tgname::text), '[]') from pg_trigger
      where tgrelid = 'public.orders'::regclass and tgenabled = 'O'
        and tgname in ('trg_orders_cancel_cascade', 'trg_orders_sync_batch_total')),           -- both
  'update_status_fn_replaced', md5(replace(pg_get_functiondef('public.update_delivery_batch_status(uuid,text,text)'::regprocedure), chr(13), ''))
      <> 'e6274373c34611cb53d1835243fdb153',                                                     -- true
  'accept_fn_replaced', md5(replace(pg_get_functiondef('public.accept_delivery_batch(uuid,uuid)'::regprocedure), chr(13), ''))
      <> 'a7adfb35510f186e0c4f055ac08b7bfc',                                                     -- true
  'trigger_fns_secdef_postgres', (select count(*) from pg_proc
      where proname in ('orders_after_child_cancelled', 'orders_sync_delivery_batch_total')
        and pronamespace = 'public'::regnamespace and prosecdef and pg_get_userbyid(proowner) = 'postgres'), -- 2
  'client_can_exec_trigger_fns', (select bool_or(has_function_privilege(r, f, 'EXECUTE'))
      from unnest(array['anon', 'authenticated']) r,
           unnest(array['public.orders_after_child_cancelled()', 'public.orders_sync_delivery_batch_total()']) f
      where to_regprocedure(f) is not null),                                                      -- false
  'open_masters_no_live_children', (select count(*) from kids
      where n_kids > 0 and n_live = 0 and coalesce(mstatus, 'pending') in ('pending', 'assigned', 'accepted')), -- 0 after 02
  'open_batches_no_live_orders', (select count(*) from public.delivery_batches b join kids k on k.id = b.master_order_id
      where k.n_kids > 0 and k.n_live = 0 and coalesce(b.status, 'pending') in ('pending', 'assigned', 'accepted')
        and b.actual_pickup_time is null),                                                       -- 0 after 02
  'open_batches_stale_total_with_live_orders', (select count(*) from public.delivery_batches b join kids k on k.id = b.master_order_id
      where coalesce(b.status, 'pending') not in ('delivered', 'cancelled', 'failed')
        and k.n_live > 0 and b.total_amount is distinct from k.live_goods)                       -- 0
);
