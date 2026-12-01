-- Hide the Dai Agent banner (keeps the row). To remove it completely, delete the
-- row and the storage object home_screen_banners/Dai Agent/dai-agent-banner.jpg.
BEGIN;
UPDATE public.banners SET is_active = false WHERE title = 'Order with Dai Agent';
COMMIT;
