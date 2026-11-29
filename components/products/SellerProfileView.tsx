/**
 * Seller profile (wholesaler or manufacturer) for retailers: saffron header with
 * the awning, the seller's name and distance; owner, address and contact with
 * Call and WhatsApp; the seller's products as pack tiles; then the map.
 *
 * Used by app/(main)/screens/wholesaler/[id].tsx and manufacturer/[id].tsx,
 * which differ only in seller type and a few texts.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Location from 'expo-location';
import MapView, { Marker } from 'react-native-maps';
import { supabase } from '../../services/supabase/supabase';
import { requestLocationWithFallbacks } from '../../utils/location';
import { useInstantTranslation } from '../../hooks/useInstantTranslation';
import { userFacingError, withTimeout } from '../../utils/userFacingError';
import { callNumber } from '../../constants/support';
import { DisplayText } from '../shopfront/DisplayText';
import { Awning } from '../shopfront/Awning';
import { PackTile } from '../shopfront/PackTile';
import { pictogramFor } from '../shopfront/Pictogram';
import { useHomeCart } from '../home/useHomeCart';
import { MIN_TOUCH, RADIUS, SF, SPACE } from '../../constants/shopfront';

/** Texts that differ between the wholesaler and manufacturer screens. */
export interface SellerProfileTexts {
  loading: string;
  notFound: string;
  defaultName: string;
  browseHint: string;
}

const SHARED_TEXTS = {
  notFoundHint: 'This seller may have closed their shop on Dukaaon.',
  loadFailed: 'Could not load this seller. Please try again.',
  retry: 'Retry',
  goBack: 'Go back',
  kmAway: 'km away',
  owner: 'Owner',
  address: 'Address',
  contact: 'Contact',
  notAvailable: 'Not available',
  addressNotAvailable: 'Address not available',
  call: 'Call',
  whatsapp: 'WhatsApp',
  location: 'Location',
  noCoordinates: 'Location on map is not available',
  directions: 'Get Directions',
  products: 'Products',
  browseProducts: 'Browse Products',
  productsLoadFailed: 'Could not load products. Please try again.',
  noProducts: 'No products from this seller yet.',
};

interface SellerProfile {
  id: string;
  user_id: string;
  business_name: string;
  owner_name?: string;
  address: any;
  contact_phone?: string;
  image_url?: string;
  latitude?: number;
  longitude?: number;
  distance?: number;
  categories?: string[];
  created_at?: string;
}

interface SellerProduct {
  id: string;
  name: string;
  price: number;
  mrp?: number | null;
  image_url?: string | null;
  category?: string | null;
  subcategory?: string | null;
  unit?: string | null;
  min_quantity?: number | null;
  stock_available?: number | null;
  stock_quantity?: number | null;
  status?: string | null;
  seller_id: string;
}

const PRODUCT_COLUMNS =
  'id, name, price, mrp, image_url, category, subcategory, unit, min_quantity, stock_available, stock_quantity, status, seller_id';
/** Products shown on the profile; "Browse Products" opens the full list. */
const PRODUCT_LIMIT = 20;

interface SellerProfileViewProps {
  sellerType: 'wholesaler' | 'manufacturer';
  texts: SellerProfileTexts;
  /** Log prefix, e.g. "[WholesalerDetails]". */
  logTag: string;
  /** Manufacturers list their categories under the name. */
  showCategories?: boolean;
}

