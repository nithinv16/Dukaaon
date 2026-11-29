import React, { useState, useEffect, useCallback } from 'react';
import { View, Text, ScrollView, StyleSheet, Pressable, ActivityIndicator, FlatList, Image, TextInput } from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { supabase } from '../../../../services/supabase/supabase';
import { useAuthStore } from '../../../../store/auth';
import { useLanguage } from '../../../../contexts/LanguageContext';
import { translationService } from '../../../../services/translationService';
import { useInstantTranslation } from '../../../../hooks/useInstantTranslation';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocationStore, MAX_DISTANCE_KM } from '../../../../store/location';
import { userFacingError, withTimeout } from '../../../../utils/userFacingError';
import { DistanceControl } from '../../../../components/home/NearbyWholesalers';
import { SellersDataService } from '../../../../services/data/SellersDataService';
import { DisplayText } from '../../../../components/shopfront/DisplayText';
import { Awning } from '../../../../components/shopfront/Awning';
import { FilterChip } from '../../../../components/products/FilterChip';
import { MIN_TOUCH, RADIUS, SF, SHADOW, SPACE } from '../../../../constants/shopfront';

// Original texts for translation
const ORIGINAL_TEXTS = {
  exploreSellers: 'Explore Sellers',
  searchPlaceholder: 'Search sellers, tags...',
  loadingSellers: 'Loading sellers...',
  all: 'All',
  wholesalers: 'Wholesalers',
  manufacturers: 'Manufacturers',
  wholesaler: 'Wholesaler',
  manufacturer: 'Manufacturer',
  result: 'result',
  results: 'results',
  details: 'Details',
  viewProducts: 'View Products',
  noSellersFound: 'No sellers found',
  tryAdjustingFilters: 'Try adjusting your filters',
  addressNotAvailable: 'Address not available',
  owner: 'Owner',
  type: 'Type',
  distance: 'Distance',
  kmAway: 'km away',
  description: 'Description',
  tags: 'Tags',
  address: 'Address',
  close: 'Close',
  detectingLocation: 'Loading your shop location...',
  locationNotDetected: 'Location not detected. Please retry.',
  locationNeededForSellers: 'Your shop location is needed to show sellers near you. You can update it from your profile.',
  retry: 'Retry',
  loadFailed: 'Could not load sellers. Please try again.',
  goBack: 'Go back',
};

// Hard serviceability cap for this screen: sellers further than this are never
// listed, regardless of the user's distance filter. A seller with no
// coordinates cannot be shown to be within range, so it is excluded too.
// Also capped by the user's one distance setting (store/location.ts, 1-100 km).
const MAX_SELLER_DISTANCE_KM = MAX_DISTANCE_KM;

interface Seller {
  id: string;
  user_id: string;
  business_name: string;
  owner_name?: string;
  seller_type: 'wholesaler' | 'manufacturer';
  address?: any;
  latitude?: number;
  longitude?: number;
  image_url?: string;
  description?: string;
  tags?: string[];
  distance?: number;
}

