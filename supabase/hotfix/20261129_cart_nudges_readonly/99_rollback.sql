-- Undo 01_apply.sql: restore the three write policies and the grants exactly as
-- they were (live snapshot 2026-11-29).
BEGIN;
GRANT INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.cart_nudges TO anon, authenticated;
CREATE POLICY "Allow authenticated users to delete cart nudges" ON public.cart_nudges
  FOR DELETE TO public USING (auth.role() = 'authenticated'::text);
CREATE POLICY "Allow authenticated users to insert cart nudges" ON public.cart_nudges
  FOR INSERT TO public WITH CHECK (auth.role() = 'authenticated'::text);
CREATE POLICY "Allow authenticated users to update cart nudges" ON public.cart_nudges
  FOR UPDATE TO public USING (auth.role() = 'authenticated'::text);
COMMIT;
