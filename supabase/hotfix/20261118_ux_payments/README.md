# ux_payments hotfix (2026-11-18)

**Status: prepared, nothing applied.** Written against the live definition of `public.cleanup_pending_orders()` read (read-only) from project `xcpznnkpjgyrpbvpnvit` on 2026-11-18. Every file was parsed offline with libpg_query (pglast), including the PL/pgSQL bodies and the two SQL statements inside the new function, and had no errors. No statement has been run against production.

These files are a hotfix, not migrations. **Do not run `db push`, and do not move these files into `supabase/migrations/`.**

## The problem

The pg_cron job (every 5 minutes, as `postgres`) deletes every pending non-COD order whose `payment_initiated_at` is more than 15 minutes old. `payment_intents` references orders and master orders `ON DELETE CASCADE`, so the delete also removes the intent that binds the order to its Razorpay order. If the payment is captured after minute 15, `settle_razorpay_payment` can no longer find the intent ("No payment intent is bound to Razorpay order"): the money is taken and the order is gone. There is no Razorpay webhook to catch this.

Multi-seller orders were exposed even more: the app writes `payment_initiated_at` on child orders once, at creation, and `create_payment_intent` refreshes only the master order's value, so a retry did not protect the children.

## Files

| File | What it does |
|---|---|
| `01_cleanup_keep_bound_orders.sql` | Replaces the body of `cleanup_pending_orders()` (same signature, return type, owner, SECURITY DEFINER, search_path and grants). Single transaction with a preflight (aborts on drift: body md5, return type, columns, check-constraint values) and a postcheck (new body installed, grants unchanged, cron job active). |
| `90_verify.sql` | Read-only post-checks (`ok = true` on every row) plus two monitoring counts. |
| `99_rollback.sql` | Restores the exact 2026-11-18 live body (verified by md5) without touching grants. |
| `run.sh` | `preflight` · `dry-run` · `apply` · `verify` · `rollback` |

## New behaviour

1. **No Razorpay order bound** (no `payment_intents` row with a `razorpay_order_id` for the order or its master order): deleted after 15 minutes, as today. Nothing can be captured against these orders, because the app opens Razorpay only with a server-created, bound Razorpay order. Three refinements:
   - The 15 minutes count from the latest of the order's and its master order's `payment_initiated_at`.
   - Rows referenced by `seller_notifications` are skipped. That foreign key has no ON DELETE action, so one such row made the whole DELETE fail on every run.
   - Rows locked by a concurrent settlement are skipped (`SKIP LOCKED`) until the next run.
2. **Razorpay order bound:** never deleted. If the intent is still open 24 hours after the latest attempt, the order gets `status = 'cancelled'` and a `cancellation_reason`. Its master order (once every child is cancelled) gets `status = 'cancelled'` and `payment_status = 'failed'`. `orders.payment_status` stays `'pending'`, because `orders_payment_status_check` does not allow `'failed'`.

### Effect on each client

- **Retailer app:** abandoned orders where the Razorpay sheet never opened still disappear after 15 minutes. Orders where the sheet opened stay "Payment pending" for up to 24 hours, then show as Cancelled. The app's new "Check payment status" button and pending-payment banner can settle a late capture during that window.
- **Seller app:** a payment-pending online order stays visible for up to 24 hours instead of 15 minutes, then shows as cancelled. This is the main cost of the change.
- **Admin portal, website, delivery app:** no change.
- **Edge functions:** no change. `settle_razorpay_payment` ignores `status`, so a capture more than 24 hours late still settles. It lands on a cancelled order (`payment_status = 'paid'`, `status = 'cancelled'`). `90_verify.sql` counts these; refund or reinstate each by hand.

Production had 0 payment intents and 0 pending online orders on 2026-11-18, so applying the change alters no existing row.

## Order of operations

```
cd supabase/hotfix/20261118_ux_payments
./run.sh preflight   # read-only. Expect snapshot_body_present = t, hotfix_present = f
./run.sh dry-run     # runs 01, calls the new function once, ROLLS BACK
./run.sh apply       # commits 01, then runs verify
```

`apply` and `rollback` ask you to type the project ref. Apply this together with, or before, the app release that reuses pending orders on retry. The app changes are safe without it, but a late capture still loses its intent until the hotfix is applied.

## Rollback

`./run.sh rollback` restores the old body. **Warning:** the next cron run (within 5 minutes) then deletes every bound order older than 15 minutes, together with its payment intent. Check `bound_unpaid_open_orders` in `./run.sh verify` first.
