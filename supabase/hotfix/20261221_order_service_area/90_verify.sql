set transaction read only;
select json_build_object(
  'new_body_live', position('hotfix 20261221' in pg_get_functiondef('public.enforce_order_service_radius()'::regprocedure)) > 0,
  'md5', md5(replace(pg_get_functiondef('public.enforce_order_service_radius()'::regprocedure), chr(13), '')),
  'trigger', (select tgenabled::text from pg_trigger
              where tgrelid = 'public.orders'::regclass and tgname = 'trg_enforce_order_service_radius'),
  'cleanup_step3_live', position('hotfix 20261221' in pg_get_functiondef('public.cleanup_pending_orders()'::regprocedure)) > 0,
  'childless_pending_masters', (select count(*) from master_orders m where coalesce(m.status,'pending')='pending' and not exists (select 1 from orders o where o.master_order_id=m.id)),
  'orders_last_24h', (select count(*) from orders where created_at > now() - interval '24 hours')
) r;
