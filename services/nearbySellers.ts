/**
 * Seller IDs within the buyer's chosen distance, for filtering product lists.
 *
 * Uses the same RPCs as the home seller rows and the category screen
 * (find_nearby_wholesalers / find_nearby_manufacturers), so every list agrees on
 * what "nearby" means. Results are cached per location + radius for 5 minutes
 * because several home rows ask at once.
 *
 * `ok: false` means "we could not find out" (lookup failed). Callers must not
 * treat that as "no sellers nearby".
 */
import { supabase } from './supabase/supabase';
import { withTimeout } from '../utils/userFacingError';

export interface NearbySellerResult {
  ok: boolean;
  ids: string[];
}

const CACHE_MS = 5 * 60 * 1000;
// PostgREST `in.(...)` goes in the URL; keep it well under URL limits.
const MAX_IDS = 300;

const cache = new Map<string, { at: number; promise: Promise<NearbySellerResult> }>();

function cacheKey(lat: number, lng: number, radiusKm: number): string {
  // ~100 m precision is plenty for a multi-km radius and keeps the cache useful.
  return `${lat.toFixed(3)},${lng.toFixed(3)},${Math.round(radiusKm)}`;
}

async function lookup(lat: number, lng: number, radiusKm: number): Promise<NearbySellerResult> {
  const params = { user_lat: lat, user_lng: lng, radius_km: radiusKm };
  const [wholesalers, manufacturers] = await withTimeout(
    Promise.all([
      supabase.rpc('find_nearby_wholesalers', params),
      supabase.rpc('find_nearby_manufacturers', params),
    ]),
    15000
  );
  if (wholesalers.error || manufacturers.error) {
    console.warn('[nearbySellers] lookup failed:', wholesalers.error || manufacturers.error);
    return { ok: false, ids: [] };
  }
  const ids = new Set<string>();
  for (const row of [...(wholesalers.data ?? []), ...(manufacturers.data ?? [])] as any[]) {
    const id = row?.user_id ?? row?.id;
    if (typeof id === 'string' && id) ids.add(id);
  }
  return { ok: true, ids: Array.from(ids).slice(0, MAX_IDS) };
}

export function getNearbySellerIds(lat: number, lng: number, radiusKm: number): Promise<NearbySellerResult> {
  const key = cacheKey(lat, lng, radiusKm);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.promise;
  const promise = lookup(lat, lng, radiusKm).catch((error) => {
    console.warn('[nearbySellers] lookup error:', error);
    return { ok: false, ids: [] } as NearbySellerResult;
  });
  cache.set(key, { at: Date.now(), promise });
  // Don't keep failures cached: the next screen should try again.
  promise.then((result) => {
    if (!result.ok) cache.delete(key);
  });
  return promise;
}
