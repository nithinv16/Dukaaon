import * as Location from 'expo-location';
import { googleMapsConfig } from '../config/secrets';
import { isPlusCode } from './plusCode';

/**
 * Translate a bundled UI string. Required lazily so this module stays free of
 * the translation/settings/AsyncStorage import chain (keeps it unit-testable).
 */
const translateNow = (english: string): string => {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    return require('./userFacingError').translateNow(english);
  } catch {
    return english;
  }
};

/** Shown when we have coordinates but no readable address. Bundled in constants/translations/auth.ts. */
export const LOCATION_DETECTED_TEXT = 'Location detected';

export interface LocationCoordinates {
  latitude: number;
  longitude: number;
  accuracy?: number | null;
  timestamp?: number;
}

export interface FetchLocationOptions {
  enableHighAccuracy?: boolean;
  timeout?: number;
  maximumAge?: number;
  reverseGeocode?: boolean;
}

/**
 * Formats a reverse geocoded address object into a clean, human-readable string.
 */
export const formatGeocodedAddress = (address: Location.LocationGeocodedAddress): string => {
  const parts = [
    address.name,
    address.street,
    address.subregion,
    address.city || address.district,
    address.region,
    address.postalCode,
    address.country
  ].filter((part): part is string => Boolean(part && part.trim().length > 0) && !isPlusCode(part));

  // Deduplicate consecutive parts (e.g., if name and street are the same)
  const uniqueParts = parts.filter((part, index) => parts.indexOf(part) === index);
  return uniqueParts.length > 0 ? uniqueParts.join(', ') : translateNow(LOCATION_DETECTED_TEXT);
};

/**
 * Safely reverse geocodes coordinates with a timeout wrapper and fallback.
 * Prevents network / gRPC geocoding hangs from breaking the location flow.
 */
export const safeReverseGeocode = async (
  latitude: number,
  longitude: number,
  timeoutMs: number = 4000
): Promise<string> => {
  if (typeof latitude !== 'number' || typeof longitude !== 'number' || isNaN(latitude) || isNaN(longitude)) {
    return translateNow(LOCATION_DETECTED_TEXT);
  }

  try {
    const geocodePromise = Location.reverseGeocodeAsync({ latitude, longitude });
    const timeoutPromise = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('Reverse geocode timeout')), timeoutMs)
    );

    const results = await Promise.race([geocodePromise, timeoutPromise]);
    if (results && results.length > 0) {
      return formatGeocodedAddress(results[0]);
    }
  } catch (error) {
    console.warn('[Location] Reverse geocoding failed or timed out (non-critical):', error);
  }

  return translateNow(LOCATION_DETECTED_TEXT);
};

/**
 * Checks if system-level location services (GPS) are enabled and prompts to enable them if not.
 */
export const ensureLocationServicesEnabled = async (): Promise<boolean> => {
  try {
    const providerStatus = await Location.getProviderStatusAsync();
    if (!providerStatus.locationServicesEnabled) {
      console.log('[Location] Location services disabled. Prompting user to enable network provider...');
      await Location.enableNetworkProviderAsync().catch((err) => {
        console.warn('[Location] User declined or failed to enable network provider:', err);
      });
      const updatedStatus = await Location.getProviderStatusAsync();
      return updatedStatus.locationServicesEnabled;
    }
    return true;
  } catch (error) {
    console.warn('[Location] Error checking provider status:', error);
    return true; // Proceed anyway in case provider status check is not supported
  }
};

/**
 * Helper to fetch position with a strict timeout wrapper.
 */
const getPositionWithTimeout = async (
  accuracy: Location.LocationAccuracy,
  timeoutMs: number
): Promise<Location.LocationObject> => {
  const fetchPromise = Location.getCurrentPositionAsync({ accuracy });
  const timeoutPromise = new Promise<never>((_, reject) =>
    setTimeout(() => reject(new Error(`Location timeout after ${timeoutMs}ms`)), timeoutMs)
  );
  return Promise.race([fetchPromise, timeoutPromise]);
};

/**
 * Bulletproof multi-tiered location detection for Android & iOS:
 * 1. Checks and requests foreground permission.
 * 2. Checks and prompts for system location services (GPS).
 * 3. Immediately checks last known position as instant candidate / fallback.
 * 4. Attempts Balanced accuracy (timeout: 6s).
 * 5. If that fails/times out, attempts Lowest accuracy (timeout: 4s) using cell/Wi-Fi towers.
 * 6. If that fails, falls back to the last known position.
 */
