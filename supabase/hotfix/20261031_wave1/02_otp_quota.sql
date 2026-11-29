-- Wave 1 step 2: OTP send quota. Copy of supabase/migrations/20260901000003_otp_send_quota.sql
-- (not yet applied in production; now with a per-number advisory lock), wrapped
-- in a transaction. Creates one new service_role-only table and function.
BEGIN;
-- =============================================================================
-- Migration: otp_send_quota
-- Date: 2026-09-01
-- Purpose: Bound OTP delivery per phone number, so a caller who can reach the
--          SMS hook cannot turn it into an unbounded WhatsApp bill or an SMS
--          bombing tool aimed at one victim.
--
-- Signature verification (fixed in the sms-hook function alongside this) proves
-- who is calling. It does not bound how often. Supabase Auth will happily invoke
-- the hook for every signInWithOtp request, and each invocation costs money and
-- puts a message on somebody's phone, so a scripted loop against the public
-- signup endpoint is still a real cost and harassment vector.
--
-- Numbers are stored as a salted hash, never in plaintext: this table exists to
-- count, not to hold a directory of everyone who has ever tried to sign in.
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.otp_send_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- sha256(salt || phone). The hook supplies the hash; this table never sees a
  -- phone number.
  phone_hash TEXT NOT NULL,
  purpose TEXT NOT NULL DEFAULT 'signup',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- The only query pattern: count recent rows for one hash.
CREATE INDEX IF NOT EXISTS idx_otp_send_attempts_hash_time
  ON public.otp_send_attempts (phone_hash, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_otp_send_attempts_created_at
  ON public.otp_send_attempts (created_at);

ALTER TABLE public.otp_send_attempts ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.otp_send_attempts FROM PUBLIC;
REVOKE ALL ON TABLE public.otp_send_attempts FROM anon;
REVOKE ALL ON TABLE public.otp_send_attempts FROM authenticated;
GRANT ALL ON TABLE public.otp_send_attempts TO service_role;

-- -----------------------------------------------------------------------------
-- consume_otp_send_quota: atomically check and record one send.
--
-- Returns the decision plus the numbers behind it, so the caller can log a
-- refusal usefully and tell the user when to try again.
--
-- Two windows, because they defend different things:
--   * short window  — stops a tight retry loop against one number
--   * long window   — stops slow drip abuse that stays under the short limit
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.consume_otp_send_quota(
  p_phone_hash TEXT,
  p_purpose TEXT DEFAULT 'signup',
  p_short_window INTERVAL DEFAULT INTERVAL '15 minutes',
  p_short_limit INTEGER DEFAULT 5,
  p_long_window INTERVAL DEFAULT INTERVAL '24 hours',
  p_long_limit INTEGER DEFAULT 20
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_short_count INTEGER;
  v_long_count INTEGER;
  v_retry_after TIMESTAMPTZ;
BEGIN
  IF COALESCE(BTRIM(p_phone_hash), '') = '' THEN
    RAISE EXCEPTION 'p_phone_hash is required'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  -- Serialise concurrent sends for the same number. Without this, parallel hook
  -- calls all count before any of them inserts, and every one is allowed.
  PERFORM pg_advisory_xact_lock(hashtextextended('otp_send_quota:' || p_phone_hash, 0));

  SELECT COUNT(*) INTO v_short_count
  FROM public.otp_send_attempts
  WHERE phone_hash = p_phone_hash
    AND created_at > NOW() - p_short_window;

  IF v_short_count >= p_short_limit THEN
    SELECT MIN(created_at) + p_short_window INTO v_retry_after
    FROM public.otp_send_attempts
    WHERE phone_hash = p_phone_hash
      AND created_at > NOW() - p_short_window;

    RETURN jsonb_build_object(
      'allowed', false,
      'reason', 'short_window_exceeded',
      'limit', p_short_limit,
      'used', v_short_count,
      'retry_after', v_retry_after
    );
  END IF;

  SELECT COUNT(*) INTO v_long_count
  FROM public.otp_send_attempts
  WHERE phone_hash = p_phone_hash
    AND created_at > NOW() - p_long_window;

  IF v_long_count >= p_long_limit THEN
    SELECT MIN(created_at) + p_long_window INTO v_retry_after
    FROM public.otp_send_attempts
    WHERE phone_hash = p_phone_hash
      AND created_at > NOW() - p_long_window;

    RETURN jsonb_build_object(
      'allowed', false,
      'reason', 'daily_limit_exceeded',
      'limit', p_long_limit,
      'used', v_long_count,
      'retry_after', v_retry_after
    );
  END IF;

  INSERT INTO public.otp_send_attempts (phone_hash, purpose)
  VALUES (p_phone_hash, COALESCE(p_purpose, 'signup'));

  -- Opportunistic cleanup. Cheap, keeps the table from growing without needing a
  -- scheduled job to exist and stay scheduled.
  DELETE FROM public.otp_send_attempts
  WHERE created_at < NOW() - GREATEST(p_long_window, INTERVAL '7 days');

  RETURN jsonb_build_object(
    'allowed', true,
    'short_used', v_short_count + 1,
    'short_limit', p_short_limit,
    'long_used', v_long_count + 1,
    'long_limit', p_long_limit
  );
END;
$$;

ALTER FUNCTION public.consume_otp_send_quota(TEXT, TEXT, INTERVAL, INTEGER, INTERVAL, INTEGER)
  OWNER TO postgres;

REVOKE ALL ON FUNCTION public.consume_otp_send_quota(TEXT, TEXT, INTERVAL, INTEGER, INTERVAL, INTEGER)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.consume_otp_send_quota(TEXT, TEXT, INTERVAL, INTEGER, INTERVAL, INTEGER)
  TO service_role;

COMMENT ON TABLE public.otp_send_attempts IS
  'Salted-hash counter of OTP deliveries per phone number. Used by the sms-hook '
  'edge function to bound cost and prevent SMS bombing. Never stores a phone number.';

COMMENT ON FUNCTION public.consume_otp_send_quota IS
  'Atomically checks and records one OTP send against a short and a daily window. '
  'Returns {allowed, ...}. service_role only: the caller is the sms-hook function.';

COMMIT;
