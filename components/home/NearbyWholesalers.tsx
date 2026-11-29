import React, { useState, useEffect, useCallback, useRef } from 'react';
import { View, Text, StyleSheet, ActivityIndicator, FlatList, Pressable, ViewToken, Image, Platform } from 'react-native';
import { useRouter } from 'expo-router';
import { useLocationStore, clampDistance, MIN_DISTANCE_KM, MAX_DISTANCE_KM } from '../../store/location';
import { userFacingError } from '../../utils/userFacingError';
import { useAuthStore } from '../../store/auth';
import { SellersDataService } from '../../services/data/SellersDataService';
import Slider from '@react-native-community/slider';
import { useInstantTranslation } from '../../hooks/useInstantTranslation';
import { translationService } from '../../services/translationService';
import { useSellerPrefetch } from '../../hooks/useSellerPrefetch';
import { useLanguage } from '../../contexts/LanguageContext';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { SF, RADIUS, SPACE, MIN_TOUCH } from '../../constants/shopfront';
import { SectionHeader } from './SectionHeader';

// Add optional title prop and userId for defensive checks
interface NearbyWholesalersProps {
  showTitle?: boolean;
  userId?: string;
  /** Show the distance slider/chips (default true). Home shows only one distance control. */
  showDistanceControl?: boolean;
}

const DISTANCE_TEXTS = {
  within: 'Showing sellers within {km} km',
  km: 'km',
  distance: 'Distance',
};
const DISTANCE_CHIPS = [10, 25, 50, 75, 100];
const SCALE_MARKS = [MIN_DISTANCE_KM, 25, 50, 75, MAX_DISTANCE_KM];
// The native slider draws its track inset from the view edges by about the thumb
// radius; scale labels use the same inset so each number sits under its position.
const SLIDER_INSET = Platform.OS === 'android' ? 15 : 12;
const SCALE_LABEL_WIDTH = 40;

/**
 * The single distance setting (store/location.ts distanceFilter, 1-100 km):
 * a slider with aligned scale labels plus big quick-pick chips.
 */
