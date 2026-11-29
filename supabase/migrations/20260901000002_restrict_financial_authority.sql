-- =============================================================================
-- Migration: restrict_financial_authority
-- Date: 2026-09-01
-- Purpose: Close the database-level financial and reward escalation paths
--          (Critical 4), without changing any flow the app actually performs.
--
-- What was reachable by any ordinary authenticated user before this:
--
--   1. add_to_wallet(user_id, amount) was granted to `authenticated`. One RPC
--      call credited an arbitrary wallet with an arbitrary amount.
--   2. update_referral_setting(key, value) was granted to `authenticated`, so a
--      user could rewrite the reward amounts and the minimum order that governs
--      them, then collect against their own numbers.
--   3. create_sales_team_code(...) let any user mint referral codes, including
--      codes carrying a custom reward payload.
--   4. get_referral_analytics() returned other users' phone numbers alongside
--      earnings, to any caller.
--   5. complete_referral_on_first_order(user_id, order_id, order_amount) took
--      BOTH the beneficiary and the order amount as caller input, and compared
--      the caller's own number against the minimum-order threshold. The order id
--      was never checked against the order table at all.
--   6. Six `FOR ... USING (true)` policies named "Admin can ..." allowed any
--      authenticated user to update referral settings, mint referral codes,
--      change referral status and insert reward rows directly.
--   7. profiles.wallet_balance / total_referral_earnings and the referral linkage
--      columns were writable through the ordinary profile UPDATE path.
--   8. credit_facilities.credit_limit / available_credit / kyc_status were
--      writable by the borrower under "Users can update own credit facility".
--
-- Approach: privileges and value-level guards, not new tables. Every RPC the app
-- calls keeps its exact name and signature, so no client change is required.
--
-- Workflow impact review (each app caller checked):
--   record_referral_click, process_referral_on_signup, get_referral_program_info,
--   get_referral_stats, complete_referral_on_first_order  -> still callable
--   update_available_credit                               -> now actually EXISTS
--   profile KYC / role / status / location / image writes  -> untouched
--   credit facility creation at zero limit                 -> still permitted
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Take the administrative and money-moving referral RPCs away from clients.
--
--    Looked up by name through pg_proc so every overload is covered and no
--    signature has to be guessed. These are called by operators and by other
--    SECURITY DEFINER functions, never by the app: verified against every
--    supabase.rpc(...) call site in the repository.
-- -----------------------------------------------------------------------------

DO $$
DECLARE
  v_fn RECORD;
  v_admin_only TEXT[] := ARRAY[
    'add_to_wallet',
    'get_referral_analytics',
    'update_referral_setting',
    'create_sales_team_code',
    'generate_referral_code'
  ];
BEGIN
  FOR v_fn IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = ANY(v_admin_only)
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', v_fn.sig);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM anon', v_fn.sig);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM authenticated', v_fn.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', v_fn.sig);
    RAISE NOTICE 'Restricted % to service_role', v_fn.sig;
  END LOOP;
END $$;

-- -----------------------------------------------------------------------------
-- 2. Pin search_path on the referral SECURITY DEFINER functions.
--
--    A definer function without a fixed search_path resolves unqualified names
--    using the caller's search_path, which is a standard privilege-escalation
--    route. Behaviour is unchanged: they already reference public objects.
-- -----------------------------------------------------------------------------

DO $$
DECLARE
  v_fn RECORD;
BEGIN
  FOR v_fn IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.prosecdef
      AND p.proname = ANY(ARRAY[
        'add_to_wallet',
        'get_referral_analytics',
        'update_referral_setting',
        'create_sales_team_code',
        'generate_referral_code',
        'record_referral_click',
        'process_referral_on_signup',
        'complete_referral_on_first_order',
        'get_referral_stats',
        'get_referral_program_info'
      ])
  LOOP
    EXECUTE format(
      'ALTER FUNCTION %s SET search_path = public, extensions, pg_temp',
      v_fn.sig
    );
  END LOOP;
