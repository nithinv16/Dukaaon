# Hotfix 20261128_order_lifecycle (prepared, NOT applied)

Target: production `xcpznnkpjgyrpbvpnvit`. Nothing has been run against it except
read-only queries. Every step below that writes needs your explicit approval,
including the dry runs (they write inside a transaction that is rolled back).

## What was found live (2026-11-28, read-only)

- `update_delivery_batch_status(uuid,text,text)`: SECURITY DEFINER, no
  `search_path`. It updates `orders WHERE master_order_id = …` with no status
  filter, so cancelled/rejected children get revived. It maps `'failed'` to
  order status `'failed'`, which `orders_status_check` rejects. Marking a
  delivery failed therefore raises 23514 and rolls back the whole call.
  `master_orders_status_check` and `delivery_batches_status_check` do allow
  `'failed'`.
- `accept_delivery_batch(uuid,uuid)` has the same bug: it sets every child,
  including cancelled ones, to `'accepted'`. It is fixed here as well because B
  and C rely on cancelled children staying cancelled. If you want only what was
  asked, drop that one `CREATE OR REPLACE` from 01 and its restore from 99.
- `pg_stat_statements` since 2026-06-17 shows no calls to either RPC. The
  delivery partner app only reads `delivery_batches` joined to `master_orders`
  (authenticated, about 140 calls). The mobile app calls `create_delivery_batch`
  (42 calls).
- Triggers on `orders`: BEFORE `handle_orders_updated_at`,
  `trg_enforce_payment_status_authority`, `trg_enforce_retailer_order_changes`;
  INSERT-only `trg_enforce_order_service_radius`, `trigger_set_order_number`,
  `on_order_created_track_purchase`; AFTER `trigger_update_customer_stats` and
  `trigger_update_stock_on_order_confirm` (uses `order_items`, which the app
  never writes). `master_orders` has only `trg_enforce_payment_status_authority`.
  `delivery_batches` has no triggers. None of these writes to `orders`,
  `master_orders` or `delivery_batches`, so nothing can loop with the new ones.
- `enforce_retailer_order_changes` is not SECURITY DEFINER. It lets
  `current_user IN ('postgres','supabase_admin','service_role')` through. Inside
  a postgres-owned SECURITY DEFINER function `current_user` is `postgres`, so the
  new triggers' own `delivery_fee` writes pass it. `postgres` has BYPASSRLS and
  owns all three tables.
- Data, counts only: 40 masters, 40 batches (all `pending`), 1 multi-seller
  master, 5 orders without a master.
  - **5 masters whose children are all cancelled still have master + batch
    `pending`**: all cash on delivery, unpaid, none picked up. A delivery partner
    can still accept them.
  - 0 masters where live children remain but the fee sits on a cancelled child.
    Every master has exactly one child with a fee, and the children's fees always
    sum to `master_orders.delivery_fee`.
  - Open batches with a stale `total_amount`: 5, the same 5 masters. One of them
    is 15 off because `retailer_edit_order` changed the order but not the batch.
    0 batches with live orders are stale today.
  - 0 failed batches, 0 revived children found. The RPCs have not been used.

### Deviation from the request: batch total = goods only

The request said to recompute the batch total as `sum(total_amount + delivery_fee)`
"matching create_delivery_batch". The live code and data say otherwise.
`create_delivery_batch` stores whatever `p_total_amount` it is given, and
`placeCompleteOrder` (services/masterOrderService.ts) passes the goods subtotal,
with the fee passed separately as `p_delivery_fee`. All 39 batches that are not
stale equal the goods sum, and **0 of 40** equal goods + fee. The
`delivery_partner_batches` view returns `db.total_amount` and `db.delivery_fee`
side by side. So the trigger keeps `total_amount = sum(goods of live children)`
and leaves `delivery_batches.delivery_fee` unchanged (it equals the master fee in
40/40). Using goods + fee would count the fee twice in the delivery app. If you
do want goods + fee, change `sum(o.total_amount)` to
`sum(o.total_amount + coalesce(o.delivery_fee, 0))` in
`orders_sync_delivery_batch_total`, and note that every existing batch would then
disagree with it.

## What each change does (01_apply.sql)

