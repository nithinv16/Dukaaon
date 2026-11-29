import React, { useState, useEffect, useMemo } from 'react';
import { View, StyleSheet, ScrollView, Pressable, Text } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useInstantTranslation } from '../../hooks/useInstantTranslation';
import { userFacingError, withTimeout } from '../../utils/userFacingError';
import { supabase } from '../../services/supabase/supabase';
import { useLanguage } from '../../contexts/LanguageContext';
import { translationService } from '../../services/translationService';
import { useLocationStore } from '../../store/location';
import { getNearbySellerIds } from '../../services/nearbySellers';
import { calculateDistance } from '../../utils/distanceCalculation';
import { PackTile } from '../shopfront/PackTile';
import { pictogramFor } from '../shopfront/Pictogram';
import { DisplayText } from '../shopfront/DisplayText';
import { SectionHeader } from './SectionHeader';
import { useHomeCart } from './useHomeCart';
import { MIN_TOUCH, RADIUS, SF, SPACE } from '../../constants/shopfront';

const TEXTS = {
  seeAll: 'See all',
  retry: 'Retry',
  noNearby: 'No products from shops near you yet. Try a bigger distance below.',
  km: 'km',
};

const TILE_WIDTH = 300;
const PRODUCT_COLUMNS =
  'id, name, price, mrp, image_url, category, subcategory, brand, unit, min_quantity, stock_available, stock_quantity, seller_id, created_at';

interface Product {
  id: string;
  name: string;
  price: number;
  mrp?: number | null;
  image_url?: string;
  category: string;
  subcategory?: string | null;
  brand?: string;
  unit?: string | null;
  min_quantity?: number | null;
  stock_available?: number | null;
  stock_quantity?: number | null;
  seller_id?: string;
  seller_name?: string;
}

// Set to false for the session once the server says get_trending_products is
// missing, so Home stops asking for it until the app restarts.
let trendingSupported: boolean | null = null;

interface SellerInfo {
  name: string;
  distanceKm: number | null;
}

interface ProductCarouselProps {
  title?: string;
  filter?: 'trending' | 'new' | 'personalized' | 'category' | 'all';
  categoryId?: string;
  limit?: number;
  userId?: string;
}

/** Seller names and distances for a product row. Optional: the row works without them. */
async function fetchSellerInfo(
  sellerIds: string[],
  userLat?: number,
  userLng?: number
): Promise<Record<string, SellerInfo>> {
  if (sellerIds.length === 0) return {};
  try {
    const { data, error } = await withTimeout(
      supabase.from('seller_details').select('user_id, business_name, latitude, longitude').in('user_id', sellerIds),
      10000
    );
    if (error || !data) return {};
    const map: Record<string, SellerInfo> = {};
    for (const row of data as any[]) {
      const lat = Number(row.latitude);
      const lng = Number(row.longitude);
      const known = typeof userLat === 'number' && typeof userLng === 'number' && isFinite(lat) && isFinite(lng) && (lat !== 0 || lng !== 0);
      map[row.user_id] = {
        name: row.business_name || '',
        distanceKm: known ? calculateDistance(userLat as number, userLng as number, lat, lng) : null,
      };
    }
    return map;
  } catch (error) {
    console.warn('[ProductCarousel] seller info lookup failed (non-critical):', error);
    return {};
  }
}

