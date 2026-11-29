import React, { useState, useEffect, useCallback, useRef } from 'react';
import { View, StyleSheet, ActivityIndicator, FlatList, Image, Pressable, Text } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useLocationStore, clampDistance } from '../../store/location';
import { SF, RADIUS, SPACE, MIN_TOUCH } from '../../constants/shopfront';
import { SectionHeader } from './SectionHeader';
import { userFacingError } from '../../utils/userFacingError';
import { DistanceControl } from './NearbyWholesalers';
import { useAuthStore } from '../../store/auth';
import { SellersDataService } from '../../services/data/SellersDataService';
import { useLanguage } from '../../contexts/LanguageContext';
import { translationService } from '../../services/translationService';
import { useInstantTranslation } from '../../hooks/useInstantTranslation';

// Image URL for a manufacturer card; undefined means "use the bundled shop picture".
const formatImageUrl = (url: string | null | undefined): string | undefined => {
  if (!url) return undefined;
  if (url.startsWith('http://') || url.startsWith('https://')) {
    return url;
  }
  // Storage paths without a host cannot be shown reliably; fall back to the
  // bundled image instead of building a broken URL.
  return undefined;
};

const CARD_WIDTH = 220;
const CARD_GAP = 12;

// Manufacturer tile: photo when there is one, otherwise a cream panel with a
// factory icon. No shadow, no border, no bounce; cream ripple on press.
// Module scope (not inside the section's render) so it is not remounted on
// every render; translated strings arrive as props, so a language change
// re-renders it.
type ManufacturerCardProps = {
  manufacturer: any;
  kmLabel: string;
  generalLabel: string;
  addressNotAvailableLabel: string;
  onOpen: (manufacturerUserId: string) => void;
};

const ManufacturerCard = React.memo(function ManufacturerCard({
  manufacturer,
  kmLabel,
  generalLabel,
  addressNotAvailableLabel,
  onOpen,
}: ManufacturerCardProps) {
  const [photoFailed, setPhotoFailed] = useState(false);
  const distanceValue = typeof manufacturer.distance === 'number' ? manufacturer.distance.toFixed(1) : null;

  return (
    <Pressable
      onPress={() => onOpen(manufacturer.user_id)}
      android_ripple={{ color: SF.cream2 }}
      style={styles.card}
      accessibilityRole="button"
      accessibilityLabel={[manufacturer.business_name, distanceValue ? `${distanceValue} ${kmLabel}` : null].filter(Boolean).join(', ')}
    >
      <View style={styles.imageContainer}>
        {manufacturer.image_url && !photoFailed ? (
          <Image
            source={{ uri: manufacturer.image_url }}
            style={styles.cardImage}
            resizeMode="cover"
            onError={() => setPhotoFailed(true)}
          />
        ) : (
          <MaterialCommunityIcons name="factory" size={40} color={SF.awning} />
        )}
        {distanceValue !== null && (
          <View style={styles.distanceBadge}>
            <Text style={styles.distanceText}>
              {distanceValue} {kmLabel}
            </Text>
          </View>
        )}
      </View>
      <View style={styles.cardContent}>
        <Text style={styles.businessName} numberOfLines={2}>
          {manufacturer.business_name}
        </Text>
        {manufacturer.description && (
          <Text style={styles.description} numberOfLines={1}>
            {manufacturer.description}
          </Text>
        )}
        <Text style={styles.categories} numberOfLines={1}>
          {manufacturer.categories?.length ? manufacturer.categories.join(' • ') : generalLabel}
        </Text>
        {manufacturer.address && (
          <Text numberOfLines={1} style={styles.address}>
            {typeof manufacturer.address === 'string'
              ? manufacturer.address
              : manufacturer.address?.street || addressNotAvailableLabel}
          </Text>
        )}
      </View>
    </Pressable>
  );
});


// Define a type for seller address
interface SellerAddress {
  street?: string;
  city?: string;
  state?: string;
  pincode?: string;
}

// Define a type for manufacturer data
interface Manufacturer {
  id: string;
  user_id: string;
  business_name: string;
  address: SellerAddress | string;
  image_url?: string;
  distance: number;
  latitude?: number;
  longitude?: number;
  categories?: string[];
  description?: string;
}

// Add optional title prop and userId for defensive checks
interface NearbyManufacturersProps {
  showTitle?: boolean;
  userId?: string;
  /** Show the distance slider/chips (default true). Home shows only one distance control. */
  showDistanceControl?: boolean;
}