END $$;

-- -----------------------------------------------------------------------------
-- 3. complete_referral_on_first_order: derive the amount from the order.
--
--    Same name and same three parameters, so services/referralService.ts is
--    unaffected. p_order_amount is now accepted and ignored — the qualifying
--    amount is read from the order row, and the order must belong to the user
--    being rewarded. That removes both the "claim any amount" and the "reward
--    somebody else" paths.
-- -----------------------------------------------------------------------------

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'referrals'
  ) THEN
    RAISE NOTICE 'Skipping referral function hardening: referrals table does not exist';
    RETURN;
  END IF;

  EXECUTE $fn$
  CREATE OR REPLACE FUNCTION public.complete_referral_on_first_order(
      p_user_id UUID,
      p_order_id UUID,
      p_order_amount NUMERIC
  )
  RETURNS JSONB
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = public, extensions, pg_temp
  AS $body$
  DECLARE
      referral_record RECORD;
      min_order JSONB;
      reward_expiry JSONB;
      expiry_date TIMESTAMP WITH TIME ZONE;
      v_caller UUID := auth.uid();
      v_order_total NUMERIC;
      v_order_status TEXT;
  BEGIN
      -- A signed-in caller may only complete their own referral. A NULL uid means
      -- service_role or a trusted internal call.
      IF v_caller IS NOT NULL AND v_caller <> p_user_id THEN
          RAISE EXCEPTION 'Cannot complete a referral for another user'
            USING ERRCODE = 'insufficient_privilege';
      END IF;

      IF p_order_id IS NULL THEN
          RETURN jsonb_build_object('success', false, 'message', 'An order is required');
      END IF;

      -- The order is the evidence. Read the amount from it rather than trusting
      -- p_order_amount, and require it to belong to the user being rewarded.
      SELECT
        COALESCE(o.total_amount, 0) + COALESCE(o.delivery_fee, 0),
        o.status
      INTO v_order_total, v_order_status
      FROM public.orders o
      WHERE o.id = p_order_id
        AND o.user_id = p_user_id;

      IF v_order_total IS NULL THEN
          RETURN jsonb_build_object('success', false, 'message', 'Order not found for this user');
      END IF;

      IF COALESCE(v_order_status, '') IN ('cancelled', 'rejected') THEN
          RETURN jsonb_build_object('success', false, 'message', 'Order is not eligible');
      END IF;

      -- Find pending referral for this user
      SELECT * INTO referral_record
      FROM public.referrals
      WHERE referee_id = p_user_id
      AND status = 'pending'
      LIMIT 1
      FOR UPDATE;

      IF NOT FOUND THEN
          RETURN jsonb_build_object('success', false, 'message', 'No pending referral found');
      END IF;

      -- Check minimum order amount
      SELECT value INTO min_order
      FROM public.referral_settings
      WHERE key = 'min_order_for_reward' AND is_active = true;

      IF v_order_total < (min_order->>'amount')::NUMERIC THEN
          RETURN jsonb_build_object(
              'success', false,
              'message', 'Order amount does not meet minimum requirement',
              'min_required', min_order->>'amount'
          );
      END IF;

      -- Get reward expiry settings
      SELECT value INTO reward_expiry
      FROM public.referral_settings
      WHERE key = 'reward_expiry_days' AND is_active = true;

      IF (reward_expiry->>'can_expire')::BOOLEAN THEN
          expiry_date := NOW() + ((reward_expiry->>'days')::INTEGER || ' days')::INTERVAL;
      ELSE
          expiry_date := NULL;
      END IF;

      -- Update referral status
      UPDATE public.referrals
      SET status = 'rewarded',
          verified_at = NOW(),
          rewarded_at = NOW(),
          updated_at = NOW()
      WHERE id = referral_record.id;

      -- Create reward for referrer (wallet credit)
      INSERT INTO public.referral_rewards (
          referral_id,
          user_id,
          reward_type,
          amount,
          status,
          expires_at,
          credited_at
      ) VALUES (
          referral_record.id,
          referral_record.referrer_id,
          'wallet_credit',
          referral_record.referrer_reward_amount,
          'credited',
          expiry_date,
          NOW()
      );

      -- Add to referrer's wallet
      UPDATE public.profiles
      SET wallet_balance = COALESCE(wallet_balance, 0) + referral_record.referrer_reward_amount,
          total_referral_earnings = COALESCE(total_referral_earnings, 0) + referral_record.referrer_reward_amount
      WHERE id = referral_record.referrer_id;

      RETURN jsonb_build_object(
          'success', true,
          'message', 'Referral rewards processed successfully',
          'referrer_reward', referral_record.referrer_reward_amount,
          'referee_reward', referral_record.referee_reward_amount
      );
  END;
  $body$;
  $fn$;

  COMMENT ON FUNCTION public.complete_referral_on_first_order(UUID, UUID, NUMERIC) IS
    'Completes a pending referral. p_order_amount is accepted for call compatibility '
    'but ignored: the qualifying amount is read from the order row, and the order '
    'must belong to p_user_id. A signed-in caller may only complete their own referral.';
