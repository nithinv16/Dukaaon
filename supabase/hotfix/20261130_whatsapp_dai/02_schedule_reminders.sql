-- OPTIONAL, separate approval: run reorder reminders every day at 11:00 IST.
-- Before running:
--   1. supabase secrets set WA_REMINDERS_SECRET=<random string>
--      (and WA_REMINDERS_ENABLED=true when you want real sends; without it the
--      function only reports how many shops are due).
--   2. Put the same string in the vault (Dashboard > Project Settings > Vault,
--      name wa_reminders_secret), so the secret is not written into cron SQL.
-- Remove later with: select cron.unschedule('whatsapp-reorder-reminders');
BEGIN;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'whatsapp-reorder-reminders') THEN
    RAISE EXCEPTION 'preflight: job already scheduled';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM vault.decrypted_secrets WHERE name = 'wa_reminders_secret') THEN
    RAISE EXCEPTION 'preflight: vault secret wa_reminders_secret missing';
  END IF;
END $$;
SELECT cron.schedule(
  'whatsapp-reorder-reminders',
  '30 5 * * *',  -- 05:30 UTC = 11:00 IST
  $job$
  SELECT net.http_post(
    url := 'https://xcpznnkpjgyrpbvpnvit.supabase.co/functions/v1/whatsapp-reminders',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'wa_reminders_secret')),
    body := '{"limit": 20}'::jsonb,
    timeout_milliseconds := 60000);
  $job$
);
COMMIT;
