# Wave 1 production lockdown (2026-10-31)

**Status: prepared, nothing applied.** Every file here was generated from a read-only snapshot of project `xcpznnkpjgyrpbvpnvit`. Each file was parsed offline with the real Postgres parser (libpg_query) and contained no errors. No statement has been executed against production yet.

These files are a hotfix, not migrations. Production's migration history records only 25 of the 92 local versions, so `supabase db push` would try to replay about 67 old migrations. **Do not run `db push`, and do not move these files into `supabase/migrations/`.**

## Files

| File | What it does | Breaks anything in the app? |
|---|---|---|
| `01_lockdown.sql` | See the detail below this table. | Not expected. Every change was checked against the app's call sites (details below). |
| `02_otp_quota.sql` | Creates the `otp_send_attempts` table and the `consume_otp_send_quota` function, which caps OTP sends at 5 per number per 15 minutes and 20 per day. Uses an advisory lock so concurrent requests can't race past the limit. | No |
| `03_admin_lockdown.sql` | **Opt-in.** Stops anon reading `admin_credentials` (including password hashes), and makes `admin_roles` and `message_templates` service_role only. | **Yes, possibly: the admin web portal.** Apply only after confirming how it logs in. |
| `90_verify.sql` | Read-only post-checks; every row should show `ok = true`. | n/a |
| `99_rollback.sql`, `98_rollback_admin.sql` | Restore the exact previous state: original policies, function bodies and grants. | n/a |
| `run.sh` | `preflight` · `dry-run` · `apply` · `verify` · `rollback` · `apply-admin` · `rollback-admin` | n/a |

`01_lockdown.sql` is a single transaction that does the following:
- Removes anon access to `profiles`, `seller_details` and 7 SECURITY DEFINER views.
- Enables RLS on 5 open tables.
- Replaces the `USING (true)` / `WITH CHECK (true)` INSERT and UPDATE policies on `orders`, `master_orders`, `profiles`, `products` and `seller_details` with owner- or participant-scoped ones.
- Restricts 13 privileged or unused RPCs to service_role, including `update_payment_config`, `delete_pending_online_orders` and the `create_*profile*` family.
- Removes anon access from 5 delivery and referral RPCs.
- Adds an ownership guard to 17 RPCs, so a caller can only act on their own `p_user_id`.

`01_lockdown.sql` also has two built-in safety checks:
- **Before:** it aborts if production has drifted from the snapshot, or if the script has already been applied.
- **After:** it aborts and rolls back if any expected change didn't take effect.

