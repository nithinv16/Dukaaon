-- EMERGENCY rollback for step 02: disables RLS on storage.objects again.
-- This re-opens every bucket (anon can list, download from private buckets,
-- overwrite and delete). Prefer adding a narrow permissive policy for the
-- broken upload path instead. Like step 02, this needs the table owner
-- (supabase_storage_admin), so it will most likely have to go through
-- Supabase support as well.
BEGIN;
ALTER TABLE storage.objects DISABLE ROW LEVEL SECURITY;
COMMIT;
