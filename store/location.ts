import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { requestLocationWithFallbacks, safeReverseGeocode } from '../utils/location';
import { stripPlusCode } from '../utils/plusCode';

interface LocationState {
  userLocation: {
    latitude: number;
    longitude: number;
    timestamp?: number; // Add timestamp for cache expiry
  } | null;
  locationAddress: string | null;
  distanceFilter: number;
  /** Each account's own distance choice (several accounts can share one phone). */
  distanceByUser: Record<string, number>;
  /** The signed-in account the current distanceFilter belongs to. */
  activeUserId: string | null;
  /** Set once the old single phone-wide distance has been given to the first account. */
  distancePerUserMigrated: boolean;
  locationPermissionGranted: boolean;
  isLocationLoading: boolean; // Add loading state to prevent multiple requests
  /** The last GPS attempt found nothing and no location is set: show "not found" + retry, not a spinner. */
  locationFailed: boolean;
  setUserLocation: (location: { latitude: number; longitude: number } | null) => void;
  setLocationAddress: (address: string | null) => void;
  setDistanceFilter: (distance: number) => void;
  /** Switch to this account's distance (default for a new account), or the default when signed out. */
  setActiveUser: (userId: string | null) => void;
  setLocationPermissionGranted: (granted: boolean) => void;
  getCurrentLocation: (forceRefresh?: boolean) => Promise<{ latitude: number; longitude: number } | null>;
  requestLocationPermission: () => Promise<boolean>;
}

const LOCATION_CACHE_DURATION = 5 * 60 * 1000; // 5 minutes cache

// One distance setting for the whole app (home, search, sellers, header).
// Every screen reads `distanceFilter` from this store; it is always clamped to
// MIN_DISTANCE_KM..MAX_DISTANCE_KM.
export const MIN_DISTANCE_KM = 1;
export const MAX_DISTANCE_KM = 100;
export const DEFAULT_DISTANCE_KM = 50;

export function clampDistance(value: unknown): number {
  const raw = Array.isArray(value) ? value[0] : value;
  const n = typeof raw === 'number' ? raw : parseFloat(String(raw));
  if (!Number.isFinite(n)) return DEFAULT_DISTANCE_KM;
  return Math.min(MAX_DISTANCE_KM, Math.max(MIN_DISTANCE_KM, Math.round(n)));
}

export const useLocationStore = create<LocationState>()(
  persist(
    (set, get) => ({
      userLocation: null,
      locationAddress: null,
      distanceFilter: DEFAULT_DISTANCE_KM, // Default 50km
      distanceByUser: {},
      activeUserId: null,
      distancePerUserMigrated: false,
      locationPermissionGranted: false,
      isLocationLoading: false,
      locationFailed: false,
      
      setUserLocation: (location) => {
        const locationWithTimestamp = location ? {
          ...location,
          timestamp: Date.now()
        } : null;
        set({ userLocation: locationWithTimestamp, ...(locationWithTimestamp ? { locationFailed: false } : {}) });
      },
      
      setLocationAddress: (address) => set({ locationAddress: stripPlusCode(address) }),
      
      setDistanceFilter: (distance) => {
        // Always a number in the 1-100 km range
        const value = clampDistance(distance);
        const { activeUserId, distanceByUser } = get();
        set({
          distanceFilter: value,
          ...(activeUserId ? { distanceByUser: { ...distanceByUser, [activeUserId]: value } } : {}),
        });
      },
      setActiveUser: (userId) => {
        const { activeUserId, distanceByUser, distancePerUserMigrated, distanceFilter } = get();
        if (userId === activeUserId) return;
        if (userId && !distancePerUserMigrated) {
          // First run after the update: the existing phone-wide distance belongs
          // to whoever is signed in now, so they keep it.
          set({
            activeUserId: userId,
            distancePerUserMigrated: true,
            distanceByUser: { ...distanceByUser, [userId]: clampDistance(distanceFilter) },
          });
          return;
        }
        set({
          activeUserId: userId,
          distanceFilter: userId ? clampDistance(distanceByUser[userId] ?? DEFAULT_DISTANCE_KM) : DEFAULT_DISTANCE_KM,
        });
      },
      
      setLocationPermissionGranted: (granted) => set({ locationPermissionGranted: granted }),
      
      getCurrentLocation: async (forceRefresh = false) => {
        const state = get();
        
        // If already loading, return current location or wait briefly
        if (state.isLocationLoading) {
          console.log('[LocationStore] Location request already in progress...');
          return state.userLocation ? { 
            latitude: state.userLocation.latitude, 
            longitude: state.userLocation.longitude 
          } : null;
        }
        
        // Check if we have cached location that's still valid (unless force refresh)
        if (!forceRefresh && state.userLocation && state.userLocation.timestamp) {
          const timeSinceLastUpdate = Date.now() - state.userLocation.timestamp;
          if (timeSinceLastUpdate < LOCATION_CACHE_DURATION) {
            console.log('[LocationStore] Using cached location, age:', Math.round(timeSinceLastUpdate / 1000), 'seconds');
            return {
              latitude: state.userLocation.latitude,
              longitude: state.userLocation.longitude
            };
          }
        }
        
        set({ isLocationLoading: true, locationFailed: false });
        
        try {
          const coords = await requestLocationWithFallbacks({ maximumAge: 60000 });
          
          if (!coords) {
            console.warn('[LocationStore] Failed to acquire location coordinates.');
            set({ isLocationLoading: false, locationFailed: !get().userLocation });
            return null;
          }
          
          const location = {
            latitude: coords.latitude,
            longitude: coords.longitude,
            timestamp: Date.now()
          };
          
          set({
            userLocation: location,
            locationPermissionGranted: true,
            locationAddress: state.locationAddress || 'Location detected',
            isLocationLoading: false
          });
          
          // Reverse geocode in background without blocking return of coordinates
          safeReverseGeocode(coords.latitude, coords.longitude)
            .then((formattedAddress) => {
              set({ locationAddress: formattedAddress });
            })
            .catch(() => {
              set({ locationAddress: 'Location detected' });
            });
            
          return {
            latitude: location.latitude,
            longitude: location.longitude
          };
        } catch (error) {
          console.error('[LocationStore] Error in getCurrentLocation:', error);
          set({ isLocationLoading: false, locationFailed: !get().userLocation });
          return null;
        } finally {
          set({ isLocationLoading: false });
        }
      },
      
      requestLocationPermission: async () => {
        try {
          const coords = await requestLocationWithFallbacks();
          const granted = coords !== null;
          set({ locationPermissionGranted: granted });
          return granted;
        } catch (error) {
          console.error('[LocationStore] Error requesting location permission:', error);
          set({ locationPermissionGranted: false });
          return false;
        }
      }
    }),
    {
      name: 'location-storage',
      storage: createJSONStorage(() => AsyncStorage),
      // Don't persist location data for privacy, only settings
      partialize: (state) => ({
        distanceFilter: state.distanceFilter,
        distanceByUser: state.distanceByUser,
        activeUserId: state.activeUserId,
        distancePerUserMigrated: state.distancePerUserMigrated,
        locationPermissionGranted: state.locationPermissionGranted
      }),
      // Custom deserializer to handle corrupted distanceFilter data
      onRehydrateStorage: () => (state) => {
        if (state) {
          // Fix corrupted or out-of-range distanceFilter (arrays, NaN, old values > 100 km)
          const clamped = clampDistance(state.distanceFilter);
          if (clamped !== state.distanceFilter) {
            state.setDistanceFilter(clamped);
          }
        }
      }
    }
  )
);