**A. `update_delivery_batch_status`** (same signature, grants kept;
`SET search_path = public, pg_temp` added)
- It updates only children whose status is not `cancelled`/`rejected`.
- `'failed'` sets the batch and master to `'failed'` and leaves the orders
  unchanged. A failed attempt is not a cancellation, and `orders` has no matching
  status. `'cancelled'` would be destructive and would fire the cancel cascade.
  Leaving the orders alone lets support either retry (move the batch back) or
  cancel.
- It returns FALSE and changes nothing when the batch is `cancelled` (unless the
  call is cancelling it again), or when no live child is left and the new status
  is not `cancelled`/`failed`. That stops a partner from picking up an
  all-cancelled order before 02 runs.
- It locks the batch row first (`FOR UPDATE`). Other mappings are unchanged
  (`assigned`/`pending` → `'pending'`).

**`accept_delivery_batch`**: one change. The orders update skips
`cancelled`/`rejected` children. `search_path` is pinned.

**B + C. Trigger `trg_orders_cancel_cascade`** → `orders_after_child_cancelled()`
(SECURITY DEFINER, owned by postgres, EXECUTE revoked from PUBLIC/anon/authenticated)
- Fires AFTER UPDATE OF status, only when a child of a master goes from a live
  status to `cancelled`/`rejected`.
- It locks the master row, so two children cancelled at the same moment cannot
  both still see the other as live.
- **No live child left** → master set to `cancelled` (only from
  `pending`/`assigned`/`accepted`). Batch set to `cancelled` (only from
  `pending`/`assigned`/`accepted` with `actual_pickup_time IS NULL`). Batch
  totals and fees are left as ordered. `payment_status` is not touched.
- **Live children remain and the cancelled child carried a fee** → the fee is
  added to one live child and set to 0 on the cancelled one.
  `master_orders.delivery_fee` is unchanged, so the live children's fees still
  sum to it. The receiving child is the oldest live one that is not
  delivered/completed. Paid orders are skipped on both sides (a fee collected
  online is a support/refund matter). Rows locked by a concurrent cancel are
  skipped (`SKIP LOCKED`), so this step cannot deadlock with itself.
- Recursion: its only `orders` write changes `delivery_fee`, which does not
  match its own `WHEN` clause. A `pg_trigger_depth() > 3` ceiling is there as
  well.

**D. Trigger `trg_orders_sync_batch_total`** → `orders_sync_delivery_batch_total()`
(same security setup)
- Fires AFTER UPDATE OF status/total_amount/delivery_fee when one of them
  actually changed.
- Sets `delivery_batches.total_amount` to the goods sum of the master's live
  children, for batches not `delivered`/`cancelled`/`failed`, and only if the
  value differs. It writes only `delivery_batches`, which has no triggers.
- It fires after the cascade (name order), so a batch the cascade just cancelled
  keeps its ordered total.
- It covers `retailer_edit_order`, the seller's out-of-stock edit
  (wholesaler/orders/details.tsx), admin edits, partial cancels and rejects.

Preflight (aborts on drift):
- md5 of the 4 relevant function bodies matches the snapshot;
- one overload of each RPC;
- the new objects are absent;
- the exact trigger lists on all 3 tables;
- the 3 status check constraints;
- `current_user = postgres`.

It also reports, as NOTICEs, the 5 stale masters and 5 stale batches.

Postcheck: the bodies were replaced, the grants are unchanged, all 4 functions
are SECURITY DEFINER, owned by postgres and have `search_path` pinned, client
roles cannot EXECUTE the trigger functions, and both triggers are enabled.

## Per-client impact

