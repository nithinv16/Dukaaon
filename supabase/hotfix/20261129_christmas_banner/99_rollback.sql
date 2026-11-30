-- Undo 01_apply.sql: the banner row as it was on 2026-11-29 (its image link had expired).
-- The old (expired) link is not stored in git; it returned HTTP 400 anyway. To restore
-- the old row, re-sign the image and put the new link in place of <SIGNED_LINK>.
BEGIN;
UPDATE public.banners
SET end_date = '2025-12-28 10:16:52.738417+00',
    image_url = '<SIGNED_LINK>'
WHERE id = 'c84672f4-ab1e-498a-9b49-00f314399c1f';
COMMIT;
