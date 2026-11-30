-- 2026-11-29 Christmas Offers banner shows again on Home.
-- Two problems: its end date (2025-12-28) has passed, and its signed image link
-- expired on 2026-11-14 (the bucket home_screen_banners is private, so the
-- banner image returned HTTP 400). New end date 2027-03-31 23:59 IST and a fresh
-- one-year signed link (checked: HTTP 200, 1411538 bytes). Only this row changes.
-- The signed link is not stored in git (it is a bearer link to a private file). It was
-- created with POST /storage/v1/object/sign/home_screen_banners/Christmas/christmas_banner.png
-- {"expiresIn":31536000}; this script was run with that link in place of <SIGNED_LINK>.
BEGIN;
DO $$
BEGIN
  IF (SELECT end_date FROM public.banners WHERE id = 'c84672f4-ab1e-498a-9b49-00f314399c1f') <> '2025-12-28 10:16:52.738417+00'::timestamptz THEN
    RAISE EXCEPTION 'preflight: banner end_date changed since this script was written';
  END IF;
END $$;
UPDATE public.banners
SET end_date = '2027-03-31T23:59:59+05:30',
    image_url = '<SIGNED_LINK>'
WHERE id = 'c84672f4-ab1e-498a-9b49-00f314399c1f';
DO $$
BEGIN
  IF (SELECT count(*) FROM public.banners WHERE is_active AND now() BETWEEN coalesce(start_date, now()) AND coalesce(end_date, now())) < 2 THEN
    RAISE EXCEPTION 'self-test: fewer than 2 banners are live after the update';
  END IF;
END $$;
COMMIT;
