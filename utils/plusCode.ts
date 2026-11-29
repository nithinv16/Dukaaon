// Google "plus codes" (e.g. "9RVR+X37" or "7J4V9RVR+X37") come back from Android
// reverse geocoding as the place `name` when there is no street name. They mean
// nothing to a shop owner, so address formatting drops them.
const PLUS_CODE = /^[23456789CFGHJMPQRVWX]{2,8}\+[23456789CFGHJMPQRVWX]{0,3}$/i;

export function isPlusCode(part: string | null | undefined): boolean {
  if (!part) return false;
  return PLUS_CODE.test(part.trim());
}
/**
 * Removes plus codes from an already-formatted, comma-separated address such as
 * the saved `profiles.location_address` ("9RVR+X37, Kannampally, Kerala").
 * Returns null when nothing readable is left.
 */
export function stripPlusCode(address: string | null | undefined): string | null {
  if (!address) return null;
  const parts = address
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0 && !isPlusCode(part));
  return parts.length > 0 ? parts.join(', ') : null;
}