export function SellerProfileView({ sellerType, texts, logTag, showCategories = false }: SellerProfileViewProps) {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  const { t } = useInstantTranslation({ ...SHARED_TEXTS, ...texts });
  const cart = useHomeCart();
  const [seller, setSeller] = useState<SellerProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [distance, setDistance] = useState<number | null>(null);
  const [currentLocation, setCurrentLocation] = useState<Location.LocationObject | null>(null);
  const [products, setProducts] = useState<SellerProduct[]>([]);
  const [productsLoading, setProductsLoading] = useState(true);
  const [productsError, setProductsError] = useState<string | null>(null);

  // The (main) layout pads some routes for the status bar and not others.
  // Measure once and pull the screen up under it, so the saffron header always
  // reaches the top of the screen.
  const rootRef = useRef<View>(null);
  const [layoutTop, setLayoutTop] = useState(0);
  const [topMeasured, setTopMeasured] = useState(false);
  const measureLayoutTop = useCallback(() => {
    if (topMeasured) return;
    rootRef.current?.measureInWindow((_x, y) => {
      setTopMeasured(true);
      if (y > 1 && Math.abs(y - insets.top) <= 2) setLayoutTop(y);
    });
  }, [topMeasured, insets.top]);
  const headerTop = topMeasured ? insets.top : 0;

  const goBack = useCallback(() => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/(main)/home');
    }
  }, [router]);

  // Fetch seller details from the database
  const fetchSellerDetails = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      // Try seller_details first
      const { data: sellerData, error: sellerError } = await withTimeout(
        supabase
          .from('seller_details')
          .select('*')
          .eq('user_id', id)
          .eq('seller_type', sellerType)
          .maybeSingle(),
        15000
      );

      if (sellerError) {
        console.error(`${logTag} seller_details lookup failed:`, sellerError);
      }

      if (sellerData) {
        setSeller(sellerData);
        return;
      }

      // Not in seller_details: check profiles
      const { data: profileData, error: profileError } = await withTimeout(
        supabase
          .from('profiles')
          .select('*')
          .eq('id', id)
          .eq('role', sellerType)
          .maybeSingle(),
        15000
      );

      if (profileError) {
        throw profileError;
      }

      if (profileData) {
        setSeller({
          id: profileData.id,
          user_id: profileData.id,
          business_name: profileData.business_details?.shopName || '',
          owner_name: profileData.business_details?.ownerName,
          address: profileData.business_details?.address || {},
          contact_phone: profileData.phone,
          image_url: profileData.image_url,
          latitude: profileData.latitude,
          longitude: profileData.longitude,
          ...(showCategories ? { categories: [] } : {}),
        });
      } else if (sellerError) {
        // Neither lookup found the seller and the first one failed: report the failure.
        throw sellerError;
      } else {
        setSeller(null);
      }
    } catch (error) {
      console.error(`${logTag} Error fetching details:`, error);
      setSeller(null);
      setLoadError(userFacingError(error, SHARED_TEXTS.loadFailed));
    } finally {
      setLoading(false);
    }
  }, [id, sellerType, logTag, showCategories]);

  // The seller's products, same visibility rule as the category screen:
  // inactive and discontinued listings are hidden, out-of-stock ones are shown
  // with Add disabled.
  const fetchProducts = useCallback(async () => {
    if (!id) return;
    setProductsLoading(true);
    setProductsError(null);
    try {
      const { data, error } = await withTimeout(
        supabase
          .from('products')
          .select(PRODUCT_COLUMNS)
          .eq('seller_id', id)
          .eq('is_active', true)
          .neq('status', 'discontinued')
          .order('name')
          .limit(PRODUCT_LIMIT),
        15000
      );
      if (error) throw error;
      setProducts((data || []) as SellerProduct[]);
    } catch (error) {
      console.error(`${logTag} Error fetching products:`, error);
      setProducts([]);
      setProductsError(userFacingError(error, SHARED_TEXTS.productsLoadFailed));
    } finally {
      setProductsLoading(false);
    }
  }, [id, logTag]);

  // Get current location to calculate distance
  const getCurrentLocation = async () => {
    try {
      const coords = await requestLocationWithFallbacks({ maximumAge: 60000 });
      if (coords) {
        setCurrentLocation({
          coords: {
            latitude: coords.latitude,
            longitude: coords.longitude,
            altitude: null,
            accuracy: coords.accuracy ?? null,
            altitudeAccuracy: null,
            heading: null,
            speed: null,
          },
          timestamp: coords.timestamp || Date.now(),
        } as Location.LocationObject);
      }
    } catch (error) {
      console.error('Error getting location:', error);
    }
  };

  useEffect(() => {
    fetchSellerDetails();
    getCurrentLocation();
  }, [fetchSellerDetails]);

  useEffect(() => {
    fetchProducts();
  }, [fetchProducts]);

  // Calculate distance when both seller and current location are available
  useEffect(() => {
    if (seller?.latitude && seller?.longitude && currentLocation) {
      setDistance(
        calculateDistance(
          currentLocation.coords.latitude,
          currentLocation.coords.longitude,
          seller.latitude,
          seller.longitude
        )
      );
    }
  }, [seller, currentLocation]);

  // Format address for display
  const formatAddress = (address: any): string => {
    if (!address) return t.addressNotAvailable;
    if (typeof address === 'string') return address;
    const parts = [];
    if (address.street) parts.push(address.street);
    if (address.city) parts.push(address.city);
    if (address.state) parts.push(address.state);
    if (address.pincode) parts.push(address.pincode);
    return parts.length > 0 ? parts.join(', ') : t.addressNotAvailable;
  };

  const openWhatsApp = (phone: string) => {
    const digits = phone.replace(/\D/g, '');
    const withCountry = digits.length === 10 ? `91${digits}` : digits;
    Linking.openURL(`https://wa.me/${withCountry}`).catch(() => callNumber(phone));
  };

  const openDirections = (target: SellerProfile, name: string) => {
    const url = Platform.select({
      ios: `maps:?daddr=${target.latitude},${target.longitude}`,
      android: `geo:${target.latitude},${target.longitude}?q=${target.latitude},${target.longitude}(${encodeURIComponent(name)})`,
    });
    if (url) {
      Linking.openURL(url).catch(() => {
        Linking.openURL(`https://www.google.com/maps/dir/?api=1&destination=${target.latitude},${target.longitude}`);
      });
    }
  };

  // Saffron header ending in the awning: back, seller name and distance.
  const header = (title: string) => (
    <View style={[styles.header, { paddingTop: headerTop + 4 }]}>
      <Pressable
        onPress={goBack}
        style={styles.backButton}
        android_ripple={{ color: SF.cream2, borderless: true }}
        accessibilityRole="button"
        accessibilityLabel={t.goBack}
      >
        <MaterialCommunityIcons name="arrow-left" size={26} color={SF.cocoa} />
      </Pressable>
      <View style={styles.headerText}>
        <DisplayText style={styles.headerTitle} numberOfLines={2}>{title}</DisplayText>
        {distance !== null && (
          <Text style={styles.headerSubtitle} numberOfLines={1}>
            {distance.toFixed(1)} {t.kmAway}
          </Text>
        )}
      </View>
      <View style={styles.awning} pointerEvents="none">
        <Awning />
      </View>
    </View>
  );

  const screen = (children: React.ReactNode, title: string) => (
    <View
      ref={rootRef}
      onLayout={measureLayoutTop}
      style={[styles.screen, { marginTop: -layoutTop }]}
    >
      {header(title)}
      {children}
    </View>
  );

  if (loading) {
    return screen(
      <View style={styles.centerContainer}>
        <ActivityIndicator size="large" color={SF.awning} />
        <Text style={styles.centerText}>{t.loading}</Text>
      </View>,
      t.defaultName
    );
  }

  if (!seller) {
    return screen(
      <View style={styles.centerContainer}>
        <View style={styles.messageWell}>
          <MaterialCommunityIcons
            name={loadError ? 'wifi-off' : 'store-outline'}
            size={32}
            color={loadError ? SF.ink2 : SF.awning}
          />
        </View>
        <Text style={styles.centerTitle}>{loadError || t.notFound}</Text>
        {!loadError && <Text style={styles.centerText}>{t.notFoundHint}</Text>}
        <PrimaryButton label={t.retry} onPress={fetchSellerDetails} style={styles.stretch} />
        <SecondaryButton label={t.goBack} onPress={goBack} style={[styles.stretch, styles.buttonGap]} />
      </View>,
      t.defaultName
    );
  }

  const sellerName = seller.business_name || t.defaultName;
  const photo = seller.image_url && /^https?:\/\//.test(seller.image_url) ? seller.image_url : null;
  const tileWidth = windowWidth - SPACE.lg * 2;
  const hasMap = !!(seller.latitude && seller.longitude);

  return screen(
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      {/* About the shop */}
      <View style={styles.section}>
        <View style={styles.shopRow}>
          <View style={styles.shopWell}>
            {photo ? (
              <Image source={{ uri: photo }} style={styles.shopPhoto} resizeMode="cover" />
            ) : (
              <MaterialCommunityIcons name="store-outline" size={32} color={SF.awning} />
            )}
          </View>
          <View style={styles.shopText}>
            <InfoLine label={t.owner} value={seller.owner_name || t.notAvailable} />
            {showCategories && seller.categories && seller.categories.length > 0 && (
              <Text style={styles.categoriesText}>{seller.categories.join(' · ')}</Text>
            )}
          </View>
        </View>
        <InfoLine label={t.address} value={formatAddress(seller.address)} divided />
        {seller.contact_phone && <InfoLine label={t.contact} value={seller.contact_phone} divided />}

        {!!seller.contact_phone && (
          <View style={styles.actionButtons}>
            <SecondaryButton
              label={t.call}
              icon="phone-outline"
              onPress={() => callNumber(seller.contact_phone)}
              style={styles.actionButton}
            />
            <SecondaryButton
              label={t.whatsapp}
              icon="whatsapp"
              onPress={() => openWhatsApp(seller.contact_phone || '')}
              style={styles.actionButton}
            />
          </View>
        )}
      </View>

      <View style={styles.separator} />

      {/* Products first: this is what the retailer came for */}
      <View style={styles.section}>
        <DisplayText style={styles.sectionTitle}>{t.products}</DisplayText>
        {productsLoading && products.length === 0 ? (
          // Quiet placeholders in the tiles' shape: nothing moves.
          <View accessible={false} importantForAccessibility="no-hide-descendants">
            {[0, 1].map(i => (
              <View key={i} style={styles.tilePlaceholder} />
            ))}
          </View>
        ) : productsError && products.length === 0 ? (
          <View style={styles.messageBox}>
            <MaterialCommunityIcons name="wifi-off" size={28} color={SF.ink2} />
            <Text style={styles.messageText}>{productsError}</Text>
            <PrimaryButton label={t.retry} onPress={fetchProducts} />
          </View>
        ) : products.length === 0 ? (
          <Text style={styles.bodyText}>{t.noProducts}</Text>
        ) : (
          products.map(product => {
            const min = Math.max(1, Math.round(Number(product.min_quantity) || 1));
            const stock = product.stock_available ?? product.stock_quantity ?? null;
            const unavailable =
              (product.status || '').toLowerCase() === 'out_of_stock' ||
              (stock !== null && Number(stock) < min);
            const price = Number(product.price || 0);
            const mrp = product.mrp === null || product.mrp === undefined ? null : Number(product.mrp);
            return (
              <PackTile
                key={product.id}
                width={tileWidth}
                style={styles.tile}
                name={product.name}
                price={price}
                mrp={mrp}
                unit={product.unit}
                minQuantity={min}
                imageUrl={product.image_url}
                pictogram={pictogramFor(`${product.category || ''} ${product.subcategory || ''} ${product.name || ''}`)}
                quantity={cart.quantityOf(product.id)}
                unavailable={unavailable}
                onPress={() => router.push(`/(main)/screens/product/${product.id}`)}
                onAdd={() =>
                  cart.add({
                    id: product.id,
                    name: product.name,
                    price,
                    image_url: product.image_url,
                    unit: product.unit,
                    seller_id: product.seller_id,
                    category: product.category,
                    subcategory: product.subcategory,
                    min_quantity: min,
                  })
                }
                onIncrement={() => cart.step(product.id, 1)}
                onDecrement={() => cart.step(product.id, -1)}
              />
            );
          })
        )}
        <Text style={styles.bodyText}>{t.browseHint}</Text>
        <PrimaryButton
          label={t.browseProducts}
          onPress={() => router.push(`/(main)/screens/category/${seller.user_id}`)}
          style={styles.stretch}
        />
      </View>

      <View style={styles.separator} />

      <View style={styles.section}>
        <DisplayText style={styles.sectionTitle}>{t.location}</DisplayText>
        <Text style={styles.bodyText}>{formatAddress(seller.address)}</Text>

        {hasMap ? (
          <View style={styles.mapContainer}>
            <MapView
              style={styles.mapView}
              initialRegion={{
                latitude: seller.latitude as number,
                longitude: seller.longitude as number,
                latitudeDelta: 0.01,
                longitudeDelta: 0.01,
              }}
              scrollEnabled={false}
              zoomEnabled={false}
            >
              <Marker
                coordinate={{
                  latitude: seller.latitude as number,
                  longitude: seller.longitude as number,
                }}
                title={sellerName}
                description={formatAddress(seller.address)}
              />
            </MapView>
          </View>
        ) : (
          <View style={styles.mapPlaceholder}>
            <Text style={styles.bodyText}>{t.noCoordinates}</Text>
          </View>
        )}

        {hasMap ? (
          <SecondaryButton
            label={t.directions}
            icon="directions"
            onPress={() => openDirections(seller, sellerName)}
            style={styles.stretch}
          />
        ) : null}
      </View>
    </ScrollView>,
    sellerName
  );
}