export const requestLocationWithFallbacks = async (
  options: FetchLocationOptions = {}
): Promise<LocationCoordinates | null> => {
  try {
    // Step 1: Check & request permission
    let { status } = await Location.getForegroundPermissionsAsync();
    if (status !== 'granted') {
      const permissionResponse = await Location.requestForegroundPermissionsAsync();
      status = permissionResponse.status;
    }

    if (status !== 'granted') {
      console.warn('[Location] Foreground location permission denied.');
      return null;
    }

    // Step 2: Ensure system location services are enabled
    await ensureLocationServicesEnabled();

    // Step 3: Fast-path: query last known position immediately as fallback
    let lastKnownPosition: Location.LocationObject | null = null;
    try {
      lastKnownPosition = await Location.getLastKnownPositionAsync({
        maxAge: options.maximumAge ?? (24 * 60 * 60 * 1000)
      });
    } catch (e) {
      console.log('[Location] No last known position available.');
    }

    // Step 4: Tier 1 - Try balanced accuracy with 6s timeout
    try {
      const timeoutMs = options.timeout ?? 6000;
      const balancedPosition = await getPositionWithTimeout(Location.Accuracy.Balanced, timeoutMs);

      if (balancedPosition?.coords) {
        return {
          latitude: balancedPosition.coords.latitude,
          longitude: balancedPosition.coords.longitude,
          accuracy: balancedPosition.coords.accuracy,
          timestamp: balancedPosition.timestamp || Date.now()
        };
      }
    } catch (tier1Error) {
      console.warn('[Location] Tier 1 (Balanced) failed or timed out. Trying Tier 2 (Lowest)...', tier1Error);
    }

    // Step 5: Tier 2 - Try lowest accuracy (Wi-Fi / Cell tower) with 4s timeout
    try {
      const lowPosition = await getPositionWithTimeout(Location.Accuracy.Lowest, 4000);

      if (lowPosition?.coords) {
        console.log('[Location] Obtained position via Tier 2 (Lowest accuracy).');
        return {
          latitude: lowPosition.coords.latitude,
          longitude: lowPosition.coords.longitude,
          accuracy: lowPosition.coords.accuracy,
          timestamp: lowPosition.timestamp || Date.now()
        };
      }
    } catch (tier2Error) {
      console.warn('[Location] Tier 2 (Lowest) failed or timed out.', tier2Error);
    }

    // Step 6: Tier 3 - Fallback to last known position
    if (lastKnownPosition?.coords) {
      console.log('[Location] Using last known location as fallback:', lastKnownPosition.coords);
      return {
        latitude: lastKnownPosition.coords.latitude,
        longitude: lastKnownPosition.coords.longitude,
        accuracy: lastKnownPosition.coords.accuracy,
        timestamp: lastKnownPosition.timestamp || Date.now()
      };
    }

    console.warn('[Location] All location acquisition tiers failed.');
    return null;
  } catch (error) {
    console.error('[Location] Fatal error in requestLocationWithFallbacks:', error);
    return null;
  }
};

// ---------------------------------------------------------------------------
// Precise location for saving a shop address (retailer KYC).
//
// requestLocationWithFallbacks above happily returns a Lowest-accuracy fix or a
// stale last-known position, which is fine for "what's near me" but not for the
// address orders get delivered to. These helpers only accept a fresh High or
// Balanced fix, report *why* they failed so the screen can offer the right next
// step, and can geocode a typed address when GPS is not an option.
// ---------------------------------------------------------------------------

/** Accuracy (metres) above which we show the accuracy and offer a retry. */
export const POOR_ACCURACY_METERS = 100;

export type PreciseLocationResult =
  | { status: 'ok'; coords: LocationCoordinates }
  | { status: 'denied'; canAskAgain: boolean }
  | { status: 'services_off' }
  | { status: 'unavailable' };

