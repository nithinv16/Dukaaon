/**
 * Supabase API keys for edge functions.
 *
 * Prefers the new keys (SUPABASE_SECRET_KEYS / SUPABASE_PUBLISHABLE_KEYS, JSON
 * objects keyed by name; we use "default") and falls back to the legacy JWT keys
 * (SUPABASE_SERVICE_ROLE_KEY / SUPABASE_ANON_KEY) while those still exist. Once
 * the legacy keys are deactivated only the new ones work, so every function must
 * read its keys from here.
 */

function fromKeySet(jsonVar: string, legacyVar: string): string {
  const raw = Deno.env.get(jsonVar);
  if (raw) {
    try {
      const key = JSON.parse(raw)?.default;
      if (typeof key === "string" && key) return key;
    } catch {
      console.error(`${jsonVar} is not valid JSON; falling back to ${legacyVar}`);
    }
  }
  return Deno.env.get(legacyVar) ?? "";
}

/** Bypasses RLS. Server-side only; never return it or log it. */
export const SECRET_KEY = fromKeySet("SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY");

/** Same privileges as the old anon key; RLS applies. */
export const PUBLISHABLE_KEY = fromKeySet("SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_ANON_KEY");