// Original texts for translation - defined outside component for stability
const ORIGINAL_TEXTS = {
  nearbyText: "Nearby manufacturers",
  seeAll: "See all",
  loadingText: "Loading...",
  kmAwayText: "km away",
  noneFoundText: "No manufacturers found nearby",
  kmLabel: "km",
  gettingLocation: "Getting your location...",
  locationNotFound: "We could not find your location. Turn on location and tap Retry.",
  viewAll: "View All Manufacturers",
  loadFailed: "Could not load sellers. Please try again.",
  retry: "Retry",
  general: "General",
  addressNotAvailable: "Address not available",
};

export const NearbyManufacturers = React.memo(function NearbyManufacturers({ showTitle = false, userId: propUserId, showDistanceControl = true }: NearbyManufacturersProps) {
  const router = useRouter();
  // Use stable selector to prevent re-renders when user object reference changes
  // but the ID stays the same
  const storeUserId = useAuthStore((state) => state.user?.id);
  const userId = propUserId || storeUserId;

  const { userLocation, distanceFilter, setDistanceFilter, getCurrentLocation } = useLocationStore();
  const locationFailed = useLocationStore((state) => state.locationFailed);
  const { currentLanguage, isLanguageReady } = useLanguage();
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [manufacturers, setManufacturers] = useState<Manufacturer[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const requestIdRef = useRef(0);

  // Use ref to access latest language in callbacks without adding to dependencies
  const currentLanguageRef = useRef(currentLanguage);
  useEffect(() => {
    currentLanguageRef.current = currentLanguage;
  }, [currentLanguage]);

  // Use instant translation hook - provides cached translations immediately
  const { t } = useInstantTranslation(ORIGINAL_TEXTS);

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
      console.log('[NearbyManufacturers] Waiting for location...');
      return;
    }

    // Create a key from fetch parameters to detect duplicates
    const fetchKey = `${userLocation.latitude.toFixed(3)}_${userLocation.longitude.toFixed(3)}_${safeDistanceFilter} `;

    // Skip if parameters haven't changed. A newer request always wins: stale
    // responses are dropped inside fetchNearbyManufacturers (requestIdRef).
    if (lastFetchParamsRef.current === fetchKey) {
      return;
    }

    let isMounted = true;
    lastFetchParamsRef.current = fetchKey;
    setIsLoading(true);

    fetchNearbyManufacturers(safeDistanceFilter)
      .catch((error) => console.error('[NearbyManufacturers] Fetch error:', error))
      .finally(() => {
        if (isMounted) setIsLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [userLocation?.latitude, userLocation?.longitude, safeDistanceFilter, fetchTrigger]);

  // Store original (English) manufacturers for re-translation when language changes
  const [originalManufacturers, setOriginalManufacturers] = useState<Manufacturer[]>([]);

  // Track the language for which data was last translated
  const lastTranslatedLangRef = useRef<string>('en');

  // Background translation function - updates state when translation is complete
  const translateManufacturersBackground = async (manufacturersToTranslate: Manufacturer[], lang: string) => {
    try {
      console.log(`[NearbyManufacturers] Background translation to ${lang}`);
      const textsToTranslate: string[] = [];
      const indexMap: { addressIdx: number | null }[] = [];

      for (const manufacturer of manufacturersToTranslate) {
        // Shop and seller names are proper nouns: shown as the seller typed them, never machine-translated.

        let addressIdx: number | null = null;
        if (manufacturer.address && typeof manufacturer.address === 'string') {
          addressIdx = textsToTranslate.length;
          textsToTranslate.push(manufacturer.address);
        }
        indexMap.push({ addressIdx });
      }

      const results = await translationService.translateBatch(textsToTranslate, lang as any);

      const translatedManufacturers = manufacturersToTranslate.map((manufacturer, i: number) => {
        const { addressIdx } = indexMap[i];
        return {
          ...manufacturer,
          address: addressIdx !== null
            ? (results[addressIdx]?.translatedText || manufacturer.address)
            : manufacturer.address,
        };
      });

      console.log(`[NearbyManufacturers] Background translation complete for ${translatedManufacturers.length} manufacturers`);
      setManufacturers(translatedManufacturers);
      lastTranslatedLangRef.current = lang; // Track that we translated to this language
    } catch (error) {
      console.error('[NearbyManufacturers] Background translation failed:', error);
      // Keep showing English content on error
    }
  };

  // Fetch manufacturers within the specified radius using SellersDataService
  // Do NOT depend on currentLanguage - translation handled separately
  // Accepts optional distance parameter to override safeDistanceFilter (for direct calls from slider)
  const fetchNearbyManufacturers = useCallback(async (overrideDistance?: number) => {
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
        sellerType: 'manufacturer',
        useCache: false, // Disable cache when explicitly fetching
      });

      if (requestId !== requestIdRef.current) return; // a newer distance was chosen

      if (result.error) {
        console.error('[NearbyManufacturers] Error fetching manufacturers:', result.error);
        if (result.sellers.length === 0) {
          // A failed request is not "no manufacturers nearby": show Retry instead.
          throw new Error(result.error);
        }
      }

      // Format sellers for display
      const formattedManufacturers: Manufacturer[] = result.sellers.map((seller: any) => ({
        id: seller.user_id,
        user_id: seller.user_id,
        business_name: seller.business_name,
        address: seller.address,
        image_url: formatImageUrl(seller.image_url),
        distance: seller.distance,
        latitude: seller.latitude,
        longitude: seller.longitude,
        categories: seller.categories || [],
        description: seller.description,
      }));

      console.log(`[NearbyManufacturers] Found ${formattedManufacturers.length} manufacturers(fromCache: ${result.fromCache}), currentLanguage=${currentLanguageRef.current}`);

      // Store original data for re-translation
      setOriginalManufacturers(formattedManufacturers);

      // Show manufacturers immediately (in English first) - NON-BLOCKING
      setManufacturers(formattedManufacturers);
      setIsLoading(false); // Loading done - content is visible

      // Reset lastTranslatedLangRef to 'en' - this tells the translation effect
      // that the current data is in English and needs translation
      lastTranslatedLangRef.current = 'en';

      // Translation will be handled by the translation effect when it runs
      // (triggered by originalManufacturers.length change)
    } catch (error) {
      console.error('[NearbyManufacturers] Error fetching nearby manufacturers:', error);
      // Try to get cached data as fallback
      try {
        // Pass location + radius so only a cache entry for THIS radius is
        // reused. Without them a cached wider-radius result could be shown,
        // surfacing manufacturers outside the current distance filter.
        const cachedResult = await SellersDataService.getCachedSellers(
          userId || '',
          'manufacturer',
          userLocation,
          distanceToUse
        );
        if (requestId !== requestIdRef.current) return;
        if (cachedResult && cachedResult.sellers.length > 0) {
          const formattedManufacturers = cachedResult.sellers.map((seller: any) => ({
            id: seller.user_id,
            user_id: seller.user_id,
            business_name: seller.business_name,
            address: seller.address,
            image_url: formatImageUrl(seller.image_url),
            distance: seller.distance,
            latitude: seller.latitude,
            longitude: seller.longitude,
            categories: seller.categories || [],
            description: seller.description,
          }));
          setOriginalManufacturers(formattedManufacturers);
          setManufacturers(formattedManufacturers);
        } else {
          setManufacturers([]);
          setOriginalManufacturers([]);
          setLoadError(userFacingError(error, ORIGINAL_TEXTS.loadFailed));
        }
      } catch {
        setManufacturers([]);
        setOriginalManufacturers([]);
        setLoadError(userFacingError(error, ORIGINAL_TEXTS.loadFailed));
      }
    }
  }, [userLocation, safeDistanceFilter, userId]); // Removed currentLanguage

  // Translate manufacturers when language changes (uses already-fetched data)
  // IMPORTANT: This effect should ONLY run when language changes, not when data changes
  // Data changes are handled by translateManufacturersBackground in the fetch function
  useEffect(() => {
    // Wait for language to be loaded from storage
    if (!isLanguageReady) {
      return;
    }

    // Skip if no data
    if (originalManufacturers.length === 0) {
      return;
    }

    // Skip if already translated to this language
    if (lastTranslatedLangRef.current === currentLanguage) {
      console.log(`[NearbyManufacturers] Already translated to ${currentLanguage}, skipping`);
      return;
    }

    // If language is English, just update the ref (original data is already shown from fetch)
    // DON'T reset to originalManufacturers - this causes the "flash back to English" issue
    if (currentLanguage === 'en') {
      console.log('[NearbyManufacturers] Language is English, no translation needed');
      lastTranslatedLangRef.current = 'en';
      return;
    }

    console.log(`[NearbyManufacturers] Language changed from ${lastTranslatedLangRef.current} to ${currentLanguage}`);

    let isMounted = true;
    console.log(`[NearbyManufacturers] Starting translation for ${originalManufacturers.length} manufacturers to ${currentLanguage}`);

    const translateManufacturers = async () => {
      try {
        // Collect all texts to translate in a single batch
        const textsToTranslate: string[] = [];
        const indexMap: { addressIdx: number | null }[] = [];

        for (const manufacturer of originalManufacturers) {
          // Shop and seller names are proper nouns: shown as the seller typed them, never machine-translated.

          let addressIdx: number | null = null;
          if (manufacturer.address && typeof manufacturer.address === 'string') {
            addressIdx = textsToTranslate.length;
            textsToTranslate.push(manufacturer.address);
          }
          indexMap.push({ addressIdx });
        }

        const results = await translationService.translateBatch(textsToTranslate, currentLanguage);

        if (!isMounted) return;

        // Apply translations
        const translatedManufacturers = originalManufacturers.map((manufacturer, i: number) => {
          const { addressIdx } = indexMap[i];
          return {
            ...manufacturer,
            address: addressIdx !== null
              ? (results[addressIdx]?.translatedText || manufacturer.address)
              : manufacturer.address,
          };
        });

        console.log(`[NearbyManufacturers] Applied translations for ${translatedManufacturers.length} manufacturers`);
        setManufacturers(translatedManufacturers);
        lastTranslatedLangRef.current = currentLanguage;
      } catch (error) {
        console.error('[NearbyManufacturers] Error translating:', error);
      }
    };

    translateManufacturers();

    return () => {
      isMounted = false;
    };
  }, [currentLanguage, isLanguageReady, originalManufacturers.length]); // Re-run when data arrives

  const openManufacturer = useCallback((manufacturerUserId: string) => {
    router.push(`/(main)/screens/manufacturer/${manufacturerUserId}`);
  }, [router]);

  // Render manufacturer card. Deps include the translated labels so the list
  // re-renders its cards when the language changes.
  const renderManufacturerCard = useCallback(({ item }: { item: any }) => (
    <ManufacturerCard
      manufacturer={item}
      kmLabel={t.kmLabel}
      generalLabel={t.general}
      addressNotAvailableLabel={t.addressNotAvailable}
      onOpen={openManufacturer}
    />
  ), [t.kmLabel, t.general, t.addressNotAvailable, openManufacturer]);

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

  // Defensive data check: Show location loading if no location yet
  // Removed userId check - we can show sellers even for non-logged-in users

  // Defensive data check: Show loading state if location is not available yet
  if (!userLocation) {
    return (
      <View style={styles.container}>
        {showTitle && (
          <SectionHeader
            title={t.nearbyText}
            actionLabel={t.seeAll}
            onAction={() => router.push('/(main)/screens/sellers?type=manufacturer')}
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
    <View style={styles.container}>
      {showTitle && (
        <SectionHeader
          title={t.nearbyText}
          actionLabel={t.seeAll}
          onAction={() => router.push('/(main)/screens/sellers?type=manufacturer')}
        />
      )}

      {showDistanceControl && (
        <DistanceControl value={safeDistanceFilter} onChange={handleDistanceChange} />
      )}

      {isLoading && manufacturers.length === 0 ? (
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="small" color={SF.awning} />
          <Text style={styles.loadingText}>{t.loadingText}</Text>
        </View>
      ) : loadError && manufacturers.length === 0 ? (
        <View style={styles.errorContainer}>
          <Text style={styles.errorMessage}>{loadError}</Text>
          <Pressable onPress={retryLoad} android_ripple={{ color: SF.cream2 }} style={styles.retryButton} accessibilityRole="button">
            <Text style={styles.retryText}>{t.retry}</Text>
          </Pressable>
        </View>
      ) : manufacturers.length === 0 ? (
        <View style={styles.emptyContainer}>
          <Text style={styles.emptyMessage}>{noneFoundText}</Text>
        </View>
      ) : (
        <FlatList
          horizontal
          data={manufacturers}
          keyExtractor={(item) => item.id || item.user_id}
          renderItem={renderManufacturerCard}
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.scrollContent}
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
      {!showTitle && !isLoading && manufacturers.length > 0 && (
        <Pressable
          onPress={() => router.push('/(main)/screens/sellers?type=manufacturer')}
          android_ripple={{ color: SF.cream2 }}
          style={styles.viewAllLink}
          accessibilityRole="link"
        >
          <Text style={styles.viewAllText}>{t.viewAll}</Text>
        </Pressable>
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    marginTop: 14, // + the 48dp section head's padding = ~24dp between sections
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
  businessName: {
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
  categories: {
    fontSize: 14,
    lineHeight: 19,
    color: SF.ink,
    marginTop: 2,
    fontWeight: '600',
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
