-- =============================================================================
-- Migration: enforce_profile_ownership
-- Date: 2026-09-01
-- Purpose: Stop one user from writing another user's profile row.
--
-- WHY THIS WAS DEFERRED, AND WHY IT NO LONGER NEEDS TO BE
-- ------------------------------------------------------
-- 20260901000002 deliberately left this out. The stated reason was that
-- services/auth/linkExistingProfile.ts updates a profile row whose `id` is not
-- the caller's `auth.uid()` — an ownership guard would have broken account
-- linking.
--
-- That reasoning was wrong, and checking the schema settled it:
--
--   * profiles.id is `UUID PRIMARY KEY REFERENCES auth.users(id)`, so a profile
--     row's id IS an auth user id. The two can never diverge.
--   * There is no `user_id` column on profiles — confirmed against the live
--     database, not just the migrations.
--   * Every query in that linking module filtered or wrote `profiles.user_id`,
--     so all of them errored on an undefined column. Nothing imported the module
--     either. It has been removed.
--
-- So the flow this guard was protecting does not exist and never worked. The
-- ownership rule is safe to enforce.
--
-- WHAT THE APP ACTUALLY WRITES (each verified before enabling this)
--   app/(auth)/otp.tsx                 role            .eq('id', <own>)
--   app/(auth)/retailer-kyc.tsx        business/status .eq('id', user.id)
--   app/(auth)/seller-kyc.tsx          status          .eq('id', user.id)
--   app/(main)/profile/index.tsx       shop_image      .eq('id', user.id)
--   app/(main)/home/index.tsx          lat/long        .eq('id', <own>)
--   app/(main)/wholesaler/index.tsx    lat/long        .eq('id', <own>)
--   contexts/LanguageContext.tsx       language        .eq('id', user.id)
--   services/firebase/messaging.ts     fcm_token       .eq('phone_number', own)
--
-- The messaging one targets by phone rather than id, which is still the caller's
-- own row because phone_number is UNIQUE — but it is exactly the shape this guard
-- makes safe: without it, a caller who could name any phone number could park
-- their FCM token on somebody else's profile and receive that person's push
-- notifications.
--
-- PRIVILEGE MODEL
-- Uses `current_user`, matching enforce_payment_status_authority, and this
-- function is deliberately NOT SECURITY DEFINER. That combination is what makes
-- the check work: inside a SECURITY DEFINER profile RPC (create_profile_unified,
-- update_profile_business_details and friends) `current_user` becomes the owner,
-- so those trusted paths pass while ordinary PostgREST writes do not.
--
-- Do NOT switch this to public.is_privileged_caller(): that helper reports
-- service_role and operator sessions, and would return FALSE inside those definer
-- RPCs, blocking the very flows that are supposed to be allowed. The two helpers
-- answer different questions and 20260901000005 documents why.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.enforce_profile_ownership()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_caller UUID := auth.uid();
BEGIN
  -- postgres / supabase_admin / service_role, and any SECURITY DEFINER profile
  -- RPC owned by them.
  IF current_user IN ('postgres', 'supabase_admin', 'supabase_auth_admin', 'service_role') THEN
    RETURN NEW;
  END IF;

  -- No session (an unauthenticated context reaching a table write) has no
  -- ownership claim to check, and RLS is what decides whether it gets this far.
  IF v_caller IS NULL THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.id IS DISTINCT FROM v_caller THEN
      RAISE EXCEPTION 'A profile can only be created for the signed-in account'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN NEW;
  END IF;

  -- UPDATE: the row being written must be the caller's own, and the primary key
  -- must not be repointed at somebody else.
  IF OLD.id IS DISTINCT FROM v_caller THEN
    RAISE EXCEPTION 'Cannot modify another account''s profile'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id THEN
    RAISE EXCEPTION 'A profile id cannot be reassigned'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_profile_ownership ON public.profiles;

CREATE TRIGGER trg_enforce_profile_ownership
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_profile_ownership();

COMMENT ON FUNCTION public.enforce_profile_ownership IS
  'Restricts non-privileged profile writes to the caller''s own row and forbids '
  'reassigning profiles.id. SECURITY DEFINER profile RPCs bypass via current_user, '
  'the same mechanism enforce_payment_status_authority relies on. Must not be '
  'rewritten to use is_privileged_caller(), which would block those RPCs.';

-- -----------------------------------------------------------------------------
-- Schema drift, recorded rather than silently corrected.
--
-- The live profiles table carries five columns that no migration in this
-- repository creates:
--
--   address_proof, business_proof, id_proof, location_updated_at, location_verified
--
-- They were added directly against the database. That means a rebuild from these
-- migrations produces a table the app does not fully match — which is a disaster
-- recovery problem, not a cosmetic one. They are added here with IF NOT EXISTS so
-- the committed schema catches up to reality: a no-op on the live database,
-- and correct on a fresh one.
--
-- Types are inferred from how the app uses them; if the live types differ, the
-- IF NOT EXISTS means the live definition wins and nothing is overwritten.
-- -----------------------------------------------------------------------------

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS address_proof TEXT,
  ADD COLUMN IF NOT EXISTS business_proof TEXT,
  ADD COLUMN IF NOT EXISTS id_proof TEXT,
  ADD COLUMN IF NOT EXISTS location_updated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS location_verified BOOLEAN DEFAULT FALSE;

COMMENT ON COLUMN public.profiles.address_proof IS
  'KYC document reference. Added out-of-band before this migration recorded it.';
COMMENT ON COLUMN public.profiles.business_proof IS
  'KYC document reference. Added out-of-band before this migration recorded it.';
COMMENT ON COLUMN public.profiles.id_proof IS
  'KYC document reference. Added out-of-band before this migration recorded it.';