export default function SellersListing() {
  const router = useRouter();
  const params = useLocalSearchParams<{ type?: string }>();
  const { currentLanguage } = useLanguage();
  const { t } = useInstantTranslation(ORIGINAL_TEXTS);
  const user = useAuthStore((state) => state.user);
  const insets = useSafeAreaInsets();
  // The user's chosen distance (same setting as home and search).
  const distanceFilter = useLocationStore((state) => state.distanceFilter);
  const setDistanceFilter = useLocationStore((state) => state.setDistanceFilter);
  const maxDistanceKm = Math.min(MAX_SELLER_DISTANCE_KM, distanceFilter || MAX_SELLER_DISTANCE_KM);
  const [loadError, setLoadError] = useState<string | null>(null);

  // The retailer's shop location is fixed: captured during KYC and stored on
  // the profile. That stored location is what governs which sellers are
  // nearby and where stock is delivered, so it is read from profiles and never
  // replaced by device GPS. Changing it goes through the profile flow.
  const [userLocation, setUserLocation] = useState<{ latitude: number; longitude: number } | null>(null);
  const [locationChecked, setLocationChecked] = useState(false);

  const [sellers, setSellers] = useState<Seller[]>([]);
  const [filteredSellers, setFilteredSellers] = useState<Seller[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [selectedType, setSelectedType] = useState<'wholesaler' | 'manufacturer' | 'all'>(
    params.type === 'wholesaler' ? 'wholesaler' : params.type === 'manufacturer' ? 'manufacturer' : 'all'
  );
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [availableTags, setAvailableTags] = useState<string[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedSeller, setSelectedSeller] = useState<Seller | null>(null);

  // Calculate distance using Haversine formula
  const haversineDistanceKm = (lat1: number, lon1: number, lat2: number, lon2: number): number => {
    const R = 6371; // km
    const toRad = (deg: number) => (deg * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a = Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(a));
  };

  // Read the registered shop location from the profile.
  const fetchRegisteredLocation = useCallback(async () => {
    if (!user?.id) {
      setLocationChecked(true);
      return;
    }

    try {
      const { data, error } = await supabase
        .from('profiles')
        .select('latitude, longitude')
        .eq('id', user.id)
        .single();

      if (!error && data && data.latitude && data.longitude) {
        setUserLocation({
          latitude: Number(data.latitude),
          longitude: Number(data.longitude)
        });
      } else {
        console.log('[SellersListing] No registered location on profile');
        setUserLocation(null);
      }
    } catch (error) {
      console.error('[SellersListing] Error fetching registered location:', error);
      setUserLocation(null);
    } finally {
      setLocationChecked(true);
    }
  }, [user?.id]);

  useEffect(() => {
    fetchRegisteredLocation();
  }, [fetchRegisteredLocation]);

  // Retry re-reads the stored location, it does not acquire a new one.
  const retryLocation = useCallback(async () => {
    setLocationChecked(false);
    await fetchRegisteredLocation();
  }, [fetchRegisteredLocation]);

  // Fetch all sellers
  const fetchSellers = useCallback(async () => {
    // Without a location we cannot honour the distance rule, so show nothing
    // rather than every seller in the country.
    if (!userLocation) {
      setSellers([]);
      setAvailableTags([]);
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    setLoadError(null);
    try {
      let query = supabase
        .from('seller_details')
        .select('*');

      // Filter by seller type if specified
      if (selectedType !== 'all') {
        query = query.eq('seller_type', selectedType);
      }

      // Don't filter by status - let RLS handle it, similar to NearbyWholesalers/Manufacturers
      // The RLS policy filters by business_name IS NOT NULL, which effectively shows active sellers

      const { data, error } = await withTimeout(query, 15000);

      if (error) {
        console.error('Query error details:', {
          message: error.message,
          code: error.code,
          details: error.details,
          hint: error.hint
        });
      }

      if (error) {
        // A failed request is not "no sellers": show an error with Retry.
        throw error;
      }

      // Calculate distance for every seller. userLocation is guaranteed here
      // by the guard above.
      const totalFetched = data?.length || 0;
      let sellersWithDistance = (data || []).map((seller: any) => {
        const distance = seller.latitude && seller.longitude
          ? haversineDistanceKm(
              userLocation.latitude,
              userLocation.longitude,
              Number(seller.latitude),
              Number(seller.longitude)
            )
          : undefined;
        return { ...seller, distance };
      })
        // Enforce the hard distance cap. Sellers without coordinates cannot be
        // proven to be in range, so they are excluded rather than shown.
        .filter((seller: Seller) =>
          seller.distance !== undefined && seller.distance <= maxDistanceKm
        );

      if (sellersWithDistance.length !== totalFetched) {
        console.log(
          `[SellersListing] Excluded ${totalFetched - sellersWithDistance.length} seller(s) ` +
          `beyond ${maxDistanceKm}km or without coordinates`
        );
      }

      // Nearest first
      sellersWithDistance.sort((a, b) => (a.distance ?? 0) - (b.distance ?? 0));

      setSellers(sellersWithDistance);

      // Extract all unique tags
      const allTags = new Set<string>();
      sellersWithDistance.forEach((seller) => {
        if (seller.tags && Array.isArray(seller.tags)) {
          seller.tags.forEach((tag: string) => allTags.add(tag));
        }
      });
      setAvailableTags(Array.from(allTags).sort());
    } catch (error) {
      console.error('Error fetching sellers:', error);
      setSellers([]);
      setLoadError(userFacingError(error, ORIGINAL_TEXTS.loadFailed));
    } finally {
      setIsLoading(false);
    }
  }, [selectedType, userLocation, maxDistanceKm]);

  // Apply filters
  useEffect(() => {
    let filtered = [...sellers];

    // Filter by tags
    if (selectedTags.length > 0) {
      filtered = filtered.filter((seller) => {
        if (!seller.tags || !Array.isArray(seller.tags)) return false;
        return selectedTags.some((tag) => seller.tags?.includes(tag));
      });
    }

    // Filter by search query
    if (searchQuery.trim()) {
      const query = searchQuery.toLowerCase();
      filtered = filtered.filter(
        (seller) =>
          seller.business_name?.toLowerCase().includes(query) ||
          seller.owner_name?.toLowerCase().includes(query) ||
          seller.description?.toLowerCase().includes(query) ||
          seller.tags?.some((tag) => tag.toLowerCase().includes(query))
      );
    }

    setFilteredSellers(filtered);
  }, [sellers, selectedTags, searchQuery]);

  useEffect(() => {
    fetchSellers();
  }, [fetchSellers]);

  const toggleTag = (tag: string) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]
    );
  };

  const formatAddress = (address: any): string => {
    if (!address) return t.addressNotAvailable;
    if (typeof address === 'string') return address;
    if (typeof address === 'object') {
      const parts = [];
      if (address.street) parts.push(address.street);
      if (address.city) parts.push(address.city);
      if (address.state) parts.push(address.state);
      if (address.pincode) parts.push(address.pincode);
      return parts.length > 0 ? parts.join(', ') : t.addressNotAvailable;
    }
    return t.addressNotAvailable;
  };

  const handleViewProducts = (sellerId: string) => {
    router.push(`/(main)/screens/category/${sellerId}`);
  };

  const handleViewDetails = (seller: Seller) => {
    setSelectedSeller(seller);
  };

  const goBack = () => (router.canGoBack() ? router.back() : router.replace('/(main)/home'));

  const typeLabel = (seller: Seller) => (seller.seller_type === 'wholesaler' ? t.wholesaler : t.manufacturer);
  const distanceLabel = (seller: Seller) =>
    seller.distance !== undefined ? `${seller.distance.toFixed(1)} ${t.kmAway}` : null;

  // Saffron header ending in the awning (browsing screen): title and search.
  const header = (
    <View style={[styles.header, { paddingTop: insets.top + 4 }]}>
      <View style={styles.headerTopRow}>
        <Pressable
          onPress={goBack}
          style={styles.backButton}
          android_ripple={{ color: SF.cream2, borderless: true }}
          accessibilityRole="button"
          accessibilityLabel={t.goBack}
        >
          <MaterialCommunityIcons name="arrow-left" size={26} color={SF.cocoa} />
        </Pressable>
        <View style={styles.headerTitleBlock}>
          <DisplayText style={styles.screenTitle} numberOfLines={1}>{t.exploreSellers}</DisplayText>
          {!!userLocation && !isLoading && (
            <Text style={styles.headerSubtitle} numberOfLines={1}>
              {filteredSellers.length} {filteredSellers.length !== 1 ? t.results : t.result}
            </Text>
          )}
        </View>
      </View>
      {!!userLocation && (
        <View style={styles.searchField}>
          <MaterialCommunityIcons name="magnify" size={24} color={SF.ink2} style={styles.searchIcon} />
          <TextInput
            placeholder={t.searchPlaceholder}
            placeholderTextColor={SF.ink2}
            onChangeText={setSearchQuery}
            value={searchQuery}
            style={styles.searchInput}
            returnKeyType="search"
            accessibilityLabel={t.searchPlaceholder}
          />
        </View>
      )}
      <View style={styles.awning} pointerEvents="none">
        <Awning />
      </View>
    </View>
  );

  // Still reading the registered location from the profile.
  if (!userLocation && !locationChecked) {
    return (
      <View style={styles.container}>
        {header}
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={SF.awning} />
          <Text style={styles.loadingText}>{t.detectingLocation}</Text>
        </View>
      </View>
    );
  }

  // No registered shop location. Sellers are distance gated against it, so we
  // show a clear message and a retry instead of listing everything.
  if (!userLocation) {
    return (
      <View style={styles.container}>
        {header}
        <View style={styles.loadingContainer}>
          <View style={styles.messageWell}>
            <MaterialCommunityIcons name="map-marker-outline" size={32} color={SF.awning} />
          </View>
          <Text style={styles.locationErrorTitle}>{t.locationNotDetected}</Text>
          <Text style={styles.locationErrorSubtext}>{t.locationNeededForSellers}</Text>
          <PrimaryButton label={t.retry} onPress={retryLocation} />
        </View>
      </View>
    );
  }

  if (isLoading) {
    return (
      <View style={styles.container}>
        {header}
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={SF.awning} />
          <Text style={styles.loadingText}>{t.loadingSellers}</Text>
        </View>
      </View>
    );
  }

  const listHeader = (
    <View style={styles.listHeader}>
      {/* The one distance setting (shared with home and search) */}
      <View style={styles.distanceWrap}>
        <DistanceControl
          value={distanceFilter}
          onChange={(km) => {
            SellersDataService.invalidateCache();
            setDistanceFilter(km);
          }}
        />
      </View>

      {/* Type and tag filters */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.filterContent}
      >
        <FilterChip label={t.all} active={selectedType === 'all'} onPress={() => setSelectedType('all')} />
        <FilterChip label={t.wholesalers} active={selectedType === 'wholesaler'} onPress={() => setSelectedType('wholesaler')} />
        <FilterChip label={t.manufacturers} active={selectedType === 'manufacturer'} onPress={() => setSelectedType('manufacturer')} />

        {/* Separator */}
        {availableTags.length > 0 && <View style={styles.filterSeparator} />}

        {availableTags.map((tag) => (
          <FilterChip
            key={tag}
            label={`#${tag}`}
            active={selectedTags.includes(tag)}
            onPress={() => toggleTag(tag)}
          />
        ))}
      </ScrollView>
      <View style={styles.sectionSeparator} />
    </View>
  );

  return (
    <View style={styles.container}>
      {header}

      {/* Sellers list: white rows with hairlines */}
      <FlatList
        data={filteredSellers}
        keyExtractor={(item) => item.id}
        ListHeaderComponent={listHeader}
        renderItem={({ item }) => (
          <SellerRow
            seller={item}
            typeLabel={typeLabel(item)}
            distanceLabel={distanceLabel(item)}
            address={formatAddress(item.address)}
            detailsLabel={t.details}
            viewProductsLabel={t.viewProducts}
            onPress={() => handleViewProducts(item.user_id)}
            onDetails={() => handleViewDetails(item)}
          />
        )}
        ListEmptyComponent={
          loadError ? (
            <View style={styles.emptyContainer}>
              <MaterialCommunityIcons name="wifi-off" size={40} color={SF.ink2} />
              <Text style={styles.emptyText}>{loadError}</Text>
              <PrimaryButton label={t.retry} onPress={fetchSellers} />
            </View>
          ) : (
            <View style={styles.emptyContainer}>
              <View style={styles.messageWell}>
                <MaterialCommunityIcons name="store-outline" size={32} color={SF.awning} />
              </View>
              <Text style={styles.emptyText}>{t.noSellersFound}</Text>
              <Text style={styles.emptySubtext}>{t.tryAdjustingFilters}</Text>
            </View>
          )
        }
        contentContainerStyle={styles.listContent}
        style={styles.list}
        keyboardShouldPersistTaps="handled"
      />

      {/* Seller details */}
      {selectedSeller && (
        <View style={styles.modalOverlay}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setSelectedSeller(null)}
            accessibilityRole="button"
            accessibilityLabel={t.close}
          />
          <View style={styles.detailsModal}>
            <View style={styles.modalHeader}>
              <DisplayText style={styles.modalTitle} numberOfLines={2}>{selectedSeller.business_name}</DisplayText>
              <Pressable
                onPress={() => setSelectedSeller(null)}
                style={styles.closeButton}
                android_ripple={{ color: SF.cream2, borderless: true }}
                accessibilityRole="button"
                accessibilityLabel={t.close}
              >
                <MaterialCommunityIcons name="close" size={24} color={SF.cocoa} />
              </Pressable>
            </View>

            <ScrollView
              style={styles.modalContent}
              contentContainerStyle={styles.modalContentContainer}
            >
              {selectedSeller.image_url && (
                <Image source={{ uri: selectedSeller.image_url }} style={styles.modalImage} resizeMode="cover" />
              )}

              {selectedSeller.owner_name && (
                <DetailRow label={t.owner} value={selectedSeller.owner_name} />
              )}

              <DetailRow label={t.type} value={typeLabel(selectedSeller)} />

              {selectedSeller.distance !== undefined && (
                <DetailRow label={t.distance} value={`${selectedSeller.distance.toFixed(1)} ${t.kmAway}`} />
              )}

              {selectedSeller.description && (
                <DetailRow label={t.description} value={selectedSeller.description} />
              )}

              {selectedSeller.tags && selectedSeller.tags.length > 0 && (
                <View style={styles.detailRow}>
                  <Text style={styles.detailLabel}>{t.tags}</Text>
                  <View style={styles.modalTags}>
                    {selectedSeller.tags.map((tag, index) => (
                      <View key={index} style={styles.tagChip}>
                        <Text style={styles.tagChipText}>{tag}</Text>
                      </View>
                    ))}
                  </View>
                </View>
              )}

              <DetailRow label={t.address} value={formatAddress(selectedSeller.address)} />
            </ScrollView>

            <View style={styles.modalActions}>
              <PrimaryButton
                label={t.viewProducts}
                onPress={() => {
                  setSelectedSeller(null);
                  handleViewProducts(selectedSeller.user_id);
                }}
                style={styles.modalButton}
              />
              <SecondaryButton label={t.close} onPress={() => setSelectedSeller(null)} style={styles.modalButton} />
            </View>
          </View>
        </View>
      )}
    </View>
  );
}