export function DistanceControl({ value, onChange }: { value: number; onChange: (km: number) => void }) {
  const { t } = useInstantTranslation(DISTANCE_TEXTS);
  const [dragValue, setDragValue] = useState<number | null>(null);
  const [trackWidth, setTrackWidth] = useState(0);
  const shown = Math.round(dragValue ?? value);
  const usable = Math.max(0, trackWidth - 2 * SLIDER_INSET);
  const posFor = (km: number) =>
    SLIDER_INSET + ((km - MIN_DISTANCE_KM) / (MAX_DISTANCE_KM - MIN_DISTANCE_KM)) * usable;

  return (
    <View style={distanceStyles.container}>
      <Text style={distanceStyles.valueText}>{t.within.replace('{km}', String(shown))}</Text>
      <View onLayout={(e) => setTrackWidth(e.nativeEvent.layout.width)}>
        <Slider
          value={value}
          minimumValue={MIN_DISTANCE_KM}
          maximumValue={MAX_DISTANCE_KM}
          step={1}
          onValueChange={(v: number) => setDragValue(v)}
          onSlidingComplete={(v: number) => {
            setDragValue(null);
            onChange(clampDistance(v));
          }}
          minimumTrackTintColor={SF.awning}
          maximumTrackTintColor={SF.line}
          thumbTintColor={SF.awning}
          style={distanceStyles.slider}
          accessibilityLabel={t.distance}
        />
        {trackWidth > 0 && (
          <View style={distanceStyles.scale} pointerEvents="none">
            {SCALE_MARKS.map((km) => (
              <Text
                key={km}
                style={[distanceStyles.scaleLabel, { left: posFor(km) - SCALE_LABEL_WIDTH / 2 }]}
              >
                {km}
              </Text>
            ))}
          </View>
        )}
      </View>
      <View style={distanceStyles.chips}>
        {DISTANCE_CHIPS.map((km) => {
          const active = shown === km;
          return (
            <Pressable
              key={km}
              onPress={() => onChange(km)}
              android_ripple={{ color: SF.cream2 }}
              style={[distanceStyles.chip, active && distanceStyles.chipActive]}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
            >
              <Text style={[distanceStyles.chipText, active && distanceStyles.chipTextActive]}>
                {km} {t.km}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const distanceStyles = StyleSheet.create({
  container: {
    paddingHorizontal: SPACE.lg,
    marginBottom: SPACE.sm,
  },
  valueText: {
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '600',
    color: SF.cocoa,
    marginBottom: 2,
  },
  slider: {
    height: 44,
  },
  scale: {
    height: 20,
    position: 'relative',
  },
  scaleLabel: {
    position: 'absolute',
    top: 0,
    width: SCALE_LABEL_WIDTH,
    textAlign: 'center',
    fontSize: 14,
    color: SF.ink2,
  },
  chips: {
    flexDirection: 'row',
    gap: 6,
    marginTop: 10,
  },
  chip: {
    flex: 1,
    minHeight: MIN_TOUCH,
    minWidth: 48,
    borderRadius: RADIUS.md,
    backgroundColor: SF.cream,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
    overflow: 'hidden',
  },
  chipActive: {
    backgroundColor: SF.awning,
  },
  chipText: {
    fontSize: 14,
    fontWeight: '600',
    color: SF.cocoa,
    textAlign: 'center',
  },
  chipTextActive: {
    color: SF.paper,
    fontWeight: '700',
  },
});

// Original texts for translation - defined outside component for stability
const ORIGINAL_TEXTS = {
  nearbyText: "Nearby wholesalers",
  seeAll: "See all",
  loadingText: "Loading wholesalers...",
  kmAwayText: "km away",
  noneFoundText: "No wholesalers found nearby",
  kmLabel: "km",
  gettingLocation: "Getting your location...",
  locationNotFound: "We could not find your location. Turn on location and tap Retry.",
  pleaseLogin: "Please log in to see nearby wholesalers",
  viewAll: "View All Wholesalers",
  addressNotAvailable: "Address not available",
  loadFailed: "Could not load sellers. Please try again.",
  retry: "Retry",
  shop: "Shop",
};

const CARD_WIDTH = 220;
const CARD_GAP = 12;

// Wholesaler tile: the shop's photo when it has one, otherwise a cream panel
// with a shop icon (no stock photo standing in for every seller). No shadow,
// no border; press shows the cream ripple. Module scope (not inside the
// section's render) so it is not remounted on every render; translated
// strings arrive as props, so a language change re-renders it.
type WholesalerCardProps = {
  wholesaler: any;
  address: string;
  shopLabel: string;
  kmLabel: string;
  onOpen: (sellerId: string) => void;
  onPrefetch: (sellerId: string) => void;
};

const WholesalerCard = React.memo(function WholesalerCard({
  wholesaler,
  address,
  shopLabel,
  kmLabel,
  onOpen,
  onPrefetch,
}: WholesalerCardProps) {
  const photo = wholesaler.image_url || wholesaler.business_details?.image_url;
  const [photoFailed, setPhotoFailed] = useState(false);
  const name = wholesaler.seller_details?.business_name || wholesaler.business_details?.shopName || shopLabel;
  const distance = (() => {
    const value = typeof wholesaler.distance === 'number' ? wholesaler.distance : parseFloat(wholesaler.distance);
    return isNaN(value) ? null : value.toFixed(1);
  })();

  return (
    <Pressable
      onPress={() => onOpen(wholesaler.id)}
      // Start loading the seller's page as soon as the finger is down, so a
      // slow tap is never swallowed by a long-press handler.
      onPressIn={() => onPrefetch(wholesaler.id)}
      android_ripple={{ color: SF.cream2 }}
      style={styles.card}
      accessibilityRole="button"
      accessibilityLabel={[name, distance ? `${distance} ${kmLabel}` : null].filter(Boolean).join(', ')}
    >
      <View style={styles.imageContainer}>
        {photo && !photoFailed ? (
          <Image
            source={{ uri: photo }}
            style={styles.cardImage}
            resizeMode="cover"
            onError={() => setPhotoFailed(true)}
          />
        ) : (
          <MaterialCommunityIcons name="storefront-outline" size={40} color={SF.awning} />
        )}
        {distance !== null && (
          <View style={styles.distanceBadge}>
            <Text style={styles.distanceText}>
              {distance} {kmLabel}
            </Text>
          </View>
        )}
      </View>
      <View style={styles.cardContent}>
        <Text numberOfLines={2} style={styles.shopName}>
          {name}
        </Text>
        {(wholesaler.seller_details?.description || wholesaler.description) && (
          <Text style={styles.description} numberOfLines={1}>
            {wholesaler.seller_details?.description || wholesaler.description}
          </Text>
        )}
        <Text style={styles.address} numberOfLines={1}>
          {address}
        </Text>
      </View>
    </Pressable>
  );
});


export function NearbyWholesalers({ showTitle = false, userId: propUserId, showDistanceControl = true }: NearbyWholesalersProps) {
  // Use stable selector to prevent re-renders when user object reference changes
  // but the ID stays the same
  const storeUserId = useAuthStore((state) => state.user?.id);
  const userId = propUserId || storeUserId;
  const router = useRouter();
  const { userLocation, distanceFilter, setDistanceFilter } = useLocationStore();
  const locationFailed = useLocationStore((state) => state.locationFailed);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [wholesalers, setWholesalers] = useState<any[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const requestIdRef = useRef(0);

  // Use instant translation hook - provides cached translations immediately
  const { t } = useInstantTranslation(ORIGINAL_TEXTS);

  // Also get currentLanguage and isLanguageReady for translating dynamic seller data
  const { currentLanguage, isLanguageReady } = useLanguage();

  // Use ref to access latest language in callbacks without adding to dependencies
  const currentLanguageRef = useRef(currentLanguage);
  useEffect(() => {
    currentLanguageRef.current = currentLanguage;
  }, [currentLanguage]);

  // Prefetch hook for visible wholesalers - Requirements 3.1, 3.2
  const { prefetchVisible, onLongPress: prefetchNow } = useSellerPrefetch({ enabled: true });

  // Track visible items for prefetching
  const viewabilityConfig = useRef({
    itemVisiblePercentThreshold: 50,
    minimumViewTime: 300, // Wait 300ms before triggering prefetch
  }).current;

  // Use local state to ensure we always have a valid distance filter value
  // Initialize from store's distanceFilter
  const initialDistance = typeof distanceFilter === 'number' && distanceFilter > 0 ? distanceFilter : 50;
  const [localDistanceFilter, setLocalDistanceFilter] = useState<number>(initialDistance);

  // Sync with store when distanceFilter changes, with better safeguards
  useEffect(() => {
    // Ensure we always have a valid number
    const safeDistance = typeof distanceFilter === 'number' && distanceFilter > 0 ? distanceFilter : 50;
    setLocalDistanceFilter(safeDistance);
  }, [distanceFilter]);

  // Use the local distance filter as the safe value with additional safeguard
  const safeDistanceFilter = typeof localDistanceFilter === 'number' && localDistanceFilter > 0 ? localDistanceFilter : 50;

  // Create dynamic text with distance value
  const noneFoundText = `${t.noneFoundText} (${safeDistanceFilter} ${t.kmLabel})`;

  // Track last fetch parameters to prevent duplicate fetches
  const lastFetchParamsRef = useRef<string | null>(null);
  const isFetchingRef = useRef(false);

  // Force fetch trigger - increment to force a refetch
  const [fetchTrigger, setFetchTrigger] = useState(0);

  // Simple data fetching - triggered when location changes
  useEffect(() => {
    if (!userLocation) {
      console.log('[NearbyWholesalers] Waiting for location...');
      return;
    }

    // Create a key from fetch parameters to detect duplicates
    const fetchKey = `${userLocation.latitude.toFixed(3)}_${userLocation.longitude.toFixed(3)}_${safeDistanceFilter}`;

    // Skip if parameters haven't changed. A newer request always wins: stale
    // responses are dropped inside fetchNearbyWholesalers (requestIdRef).
    if (lastFetchParamsRef.current === fetchKey) {
      return;
    }

    let isMounted = true;
    lastFetchParamsRef.current = fetchKey;
    setIsLoading(true);

    fetchNearbyWholesalers(safeDistanceFilter)
      .catch((error) => console.error('[NearbyWholesalers] Fetch error:', error))
      .finally(() => {
        if (isMounted) setIsLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [userLocation?.latitude, userLocation?.longitude, safeDistanceFilter, fetchTrigger]);

  // Remove the debug useEffect - only log when needed for debugging
  // useEffect(() => {
  //   if (wholesalers.length > 0) {
  //     console.log('Wholesaler data structure:');
  //     const sampleWholesaler = wholesalers[0];
  //     console.log('Sample wholesaler:', JSON.stringify(sampleWholesaler, null, 2));
  //     console.log('seller_details:', sampleWholesaler.seller_details);
  //     
  //     // Log detailed information about seller_details
  //     if (sampleWholesaler.seller_details) {
  //       console.log('seller_details properties:', Object.keys(sampleWholesaler.seller_details));
  //       console.log('business_name:', sampleWholesaler.seller_details.business_name);
  //       console.log('latitude:', sampleWholesaler.seller_details.latitude);
  //       console.log('longitude:', sampleWholesaler.seller_details.longitude);
  //     }
  //     
  //     if (sampleWholesaler.seller_details && sampleWholesaler.seller_details.address) {
  //       console.log('address type:', typeof sampleWholesaler.seller_details.address);
  //       console.log('address value:', sampleWholesaler.seller_details.address);
  //     }
  //   }
  // }, [wholesalers]);

  // Store original (English) wholesalers for re-translation when language changes
  const [originalWholesalers, setOriginalWholesalers] = useState<any[]>([]);

  // Track the language for which data was last translated
  const lastTranslatedLangRef = useRef<string>('en');

  // Helper function to extract address string from any address format
  const extractAddressString = (address: any): string | null => {
    if (!address) return null;
    if (typeof address === 'string') return address;
    if (typeof address === 'object') {
      // Try common address properties
      if (address.street) return address.street;
      if (address.line1) return address.line1;
      // Build from parts
      const parts = [];
      if (address.street) parts.push(address.street);
      if (address.city) parts.push(address.city);
      if (address.state) parts.push(address.state);
      if (parts.length > 0) return parts.join(', ');
    }
    return null;
  };

  // Background translation function - updates state when translation is complete
  const translateWholesalersBackground = async (wholesalersToTranslate: any[], lang: string) => {
    try {
      console.log(`[NearbyWholesalers] Background translation to ${lang}`);
      const textsToTranslate: string[] = [];
      const indexMap: {
        businessAddressIdx: number | null;
        sellerAddressIdx: number | null;
        descriptionIdx: number | null;
      }[] = [];

      for (const wholesaler of wholesalersToTranslate) {
        // Shop and seller names are proper nouns: shown as the seller typed them, never machine-translated.

        // Translate business_details.address (extract string from any format)
        let businessAddressIdx: number | null = null;
        const businessAddressStr = extractAddressString(wholesaler.business_details?.address);
        if (businessAddressStr) {
          businessAddressIdx = textsToTranslate.length;
          textsToTranslate.push(businessAddressStr);
        }

        // Translate seller_details.address (extract string from any format)
        let sellerAddressIdx: number | null = null;
        const sellerAddressStr = extractAddressString(wholesaler.seller_details?.address);
        if (sellerAddressStr) {
          sellerAddressIdx = textsToTranslate.length;
          textsToTranslate.push(sellerAddressStr);
        }

        // Translate seller_details.description
        let descriptionIdx: number | null = null;
        const description = wholesaler.seller_details?.description || wholesaler.description;
        if (description && typeof description === 'string' && description.trim()) {
          descriptionIdx = textsToTranslate.length;
          textsToTranslate.push(description.trim());
        }

        indexMap.push({ businessAddressIdx, sellerAddressIdx, descriptionIdx });
      }

      const results = await translationService.translateBatch(textsToTranslate, lang as any);

      const translatedWholesalers = wholesalersToTranslate.map((wholesaler: any, i: number) => {
        const { businessAddressIdx, sellerAddressIdx, descriptionIdx } = indexMap[i];

        // Get original address strings for fallback
        const originalBusinessAddress = extractAddressString(wholesaler.business_details?.address);
        const originalSellerAddress = extractAddressString(wholesaler.seller_details?.address);
        const originalDescription = wholesaler.seller_details?.description || wholesaler.description;

        const translatedBusinessAddress = businessAddressIdx !== null
          ? (results[businessAddressIdx]?.translatedText || originalBusinessAddress)
          : originalBusinessAddress;
        const translatedSellerAddress = sellerAddressIdx !== null
          ? (results[sellerAddressIdx]?.translatedText || originalSellerAddress)
          : originalSellerAddress;
        const translatedDescription = descriptionIdx !== null
          ? (results[descriptionIdx]?.translatedText || originalDescription)
          : originalDescription;

        return {
          ...wholesaler,
          business_details: {
            ...wholesaler.business_details,
            // Store translated address as string (overrides original object/string)
            address: translatedBusinessAddress || wholesaler.business_details?.address,
          },
          seller_details: {
            ...wholesaler.seller_details,
            // Store translated address as string (overrides original object/string)
            address: translatedSellerAddress || wholesaler.seller_details?.address,
            // Store translated description
            description: translatedDescription || wholesaler.seller_details?.description,
          },
        };
      });

      console.log(`[NearbyWholesalers] Background translation complete for ${translatedWholesalers.length} wholesalers`);
      setWholesalers(translatedWholesalers);
      lastTranslatedLangRef.current = lang; // Track that we translated to this language
    } catch (error) {
      console.error('[NearbyWholesalers] Background translation failed:', error);
      // Keep showing English content on error
    }
  };


  // Fetch wholesalers within the specified radius using SellersDataService
  // Do NOT depend on currentLanguage - translation handled separately
  // Accepts optional distance parameter to override safeDistanceFilter (for direct calls from slider)
  const fetchNearbyWholesalers = useCallback(async (overrideDistance?: number) => {
    if (!userLocation) {
      return;
    }

    const distanceToUse = overrideDistance ?? safeDistanceFilter;
    const requestId = ++requestIdRef.current;

    try {
      setLoadError(null);

      // Use SellersDataService with cache-first strategy
      const result = await SellersDataService.fetchNearbySellers({
        userId: userId || 'anonymous',
        userLocation,
        radiusKm: distanceToUse,
        sellerType: 'wholesaler',
        useCache: false, // Disable cache when explicitly fetching
      });

      if (requestId !== requestIdRef.current) return; // a newer distance was chosen

      if (result.error) {
        console.error('[NearbyWholesalers] Error fetching wholesalers:', result.error);
        if (result.sellers.length === 0) {
          // A failed request is not "no wholesalers nearby": show Retry instead.
          throw new Error(result.error);
        }
      }

      // Format sellers for display
      const formattedWholesalers = result.sellers.map((seller: any) => ({
        id: seller.user_id,
        business_details: {
          shopName: seller.business_name || 'Shop',
          ownerName: 'Owner',
          image_url: seller.image_url || null,
          address: typeof seller.address === 'string'
            ? seller.address
            : (seller.address ? JSON.stringify(seller.address) : '')
        },
        seller_details: {
          business_name: seller.business_name,
          address: seller.address,
          description: seller.description,
          latitude: seller.latitude,
          longitude: seller.longitude,
        },
        image_url: seller.image_url || null,
        distance: seller.distance,
        latitude: seller.latitude,
        longitude: seller.longitude,
      }));

      console.log(`[NearbyWholesalers] Found ${formattedWholesalers.length} wholesalers (fromCache: ${result.fromCache}), currentLanguage=${currentLanguageRef.current}`);

      // Store original data for re-translation
      setOriginalWholesalers(formattedWholesalers);

      // Show wholesalers immediately (in English first) - NON-BLOCKING
      setWholesalers(formattedWholesalers);
      setIsLoading(false); // Loading done - content is visible

      // Reset lastTranslatedLangRef to 'en' - this tells the translation effect
      // that the current data is in English and needs translation
      lastTranslatedLangRef.current = 'en';

      // Translation will be handled by the translation effect when it runs
      // (triggered by originalWholesalers.length change)
    } catch (error) {
      console.error('[NearbyWholesalers] Error fetching nearby wholesalers:', error);
      // Try to get cached data as fallback
      try {
        // Pass location + radius so only a cache entry for THIS radius is
        // reused. Without them a cached wider-radius result could be shown,
        // surfacing wholesalers outside the current distance filter.
        const cachedResult = await SellersDataService.getCachedSellers(
          userId || '',
          'wholesaler',
          userLocation,
          distanceToUse
        );
        if (requestId !== requestIdRef.current) return;
        if (cachedResult && cachedResult.sellers.length > 0) {
          const formattedWholesalers = cachedResult.sellers.map((seller: any) => ({
            id: seller.user_id,
            business_details: {
              shopName: seller.business_name || 'Shop',
              ownerName: 'Owner',
              image_url: seller.image_url || null,
              address: typeof seller.address === 'string'
                ? seller.address
                : (seller.address ? JSON.stringify(seller.address) : '')
            },
            seller_details: {
              business_name: seller.business_name,
              address: seller.address,
              description: seller.description,
              latitude: seller.latitude,
              longitude: seller.longitude,
            },
            image_url: seller.image_url || null,
            distance: seller.distance,
            latitude: seller.latitude,
            longitude: seller.longitude,
          }));
          setOriginalWholesalers(formattedWholesalers);
          setWholesalers(formattedWholesalers);
        } else {
          setWholesalers([]);
          setOriginalWholesalers([]);
          setLoadError(userFacingError(error, ORIGINAL_TEXTS.loadFailed));
        }
      } catch {
        setWholesalers([]);
        setOriginalWholesalers([]);
        setLoadError(userFacingError(error, ORIGINAL_TEXTS.loadFailed));
      }
    }
  }, [userLocation, safeDistanceFilter, userId]); // Removed currentLanguage

  // Translate wholesalers when language changes (uses already-fetched data)
  // IMPORTANT: This effect should ONLY run when language changes, not when data changes
  // Data changes are handled by translateWholesalersBackground in the fetch function
  useEffect(() => {
    // Wait for language to be loaded from storage
    if (!isLanguageReady) {
      return;
    }

    // Skip if no data
    if (originalWholesalers.length === 0) {
      return;
    }

    // Skip if already translated to this language
    if (lastTranslatedLangRef.current === currentLanguage) {
      console.log(`[NearbyWholesalers] Already translated to ${currentLanguage}, skipping`);
      return;
    }

    // If language is English, just update the ref (original data is already shown from fetch)
    // DON'T reset to originalWholesalers - this causes the "flash back to English" issue
    if (currentLanguage === 'en') {
      console.log('[NearbyWholesalers] Language is English, no translation needed');
      lastTranslatedLangRef.current = 'en';
      return;
    }

    console.log(`[NearbyWholesalers] Language changed from ${lastTranslatedLangRef.current} to ${currentLanguage}`);

    let isMounted = true;
    console.log(`[NearbyWholesalers] Starting translation for ${originalWholesalers.length} wholesalers to ${currentLanguage}`);

    const translateWholesalers = async () => {
      try {
        // Collect all texts to translate in a single batch
        const textsToTranslate: string[] = [];
        const indexMap: {
          businessAddressIdx: number | null;
          sellerAddressIdx: number | null;
          descriptionIdx: number | null;
        }[] = [];

        for (const wholesaler of originalWholesalers) {
          // Shop and seller names are proper nouns: shown as the seller typed them, never machine-translated.

          // Translate business_details.address (extract string from any format)
          let businessAddressIdx: number | null = null;
          const businessAddressStr = extractAddressString(wholesaler.business_details?.address);
          if (businessAddressStr) {
            businessAddressIdx = textsToTranslate.length;
            textsToTranslate.push(businessAddressStr);
          }

          // Translate seller_details.address (extract string from any format)
          let sellerAddressIdx: number | null = null;
          const sellerAddressStr = extractAddressString(wholesaler.seller_details?.address);
          if (sellerAddressStr) {
            sellerAddressIdx = textsToTranslate.length;
            textsToTranslate.push(sellerAddressStr);
          }

          // Translate seller_details.description
          let descriptionIdx: number | null = null;
          const description = wholesaler.seller_details?.description || wholesaler.description;
          if (description && typeof description === 'string' && description.trim()) {
            descriptionIdx = textsToTranslate.length;
            textsToTranslate.push(description.trim());
          }

          indexMap.push({ businessAddressIdx, sellerAddressIdx, descriptionIdx });
        }

        // Single batch API call for all translations
        const results = await translationService.translateBatch(textsToTranslate, currentLanguage);

        if (!isMounted) return;

        // Apply translations
        const translatedWholesalers = originalWholesalers.map((wholesaler: any, i: number) => {
          const { businessAddressIdx, sellerAddressIdx, descriptionIdx } = indexMap[i];

          // Get original address strings for fallback
          const originalBusinessAddress = extractAddressString(wholesaler.business_details?.address);
          const originalSellerAddress = extractAddressString(wholesaler.seller_details?.address);
          const originalDescription = wholesaler.seller_details?.description || wholesaler.description;

          const translatedBusinessAddress = businessAddressIdx !== null
            ? (results[businessAddressIdx]?.translatedText || originalBusinessAddress)
            : originalBusinessAddress;
          const translatedSellerAddress = sellerAddressIdx !== null
            ? (results[sellerAddressIdx]?.translatedText || originalSellerAddress)
            : originalSellerAddress;
          const translatedDescription = descriptionIdx !== null
            ? (results[descriptionIdx]?.translatedText || originalDescription)
            : originalDescription;

          return {
            ...wholesaler,
            business_details: {
              ...wholesaler.business_details,
              // Store translated address as string (overrides original object/string)
              address: translatedBusinessAddress || wholesaler.business_details?.address,
            },
            seller_details: {
              ...wholesaler.seller_details,
              // Store translated address as string (overrides original object/string)
              address: translatedSellerAddress || wholesaler.seller_details?.address,
              // Store translated description
              description: translatedDescription || wholesaler.seller_details?.description,
            },
          };
        });

        console.log(`[NearbyWholesalers] Applied translations for ${translatedWholesalers.length} wholesalers`);
        setWholesalers(translatedWholesalers);
        lastTranslatedLangRef.current = currentLanguage;
      } catch (error) {
        console.error('[NearbyWholesalers] Error translating:', error);
      }
    };

    translateWholesalers();

    return () => {
      isMounted = false;
    };
  }, [currentLanguage, isLanguageReady, originalWholesalers.length]); // Re-run when data arrives

  // Helper function to extract address from seller_details
  const getFormattedAddress = useCallback((wholesaler: any): string => {
    // Check if seller_details exists and has address
    if (wholesaler.seller_details && wholesaler.seller_details.address) {
      const { address } = wholesaler.seller_details;

      // Check if address is a string
      if (typeof address === 'string') return address;

      // Check if address is an object
      if (typeof address === 'object') {
        // Try to handle different address formats
        if (address.street) return address.street;
        if (address.line1) return address.line1;

        // If address is a JSONB object with various properties
        const parts = [];
        if (address.street) parts.push(address.street);
        if (address.city) parts.push(address.city);
        if (address.state) parts.push(address.state);

        if (parts.length > 0) return parts.join(', ');
      }
    }

    // Fallback to business_details address if available
    if (wholesaler.business_details && wholesaler.business_details.address) {
      return wholesaler.business_details.address;
    }

    // (Raw "Lat/Lng" coordinates are not an address a shopkeeper can use.)

    // Final fallback - use translated text
    return t.addressNotAvailable;
  }, [t.addressNotAvailable]);

  /**
   * Handle viewable items change - Requirements 3.1
   * Triggers prefetch for visible wholesaler cards
   */
  const onViewableItemsChanged = useCallback(({ viewableItems }: { viewableItems: ViewToken[] }) => {
    if (viewableItems.length > 0) {
      const visibleSellerIds = viewableItems
        .filter(item => item.isViewable && item.item?.id)
        .map(item => item.item.id);

      if (visibleSellerIds.length > 0) {
        prefetchVisible(visibleSellerIds);
      }
    }
  }, [prefetchVisible]);

  /**
   * Handle long press on wholesaler card - Requirements 3.2
   * Triggers high-priority prefetch
   */
  const prefetchSeller = useCallback((sellerId: string) => {
    prefetchNow(sellerId);
  }, [prefetchNow]);

  const openSeller = useCallback((sellerId: string) => {
    router.push(`/(main)/screens/category/${sellerId}`);
  }, [router]);

  // Render individual wholesaler card. Deps include the translated labels so
  // the list re-renders its cards when the language changes.
  const renderWholesalerCard = useCallback(({ item }: { item: any }) => (
    <WholesalerCard
      wholesaler={item}
      address={getFormattedAddress(item)}
      shopLabel={t.shop}
      kmLabel={t.kmLabel}
      onOpen={openSeller}
      onPrefetch={prefetchSeller}
    />
  ), [getFormattedAddress, t.shop, t.kmLabel, openSeller, prefetchSeller]);

  const handleDistanceChange = (km: number) => {
    const next = clampDistance(km);
    setLocalDistanceFilter(next);
    SellersDataService.invalidateCache();
    // The store is the one distance setting; the fetch effect reacts to it.
    setDistanceFilter(next);
  };

  const retryLoad = () => {
    lastFetchParamsRef.current = null;
    SellersDataService.invalidateCache();
    setFetchTrigger((n) => n + 1);
  };

  // Defensive data check: Don't render if user is not logged in
  if (!userId) {
    return (
      <View style={styles.section}>
        <View style={styles.loginPromptContainer}>
          <Text style={styles.loginPromptText}>{t.pleaseLogin}</Text>
        </View>
      </View>
    );
  }

  // Defensive data check: Show loading state if location is not available yet
  if (!userLocation) {
    return (
      <View style={styles.section}>
        {showTitle && (
          <SectionHeader
            title={t.nearbyText}
            actionLabel={t.seeAll}
            onAction={() => router.push('/(main)/screens/sellers?type=wholesaler')}
          />
        )}
        {locationFailed ? (
          <View style={styles.errorContainer}>
            <Text style={styles.errorMessage}>{t.locationNotFound}</Text>
            <Pressable
              onPress={() => useLocationStore.getState().getCurrentLocation(true)}
              android_ripple={{ color: SF.cream2 }}
              style={styles.retryButton}
              accessibilityRole="button"
            >
              <Text style={styles.retryText}>{t.retry}</Text>
            </Pressable>
          </View>
        ) : (
          <View style={styles.locationLoadingContainer}>
            <ActivityIndicator size="small" color={SF.awning} />
            <Text style={styles.locationLoadingText}>{t.gettingLocation}</Text>
          </View>
        )}
      </View>
    );
  }

  return (
    <View style={styles.section}>
      {showTitle && (
        <SectionHeader
          title={t.nearbyText}
          actionLabel={t.seeAll}
          onAction={() => router.push('/(main)/screens/sellers?type=wholesaler')}
        />
      )}

      {showDistanceControl && (
        <DistanceControl value={safeDistanceFilter} onChange={handleDistanceChange} />
      )}

      {isLoading && wholesalers.length === 0 ? (
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="small" color={SF.awning} />
          <Text style={styles.loadingText}>{t.loadingText}</Text>
        </View>
      ) : loadError && wholesalers.length === 0 ? (
        <View style={styles.errorContainer}>
          <Text style={styles.errorMessage}>{loadError}</Text>
          <Pressable onPress={retryLoad} android_ripple={{ color: SF.cream2 }} style={styles.retryButton} accessibilityRole="button">
            <Text style={styles.retryText}>{t.retry}</Text>
          </Pressable>
        </View>
      ) : wholesalers.length === 0 ? (
        <View style={styles.emptyContainer}>
          <Text style={styles.emptyMessage}>{noneFoundText}</Text>
        </View>
      ) : (
        <FlatList
          horizontal
          data={wholesalers}
          keyExtractor={(item) => item.id}
          renderItem={renderWholesalerCard}
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.scrollContent}
          onViewableItemsChanged={onViewableItemsChanged}
          viewabilityConfig={viewabilityConfig}
          initialNumToRender={3}
          maxToRenderPerBatch={3}
          windowSize={3}
          removeClippedSubviews={true}
          updateCellsBatchingPeriod={50}
          getItemLayout={(data, index) => ({
            length: CARD_WIDTH + CARD_GAP, // card width + the Pressable's marginRight
            offset: (CARD_WIDTH + CARD_GAP) * index,
            index,
          })}
        />
      )}

      {/* With a section head, "See all" lives there; otherwise offer it under the list. */}
      {!showTitle && !isLoading && wholesalers.length > 0 && (
        <Pressable
          onPress={() => router.push('/(main)/screens/sellers?type=wholesaler')}
          android_ripple={{ color: SF.cream2 }}
          style={styles.viewAllLink}
          accessibilityRole="link"
        >
          <Text style={styles.viewAllText}>{t.viewAll}</Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  section: {
    marginTop: 14, // + the 48dp section head's padding = ~24dp between sections
  },
  headerContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: SPACE.lg,
    marginBottom: 0,
  },
  sectionTitle: {
    fontWeight: '600',
    fontSize: 18,
    color: SF.cocoa,
  },
  errorContainer: {
    marginHorizontal: SPACE.lg,
    padding: SPACE.lg,
    borderRadius: RADIUS.lg,
    backgroundColor: SF.wash,
    alignItems: 'center',
  },
  errorMessage: {
    fontSize: 15,
    lineHeight: 21,
    color: SF.ink,
    textAlign: 'center',
    marginBottom: 10,
  },
  retryButton: {
    minHeight: MIN_TOUCH,
    minWidth: 140,
    paddingHorizontal: 20,
    borderRadius: RADIUS.md,
    backgroundColor: SF.awning,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  retryText: {
    color: SF.paper,
    fontSize: 16,
    fontWeight: '700',
  },
  loadingContainer: {
    minHeight: 150,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 20,
  },
  loadingText: {
    marginTop: 8,
    color: SF.ink2,
    fontSize: 14,
  },
  scrollContent: {
    paddingHorizontal: SPACE.lg,
    paddingTop: 4,
  },
  card: {
    width: CARD_WIDTH,
    marginRight: CARD_GAP,
    borderRadius: RADIUS.lg,
    overflow: 'hidden',
  },
  imageContainer: {
    position: 'relative',
    borderRadius: RADIUS.lg,
    overflow: 'hidden',
    height: 120,
    backgroundColor: SF.cream,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardImage: {
    width: '100%',
    height: '100%',
  },
  distanceBadge: {
    position: 'absolute',
    top: 8,
    right: 8,
    backgroundColor: SF.cocoa,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADIUS.sm,
  },
  distanceText: {
    color: SF.onCocoa,
    fontSize: 14,
    fontWeight: '700',
  },
  cardContent: {
    paddingTop: SPACE.sm,
    paddingBottom: SPACE.xs,
  },
  shopName: {
    fontSize: 16,
    lineHeight: 21,
    fontWeight: '600',
    color: SF.cocoa,
  },
  description: {
    fontSize: 14,
    lineHeight: 19,
    color: SF.ink2,
    marginTop: 2,
  },
  address: {
    fontSize: 14,
    lineHeight: 19,
    color: SF.ink2,
    marginTop: 2,
  },
  emptyContainer: {
    paddingHorizontal: SPACE.lg,
    paddingVertical: SPACE.sm,
  },
  emptyMessage: {
    padding: SPACE.lg,
    textAlign: 'center',
    color: SF.ink,
    fontSize: 15,
    lineHeight: 21,
    backgroundColor: SF.wash,
    borderRadius: RADIUS.lg,
    overflow: 'hidden',
  },
  viewAllLink: {
    minHeight: MIN_TOUCH,
    justifyContent: 'center',
    alignSelf: 'flex-start',
    paddingHorizontal: SPACE.lg,
    marginTop: SPACE.xs,
  },
  viewAllText: {
    fontSize: 15,
    fontWeight: '600',
    color: SF.awning,
    textDecorationLine: 'underline',
  },
  // Defensive check styles
  loginPromptContainer: {
    minHeight: 100,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 20,
    backgroundColor: SF.wash,
    borderRadius: RADIUS.lg,
    marginHorizontal: SPACE.lg,
  },
  loginPromptText: {
    color: SF.ink,
    fontSize: 14,
    textAlign: 'center',
  },
  locationLoadingContainer: {
    minHeight: 150,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 20,
  },
  locationLoadingText: {
    marginTop: 8,
    color: SF.ink2,
    fontSize: 14,
  },
});
