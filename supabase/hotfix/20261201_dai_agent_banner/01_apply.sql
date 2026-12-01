-- 2026-12-01 Home banner for Dai Agent (owner request): always on, first slide.
-- Image: docs/design/banners/dai-agent-banner.jpg (built by
-- scripts/banners/make_dai_banner.py from a real Dai order: 12 kg Aashirvaad
-- Iodised Salt from N Agencies, Rs 180 + Rs 20 delivery). It is uploaded to the
-- private bucket home_screen_banners and shown through a one-year signed link,
-- like the other banners; run.sh puts that link in place of <SIGNED_LINK> (the
-- link is a bearer credential, so it is not stored in git).
-- Tap opens the Dai chat at once. Builds older than the Dai Agent button ignore
-- skipIntro and play the slower intro first.
BEGIN;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.banners WHERE title = 'Order with Dai Agent') THEN
    RAISE EXCEPTION 'preflight: a Dai Agent banner already exists';
  END IF;
END $$;
INSERT INTO public.banners
  (title, subtitle, image_url, action_type, action_value, display_order, is_active,
   start_date, end_date, target_user_types)
VALUES
  ('Order with Dai Agent', 'Speak, type or send a photo of your list', '<SIGNED_LINK>',
   'screen', '/(main)/phone-order?aiMode=true&skipIntro=true', 0, true,
   NULL, NULL, ARRAY['retailer']);
DO $$
BEGIN
  IF (SELECT count(*) FROM public.banners WHERE is_active
        AND now() BETWEEN coalesce(start_date, now()) AND coalesce(end_date, now())) < 3 THEN
    RAISE EXCEPTION 'self-test: expected 3 live banners after the insert';
  END IF;
END $$;
COMMIT;
