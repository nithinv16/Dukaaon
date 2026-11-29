/**
 * Small-image URLs for thumbnails (audit P2 #17).
 *
 * Seller photos are full-size uploads, but product cards show them in a
 * ~100dp well. For Supabase public storage URLs we ask Supabase's image
 * transformation endpoint for a resized copy instead:
 *
 *   .../storage/v1/object/public/<bucket>/<path>
 *   -> .../storage/v1/render/image/public/<bucket>/<path>?width=PX&height=PX&resize=contain&quality=70
 *
 * Every other URL (signed URLs, render URLs, other hosts) is returned
 * unchanged. Callers should fall back to the original URL if the render URL
 * fails to load (e.g. transformations not enabled on the project).
 */
// Supabase image transformations are NOT enabled on the production project
// (checked 2026-11-27: render URLs return 403). While this is false, thumbUrl
// returns the original URL so images are not requested twice. Turn it on once
// transformations are enabled (Supabase Pro plan, Storage settings).
export const IMAGE_TRANSFORMS_ENABLED = false;

const PUBLIC_OBJECT = '/storage/v1/object/public/';
const PUBLIC_RENDER = '/storage/v1/render/image/public/';

export function thumbUrl(
  url: string | null | undefined,
  px: number,
  enabled: boolean = IMAGE_TRANSFORMS_ENABLED
): string | null {
  if (!url) return null;
  const value = url.trim();
  if (!value) return null;
  if (!enabled) return value;
  const at = value.indexOf(PUBLIC_OBJECT);
  if (at < 0 || !/^https?:\/\//i.test(value)) return value;
  // Keep any existing query (rare on public URLs) but drop a hash.
  const [beforeHash] = value.split('#');
  const [path, query] = beforeHash.split('?');
  // Signed tokens never appear on public URLs, but be strict: leave them alone.
  if (query && /(^|&)token=/.test(query)) return value;
  const size = Math.max(1, Math.round(px));
  const rendered = path.replace(PUBLIC_OBJECT, PUBLIC_RENDER);
  const params = `width=${size}&height=${size}&resize=contain&quality=70`;
  return `${rendered}?${query ? `${query}&` : ''}${params}`;
}

export default thumbUrl;
