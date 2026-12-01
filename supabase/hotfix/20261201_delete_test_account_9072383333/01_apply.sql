-- 2026-12-01 Delete test account Kiro Test Store (9072383333) so the owner can
-- sign up again with it. Project xcpznnkpjgyrpbvpnvit.
-- User id f1d47020-49b7-4028-a974-2bbb747c0f7c. Its 3 orders were all to
-- N Agencies (the owner's seller test account) and are cancelled.
BEGIN;

DO $pre$
DECLARE uid uuid := 'f1d47020-49b7-4028-a974-2bbb747c0f7c';
BEGIN
  IF (SELECT count(*) FROM auth.users WHERE id = uid AND phone = '9072383333') <> 1 THEN
    RAISE EXCEPTION 'preflight: auth user for 9072383333 not found or changed';
  END IF;
  IF (SELECT count(*) FROM public.profiles WHERE id = uid AND phone_number = '9072383333'
        AND business_details->>'shopName' = 'Kiro Test Store') <> 1 THEN
    RAISE EXCEPTION 'preflight: profile is not Kiro Test Store';
  END IF;
  IF (SELECT count(*) FROM public.orders WHERE user_id = uid) <> 3
     OR EXISTS (SELECT 1 FROM public.orders WHERE user_id = uid
                AND (status <> 'cancelled' OR seller_id <> '4fce611f-1c6d-4022-94d8-a57d19c3ab00')) THEN
    RAISE EXCEPTION 'preflight: orders differ from the 3 cancelled N Agencies test orders';
  END IF;
END
$pre$;

-- These reference the user or its orders with no ON DELETE action, so they go first.
DELETE FROM public.seller_notifications
 WHERE order_id IN (SELECT id FROM public.orders WHERE user_id = 'f1d47020-49b7-4028-a974-2bbb747c0f7c');
DELETE FROM public.notifications
 WHERE user_id = 'f1d47020-49b7-4028-a974-2bbb747c0f7c'
    OR reference_id::text IN (
         SELECT id::text FROM public.orders WHERE user_id = 'f1d47020-49b7-4028-a974-2bbb747c0f7c'
         UNION SELECT id::text FROM public.master_orders WHERE user_id = 'f1d47020-49b7-4028-a974-2bbb747c0f7c');
DELETE FROM public.user_notification_settings WHERE user_id = 'f1d47020-49b7-4028-a974-2bbb747c0f7c';

-- Orders (child orders, then master orders; delivery batches and payment intents cascade).
DELETE FROM public.purchase_history WHERE retailer_id = 'f1d47020-49b7-4028-a974-2bbb747c0f7c';
DELETE FROM public.orders WHERE user_id = 'f1d47020-49b7-4028-a974-2bbb747c0f7c';
DELETE FROM public.master_orders WHERE user_id = 'f1d47020-49b7-4028-a974-2bbb747c0f7c';

-- Login. Cascades to profiles and everything that references it (cart, wishlist,
-- settings, referral code, Dai chats and messages, rate limits, payment intents).
DELETE FROM auth.users WHERE id = 'f1d47020-49b7-4028-a974-2bbb747c0f7c';

DO $post$
DECLARE uid uuid := 'f1d47020-49b7-4028-a974-2bbb747c0f7c';
BEGIN
  IF EXISTS (SELECT 1 FROM auth.users WHERE id = uid OR phone = '9072383333')
     OR EXISTS (SELECT 1 FROM public.profiles WHERE id = uid OR phone_number = '9072383333')
     OR EXISTS (SELECT 1 FROM public.orders WHERE user_id = uid)
     OR EXISTS (SELECT 1 FROM public.master_orders WHERE user_id = uid)
     OR EXISTS (SELECT 1 FROM public.ai_conversations WHERE user_id = uid)
     OR EXISTS (SELECT 1 FROM public.cart_items WHERE retailer_id = uid) THEN
    RAISE EXCEPTION 'postcheck: something for 9072383333 is still there';
  END IF;
END
$post$;

COMMIT;