END $$;

-- -----------------------------------------------------------------------------
-- 4. process_referral_on_signup: a signed-in caller may only attach a referral
--    to themselves, and a referee can only ever be attributed once.
--
--    Still reachable by anon because it runs during signup, before a session
--    exists in some paths. The money path is closed in step 3, so the worst an
--    anonymous caller can now do is create a pending attribution that pays out
--    only against a real qualifying order belonging to that account.
--
--    Enforced on the `referrals` table rather than by editing the function body.
--    auth.uid() is readable inside a trigger even when the surrounding function
--    runs as its owner, so the check works wherever the insert originates, and
--    the attribution logic itself is left completely untouched.
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.enforce_referral_attribution_integrity()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_caller UUID := auth.uid();
BEGIN
  -- A signed-in caller can only attribute a referral to their own account.
  -- A NULL uid is an operator or internal call with no session.
  IF v_caller IS NOT NULL AND NEW.referee_id IS DISTINCT FROM v_caller THEN
    RAISE EXCEPTION 'A referral can only be attributed to the signed-in account'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- Self-referral pays the referrer for their own signup.
  IF NEW.referrer_id IS NOT NULL AND NEW.referrer_id = NEW.referee_id THEN
    RAISE EXCEPTION 'An account cannot refer itself'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  -- One attribution per account, so a referee cannot be re-attributed to
  -- generate a second reward.
  IF EXISTS (
    SELECT 1 FROM public.referrals r
    WHERE r.referee_id = NEW.referee_id
      AND r.id IS DISTINCT FROM NEW.id
  ) THEN
    RAISE EXCEPTION 'This account has already been attributed to a referrer'
      USING ERRCODE = 'unique_violation';
  END IF;

  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'referrals'
  ) THEN
    DROP TRIGGER IF EXISTS trg_enforce_referral_attribution_integrity ON public.referrals;
    CREATE TRIGGER trg_enforce_referral_attribution_integrity
      BEFORE INSERT ON public.referrals
      FOR EACH ROW
      EXECUTE FUNCTION public.enforce_referral_attribution_integrity();
  ELSE
    RAISE NOTICE 'Skipping referral attribution trigger: referrals table not present';
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 5. Remove the "Admin can ..." policies that were predicated on `true`.
--
--    No app code writes these tables directly — every referral write goes
--    through a SECURITY DEFINER RPC, which bypasses RLS — so removing the
--    client's direct write path changes no working behaviour. The read policies
--    that scope rows to auth.uid() are deliberately left in place.
-- -----------------------------------------------------------------------------

DO $$
DECLARE
  v_table TEXT;
  v_policy RECORD;
  v_tables TEXT[] := ARRAY[
    'referral_settings',
    'referral_codes',
    'referrals',
    'referral_rewards',
    'referral_link_clicks'
  ];
