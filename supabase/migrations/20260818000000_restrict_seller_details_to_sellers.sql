-- =====================================================================
-- Stop retailer KYC from writing into seller_details
-- =====================================================================
--
-- DATA MODEL (the rule this migration enforces)
--   retailer  -> ALL profile + KYC data lives in `profiles`
--                (identity columns + profiles.business_details).
--                A retailer must NEVER have a row in `seller_details`.
--   seller    -> wholesalers and manufacturers. `profiles` holds only the
--                identity basics (id, phone_number, role, status, language,
--                fcm_token, ...); every KYC detail (business_name,
--                owner_name, seller_type, registration_number, gst_number,
--                address, description, image_url, ...) lives in
--                `seller_details`, keyed by user_id.
--
-- PROBLEM
-- Users who registered as `retailer` were ending up with rows in
-- `seller_details`.
--
-- ROOT CAUSE
-- `public.update_profile_business_details(uuid, text, text, text, text, text)`
-- is the RPC called by the RETAILER KYC screen (app/(auth)/retailer-kyc.tsx),
-- and that screen is its only caller. As defined in
-- 20250119000000_fix_business_details.sql it did, right after updating
-- profiles.business_details:
--
--     UPDATE seller_details SET business_name = ..., owner_name = ...
--       WHERE user_id = p_user_id;
--     INSERT INTO seller_details (user_id, business_name, owner_name, ...)
--       SELECT p_user_id, ... WHERE NOT EXISTS (...);
--
-- Both statements ran unconditionally with no role check, so every retailer
-- that submitted KYC got a seller_details row. Because
-- `seller_details.seller_type` defaults to 'wholesaler', those retailers
-- also leaked into find_nearby_wholesalers() results.
--
-- THE FIX (this migration)
-- This function belongs entirely to the retailer side of the model, so it
-- now writes `profiles` and nothing else. Both seller_details statements
-- are removed outright - not role-guarded, removed. seller_details is
-- written only by the seller KYC flow (app/(auth)/seller-kyc.tsx upsert)
-- and by the wholesaler screens that update an existing row.
--
-- COMPATIBILITY
-- Signature, parameter names, defaults and return shape are all unchanged,
-- and CREATE OR REPLACE preserves existing EXECUTE grants, so every caller
-- keeps working exactly as before. The 3-argument overload
-- update_profile_business_details(profile_id, business_details, firebase_id)
-- used by components/UserProfile.tsx and app/(main)/profile/user-profile.tsx
-- is a different function and is not touched.
--
-- No existing data is modified by this migration.
-- =====================================================================

CREATE OR REPLACE FUNCTION public.update_profile_business_details(
  p_user_id UUID,
  p_shop_name TEXT,
  p_owner_name TEXT,
  p_address TEXT,
  p_pincode TEXT,
  p_gst_number TEXT DEFAULT NULL
) RETURNS JSONB AS $$
DECLARE
  updated_user_id UUID;
  current_details JSONB;
  updated_details JSONB;
  result JSONB;
BEGIN
  -- First, get current business_details if available
  SELECT id, business_details INTO updated_user_id, current_details
  FROM profiles
  WHERE id = p_user_id;

  IF updated_user_id IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'User not found'
    );
  END IF;

  -- Handle null business_details by creating an empty object
  IF current_details IS NULL THEN
    current_details := '{}'::jsonb;
  END IF;

  -- Create updated business_details JSON
  updated_details := jsonb_build_object(
    'shopName', p_shop_name,
    'ownerName', p_owner_name,
    'address', p_address,
    'pincode', p_pincode,
    'created_at', CURRENT_TIMESTAMP
  );

  -- Add GST number if provided
  IF p_gst_number IS NOT NULL THEN
    updated_details := updated_details || jsonb_build_object('gstNumber', p_gst_number);
  ELSE
    updated_details := updated_details || jsonb_build_object('gstNumber', null);
  END IF;

  -- Update the user profile. `profiles` is the ONLY table this function
  -- writes: it is the retailer store of record. The seller_details
  -- UPDATE + INSERT that used to sit here have been removed - they were
  -- creating seller rows for retailers, and seller KYC data is owned by
  -- the seller KYC flow, never by this function.
  UPDATE profiles
  SET
    business_details = updated_details,
    status = 'active',
    updated_at = CURRENT_TIMESTAMP
  WHERE id = p_user_id
  RETURNING business_details INTO result;

  -- Return success result (shape unchanged for existing callers)
  RETURN jsonb_build_object(
    'success', true,
    'business_details', result
  );
EXCEPTION
  WHEN OTHERS THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', SQLERRM,
      'details', 'SQL error occurred while updating business_details'
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

COMMENT ON FUNCTION public.update_profile_business_details(UUID, TEXT, TEXT, TEXT, TEXT, TEXT) IS
  'Retailer KYC RPC. Writes profiles.business_details only. Must never touch seller_details: retailer data lives in profiles, seller KYC data lives in seller_details and is owned by the seller KYC flow.';

DO $$
BEGIN
  RAISE NOTICE 'update_profile_business_details now writes profiles only; retailers no longer get seller_details rows.';
END $$;
