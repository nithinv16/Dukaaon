/**
 * Sellers that deliver to a shop: within MAX_DISTANCE_KM (100 km) of the shop's
 * saved location (profiles.latitude/longitude).
 *
 * This is the same rule the database applies when an order is placed
 * (trigger enforce_order_service_radius, hotfix 20261221_order_service_area),
 * so anything shown as orderable here can actually be ordered.
 *
 * Results:
 *   ok           sellerIds = every seller in range (may be empty)
 *   no_location  the shop has no saved location
 *   failed       the lookup failed; callers must not treat this as "none in range"
 */
import { supabase } from './supabase/supabase';
import { getNearbySellerIds } from './nearbySellers';
import { MAX_DISTANCE_KM } from '../store/location';
import { SELLER_OUT_OF_AREA_CODE, SELLER_OUT_OF_AREA_MESSAGE, translateNow } from '../utils/userFacingError';

export type ServiceAreaResult =
  | { status: 'ok'; sellerIds: Set<string> }
  | { status: 'no_location' }
  | { status: 'failed' };

/**
 * Thrown by the cart's addToCart when the seller does not deliver to the shop.
 * `message` starts with SELLER_OUT_OF_AREA so userFacingError shows the plain
 * message; `userMessage` is that message, translated.
 */
export class SellerOutOfAreaError extends Error {
  readonly code = SELLER_OUT_OF_AREA_CODE;
  readonly userMessage: string;
  constructor(sellerId: string) {
    super(`${SELLER_OUT_OF_AREA_CODE}: seller ${sellerId} is more than ${MAX_DISTANCE_KM} km from the shop`);
    this.name = 'SellerOutOfAreaError';
    this.userMessage = translateNow(SELLER_OUT_OF_AREA_MESSAGE);
  }
}

// The saved shop location changes rarely (Edit Profile needs approval), so it is
// kept for a few minutes; the seller list itself is cached by nearbySellers.
const LOCATION_CACHE_MS = 5 * 60 * 1000;
const locationCache = new Map<string, { at: number; lat: number | null; lng: number | null }>();

async function shopLocation(userId: string): Promise<{ lat: number | null; lng: number | null } | null> {
  const hit = locationCache.get(userId);
  if (hit && Date.now() - hit.at < LOCATION_CACHE_MS) return hit;
  const { data: profile, error } = await supabase
    .from('profiles')
    .select('latitude, longitude')
    .eq('id', userId)
    .single();
  if (error) {
    console.warn('[serviceArea] profile lookup failed:', error);
    return null;
  }
  const lat = Number(profile?.latitude);
  const lng = Number(profile?.longitude);
  const known = !!profile?.latitude && !!profile?.longitude && Number.isFinite(lat) && Number.isFinite(lng);
  const entry = { at: Date.now(), lat: known ? lat : null, lng: known ? lng : null };
  locationCache.set(userId, entry);
  return entry;
}

/**
 * Throws SellerOutOfAreaError when the seller is known NOT to deliver to the
 * shop. Allows the add when that can't be known (no saved location, lookup
 * failed or offline): the cart and the database check again at order time.
 */
export async function assertSellerDeliversToShop(userId: string, sellerId: string): Promise<void> {
  if (!userId || !sellerId) return;
  const area = await getServiceAreaSellerIds(userId);
  if (area.status === 'ok' && !area.sellerIds.has(sellerId)) {
    throw new SellerOutOfAreaError(sellerId);
  }
}

export async function getServiceAreaSellerIds(userId: string): Promise<ServiceAreaResult> {
  try {
    const location = await shopLocation(userId);
    if (!location) return { status: 'failed' };
    const { lat, lng } = location;
    if (lat === null || lng === null) return { status: 'no_location' };
    const nearby = await getNearbySellerIds(lat, lng, MAX_DISTANCE_KM);
    if (!nearby.ok) return { status: 'failed' };
    return { status: 'ok', sellerIds: new Set(nearby.ids) };
  } catch (error) {
    console.warn('[serviceArea] lookup error:', error);
    return { status: 'failed' };
  }
}