BEGIN
  FOREACH v_table IN ARRAY v_tables LOOP
    IF NOT EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = v_table
    ) THEN
      CONTINUE;
    END IF;

    FOR v_policy IN
      SELECT policyname, cmd
      FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename = v_table
        AND cmd <> 'SELECT'
    LOOP
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_policy.policyname, v_table);
      RAISE NOTICE 'Dropped write policy % on %', v_policy.policyname, v_table;
    END LOOP;

    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR ALL TO service_role USING (true) WITH CHECK (true)',
      'service_role_manages_' || v_table, v_table
    );

    EXECUTE format('REVOKE INSERT, UPDATE, DELETE ON TABLE public.%I FROM anon', v_table);
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE ON TABLE public.%I FROM authenticated', v_table);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', v_table);
  END LOOP;
END $$;

-- -----------------------------------------------------------------------------
-- 6. Make the wallet and referral-linkage columns on profiles unwritable by
--    clients.
--
--    A trigger rather than a policy, for the same reason as payment_status: RLS
--    WITH CHECK cannot say "every column except these", and the profile UPDATE
--    path is used constantly by KYC, language, location and image flows that
--    must keep working.
--
--    Deliberately narrow. role and status are NOT included: app code writes both
--    directly during signup and KYC (app/(auth)/otp.tsx sets role,
--    seller-kyc.tsx and retailer-kyc.tsx set status), and blocking them would
--    break onboarding. They are an authorization concern to be addressed with
--    the onboarding flow, not silently here.
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.enforce_profile_financial_authority()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  -- SECURITY DEFINER functions (referral processing, wallet credit) run as the
  -- function owner and are the intended writers.
  IF current_user IN ('postgres', 'supabase_admin', 'service_role') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF COALESCE(NEW.wallet_balance, 0) <> 0
       OR COALESCE(NEW.total_referral_earnings, 0) <> 0
       OR COALESCE(NEW.total_referrals, 0) <> 0
       OR NEW.referred_by IS NOT NULL
       OR NEW.referral_code IS NOT NULL THEN
      RAISE EXCEPTION 'Wallet and referral fields cannot be set on profile creation'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.wallet_balance IS DISTINCT FROM OLD.wallet_balance
     OR NEW.total_referral_earnings IS DISTINCT FROM OLD.total_referral_earnings
     OR NEW.total_referrals IS DISTINCT FROM OLD.total_referrals
     OR NEW.referred_by IS DISTINCT FROM OLD.referred_by
     OR NEW.referral_code IS DISTINCT FROM OLD.referral_code THEN
    RAISE EXCEPTION 'Wallet and referral fields are managed by the server and cannot be modified directly'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  RETURN NEW;
END;
$$;