| Client | Effect |
|---|---|
| Mobile app, retailer (authenticated) | No app change needed. Cancelling the last live order (CancelOrderDialog plain UPDATE) now also cancels the master and batch. Cancelling one of several moves the fee onto the remaining order, and the cancelled order then shows fee 0. "Pay cash instead" at checkout cancels all children in one UPDATE, so the cascade closes the old master and batch. The app's own master update then changes nothing. `retailer_edit_order` totals now reach the batch. New, rare error: if a retailer cancels at the same moment a partner picks up, Postgres may abort one of the two with a deadlock (40P01). The retried cancel then gets ORDER_PICKED_UP, or the retried pickup succeeds. |
| Mobile app, seller | Reject (`status='rejected'`) behaves like a cancel: cascade and fee move. Out-of-stock (`total_amount` update) now updates the batch. Accept (`confirmed`) only triggers a no-op recompute. |
| Delivery partner app (reads `delivery_batches` ⋈ `master_orders`) | All-cancelled orders disappear from `pending` lists. A batch already `accepted` by a partner can turn `cancelled` without a notification. `total_amount` = current goods. `update_delivery_batch_status`: `'failed'` now works; a cancelled batch, or one with no live orders, returns FALSE instead of reviving orders. `accept_delivery_batch` (the mobile repo calls it with a wrong argument name, `p_delivery_partner_id`, so that call already fails) no longer revives cancelled orders. No RPC traffic was seen since June. |
| Admin portal (service_role) | Triggers fire for every role. An admin cancelling or rejecting a child gets the same cascade and fee move. Admin total edits flow to the batch. **Un-cancelling** an order by hand does not reopen the master or batch; that must be done by hand too. |
| Cron `cleanup_pending_orders` (postgres, every 5 min) | Step 2 (cancel unpaid bound online orders after 24 h) now also cancels the batch, which it never did. It cancels the master too, but cron already does that (and sets `payment_status='failed'`), so the trigger's master update finds nothing left to change. Step 1 (DELETE after 15 min) is not affected; see the gaps below. |
| Edge functions / website | No change; they do not write these columns. |

## Not covered (follow-ups, not in this script)

- `update_delivery_batch_status` and `accept_delivery_batch` are SECURITY
  DEFINER and EXECUTE-able by **anon**. They do not check the caller, so anyone
  with the anon key can move or accept any batch. Grants are deliberately left
  as they were; restricting them needs its own traffic check.
- Cron step 1 deletes child orders. That can leave a master and batch `pending`
  with no children. There are 0 such masters today, and the
  `update_delivery_batch_status` guard refuses to move such a batch. An AFTER
  DELETE trigger could close them.
- `master_orders.total_amount`/`grand_total` are still not recomputed on a
  partial cancel or a seller out-of-stock edit; only `retailer_edit_order` does
  that. Online master payments use `master.total_amount + master.delivery_fee`.
- A batch already picked up whose orders are all cancelled (only possible via
  admin/service_role) is left for support. There are 0 today.

## Optional data repair (02_repair_existing.sql)

- It cancels the 5 open masters and 5 open batches whose children are all
  cancelled.
- It aborts if the counts are no longer exactly 5/5, if a picked-up batch with no
  live orders exists, or if a stranded fee or a stale batch total with live
  orders has appeared.
- It does not touch `payment_status` or batch totals.
- `./run.sh repair` first saves `02_repair_preview.sql` output (ids and current
  statuses only) to `repair_backup_<timestamp>.json`.
- Undo, using those ids:
  `update delivery_batches set status='pending', updated_at=now() where id in (…);`
  `update master_orders set status='pending', updated_at=now() where id in (…);`
  Undoing makes the orders acceptable again, which is the bug.

## Run order (each step needs your approval)

1. `./run.sh report`: read-only, re-check the counts.
2. `./run.sh dry-run`: 01 + `80_selftest.sql` in one transaction, then ROLLBACK.
   The self-test inserts throwaway masters, orders and batches. As the buyer
   (`SET LOCAL ROLE authenticated` + JWT claims) it cancels a partial child and a
   last child, then checks the fee move, the cascade, the batch total, the
   `picked_up` and `failed` paths and the cancelled-batch refusals. If a delivery
   partner row exists it also checks `accept_delivery_batch`.
3. `./run.sh apply`, then `./run.sh verify` (expect both triggers, `*_replaced`
   true, `client_can_exec_trigger_fns` false).
4. Optional `./run.sh selftest` after apply (rolled back).
5. Optional `./run.sh repair-dry-run`, then `./run.sh repair`, then verify (expect
   the open stale counts at 0).
6. `./run.sh rollback` if needed: drops both triggers and functions and restores
   the two RPCs from the live snapshot (postcheck compares md5). Data the
   triggers changed while live stays as it is.