function InfoLine({ label, value, divided = false }: { label: string; value: string; divided?: boolean }) {
  return (
    <View style={[styles.infoLine, divided && styles.infoLineDivided]}>
      <Text style={styles.infoLabel}>{label}</Text>
      <Text style={styles.infoValue}>{value}</Text>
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

function SecondaryButton({
  label,
  onPress,
  icon,
  style,
}: {
  label: string;
  onPress: () => void;
  icon?: React.ComponentProps<typeof MaterialCommunityIcons>['name'];
  style?: any;
}) {
  return (
    <Pressable
      onPress={onPress}
      android_ripple={{ color: SF.cream2 }}
      style={[styles.secondaryButton, style]}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      {!!icon && <MaterialCommunityIcons name={icon} size={22} color={SF.awning} style={styles.buttonIcon} />}
      <Text style={styles.secondaryButtonText} numberOfLines={1}>{label}</Text>
    </Pressable>
  );
}

// Distance between two coordinates (Haversine formula), in km rounded to 0.1
function calculateDistance(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const deg2rad = (deg: number) => deg * (Math.PI / 180);
  const R = 6371;
  const dLat = deg2rad(lat2 - lat1);
  const dLon = deg2rad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(deg2rad(lat1)) * Math.cos(deg2rad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 10) / 10;
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: SF.paper,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingLeft: 4,
    paddingRight: SPACE.lg,
    paddingBottom: 12,
    backgroundColor: SF.saffron,
    zIndex: 2,
  },
  backButton: {
    width: MIN_TOUCH,
    height: MIN_TOUCH,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerText: {
    flex: 1,
    paddingVertical: 2,
  },
  headerTitle: {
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
  awning: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: -13,
  },
  container: {
    flex: 1,
  },
  content: {
    paddingTop: 13,
    // Clears the floating nav and the cart bar.
    paddingBottom: 190,
  },
  centerContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 32,
    paddingBottom: 120,
  },
  messageWell: {
    width: 64,
    height: 64,
    borderRadius: RADIUS.xl,
    backgroundColor: SF.cream,
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerTitle: {
    fontSize: 17,
    lineHeight: 23,
    fontWeight: '600',
    color: SF.cocoa,
    textAlign: 'center',
    marginTop: SPACE.md,
  },
  centerText: {
    fontSize: 15,
    lineHeight: 21,
    color: SF.ink2,
    textAlign: 'center',
    marginTop: SPACE.sm,
  },
  section: {
    paddingHorizontal: SPACE.lg,
    paddingVertical: SPACE.lg,
  },
  separator: {
    height: 6,
    backgroundColor: SF.wash,
  },
  sectionTitle: {
    fontSize: 21,
    lineHeight: 26,
    color: SF.cocoa,
    marginBottom: SPACE.md,
  },
  shopRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  shopWell: {
    width: 64,
    height: 64,
    borderRadius: RADIUS.md,
    backgroundColor: SF.cream,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    marginRight: SPACE.md,
  },
  shopPhoto: {
    width: 64,
    height: 64,
  },
  shopText: {
    flex: 1,
  },
  categoriesText: {
    fontSize: 14,
    lineHeight: 19,
    color: SF.ink2,
    marginTop: SPACE.xs,
  },
  infoLine: {
    paddingVertical: SPACE.sm,
  },
  infoLineDivided: {
    borderTopWidth: 1,
    borderTopColor: SF.line,
    marginTop: SPACE.sm,
  },
  infoLabel: {
    fontSize: 14,
    lineHeight: 19,
    color: SF.ink2,
  },
  infoValue: {
    fontSize: 16,
    lineHeight: 22,
    color: SF.ink,
    marginTop: 2,
  },
  actionButtons: {
    flexDirection: 'row',
    gap: SPACE.md,
    marginTop: SPACE.md,
  },
  actionButton: {
    flex: 1,
  },
  bodyText: {
    fontSize: 15,
    lineHeight: 21,
    color: SF.ink2,
  },
  tile: {
    marginBottom: SPACE.md,
  },
  tilePlaceholder: {
    minHeight: 128,
    borderRadius: RADIUS.lg,
    backgroundColor: SF.wash,
    marginBottom: SPACE.md,
  },
  messageBox: {
    paddingVertical: SPACE.lg,
    paddingHorizontal: SPACE.lg,
    borderRadius: RADIUS.lg,
    backgroundColor: SF.wash,
    alignItems: 'center',
    marginBottom: SPACE.md,
  },
  messageText: {
    fontSize: 15,
    lineHeight: 21,
    color: SF.ink,
    textAlign: 'center',
    marginTop: SPACE.sm,
  },
  mapPlaceholder: {
    minHeight: 120,
    backgroundColor: SF.wash,
    borderRadius: RADIUS.md,
    justifyContent: 'center',
    alignItems: 'center',
    marginVertical: SPACE.lg,
    paddingHorizontal: SPACE.md,
  },
  mapContainer: {
    height: 180,
    borderRadius: RADIUS.md,
    overflow: 'hidden',
    marginVertical: SPACE.lg,
  },
  mapView: {
    flex: 1,
    width: '100%',
    height: '100%',
  },
  primaryButton: {
    marginTop: SPACE.lg,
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
    flexDirection: 'row',
    paddingHorizontal: SPACE.lg,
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
    flexShrink: 1,
  },
  buttonIcon: {
    marginRight: SPACE.sm,
  },
  stretch: {
    alignSelf: 'stretch',
  },
  buttonGap: {
    marginTop: SPACE.md,
  },
});

export default SellerProfileView;