export function ProductCarousel({
  title = 'Featured Products',
  filter = 'all',
  categoryId,
  limit = 10,
  userId,
}: ProductCarouselProps) {
  const router = useRouter();
  const { currentLanguage } = useLanguage();
  const [products, setProducts] = useState<Product[]>([]);
  const [sellers, setSellers] = useState<Record<string, SellerInfo>>({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [translatedTitle, setTranslatedTitle] = useState(title);
  const { t } = useInstantTranslation(TEXTS);
  const cart = useHomeCart();

  // Translate title (non-blocking, cache-first)
  useEffect(() => {
    if (currentLanguage === 'en') {
      setTranslatedTitle(title);
      return;
    }
    // Check cache first for instant display
    const cached = translationService.getCachedTranslationSync(title, currentLanguage);
    if (cached) {
      setTranslatedTitle(cached);
    }
    // Translate in background if not cached
    translationService.translateText(title, currentLanguage)
      .then(result => setTranslatedTitle(result.translatedText))
      .catch(() => { }); // Keep original on error
  }, [title, currentLanguage]);

  // Store original (English) products for re-translation when language changes
  const [originalProducts, setOriginalProducts] = React.useState<Product[]>([]);

  // Only show products from sellers within the buyer's distance setting, so
  // everything on Home can actually be ordered (the server rejects far sellers).
  const userLat = useLocationStore((s) => s.userLocation?.latitude);
  const userLng = useLocationStore((s) => s.userLocation?.longitude);
  const distanceKm = useLocationStore((s) => s.distanceFilter);
  const [noNearby, setNoNearby] = useState(false);
  // Fetch products ONCE per filter/location - do NOT depend on currentLanguage
  useEffect(() => {
    fetchProducts();
  }, [filter, categoryId, userId, userLat, userLng, distanceKm]);

  const fetchProducts = async () => {
    try {
      setLoading(true);
      setLoadError(null);
      setNoNearby(false);
      let productsData: Product[] = [];
      // Seller scope: null = location unknown (no filter possible); [] = nobody nearby.
      let sellerIds: string[] | null = null;
      if (typeof userLat === 'number' && typeof userLng === 'number') {
        const nearby = await getNearbySellerIds(userLat, userLng, distanceKm);
        if (!nearby.ok) throw new Error('Nearby seller lookup failed');
        sellerIds = nearby.ids;
        if (sellerIds.length === 0) {
          setOriginalProducts([]);
          setProducts([]);
          setNoNearby(true);
          setLoading(false);
          return;
        }
      }

      if (filter === 'personalized' && userId) {
        // Get personalized recommendations
        productsData = await getPersonalizedProducts(userId, sellerIds);
        if (productsData.length === 0) {
          // Fallback to trending if no recommendations
          let fallback = supabase
            .from('products')
            .select(PRODUCT_COLUMNS)
            .eq('status', 'available');
          if (sellerIds) fallback = fallback.in('seller_id', sellerIds);
          const { data, error } = await withTimeout(
            fallback.order('created_at', { ascending: false }).limit(limit),
            15000
          );
          if (error) throw error;
          productsData = (data || []) as any[];
        }
      } else if (filter === 'trending' && (trendingSupported ?? true)) {
        // Ranked by what retailers near this shop have ordered recently
        // (get_trending_products). An empty result hides the row, so it never
        // repeats New Arrivals.
        productsData = await getTrendingProducts(sellerIds);
      } else {
        let query = supabase
          .from('products')
          .select(PRODUCT_COLUMNS)
          .eq('status', 'available');
        if (sellerIds) query = query.in('seller_id', sellerIds);
        // Apply filters
        if (filter === 'trending' || filter === 'new') {
          query = query.order('created_at', { ascending: false });
        } else if (filter === 'category' && categoryId) {
          query = query.eq('category_id', categoryId);
        }

        query = query.limit(limit);
        const { data, error } = await withTimeout(query, 15000);

        if (error) throw error;
        productsData = (data || []) as any[];
      }

      // Store original products for re-translation
      setOriginalProducts(productsData);

      // Show products immediately (in English)
      setProducts(productsData);
      setLoading(false);

      // Seller names and distances fill in when they arrive.
      const ids = [...new Set(productsData.map((p) => p.seller_id).filter((id): id is string => !!id))];
      fetchSellerInfo(ids, userLat, userLng).then(setSellers);
    } catch (error) {
      console.error('Error in fetchProducts:', error);
      setProducts([]);
      setOriginalProducts([]);
      setLoadError(userFacingError(error, 'Could not load products. Please try again.'));
      setLoading(false);
    }
  };

  // Translate products when language changes (uses already-fetched data)
  useEffect(() => {
    if (originalProducts.length === 0) return;

    if (currentLanguage === 'en') {
      // Reset to English
      setProducts(originalProducts);
      return;
    }

    let isMounted = true;

    const translateProductNames = async () => {
      try {
        const translatedProducts = await translateProducts(originalProducts);
        if (isMounted) {
          setProducts(translatedProducts);
        }
      } catch (error) {
        console.error('Error translating products:', error);
      }
    };

    translateProductNames();

    return () => {
      isMounted = false;
    };
  }, [currentLanguage, originalProducts]);

  const getTrendingProducts = async (sellerIds: string[] | null): Promise<Product[]> => {
    const { data: ranked, error } = await withTimeout(
      supabase.rpc('get_trending_products', {
        p_lat: typeof userLat === 'number' ? userLat : null,
        p_lng: typeof userLng === 'number' ? userLng : null,
        p_radius_km: distanceKm,
        p_limit: limit,
      }),
      15000
    );
    if (error) {
      // Function not installed yet (PGRST202 / 42883): use the old newest-first list.
      if (error.code === 'PGRST202' || error.code === '42883') {
        trendingSupported = false;
        let fallback = supabase.from('products').select(PRODUCT_COLUMNS).eq('status', 'available');
        if (sellerIds) fallback = fallback.in('seller_id', sellerIds);
        const { data, error: fallbackError } = await withTimeout(
          fallback.order('created_at', { ascending: false }).limit(limit),
          15000
        );
        if (fallbackError) throw fallbackError;
        return (data || []) as any[];
      }
      throw error;
    }
    const ids = ((ranked || []) as { product_id: string }[]).map((r) => r.product_id).filter(Boolean);
    if (ids.length === 0) return [];
    let query = supabase.from('products').select(PRODUCT_COLUMNS).eq('status', 'available').in('id', ids);
    if (sellerIds) query = query.in('seller_id', sellerIds);
    const { data, error: productError } = await withTimeout(query, 15000);
    if (productError) throw productError;
    const rank = new Map(ids.map((id, i) => [id, i]));
    return ((data || []) as any[])
      .sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0))
      .slice(0, limit);
  };

  const getPersonalizedProducts = async (userId: string, sellerIds: string[] | null): Promise<Product[]> => {
    try {
      // Get user's purchase history
      const { data: purchases, error: purchaseError } = await withTimeout(
        supabase
          .from('purchase_history')
          .select('product_id, count')
          .eq('retailer_id', userId)
          .order('count', { ascending: false })
          .limit(limit),
        15000
      );

      if (purchaseError || !purchases || purchases.length === 0) {
        return [];
      }

      // Get product details for purchased items
      const productIds = purchases.map((p: any) => p.product_id);
      let productQuery = supabase
        .from('products')
        .select('*')
        .in('id', productIds)
        .eq('status', 'available');
      if (sellerIds) productQuery = productQuery.in('seller_id', sellerIds);
      const { data: products, error: productsError } = await withTimeout(productQuery, 15000);

      if (productsError || !products) {
        return [];
      }

      return products;
    } catch (error) {
      console.error('Error getting personalized products:', error);
      return [];
    }
  };

  // OPTIMIZATION: Use batch translation (single API call for all products)
  const translateProducts = async (products: any[]): Promise<Product[]> => {
    if (currentLanguage === 'en' || products.length === 0) {
      return products;
    }

    // Product names are proper nouns (brand + pack): shown as the seller typed them.
    return products;
  };

  const handleProductPress = (productId: string) => {
    router.push(`/(main)/screens/product/${productId}`);
  };

  // Pictograms come from the English category/name (translated names don't match).
  const englishById = useMemo(() => {
    const map: Record<string, Product> = {};
    for (const p of originalProducts) map[p.id] = p;
    return map;
  }, [originalProducts]);
  const pictograms = useMemo(
    () => products.map((p) => {
      const en = englishById[p.id] ?? p;
      return pictogramFor(`${en.category || ''} ${en.subcategory || ''} ${en.name || ''}`);
    }),
    [products, englishById]
  );
  // DESIGN.md: drop the pictogram when every tile in the row would show the same one.
  const showPictogram = pictograms.length < 2 || new Set(pictograms).size > 1;

  const sellerLine = (product: Product): string | null => {
    const info = product.seller_id ? sellers[product.seller_id] : undefined;
    if (!info?.name) return null;
    if (info.distanceKm === null) return info.name;
    return `${info.name}, ${info.distanceKm < 10 ? info.distanceKm.toFixed(1) : Math.round(info.distanceKm)} ${t.km}`;
  };

  const header = (
    <SectionHeader
      title={translatedTitle}
      actionLabel={t.seeAll}
      onAction={() => router.push('/(main)/screens/categories')}
    />
  );

  if (products.length === 0) {
    if (loading) {
      // Quiet placeholder in the tiles' shape: no spinner, nothing moves.
      return (
        <View style={styles.container}>
          <View style={styles.titleOnly}>
            <DisplayText style={styles.title}>{translatedTitle}</DisplayText>
          </View>
          <View style={styles.placeholderRow} accessible={false} importantForAccessibility="no-hide-descendants">
            {[0, 1, 2].map((i) => (
              <View key={i} style={styles.placeholderTile}>
                <View style={styles.placeholderPanel} />
                <View style={styles.placeholderLine} />
                <View style={[styles.placeholderLine, styles.placeholderLineShort]} />
              </View>
            ))}
          </View>
        </View>
      );
    }
    if (loadError) {
      // Network failure is not "no products": say so and offer Retry.
      return (
        <View style={styles.container}>
          {header}
          <View style={styles.messageBox}>
            <MaterialCommunityIcons name="wifi-off" size={28} color={SF.ink2} />
            <Text style={styles.messageText}>{loadError}</Text>
            <Pressable
              onPress={fetchProducts}
              android_ripple={{ color: SF.cream2 }}
              style={styles.retryButton}
              accessibilityRole="button"
            >
              <DisplayText style={styles.retryText}>{t.retry}</DisplayText>
            </Pressable>
          </View>
        </View>
      );
    }
    if (noNearby && filter !== 'personalized') {
      // Say why the row is empty instead of silently hiding it.
      return (
        <View style={styles.container}>
          {header}
          <View style={styles.messageBox}>
            <MaterialCommunityIcons name="map-marker-distance" size={28} color={SF.ink2} />
            <Text style={styles.messageText}>{t.noNearby}</Text>
          </View>
        </View>
      );
    }
    return null; // Loaded fine but nothing to show - hide the row
  }

  return (
    <View style={styles.container}>
      {header}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.scrollContent}
      >
        {products.map((product, index) => {
          const en = englishById[product.id] ?? product;
          const rawStock = product.stock_available ?? product.stock_quantity;
          const stock = rawStock === null || rawStock === undefined ? null : Number(rawStock);
          const min = Math.max(1, Number(product.min_quantity) || 1);
          const unavailable = stock !== null && !isNaN(stock) && stock < min;
          const price = Number(product.price || 0);
          const mrp = product.mrp === null || product.mrp === undefined ? null : Number(product.mrp);
          return (
            <PackTile
              key={product.id}
              width={TILE_WIDTH}
              style={index > 0 ? styles.tileGap : undefined}
              name={product.name}
              packSizeFrom={en.name}
              price={price}
              mrp={mrp}
              unit={en.unit}
              sellerLine={sellerLine(product)}
              minQuantity={min}
              imageUrl={product.image_url}
              pictogram={pictograms[index]}
              showPictogram={showPictogram}
              quantity={cart.quantityOf(product.id)}
              unavailable={unavailable}
              onPress={() => handleProductPress(product.id)}
              onAdd={() =>
                cart.add({
                  id: product.id,
                  name: product.name,
                  price,
                  image_url: product.image_url,
                  unit: product.unit,
                  seller_id: product.seller_id,
                  category: en.category,
                  subcategory: en.subcategory,
                  min_quantity: min,
                })
              }
              onIncrement={() => cart.step(product.id, 1)}
              onDecrement={() => cart.step(product.id, -1)}
            />
          );
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  // Section heads are 48dp tall (touch target for "See all"), so the visible
  // gap between sections is this margin plus about 11dp: ~24dp.
  container: {
    marginTop: 14,
  },
  titleOnly: {
    paddingHorizontal: SPACE.lg,
    minHeight: MIN_TOUCH,
    justifyContent: 'center',
    marginBottom: 2,
  },
  title: {
    fontSize: 21,
    lineHeight: 26,
    color: SF.cocoa,
  },
  scrollContent: {
    paddingHorizontal: SPACE.lg,
    paddingTop: 6,
  },
  tileGap: {
    marginLeft: 12,
  },
  messageBox: {
    marginHorizontal: SPACE.lg,
    paddingVertical: SPACE.lg,
    paddingHorizontal: SPACE.lg,
    borderRadius: RADIUS.lg,
    backgroundColor: SF.wash,
    alignItems: 'center',
  },
  messageText: {
    fontSize: 15,
    lineHeight: 21,
    color: SF.ink,
    textAlign: 'center',
    marginVertical: SPACE.sm,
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
    fontSize: 17,
    lineHeight: 22,
    color: SF.paper,
  },
  placeholderRow: {
    flexDirection: 'row',
    paddingHorizontal: SPACE.lg,
    paddingTop: 6,
    gap: 12,
    overflow: 'hidden',
  },
  placeholderTile: {
    width: TILE_WIDTH,
  },
  placeholderPanel: {
    height: 108,
    borderRadius: RADIUS.lg,
    backgroundColor: SF.wash,
  },
  placeholderLine: {
    height: 14,
    borderRadius: 7,
    backgroundColor: SF.wash,
    marginTop: 24,
    width: '80%',
  },
  placeholderLineShort: {
    marginTop: 8,
    width: '50%',
  },
});