/** One seller: 56dp cream well (shop photo, else store icon), name, distance, type. */
function SellerRow({
  seller,
  typeLabel,
  distanceLabel,
  address,
  detailsLabel,
  viewProductsLabel,
  onPress,
  onDetails,
}: {
  seller: Seller;
  typeLabel: string;
  distanceLabel: string | null;
  address: string;
  detailsLabel: string;
  viewProductsLabel: string;
  onPress: () => void;
  onDetails: () => void;
}) {
  const [failed, setFailed] = useState(false);
  const photo = seller.image_url && /^https?:\/\//.test(seller.image_url) && !failed ? seller.image_url : null;
  const name = seller.business_name || 'Business';
  const meta = [distanceLabel, typeLabel].filter(Boolean).join(' · ');
  return (
    <View style={styles.row}>
      <Pressable
        style={styles.rowMain}
        android_ripple={{ color: SF.cream2 }}
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={`${name}, ${meta}`}
        accessibilityHint={viewProductsLabel}
      >
        <View style={styles.rowWell}>
          {photo ? (
            <Image source={{ uri: photo }} style={styles.rowPhoto} resizeMode="cover" onError={() => setFailed(true)} />
          ) : (
            <MaterialCommunityIcons name="store-outline" size={28} color={SF.awning} />
          )}
        </View>
        <View style={styles.rowText}>
          <Text style={styles.rowTitle} numberOfLines={2}>{name}</Text>
          {!!meta && <Text style={styles.rowMeta} numberOfLines={1}>{meta}</Text>}
          {!!seller.owner_name && <Text style={styles.rowMeta} numberOfLines={1}>{seller.owner_name}</Text>}
          <Text style={styles.rowMeta} numberOfLines={1}>{address}</Text>
          {seller.tags && seller.tags.length > 0 && (
            <Text style={styles.rowTags} numberOfLines={1}>
              {seller.tags.slice(0, 3).map(tag => `#${tag}`).join('  ')}
            </Text>
          )}
        </View>
      </Pressable>
      <Pressable
        style={styles.infoButton}
        android_ripple={{ color: SF.cream2, borderless: true }}
        onPress={onDetails}
        accessibilityRole="button"
        accessibilityLabel={`${detailsLabel}, ${name}`}
      >
        <MaterialCommunityIcons name="information-outline" size={24} color={SF.awning} />
      </Pressable>
    </View>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.detailRow}>
      <Text style={styles.detailLabel}>{label}</Text>
      <Text style={styles.detailValue}>{value}</Text>
    </View>
  );
}

