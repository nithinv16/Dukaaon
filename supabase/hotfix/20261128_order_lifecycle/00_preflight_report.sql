-- Read-only. Counts of live rows the hotfix concerns (no personal data).
-- 2026-11-28 values in comments. 01_apply.sql changes no existing rows;
-- 02_repair_existing.sql fixes the stale ones counted here.
set transaction read only;
with kids as (
  select m.id, m.status as mstatus,
         count(o.id) as n_kids,
         count(o.id) filter (where coalesce(o.status, '') not in ('cancelled', 'rejected')) as n_live,
         coalesce(sum(o.total_amount) filter (where coalesce(o.status, '') not in ('cancelled', 'rejected')), 0) as live_goods,
         coalesce(sum(o.delivery_fee) filter (where coalesce(o.status, '') not in ('cancelled', 'rejected')), 0) as live_fee,
         coalesce(sum(o.delivery_fee) filter (where o.status in ('cancelled', 'rejected') and o.payment_status is distinct from 'paid'), 0) as dead_unpaid_fee
  from public.master_orders m
  left join public.orders o on o.master_order_id = m.id
  group by m.id
)
select json_build_object(
  'masters', (select count(*) from kids),                                                       -- 40
  'multi_seller_masters', (select count(*) from kids where n_kids > 1),                         -- 1
  -- B: master still open although every child is cancelled/rejected          -- 5 (all 'pending')
  'B_open_masters_no_live_children', (select count(*) from kids
      where n_kids > 0 and n_live = 0 and coalesce(mstatus, 'pending') in ('pending', 'assigned', 'accepted')),
  -- B: batch still open (acceptable by a delivery partner) with no live orders  -- 5 (all 'pending')
  'B_open_batches_no_live_orders', (select count(*) from public.delivery_batches b join kids k on k.id = b.master_order_id
      where k.n_kids > 0 and k.n_live = 0 and coalesce(b.status, 'pending') in ('pending', 'assigned', 'accepted')
        and b.actual_pickup_time is null),
  -- B: same, but already picked up / delivered (left to support)               -- 0
  'B_picked_up_batches_no_live_orders', (select count(*) from public.delivery_batches b join kids k on k.id = b.master_order_id
      where k.n_kids > 0 and k.n_live = 0 and (b.status in ('picked_up', 'in_transit', 'delivered') or b.actual_pickup_time is not null)),
  -- C: live children remain but the fee is stranded on a cancelled child        -- 0
  'C_stranded_fee_masters', (select count(*) from kids where n_live > 0 and live_fee = 0 and dead_unpaid_fee > 0),
  -- D: open batch whose total_amount differs from the live goods total         -- 5 (the same 5 as B)
  'D_open_batches_stale_total', (select count(*) from public.delivery_batches b join kids k on k.id = b.master_order_id
      where coalesce(b.status, 'pending') not in ('delivered', 'cancelled', 'failed')
        and b.total_amount is distinct from k.live_goods),
  'D_open_batches_stale_total_with_live_orders', (select count(*) from public.delivery_batches b join kids k on k.id = b.master_order_id
      where coalesce(b.status, 'pending') not in ('delivered', 'cancelled', 'failed')
        and k.n_live > 0 and b.total_amount is distinct from k.live_goods),                      -- 0
  -- A: evidence of revived children / failed batches                            -- 0 / 0
  'A_dead_children_in_progressed_masters', (select count(*) from public.orders o join public.master_orders m on m.id = o.master_order_id
      where o.status in ('cancelled', 'rejected') and m.status in ('accepted', 'picked_up', 'in_transit', 'delivered')),
  'A_failed_batches', (select count(*) from public.delivery_batches where status = 'failed'),
  'batch_status', (select json_object_agg(coalesce(status, 'null'), n) from (select status, count(*) n from public.delivery_batches group by 1) x),
  'master_status', (select json_object_agg(coalesce(status, 'null'), n) from (select status, count(*) n from public.master_orders group by 1) x)
);
