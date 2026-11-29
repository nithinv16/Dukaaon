-- Read-only. Lists the rows 02_repair_existing.sql will change: ids and current
-- statuses only (no names, phones or addresses). run.sh repair saves this as
-- repair_backup_<timestamp>.json before applying, as the undo record.
set transaction read only;
with dead as (
  select m.id
  from public.master_orders m
  where exists (select 1 from public.orders o where o.master_order_id = m.id)
    and not exists (select 1 from public.orders o where o.master_order_id = m.id
                     and coalesce(o.status, '') not in ('cancelled', 'rejected'))
)
select json_build_object(
  'masters', (select coalesce(json_agg(json_build_object('id', m.id, 'status', m.status) order by m.id), '[]')
      from public.master_orders m join dead d on d.id = m.id
      where coalesce(m.status, 'pending') in ('pending', 'assigned', 'accepted')),
  'batches', (select coalesce(json_agg(json_build_object('id', b.id, 'master_order_id', b.master_order_id, 'status', b.status) order by b.id), '[]')
      from public.delivery_batches b join dead d on d.id = b.master_order_id
      where coalesce(b.status, 'pending') in ('pending', 'assigned', 'accepted') and b.actual_pickup_time is null)
);