### Why `01` should not break the app
- **`update_payment_config`:** the app only *reads* the payment config (`app/(main)/payment/methods.tsx` calls `fetchUpiConfig`). Nothing in the app writes it.
- **Guarded RPCs:** every app call passes the signed-in user's own id (`user.id` or `retailerId`). The guard only rejects calls for *someone else's* id, and service_role always passes.
- **Core-table writes:** each app write site filters by its own id: profile updates by `id`, seller updates by `user_id`, product updates by the seller's own products, order inserts with `user_id: user.id`, and status changes by the order's seller or buyer.
- **Delivery partners:** they keep update rights on orders in batches assigned to them.
- **Reads:** SELECT on the core tables is deliberately left as it is, because the app joins seller profiles for display.
- **Views the app uses:** `customer_order_tracking`, `delivery_partner_batches` and `ai_orders_view` keep working for signed-in users.
- **Cleanup job:** it keeps running, because pg_cron executes it as `postgres`.
- **Known dead paths, already failing today:**
  - The id-less profile insert in `store/auth.ts` (`profiles.id` has no default).
  - `create_user_profile` (the app passes a parameter the function doesn't have).
  - `accept_delivery_batch` (the app passes `p_delivery_partner_id`, but the function takes `p_user_id`).

## Do these yourself first (no code involved)
1. **Rotate both admin passwords.** They are hardcoded in plain text inside `validate_admin_credentials`. Edit that function in the SQL editor, or better, replace it with a bcrypt check against `password_hash` (see wave 2).
2. **Rotate the AuthKey API key** in the AuthKey console. Then run `supabase secrets set AUTHKEY=<new key> --project-ref xcpznnkpjgyrpbvpnvit`. The old key is hardcoded in the *deployed* `sms-hook`.
3. **Check the payout account.** In the dashboard, confirm the single active row in `payment_config` holds your real UPI and bank details. Anyone could have replaced it until `01` is applied.
4. **Rotate the keystore password** that is committed in `android/gradle.properties`.

## Order of operations

```
cd supabase/hotfix/20261031_wave1
./run.sh preflight          # read-only. Expect snapshot_policy_present=1, hotfix_policies_present=0
./run.sh dry-run            # runs 01, 02, 03 and ROLLS BACK. Proves they execute cleanly on prod.
./run.sh apply              # commits 01 + 02, then runs verify
#   -> smoke-test the app (list below)
./run.sh apply-admin        # optional, after the admin-portal check
```

The dry run takes brief table locks while each transaction is open (`lock_timeout` is 5 s, so it gives up rather than queueing behind traffic). Run it at a quiet time.

### Redeploy `sms-hook` (after `02`)
The deployed hook only logs a warning when the signature check fails, and it accepts a direct `{phone, token}` request. That lets anyone send WhatsApp messages from your account. The local version fixes this:
- The signature check is enforced, and the direct-send path is gone.
- The OTP is never logged.
- It counts sends against the `02` quota.
- It no longer strips a leading "91" from real numbers.
- It accepts the dashboard secret format `v1,whsec_…`. I tested this against `standardwebhooks@1.0.0`: the dashboard format is accepted; a wrong secret, a tampered payload and an unsigned request are all rejected; and 7 phone formats normalise correctly.

1. In the dashboard, open **Authentication → Hooks → Send SMS** and confirm the hook is enabled and points at `…/functions/v1/sms-hook`. Copy its secret.
2. Set the secret: `supabase secrets set SEND_SMS_HOOK_SECRETS='v1,whsec_…' --project-ref xcpznnkpjgyrpbvpnvit`
3. Deploy: `supabase functions deploy sms-hook --project-ref xcpznnkpjgyrpbvpnvit --no-verify-jwt`
4. Log in with a real test number and check the hook logs for `Sending WhatsApp OTP to: 98XXXXXX10`.
5. **If login breaks**, run `supabase secrets set SMS_HOOK_ALLOW_UNVERIFIED=true --project-ref xcpznnkpjgyrpbvpnvit`. Login works again immediately, and the direct-send path stays closed. Then fix the secret and unset the flag.

## Smoke test after `apply`
Run these on a test retailer account and a test seller account:
- [ ] OTP login as a new user and as a returning user
- [ ] Retailer KYC submit (`update_profile_business_details`), profile photo (`update_profile_image_url`), KYC document (`update_kyc_document`)
- [ ] Browse, search and category screens; add to cart
- [ ] COD checkout with a single seller, then COD checkout with two sellers (writes `orders`, `master_orders` and `seller_notifications`)
- [ ] Seller: accept an order, mark it dispatched, edit a product, update stock, edit seller profile
- [ ] AI chat: send a message, then reopen the chat to load history
- [ ] `./run.sh verify`: every check `ok = true`, and every anon probe shows `*/0` or no access

If any of these fails, run `./run.sh rollback` to restore the previous state exactly. Then report which flow broke.

## Not in wave 1 (next)
- **Online payments are still broken.** Every online payment is captured but never settled, and the order is deleted after 15 minutes. Fixing it means deploying the repo's `razorpay-function` and `verify-razorpay-payment` together with migrations `…04`/`…05`, plus a Razorpay webhook. That needs its own test plan with a real ₹1 payment. **Until then, hide the online payment option in the app** or treat every online payment as a manual refund case.
- **Role and status freeze on `profiles`.** Users can still change their own role. Fixing it means moving role selection and KYC approval into server RPCs, which requires an app change.
- **Narrow reads:** SELECT on `orders`, `master_orders` and `profiles`; the remaining 7 RLS-off tables (admin and ERP); the `oi_*` tables; `delivery_batches`; `master_products` writes; and the public `whatsapp_incoming_messages` and `product_recommendations` policies.
- **Admin auth:** replace the hardcoded `validate_admin_credentials` with bcrypt, add attempt limits, and move the portal off the anon key.
- **Order integrity:** the pricing trigger (it doesn't exist in production yet), an UPDATE freeze on order money columns, a `delivery_fee >= 0` check, and a fix for the radius trigger, which always bypasses today.
- **Functions:** bulk `REVOKE EXECUTE … FROM anon` on the remaining SECURITY DEFINER functions.
- **Migrations:** baseline the real schema with `supabase db pull` and repair the migration history.
- **Unknown public functions:** inspect `smart-service` and `super-endpoint`. Both are deployed with `verify_jwt=false`, and their source couldn't be downloaded.