/** Get a fresh, reasonably precise position. Never throws. */
export const getPreciseLocation = async (
  options: { highTimeoutMs?: number; balancedTimeoutMs?: number } = {}
): Promise<PreciseLocationResult> => {
  try {
    let permission = await Location.getForegroundPermissionsAsync();
    if (permission.status !== 'granted' && permission.canAskAgain !== false) {
      permission = await Location.requestForegroundPermissionsAsync();
    }
    if (permission.status !== 'granted') {
      return { status: 'denied', canAskAgain: permission.canAskAgain !== false };
    }

    const servicesOn = await ensureLocationServicesEnabled();
    if (!servicesOn) {
      return { status: 'services_off' };
    }

    const toCoords = (position: Location.LocationObject): LocationCoordinates => ({
      latitude: position.coords.latitude,
      longitude: position.coords.longitude,
      accuracy: position.coords.accuracy,
      timestamp: position.timestamp || Date.now(),
    });

    try {
      const high = await getPositionWithTimeout(Location.Accuracy.High, options.highTimeoutMs ?? 15000);
      if (high?.coords) return { status: 'ok', coords: toCoords(high) };
    } catch (highError) {
      console.warn('[Location] High accuracy fix failed or timed out, trying Balanced', highError);
    }

    try {
      const balanced = await getPositionWithTimeout(Location.Accuracy.Balanced, options.balancedTimeoutMs ?? 10000);
      if (balanced?.coords) return { status: 'ok', coords: toCoords(balanced) };
    } catch (balancedError) {
      console.warn('[Location] Balanced accuracy fix failed or timed out', balancedError);
    }

    return { status: 'unavailable' };
  } catch (error) {
    console.error('[Location] getPreciseLocation failed:', error);
    return { status: 'unavailable' };
  }
};

export interface ReverseGeocodeDetails {
  /** Formatted address, or null when nothing readable came back. */
  address: string | null;
  postalCode: string | null;
}

/** Reverse geocode with a timeout, returning structured parts. Never throws. */
export const reverseGeocodeDetails = async (
  latitude: number,
  longitude: number,
  timeoutMs: number = 5000
): Promise<ReverseGeocodeDetails> => {
  try {
    const timeoutPromise = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('Reverse geocode timeout')), timeoutMs)
    );
    const results = await Promise.race([Location.reverseGeocodeAsync({ latitude, longitude }), timeoutPromise]);
    const first = results?.[0];
    if (first) {
      const parts = [first.name, first.street, first.subregion, first.city || first.district, first.region]
        .filter((part): part is string => Boolean(part && part.trim().length > 0) && !isPlusCode(part));
      const unique = parts.filter((part, index) => parts.indexOf(part) === index);
      const postal = (first.postalCode || '').replace(/\D/g, '');
      return {
        address: unique.length > 0 ? unique.join(', ') : null,
        postalCode: postal.length === 6 ? postal : null,
      };
    }
  } catch (error) {
    console.warn('[Location] reverseGeocodeDetails failed (non-critical):', error);
  }
  return { address: null, postalCode: null };
};

const withGeoTimeout = <T,>(promise: Promise<T>, ms: number): Promise<T> =>
  Promise.race([
    promise,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Geocode timeout')), ms)),
  ]);

/**
 * Turn a typed address + pincode into coordinates. Tries the device geocoder
 * (expo-location) first, then the Google Geocoding API if a key is configured.
 * Returns null when nothing usable was found. Never throws.
 */
export const geocodeAddress = async (
  address: string,
  pincode: string
): Promise<LocationCoordinates | null> => {
  const query = [address.trim(), pincode.trim(), 'India'].filter(Boolean).join(', ');
  if (!address.trim() && !pincode.trim()) return null;

  try {
    const results = await withGeoTimeout(Location.geocodeAsync(query), 8000);
    const first = results?.[0];
    if (first && typeof first.latitude === 'number' && typeof first.longitude === 'number') {
      return { latitude: first.latitude, longitude: first.longitude, accuracy: first.accuracy ?? null };
    }
  } catch (error) {
    // On Android the device geocoder needs location permission and Play services.
    console.warn('[Location] Device geocoding failed, trying Google Geocoding API', error);
  }

  const apiKey = googleMapsConfig.apiKey;
  if (!apiKey) return null;
  try {
    const url =
      `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(query)}` +
      `&components=country:IN&key=${encodeURIComponent(apiKey)}`;
    const response = await withGeoTimeout(fetch(url), 10000);
    const data = await response.json();
    const location = data?.status === 'OK' ? data.results?.[0]?.geometry?.location : null;
    if (location && typeof location.lat === 'number' && typeof location.lng === 'number') {
      return { latitude: location.lat, longitude: location.lng, accuracy: null };
    }
    console.warn('[Location] Google geocoding returned no result:', data?.status);
  } catch (error) {
    console.warn('[Location] Google geocoding failed:', error);
  }
  return null;
};