function PrimaryButton({ label, onPress, style }: { label: string; onPress: () => void; style?: any }) {
  return (
    <Pressable
      onPress={onPress}
      android_ripple={{ color: 'rgba(255,255,255,0.25)' }}
      style={[styles.primaryButton, style]}
      accessibilityRole="button"
    >
      <DisplayText style={styles.primaryButtonText}>{label}</DisplayText>
    </Pressable>
  );
}

function SecondaryButton({ label, onPress, style }: { label: string; onPress: () => void; style?: any }) {
  return (
    <Pressable
      onPress={onPress}
      android_ripple={{ color: SF.cream2 }}
      style={[styles.secondaryButton, style]}
      accessibilityRole="button"
    >
      <Text style={styles.secondaryButtonText}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: SF.paper,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 32,
    paddingBottom: 120,
  },
  loadingText: {
    marginTop: SPACE.lg,
    fontSize: 16,
    color: SF.ink,
  },
  messageWell: {
    width: 64,
    height: 64,
    borderRadius: RADIUS.xl,
    backgroundColor: SF.cream,
    alignItems: 'center',
    justifyContent: 'center',
  },
  locationErrorTitle: {
    marginTop: SPACE.lg,
    fontSize: 17,
    lineHeight: 23,
    fontWeight: '600',
    color: SF.cocoa,
    textAlign: 'center',
  },
  locationErrorSubtext: {
    marginTop: SPACE.sm,
    fontSize: 14,
    lineHeight: 19,
    color: SF.ink2,
    textAlign: 'center',
  },
  // Header
  header: {
    backgroundColor: SF.saffron,
    paddingLeft: 4,
    paddingRight: SPACE.lg,
    paddingBottom: 14,
    zIndex: 2,
  },
  headerTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  backButton: {
    width: MIN_TOUCH,
    height: MIN_TOUCH,
    justifyContent: 'center',
    alignItems: 'center',
  },
  headerTitleBlock: {
    flex: 1,
  },
  screenTitle: {
    fontSize: 21,
    lineHeight: 26,
    color: SF.cocoa,
  },
  headerSubtitle: {
    fontSize: 14,
    lineHeight: 19,
    fontWeight: '500',
    color: SF.cocoa,
  },
  searchField: {
    marginTop: 10,
    marginLeft: 12,
    minHeight: 54,
    borderRadius: RADIUS.lg,
    backgroundColor: SF.paper,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    ...SHADOW.raised,
  },
  searchIcon: {
    marginRight: 8,
  },
  searchInput: {
    flex: 1,
    minHeight: 48,
    fontSize: 16,
    paddingVertical: 8,
    paddingHorizontal: 0,
    color: SF.cocoa,
  },
  awning: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: -13,
  },
  // Filters
  listHeader: {
    paddingTop: 13 + SPACE.sm,
  },
  distanceWrap: {
    paddingHorizontal: SPACE.lg,
  },
  filterContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACE.sm,
    paddingHorizontal: SPACE.lg,
    paddingVertical: SPACE.sm,
  },
  filterSeparator: {
    width: 1,
    height: 24,
    backgroundColor: SF.line,
    marginHorizontal: SPACE.xs,
  },
  sectionSeparator: {
    height: 6,
    backgroundColor: SF.wash,
    marginTop: SPACE.sm,
  },
  list: {
    flex: 1,
  },
  listContent: {
    // Clears the floating nav and the cart bar.
    paddingBottom: 190,
    flexGrow: 1,
  },
  // Seller rows
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: 1,
    borderBottomColor: SF.line,
    backgroundColor: SF.paper,
  },
  rowMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 72,
    paddingLeft: SPACE.lg,
    paddingRight: SPACE.xs,
    paddingVertical: SPACE.md,
  },
  rowWell: {
    width: 56,
    height: 56,
    borderRadius: RADIUS.md,
    backgroundColor: SF.cream,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    marginRight: SPACE.md,
  },
  rowPhoto: {
    width: 56,
    height: 56,
  },
  rowText: {
    flex: 1,
    minWidth: 0,
  },
  rowTitle: {
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '600',
    color: SF.cocoa,
  },
  rowMeta: {
    fontSize: 14,
    lineHeight: 19,
    color: SF.ink2,
    marginTop: 2,
  },
  rowTags: {
    fontSize: 13.5,
    lineHeight: 18,
    fontWeight: '600',
    color: SF.awning,
    marginTop: 2,
  },
  infoButton: {
    width: MIN_TOUCH,
    height: MIN_TOUCH,
    marginRight: SPACE.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Empty
  emptyContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
    paddingVertical: 40,
  },
  emptyText: {
    marginTop: SPACE.md,
    fontSize: 17,
    lineHeight: 23,
    fontWeight: '600',
    color: SF.cocoa,
    textAlign: 'center',
  },
  emptySubtext: {
    marginTop: SPACE.xs,
    fontSize: 14,
    lineHeight: 19,
    color: SF.ink2,
    textAlign: 'center',
  },
  // Buttons
  primaryButton: {
    marginTop: SPACE.xl,
    minHeight: 52,
    minWidth: 160,
    paddingHorizontal: SPACE.xl,
    borderRadius: RADIUS.lg,
    backgroundColor: SF.awning,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  primaryButtonText: {
    fontSize: 17,
    lineHeight: 22,
    color: SF.paper,
  },
  secondaryButton: {
    minHeight: 52,
    paddingHorizontal: SPACE.xl,
    borderRadius: RADIUS.lg,
    backgroundColor: SF.paper,
    borderWidth: 1.5,
    borderColor: SF.line,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  secondaryButtonText: {
    fontSize: 16,
    lineHeight: 21,
    fontWeight: '600',
    color: SF.cocoa,
  },
  // Details sheet
  modalOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(46,33,29,0.45)',
    justifyContent: 'center',
    padding: SPACE.lg,
    zIndex: 10,
  },
  detailsModal: {
    backgroundColor: SF.paper,
    borderRadius: RADIUS.xl,
    maxHeight: '85%',
    overflow: 'hidden',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: SPACE.lg,
    paddingRight: SPACE.xs,
    paddingVertical: SPACE.xs,
    borderBottomWidth: 1,
    borderBottomColor: SF.line,
  },
  modalTitle: {
    flex: 1,
    fontSize: 20,
    lineHeight: 26,
    color: SF.cocoa,
  },
  closeButton: {
    width: MIN_TOUCH,
    height: MIN_TOUCH,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalContent: {
    flexGrow: 0,
  },
  modalContentContainer: {
    padding: SPACE.lg,
  },
  modalImage: {
    width: '100%',
    height: 160,
    borderRadius: RADIUS.lg,
    marginBottom: SPACE.md,
    backgroundColor: SF.cream,
  },
  detailRow: {
    paddingVertical: SPACE.sm,
    borderBottomWidth: 1,
    borderBottomColor: SF.line,
  },
  detailLabel: {
    fontSize: 14,
    lineHeight: 19,
    color: SF.ink2,
  },
  detailValue: {
    fontSize: 16,
    lineHeight: 22,
    color: SF.ink,
    marginTop: 2,
  },
  modalTags: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: SPACE.sm,
    marginTop: SPACE.xs,
  },
  tagChip: {
    paddingHorizontal: SPACE.md,
    minHeight: 32,
    justifyContent: 'center',
    borderRadius: RADIUS.pill,
    backgroundColor: SF.cream,
  },
  tagChipText: {
    fontSize: 14,
    color: SF.ink,
  },
  modalActions: {
    padding: SPACE.lg,
    gap: SPACE.sm,
    borderTopWidth: 1,
    borderTopColor: SF.line,
  },
  modalButton: {
    marginTop: 0,
    alignSelf: 'stretch',
  },
});