DO $$
BEGIN
  -- Only attach once the referral columns actually exist.
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'wallet_balance'
  ) THEN
    DROP TRIGGER IF EXISTS trg_enforce_profile_financial_authority ON public.profiles;
    CREATE TRIGGER trg_enforce_profile_financial_authority
      BEFORE INSERT OR UPDATE ON public.profiles
      FOR EACH ROW
      EXECUTE FUNCTION public.enforce_profile_financial_authority();
  ELSE
    RAISE NOTICE 'Skipping profile financial trigger: wallet_balance column not present';
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 7. Credit facilities: the borrower stops being the authority on their own
--    limit, balance and KYC state.
--
--    services/credit/CreditService.ts calls update_available_credit and, when
--    that call fails, falls back to writing available_credit straight from the
--    device. No migration ever created that function, so the fallback was the
--    live path — the borrower's own client decided their balance.
--
--    Both halves are fixed together, in this order, so the flow never breaks:
--    the function is created first, then direct writes are refused. Because the
--    RPC now exists, the client fallback stops being reached.
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.update_available_credit(
  p_retailer_id UUID,
  p_amount_change NUMERIC
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_caller UUID := auth.uid();
  v_limit NUMERIC;
  v_available NUMERIC;
  v_new NUMERIC;
BEGIN
  IF p_retailer_id IS NULL OR p_amount_change IS NULL THEN
    RAISE EXCEPTION 'p_retailer_id and p_amount_change are required'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  IF v_caller IS NOT NULL AND v_caller <> p_retailer_id THEN
    RAISE EXCEPTION 'Cannot change another retailer''s available credit'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  SELECT credit_limit, available_credit
  INTO v_limit, v_available
  FROM public.credit_facilities
  WHERE retailer_id = p_retailer_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No credit facility for this retailer'
      USING ERRCODE = 'no_data_found';
  END IF;

  -- Clamped to the approved limit at the top and zero at the bottom. Since the
  -- limit itself is not client-writable (trigger below), a retailer cannot mint
  -- credit: the most a replayed or inflated call can do is restore the balance
  -- to the limit already granted to them.
  v_new := LEAST(GREATEST(COALESCE(v_available, 0) + p_amount_change, 0), COALESCE(v_limit, 0));

  UPDATE public.credit_facilities
  SET available_credit = v_new,
      updated_at = NOW()
  WHERE retailer_id = p_retailer_id;
END;
$$;

ALTER FUNCTION public.update_available_credit(UUID, NUMERIC) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.update_available_credit(UUID, NUMERIC) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_available_credit(UUID, NUMERIC)
  TO authenticated, service_role;

COMMENT ON FUNCTION public.update_available_credit IS
  'Adjusts a retailer''s available credit within their approved limit. Callers may '
  'only affect their own facility. Replaces the client-side fallback in '
  'CreditService, which wrote available_credit directly from the device.';

CREATE OR REPLACE FUNCTION public.enforce_credit_facility_authority()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF current_user IN ('postgres', 'supabase_admin', 'service_role') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    -- Creating one's own facility is a normal app action, but only at zero.
    IF COALESCE(NEW.credit_limit, 0) <> 0
       OR COALESCE(NEW.available_credit, 0) <> 0
       OR COALESCE(NEW.kyc_status, 'pending') <> 'pending'
       OR NEW.kyc_verified_at IS NOT NULL
       OR NEW.nbfc_customer_id IS NOT NULL THEN
      RAISE EXCEPTION 'A credit facility can only be created with a zero limit and pending KYC'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.credit_limit IS DISTINCT FROM OLD.credit_limit
     OR NEW.available_credit IS DISTINCT FROM OLD.available_credit
     OR NEW.kyc_status IS DISTINCT FROM OLD.kyc_status
     OR NEW.kyc_verified_at IS DISTINCT FROM OLD.kyc_verified_at
     OR NEW.nbfc_customer_id IS DISTINCT FROM OLD.nbfc_customer_id THEN
    RAISE EXCEPTION 'Credit limit, balance and KYC status are set by the lender, not the borrower'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'credit_facilities'
  ) THEN
    DROP TRIGGER IF EXISTS trg_enforce_credit_facility_authority ON public.credit_facilities;
    CREATE TRIGGER trg_enforce_credit_facility_authority
      BEFORE INSERT OR UPDATE ON public.credit_facilities
      FOR EACH ROW
      EXECUTE FUNCTION public.enforce_credit_facility_authority();
  ELSE
    RAISE NOTICE 'Skipping credit facility trigger: table not present';
  END IF;
END $$;

COMMENT ON FUNCTION public.enforce_profile_financial_authority IS
  'Blocks non-privileged callers from writing profiles.wallet_balance, '
  'total_referral_earnings, total_referrals, referred_by and referral_code. '
  'Deliberately does not cover role/status, which onboarding writes directly.';

COMMENT ON FUNCTION public.enforce_credit_facility_authority IS
  'Blocks borrowers from setting their own credit limit, available balance or KYC '
  'state. Facility creation at zero with pending KYC is still allowed.';
