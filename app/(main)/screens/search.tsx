import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { View, StyleSheet, FlatList, Image, Pressable, Text, useWindowDimensions, ScrollView, ViewToken } from 'react-native';
import { ActivityIndicator, Snackbar } from 'react-native-paper';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { supabase } from '../../../services/supabase/supabase';
import { PRODUCT_CATEGORIES } from '../../../constants/categories';
import { useCartStore } from '../../../store/cart';
import { useLocationStore } from '../../../store/location';
import { expandSearchQuery } from '../../../services/productSearchService';
import { productTermsFromQuery, splitSearchItems } from '../../../utils/searchQuery';
import { useInstantTranslation } from '../../../hooks/useInstantTranslation';
import { userFacingError, withTimeout } from '../../../utils/userFacingError';
import { warningHaptic } from '../../../utils/haptics';
import { MAX_DISTANCE_KM } from '../../../store/location';
import { useAuthStore } from '../../../store/auth';
import { useTranslateDynamic } from '../../../utils/translationUtils';
import CartDistanceManager from '../../../components/CartDistanceManager';
import { translationService, SupportedLanguage } from '../../../services/translationService';
import { useLanguageStore } from '../../../store/language';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SystemStatusBar } from '../../../components/SystemStatusBar';
import EnhancedVoiceSearch from '../../../components/common/EnhancedVoiceSearch';
import OCRScanner from '../../../components/common/OCRScanner';
import { PackTile } from '../../../components/shopfront/PackTile';
import { pictogramFor } from '../../../components/shopfront/Pictogram';
import { DisplayText } from '../../../components/shopfront/DisplayText';
import { Awning } from '../../../components/shopfront/Awning';
import { FilterChip } from '../../../components/products/FilterChip';
import { useHomeCart } from '../../../components/home/useHomeCart';
import { categoryImageSource } from '../../../utils/categoryImage';
import { MIN_TOUCH, RADIUS, SF, SHADOW, SPACE } from '../../../constants/shopfront';
import { ScaledTextInput } from '../../../components/common/ScaledTextInput';

// Gap between the two product cards in a row.
const PAIR_GAP = 10;

// Safe router hook with validation
const useSafeRouter = () => {
  let router;

  try {
    router = useRouter();
  } catch (error) {
    console.error('[Search] Error initializing router:', error);
    router = null;
  }

  const safeRouter = {
    push: (path: string) => {
      if (router && typeof router.push === 'function') {
        router.push(path);
      } else {
        console.warn('[Search] router.push not available for path:', path);
      }
    },
    replace: (path: string) => {
      if (router && typeof router.replace === 'function') {
        router.replace(path);
      } else {
        console.warn('[Search] router.replace not available for path:', path);
      }
    },
    back: () => {
      if (router && typeof router.back === 'function') {
        router.back();
      } else {
        console.warn('[Search] router.back not available');
      }
    },
    canGoBack: () => {
      if (router && typeof router.canGoBack === 'function') {
        return router.canGoBack();
      }
      return false;
    }
  };

  return safeRouter;
};


interface SearchResult {
  type: 'product' | 'seller' | 'manufacturer' | 'category';
  id: string;
  name: string;
  image?: string;
  description?: string;
  path?: string;
  price?: string;
  unit?: string;
  seller_id?: string;
  min_quantity?: number;
  seller_name?: string;
  stock_available?: number;
  mrp?: number | null;
  /** Several-item search: the item this product was found for, and its position. */
  group?: string;
  groupIndex?: number;
}

/**
 * Row model for the virtualized results list.
 *
 * The results screen shows four heterogeneous sections (products in a
 * two-column grid, then wholesalers, manufacturers and categories as full-width
 * rows). Flattening them into a single tagged-union array lets one FlatList
 * virtualize the entire screen, which a ScrollView full of `.map()` calls
 * cannot do.
 */
type SectionHeaderMeta = {
  title: string;
  count: number;
};

type ListRow =
  | { kind: 'header'; key: string; isFirst: boolean; meta: SectionHeaderMeta }
  // Two product cards per row; `items` has one or two products.
  | { kind: 'product'; key: string; items: SearchResult[] }
  | { kind: 'seller'; key: string; item: SearchResult }
  | { kind: 'manufacturer'; key: string; item: SearchResult }
  | { kind: 'category'; key: string; item: SearchResult }
  // Several-item search: an item with nothing found nearby, and the
  // "See all" button under an item's first products.
  | { kind: 'empty'; key: string }
  | { kind: 'more'; key: string; item: string; count: number };

// English source strings for the UI. Hoisted to module scope: this is a static
// literal, and rebuilding it on every render made it an unstable dependency for
// the translation function and every memo that depends on it.
const originalTexts = {
  searchResults: 'Search Results',
  results: 'results',
  searchPlaceholder: 'Search wholesalers, products...',
  sortBy: 'Sort by',
  relevance: 'Relevance',
  name: 'Name',
  noResultsFor: 'No results found for',
  products: 'Products',
  wholesalers: 'Wholesalers',
  manufacturers: 'Manufacturers',
  categories: 'Categories',
  productName: 'Product Name',
  noDescription: 'No description available',
  seller: 'Seller',
  minOrder: 'Min Order',
  inStock: 'In stock',
  outOfStock: 'Out of stock',
  wholesaler: 'Wholesaler',
  manufacturer: 'Manufacturer',
  addToCart: 'Add to Cart',
  added: 'Added',
  remove: 'Remove',
  lowStock: 'Low stock',
  available: 'Available',
  stock: 'Stock',
  min: 'Min',
  price: 'Price',
  ocrOrder: 'OCR Order',
  scanSearch: 'Scan Search',
  voiceSearch: 'Voice Search',
  trySearchingFor: 'Try a different word, or check the spelling',
  searching: 'Searching...',
  noResultsWithin: 'No results within {km} km',
  searchFurther: 'Search further:',
  showingWithin: 'Showing results within {km} km',
  thisSearchOnly: 'For this search only. Your distance setting is not changed.',
  km: 'km',
  productFallback: 'Product',
  viewCart: 'View Cart',
  searchFailed: 'Could not search. Please try again.',
  retry: 'Retry',
  orderHint: 'Pick the product and seller you want, then tap Add.',
  add: 'Add',
  addToCartA11y: 'Add to Cart',
  increase: 'Increase quantity',
  decrease: 'Decrease quantity',
  goBack: 'Go back',
  mrp: 'MRP',
  itemAdded: 'Item added to cart!',
  search: 'Search',
  seeAll: 'See all',
};

// Several-item search: products shown per item before "See all".
const ITEM_PREVIEW = 4;

export default function Search() {
  const insets = useSafeAreaInsets();
  const router = useSafeRouter();
  const { query, results: initialResults, language, intent, autoOrder, quantity: voiceQuantity, source } = useLocalSearchParams() as {
    query?: string;
    results?: string;
    language?: string;
    intent?: string;
    autoOrder?: string;
    quantity?: string;
    source?: string;
  };
  const { translateArrayFields } = useTranslateDynamic();

  // UI texts: bundled translations first, then online machine translation.
  const { t: translations } = useInstantTranslation(originalTexts);

  // Translation function.
  // Memoized because it is a dependency of the memoized row renderers further
  // down; recreating it on every render would invalidate them every time and
  // defeat the point of memoizing them at all.
  const t = useCallback(
    (key: keyof typeof originalTexts) => translations[key] || originalTexts[key],
    [translations]
  );

  const [searchQuery, setSearchQuery] = useState(query as string);
  // Items of a several-item search (empty for a normal one-item search).
  const [itemGroups, setItemGroups] = useState<string[]>([]);
  const [results, setResults] = useState<SearchResult[]>(() => {
    if (initialResults) {
      try {
        return JSON.parse(initialResults as string);
      } catch {
        return [];
      }
    }
    return [];
  });
  const [loading, setLoading] = useState(!initialResults);
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const { addToCart } = useCartStore();
  const { user } = useAuthStore();
  const { userLocation } = useLocationStore();
  const currentLanguage = useLanguageStore(state => state.language);
  const [snackbarVisible, setSnackbarVisible] = useState(false);
  const [snackbarMessage, setSnackbarMessage] = useState('');
  const [addedToCartIds, setAddedToCartIds] = useState<Record<string, boolean>>({});
  const [isVoiceSearch, setIsVoiceSearch] = useState(!!language || source === 'voice');
  // Spoken "order X": results are shown with the spoken quantity pre-filled; the
  // user still picks the product/seller and taps Add. Nothing is auto-added.
  const [autoOrderMode, setAutoOrderMode] = useState(autoOrder === 'true' || intent === 'order');
  const [searchError, setSearchError] = useState<string | null>(null);
  const [sortOption, setSortOption] = useState<'name' | 'relevance'>('relevance');
  const [showFilters, setShowFilters] = useState(false);
  const [showDistanceManager, setShowDistanceManager] = useState(false);
  const [distanceError, setDistanceError] = useState('');
  /**
   * Whether the user already tapped "Search further". Persists across searches
   * within this screen's lifetime so that pressing the button once expands
   * permanently and they don't have to re-expand for every new query.
   */
  const [distanceExpanded, setDistanceExpanded] = useState(false);
  /**
   * Radius chosen with "Search further". Used only by this screen's searches;
   * the app-wide distance setting (store/location.ts) is never changed here.
   * null = use the app-wide setting.
   */
  const [searchRadiusKm, setSearchRadiusKm] = useState<number | null>(null);
  const globalDistanceKm = useLocationStore(state => state.distanceFilter);
  const effectiveRadiusKm = searchRadiusKm ?? globalDistanceKm;

  // Product cards two per row (vertical layout); the stepper changes the cart line.
  const { width: windowWidth } = useWindowDimensions();
  const tileWidth = Math.floor((windowWidth - SPACE.lg * 2 - PAIR_GAP) / 2);
  const cart = useHomeCart();
  const cartCount = useCartStore(state => state.items.length);

  // The (main) layout already pads this route for the status bar. Measure that
  // once and pull the screen up under it, so the saffron header reaches the top
  // of the screen like Home's (the status bar icons stay dark on saffron).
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
  // Until measured, assume the layout has padded (no double gap).
  const headerTop = topMeasured ? insets.top : 0;


  // Filter and sort results.
  // Memoized so that unrelated state changes (quantity steppers, snackbar,
  // add-to-cart flashes) do not re-sort the whole result set on every render.
  const filteredAndSortedResults = useMemo(() => {
    const filteredResults = [...results];
    filteredResults.sort((a, b) => {
      switch (sortOption) {
        case 'name':
          return a.name.localeCompare(b.name);
        case 'relevance':
        default:
          if (a.type === 'product' && b.type !== 'product') return -1;
          if (a.type !== 'product' && b.type === 'product') return 1;
          return 0;
      }
    });
    return filteredResults;
  }, [results, sortOption]);

  useEffect(() => {
    if (searchQuery) {
      performSearch(searchQuery);
    }
  }, []);

  // (Voice and scan searches are run by the mount effect above; the extra
  // effects that re-ran the same search were removed.)

  const handleQuantityChange = useCallback((productId: string, increment: boolean, minQuantity: number = 1) => {
    setQuantities(prev => {
      const currentQty = prev[productId] || minQuantity;
      return {
        ...prev,
        [productId]: increment ? currentQty + 1 : Math.max(minQuantity, currentQty - 1)
      };
    });
  }, []);

  const handleAddToCart = useCallback(async (product: SearchResult) => {
    try {
      if (product.type !== 'product') return;

      const quantity = quantities[product.id] || product.min_quantity || 1;

      await addToCart({
        uniqueId: `${product.id}-${Date.now()}`,
        product_id: product.id,
        name: product.name,
        price: product.price || "0",
        quantity,
        image_url: product.image || '',
        unit: product.unit || 'piece',
        seller_id: product.seller_id || '',
        min_quantity: product.min_quantity,
      });

      setQuantities(prev => ({
        ...prev,
        [product.id]: product.min_quantity || 1
      }));

      setAddedToCartIds(prev => ({
        ...prev,
        [product.id]: true
      }));

      setSnackbarMessage(`${translations.itemAdded} ${product.name}`);
      setSnackbarVisible(true);

      setTimeout(() => {
        setAddedToCartIds(prev => ({
          ...prev,
          [product.id]: false
        }));
      }, 2000);
    } catch (error: any) {
      console.error('Error adding to cart:', error);

      warningHaptic();
      if (error.message && error.message.includes('Distance to')) {
        setDistanceError(error.message);
        setShowDistanceManager(true);
      } else {
        setSnackbarMessage(userFacingError(error, 'Could not add to cart. Please try again.'));
        setSnackbarVisible(true);
      }
    }
  }, [quantities, addToCart, translations]);

  const performSearch = async (query: string, radiusOverrideKm?: number) => {
    if (!query) return;
    setLoading(true);
    setSearchError(null);

    try {
      // Search-only radius ("Search further") wins over the app-wide setting.
      const distanceFilter =
        radiusOverrideKm ?? searchRadiusKm ?? useLocationStore.getState().distanceFilter;
      const isLocationFiltered = userLocation && distanceFilter;

      // A list ("Sugar 5 kg, Atta 10 kg, Salt") is searched item by item and
      // shown under one heading per item.
      const searchItems = splitSearchItems(query);
      const isMulti = searchItems.length > 1;
      setItemGroups(isMulti ? searchItems : []);

      // Step 2: Resolve the distance scope, then run one ranked full-text query.
      //
      // This replaces ProductSearchService.searchProducts, which built a 20-40
      // predicate ILIKE OR chain across name/category/subcategory/brand/
      // description. Two problems made it return empty far too often:
      //   1. `description` is unbounded TEXT and deliberately not trigram
      //      indexed, so one unindexable branch forced a sequential scan of the
      //      whole OR group - no index could help it.
      //   2. It issued two separate .or() calls, which PostgREST combines with
      //      AND, making the filter far narrower than intended.
      // With no products found, this screen rendered only its category matches,
      // which is exactly the "shows categories instead of products" symptom.
      //
      // search_products_ranked matches products.search_vector (name, brand,
      // category, subcategory AND description) in a single indexed predicate,
      // with a trigram ILIKE fallback for partial terms, ordered by relevance.
      let nearbySellerIds: string[] | null = null;
      if (isLocationFiltered && userLocation) {
        const [wholesalersResult, manufacturersResult] = await withTimeout(Promise.all([
          supabase.rpc('find_nearby_wholesalers', {
            user_lat: userLocation.latitude,
            user_lng: userLocation.longitude,
            radius_km: distanceFilter,
          }),
          supabase.rpc('find_nearby_manufacturers', {
            user_lat: userLocation.latitude,
            user_lng: userLocation.longitude,
            radius_km: distanceFilter,
          }),
        ]), 15000);

        if (!wholesalersResult.error && !manufacturersResult.error) {
          // An empty array here is a real answer ("nobody in range") and the RPC
          // will correctly return no products. Leaving it null would instead
          // mean "no distance filter", which is how products from sellers
          // 100+ km away used to leak through.
          nearbySellerIds = [
            ...(wholesalersResult.data || []).map((s: any) => s.user_id),
            ...(manufacturersResult.data || []).map((s: any) => s.user_id),
          ];
        } else {
          console.warn(
            '[Search] Nearby seller lookup failed; searching without a distance filter.',
            wholesalersResult.error || manufacturersResult.error
          );
        }
      }

      // One product search (translation, synonyms, ranked RPC). Several items
      // ("Sugar 5 kg, Atta 10 kg" from a photo of a list) run one each.
      const rankedFor = async (q: string, limit: number): Promise<any[]> => {
        // Step 1: Translate query to English if user is searching in another language
        let searchQueryInEnglish = q;
        if (currentLanguage !== 'en') {
          try {
            console.log(`[Search] Translating query from ${currentLanguage} to English:`, q);
            const translationResult = await translationService.translateText(q, 'en' as SupportedLanguage);
            searchQueryInEnglish = translationResult.translatedText || q;
            console.log('[Search] Translated query:', searchQueryInEnglish);
          } catch (error) {
            console.error('[Search] Error translating query:', error);
            // Continue with original query if translation fails
          }
        }

        // Synonym / local-name / spelling expansion (client side): run the RPC for
        // the query plus its top two alternatives ("chawal" -> "rice"), in
        // parallel, and merge with the original query's results first.
        const queryVariants: string[] = [];
        const pushVariant = (q: string) => {
          const v = q.trim();
          if (v && !queryVariants.some(x => x.toLowerCase() === v.toLowerCase())) queryVariants.push(v);
        };
        // Search matches every word, so "Sugar 5 kg" found nothing: search the
        // product words only ("Sugar"); the full text is still tried after them.
        const productTerms = productTermsFromQuery(searchQueryInEnglish);
        pushVariant(productTerms);
        expandSearchQuery(productTerms).slice(1).forEach(pushVariant);
        pushVariant(searchQueryInEnglish);
        if (searchQueryInEnglish.trim().toLowerCase() !== q.trim().toLowerCase()) {
          expandSearchQuery(productTermsFromQuery(q)).forEach(pushVariant);
        }
        const variantsToRun = queryVariants.slice(0, 3);

        const rpcResponses = await withTimeout(
          Promise.all(
            variantsToRun.map(q =>
              supabase.rpc('search_products_ranked', {
                p_query: q,
                p_seller_ids: nearbySellerIds,
                p_limit: limit,
              })
            )
          ),
          20000
        );

        const failed = rpcResponses.filter(r => r.error);
        if (failed.length === rpcResponses.length) {
          // Every query failed: this is a network/server problem, not "no results".
          console.error('[Search] search_products_ranked failed:', failed[0].error);
          throw failed[0].error;
        }

        const seenProductIds = new Set<string>();
        const ranked: any[] = [];
        rpcResponses.forEach(r => {
          ((r.data || []) as any[]).forEach(p => {
            if (p?.id && !seenProductIds.has(p.id)) {
              seenProductIds.add(p.id);
              ranked.push(p);
            }
          });
        });
        return ranked;
      };

      let rankedProducts: any[];
      if (isMulti) {
        // Hermes has no Promise.allSettled: one failed item must not hide the others.
        const settled = await Promise.all(
          searchItems.map(item =>
            rankedFor(item, 20).then(
              list => ({ ok: true as const, list }),
              error => ({ ok: false as const, error })
            )
          )
        );
        if (settled.every(r => !r.ok)) {
          throw (settled[0] as { ok: false; error: unknown }).error;
        }
        rankedProducts = settled.flatMap((r, i) =>
          r.ok ? r.list.map(p => ({ ...p, __group: searchItems[i], __groupIndex: i })) : []
        );
      } else {
        rankedProducts = await rankedFor(query, 50);
      }

      // Preserves the old includeOutOfStock behaviour: auto-order mode must not
      // pick a product it cannot actually fulfil.
      const foundProducts = ((rankedProducts || []) as any[]).filter(p =>
        autoOrderMode ? (p.stock_available ?? 0) > 0 : true
      );

      const results: SearchResult[] = [];

      const productIds = foundProducts.map(p => p.id);
      let sellerDetails: Record<string, any> = {};

      if (productIds.length > 0) {
        try {
          const sellerIds = foundProducts.map(p => p.seller_id).filter(Boolean);
          const { data: sellers, error: sellerError } = await supabase
            .from('seller_details')
            .select('user_id, business_name, latitude, longitude')
            .in('user_id', sellerIds);

          if (!sellerError && sellers) {
            sellers.forEach(seller => {
              sellerDetails[seller.user_id] = seller;
            });
          }
        } catch (error) {
          console.error('Error fetching seller details:', error);
        }
      }

      foundProducts.forEach(product => {
        const seller = sellerDetails[product.seller_id || ''];
        results.push({
          type: 'product',
          id: product.id,
          name: product.name,
          description: product.description || `${product.category} - ${product.subcategory}`,
          image: product.image_url,
          price: product.price?.toString() || '0',
          // The RPC returns the real unit; this was previously hardcoded to
          // 'piece' regardless of what the seller had recorded.
          unit: product.unit || 'piece',
          seller_id: product.seller_id,
          min_quantity: product.min_quantity || 1,
          seller_name: seller?.business_name || '',
          stock_available: product.stock_available,
          mrp: typeof product.mrp === 'number' ? product.mrp : null,
          group: product.__group,
          groupIndex: product.__groupIndex,
        });
      });

      if (!isMulti && (results.length < 5 || intent !== 'order')) {
        for (const category of PRODUCT_CATEGORIES) {
          if (category.name.toLowerCase().includes(query.toLowerCase())) {
            results.push({
              type: 'category',
              id: category.id,
              name: category.name,
              description: '',
              path: `/(main)/screens/category/${category.id}`
            });
          }

          if (category.subcategories) {
            for (const subcategory of category.subcategories) {
              if (subcategory.name.toLowerCase().includes(query.toLowerCase())) {
                results.push({
                  type: 'category',
                  id: subcategory.id,
                  name: subcategory.name,
                  description: `${category.name} > ${subcategory.name}`,
                  path: `/(main)/screens/category/${category.id}?subcategory=${subcategory.id}`
                });
              }
            }
          }
        }
      }

      if (intent !== 'order' && !isMulti) {
        try {
          const sanitizedQuery = query
            .replace(/[\n\r\t]/g, ' ')
            .replace(/[^\w\s]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim()
            .split(' ')
            .filter(word => word.length > 0)
            .join(' & ');

          let sellerQuery = supabase
            .from('seller_details')
            .select(`user_id, business_name, address, image_url, profiles(id, role)`)
            .textSearch('business_name', sanitizedQuery);

          // Scope to nearby sellers so the retailer only sees wholesalers/
          // manufacturers within their delivery radius. Without this, searching
          // a seller name returned businesses 100+ km away that the retailer
          // could never actually order from.
          if (nearbySellerIds !== null) {
            if (nearbySellerIds.length === 0) {
              // Location is known and nobody is in range, so there are no
              // sellers to show. Skip the query entirely rather than issuing one
              // that will return nothing.
              sellerQuery = null as any;
            } else {
              sellerQuery = sellerQuery.in('user_id', nearbySellerIds);
            }
          }

          if (sellerQuery) {
            const { data, error } = await sellerQuery;

            if (!error && data && data.length > 0) {
              data.forEach(seller => {
                // @ts-ignore
                const role = seller.profiles?.role || 'seller';
                results.push({
                  type: role as 'seller' | 'manufacturer',
                  id: seller.user_id,
                  name: seller.business_name,
                  image: seller.image_url,
                  description: seller.address?.street || ''
                });
              });
            }
          }
        } catch (err) {
          console.error('Exception in seller_details search:', err);
        }
      }

      // No auto-add: a spoken order only pre-fills the quantity below.

      if (voiceQuantity) {
        const initialQuantities: Record<string, number> = {};
        results.forEach(result => {
          if (result.type === 'product') {
            initialQuantities[result.id] = parseInt(voiceQuantity as string) || 1;
          }
        });
        setQuantities(initialQuantities);
      }

      // Note: Product names should NOT be translated - they are brand names/proper nouns
      // Only the description is translated; product and seller names are proper nouns.
      const translatedResults = await translateArrayFields(results, ['description']);
      setResults(translatedResults);
    } catch (error) {
      console.error('Search error:', error);
      setResults([]);
      setItemGroups([]);
      setSearchError(userFacingError(error, 'Could not search. Please try again.'));
    } finally {
      setLoading(false);
    }
  };

  const handleResultPress = useCallback((result: SearchResult) => {
    switch (result.type) {
      case 'category':
        router.push(result.path || `/(main)/screens/category/${result.id}`);
        break;
      case 'seller':
      case 'manufacturer':
        router.push(`/(main)/screens/category/${result.id}`);
        break;
      case 'product':
        router.push(`/(main)/screens/product/${result.id}`);
        break;
    }
  }, [router]);

  // Voice and scan from the search field start a fresh search screen with the
  // same parameters Home uses, so the spoken/scanned query, language and
  // "order" intent are handled exactly as when they come from Home.
  const handleVoiceSearchResult = useCallback((spoken: string, detectedLanguage: string, voiceIntent?: string, entities?: any) => {
    if (voiceIntent === 'navigate' && entities?.target) {
      const target = String(entities.target).toLowerCase();
      if (target.includes('cart')) return router.push('/(main)/cart');
      if (target.includes('profile')) return router.push('/(main)/profile');
      if (target.includes('orders')) return router.push('/(main)/orders');
      if (target.includes('categor')) return router.push('/(main)/screens/categories');
    }
    if (!spoken?.trim()) return;
    const next = new URLSearchParams({
      query: spoken.trim(),
      language: detectedLanguage || 'en',
      intent: voiceIntent || 'search',
      source: 'voice',
    });
    router.replace(`/(main)/screens/search?${next.toString()}`);
  }, [router]);

  const handleVoiceOrderResult = useCallback((productName: string, spokenQuantity?: number, detectedLanguage?: string) => {
    if (!productName?.trim()) return;
    const next = new URLSearchParams({
      query: productName.trim(),
      intent: 'order',
      quantity: String(spokenQuantity && spokenQuantity > 0 ? spokenQuantity : 1),
      language: detectedLanguage || 'en',
      source: 'voice',
    });
    router.replace(`/(main)/screens/search?${next.toString()}`);
  }, [router]);

  const handleOCRSearchResult = useCallback((scanned: string, scanLanguage: string, translatedQuery?: string, originalText?: string) => {
    const q = translatedQuery && scanLanguage !== 'en' ? translatedQuery : scanned;
    if (!q?.trim()) return;
    const next = new URLSearchParams({
      query: q.trim(),
      originalQuery: originalText || scanned,
      translatedQuery: translatedQuery || '',
      language: scanLanguage,
      source: 'ocr',
    });
    router.replace(`/(main)/screens/search?${next.toString()}`);
  }, [router]);

  const renderProductItem = useCallback(({ item }: { item: SearchResult }) => {
    if (item.type !== 'product') return null;

    const min = Math.max(1, Number(item.min_quantity) || 1);
    // Out of stock when the known stock is below the minimum order quantity.
    const stock = item.stock_available;
    const unavailable = typeof stock === 'number' && stock < min;
    const price = Number(item.price || 0);

    return (
      <PackTile
        layout="vertical"
        style={{ flex: 1 }}
        width={tileWidth}
        name={item.name || t('productName')}
        price={price}
        mrp={typeof item.mrp === 'number' ? item.mrp : null}
        unit={item.unit}
        sellerLine={item.seller_name || null}
        minQuantity={min}
        imageUrl={item.image}
        pictogram={pictogramFor(`${item.description || ''} ${item.name || ''}`)}
        quantity={cart.quantityOf(item.id)}
        unavailable={unavailable}
        onPress={() => handleResultPress(item)}
        // Add uses the spoken quantity when there is one (voice "order").
        onAdd={() => handleAddToCart(item)}
        onIncrement={() => cart.step(item.id, 1)}
        onDecrement={() => cart.step(item.id, -1)}
      />
    );
  }, [tileWidth, t, cart, handleResultPress, handleAddToCart]);

  const renderSellerItem = useCallback(({ item }: { item: SearchResult }) => {
    if (item.type !== 'seller' && item.type !== 'manufacturer') return null;

    return (
      <ShopRow
        name={item.name}
        meta={[item.type === 'seller' ? t('wholesaler') : t('manufacturer'), item.description].filter(Boolean).join(' · ')}
        imageUrl={item.image}
        onPress={() => handleResultPress(item)}
      />
    );
  }, [t, handleResultPress]);

  const renderCategoryItem = useCallback(({ item }: { item: SearchResult }) => {
    if (item.type !== 'category') return null;

    return (
      <Pressable
        style={styles.row}
        android_ripple={{ color: SF.cream2 }}
        onPress={() => handleResultPress(item)}
        accessibilityRole="button"
        accessibilityLabel={item.name}
      >
        <View style={styles.rowWell}>
          <Image
            source={categoryImageSource({ name: item.name, slug: item.id }, item.name)}
            style={styles.rowWellImage}
            resizeMode="contain"
            accessible={false}
          />
        </View>
        <View style={styles.rowText}>
          <Text style={styles.rowTitle} numberOfLines={2}>{item.name || t('productFallback')}</Text>
          {!!item.description && <Text style={styles.rowMeta} numberOfLines={2}>{item.description}</Text>}
        </View>
        <MaterialCommunityIcons name="chevron-right" size={24} color={SF.ink2} />
      </Pressable>
    );
  }, [handleResultPress, t]);

  const groupedResults = useMemo(
    () =>
      filteredAndSortedResults.reduce((acc, item) => {
        acc[item.type] = acc[item.type] || [];
        acc[item.type].push(item);
        return acc;
      }, {} as Record<string, SearchResult[]>),
    [filteredAndSortedResults]
  );

  /**
   * Flatten the grouped results into a single row array for the FlatList, so
   * one list virtualizes the whole screen: products (two cards per row),
   * then wholesalers, manufacturers and categories.
   */
  const listRows = useMemo<ListRow[]>(() => {
    const rows: ListRow[] = [];

    // Several items: one heading per item (in list order) with its products.
    if (itemGroups.length > 1) {
      const products = groupedResults['product'] || [];
      itemGroups.forEach((item, gi) => {
        const items = products.filter(p => p.groupIndex === gi);
        rows.push({
          kind: 'header',
          key: `header-item-${gi}`,
          isFirst: gi === 0,
          meta: { title: item, count: items.length },
        });
        if (items.length === 0) {
          rows.push({ kind: 'empty', key: `empty-${gi}` });
          return;
        }
        const shown = items.slice(0, ITEM_PREVIEW);
        for (let i = 0; i < shown.length; i += 2) {
          const pair = shown.slice(i, i + 2);
          rows.push({ kind: 'product', key: `product-${gi}-${pair.map(p => p.id).join('-')}`, items: pair });
        }
        if (items.length > ITEM_PREVIEW) {
          rows.push({ kind: 'more', key: `more-${gi}`, item, count: items.length });
        }
      });
      return rows;
    }

    const pushSection = (
      type: string,
      title: string,
      emit: (items: SearchResult[]) => void
    ) => {
      const items = groupedResults[type];
      if (!items || items.length === 0) return;
      rows.push({
        kind: 'header',
        key: `header-${type}`,
        isFirst: rows.length === 0,
        meta: { title, count: items.length },
      });
      emit(items);
    };

    pushSection('product', t('products'), items => {
      for (let i = 0; i < items.length; i += 2) {
        const pair = items.slice(i, i + 2);
        rows.push({ kind: 'product', key: `product-${pair.map(p => p.id).join('-')}`, items: pair });
      }
    });
    pushSection('seller', t('wholesalers'), items => {
      items.forEach(item => rows.push({ kind: 'seller', key: `seller-${item.id}`, item }));
    });
    pushSection('manufacturer', t('manufacturers'), items => {
      items.forEach(item => rows.push({ kind: 'manufacturer', key: `manufacturer-${item.id}`, item }));
    });
    pushSection('category', t('categories'), items => {
      items.forEach(item => rows.push({ kind: 'category', key: `category-${item.id}`, item }));
    });

    return rows;
  }, [groupedResults, itemGroups, t]);

  const listKeyExtractor = useCallback((row: ListRow) => row.key, []);

  // Several-item search: one button per item at the top, so every item is
  // visible at once (only the first item's products fit on the screen).
  // Tapping jumps to that item; the item on screen is highlighted.
  const listRef = useRef<FlatList<ListRow>>(null);
  const itemBarRef = useRef<ScrollView>(null);
  const [visibleItem, setVisibleItem] = useState(0);
  const itemCounts = useMemo(() => {
    const products = groupedResults['product'] || [];
    return itemGroups.map((_, gi) => products.filter(p => p.groupIndex === gi).length);
  }, [groupedResults, itemGroups]);
  const groupOfRow = (key: string): number | null => {
    const m = key.match(/^(?:header-item|product|more|empty)-(\d+)/);
    return m ? Number(m[1]) : null;
  };
  const jumpToItem = useCallback((gi: number) => {
    const index = listRows.findIndex(r => r.key === `header-item-${gi}`);
    if (index < 0) return;
    setVisibleItem(gi);
    listRef.current?.scrollToIndex({ index, animated: true, viewPosition: 0 });
  }, [listRows]);
  const onViewableItemsChanged = useRef(({ viewableItems }: { viewableItems: ViewToken[] }) => {
    const first = viewableItems.find(v => v.isViewable && v.key);
    const gi = first?.key ? groupOfRow(String(first.key)) : null;
    if (gi !== null) setVisibleItem(gi);
  }).current;
  const viewabilityConfig = useRef({ itemVisiblePercentThreshold: 30 }).current;

  const renderListRow = useCallback(({ item: row }: { item: ListRow }) => {
    switch (row.kind) {
      case 'header':
        return (
          <View style={[styles.sectionHeader, !row.isFirst && styles.sectionHeaderSpaced]}>
            <DisplayText style={styles.sectionTitle}>{row.meta.title}</DisplayText>
            <Text style={styles.sectionCount}>{row.meta.count}</Text>
          </View>
        );
      case 'product':
        return (
          <View style={[styles.tileWrap, styles.tilePair]}>
            {row.items.map(item => (
              <View key={item.id} style={{ width: tileWidth }}>
                {renderProductItem({ item })}
              </View>
            ))}
          </View>
        );
      case 'seller':
      case 'manufacturer':
        return renderSellerItem({ item: row.item });
      case 'category':
        return renderCategoryItem({ item: row.item });
      case 'more':
        return (
          <Pressable
            style={styles.itemMore}
            android_ripple={{ color: SF.cream2 }}
            onPress={() =>
              router.push(`/(main)/screens/search?${new URLSearchParams({ query: row.item, source: source || 'search' }).toString()}`)
            }
            accessibilityRole="button"
            accessibilityLabel={`${t('seeAll')} (${row.count}): ${row.item}`}
          >
            <Text style={styles.itemMoreText}>{`${t('seeAll')} (${row.count})`}</Text>
            <MaterialCommunityIcons name="chevron-right" size={22} color={SF.awning} />
          </Pressable>
        );
      case 'empty':
        return (
          <Text style={styles.itemEmpty}>
            {t('noResultsWithin').replace('{km}', String(effectiveRadiusKm))}
          </Text>
        );
      default:
        return null;
    }
  }, [renderProductItem, renderSellerItem, renderCategoryItem, tileWidth, t, effectiveRadiusKm, router, source]);

  const distanceKm = effectiveRadiusKm;
  const hasQuery = (searchQuery || '').trim().length > 0;

  return (
    <View
      ref={rootRef}
      onLayout={measureLayoutTop}
      style={[styles.container, { marginTop: -layoutTop }]}
    >
      <SystemStatusBar style="dark" />

      {/* Saffron header ending in the awning (browsing screen). */}
      <View style={[styles.header, { paddingTop: headerTop + 4 }]}>
        <View style={styles.headerRow}>
          <Pressable
            style={styles.backButton}
            android_ripple={{ color: SF.cream2, borderless: true }}
            onPress={() => (router.canGoBack() ? router.back() : router.replace('/(main)/home'))}
            accessibilityRole="button"
            accessibilityLabel={t('goBack')}
          >
            <MaterialCommunityIcons name="arrow-left" size={26} color={SF.cocoa} />
          </Pressable>

          <View style={styles.headerTitleContainer}>
            <DisplayText style={styles.headerTitle} numberOfLines={1}>
              {source === 'ocr'
                ? t('scanSearch')
                : isVoiceSearch
                  ? t('voiceSearch')
                  : t('searchResults')}
            </DisplayText>
            {(results.length > 0 || (!!userLocation && !!distanceKm)) && (
              <Text style={styles.headerSubtitle} numberOfLines={1}>
                {[
                  results.length > 0 ? `${filteredAndSortedResults.length} ${t('results')}` : null,
                  userLocation && distanceKm ? `${distanceKm} ${t('km')}` : null,
                ].filter(Boolean).join(' · ')}
              </Text>
            )}
          </View>

          <View>
            <Pressable
              style={styles.roundButton}
              android_ripple={{ color: SF.cream2 }}
              onPress={() => router.push('/(main)/cart')}
              accessibilityRole="button"
              accessibilityLabel={`${t('viewCart')}${cartCount > 0 ? `, ${cartCount}` : ''}`}
            >
              <MaterialCommunityIcons name="cart-outline" size={26} color={SF.cocoa} />
            </Pressable>
            {cartCount > 0 && (
              <View style={styles.badge} pointerEvents="none">
                <Text style={styles.badgeText}>{cartCount > 99 ? '99+' : cartCount}</Text>
              </View>
            )}
          </View>
        </View>

        {/* Search field, as on Home: voice and scan wells until something is typed. */}
        <View style={styles.searchField}>
          <MaterialCommunityIcons name="magnify" size={24} color={SF.ink2} style={styles.searchIcon} />
          <ScaledTextInput
            placeholder={t('searchPlaceholder')}
            value={searchQuery}
            onChangeText={setSearchQuery}
            onSubmitEditing={() => performSearch(searchQuery)}
            returnKeyType="search"
            style={styles.searchInput}
            placeholderTextColor={SF.ink2}
            accessibilityLabel={t('searchPlaceholder')}
          />
          {hasQuery ? (
            <Pressable
              style={styles.submit}
              android_ripple={{ color: 'rgba(255,255,255,0.25)' }}
              onPress={() => performSearch(searchQuery)}
              accessibilityRole="button"
              accessibilityLabel={t('search')}
            >
              <DisplayText style={styles.submitText} numberOfLines={1}>{t('search')}</DisplayText>
            </Pressable>
          ) : (
            <>
              <EnhancedVoiceSearch
                onSearchResult={handleVoiceSearchResult}
                onOrderResult={handleVoiceOrderResult}
                placeholder="Voice"
                compact={true}
                iconColor={SF.awning}
                hitSlop={4}
                style={styles.well}
              />
              <OCRScanner
                onSearchResult={handleOCRSearchResult}
                buttonText="Scan"
                showModal={true}
                compact={true}
                enableTranslation={true}
                autoTranslate={true}
                iconColor={SF.awning}
                hitSlop={4}
                style={[styles.well, styles.wellGap]}
              />
            </>
          )}
        </View>

        <View style={styles.awning} pointerEvents="none">
          <Awning />
        </View>
      </View>

      {/* Several items: a button per item instead of sorting (order = the list). */}
      {itemGroups.length > 1 && !loading && (
        <ScrollView
          ref={itemBarRef}
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.itemBar}
          contentContainerStyle={styles.itemBarContent}
        >
          {itemGroups.map((item, gi) => (
            <FilterChip
              key={`item-${gi}`}
              label={`${item} (${itemCounts[gi] ?? 0})`}
              active={visibleItem === gi}
              onPress={() => jumpToItem(gi)}
              accessibilityLabel={`${item}, ${itemCounts[gi] ?? 0} ${t('results')}`}
            />
          ))}
        </ScrollView>
      )}

      {/* Sort Controls */}
      {results.length > 0 && itemGroups.length <= 1 && (
        <View style={styles.sortBar}>
          <Text style={styles.sortLabel}>{t('sortBy')}:</Text>
          <FilterChip
            label={t('relevance')}
            active={sortOption === 'relevance'}
            onPress={() => setSortOption('relevance')}
          />
          <FilterChip
            label={t('name')}
            active={sortOption === 'name'}
            onPress={() => setSortOption('name')}
          />
        </View>
      )}

      {autoOrderMode && !loading && results.length > 0 && (
        <View style={styles.orderHint}>
          <MaterialCommunityIcons name="information-outline" size={22} color={SF.awning} />
          <Text style={styles.orderHintText}>{t('orderHint')}</Text>
        </View>
      )}

      {/* Results Content */}
      {loading ? (
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={SF.awning} />
          <Text style={styles.loadingText}>{t('searching')}</Text>
        </View>
      ) : (
        <FlatList
          ref={listRef}
          onViewableItemsChanged={onViewableItemsChanged}
          viewabilityConfig={viewabilityConfig}
          // Rows are not measured ahead (no getItemLayout): jump close, then retry.
          onScrollToIndexFailed={info => {
            listRef.current?.scrollToOffset({ offset: info.averageItemLength * info.index, animated: false });
            setTimeout(() => listRef.current?.scrollToIndex({ index: info.index, animated: true, viewPosition: 0 }), 120);
          }}
          data={listRows}
          renderItem={renderListRow}
          keyExtractor={listKeyExtractor}
          style={styles.scrollView}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          // Rows are heterogeneous (tiles, seller rows, category rows) so
          // getItemLayout cannot be used; these windowing values keep the
          // mounted set small without visible blank space while scrolling.
          initialNumToRender={6}
          maxToRenderPerBatch={6}
          updateCellsBatchingPeriod={50}
          windowSize={7}
          removeClippedSubviews
          ListEmptyComponent={
            searchError ? (
              <View style={styles.noResults}>
                <MaterialCommunityIcons name="wifi-off" size={40} color={SF.ink2} />
                <Text style={styles.errorTitle}>{searchError}</Text>
                <Pressable
                  style={styles.retryButton}
                  android_ripple={{ color: 'rgba(255,255,255,0.25)' }}
                  onPress={() => performSearch(searchQuery)}
                  accessibilityRole="button"
                >
                  <DisplayText style={styles.retryButtonText}>{t('retry')}</DisplayText>
                </Pressable>
              </View>
            ) : (
            <View style={styles.noResults}>
              <View style={styles.noResultsIcon}>
                <MaterialCommunityIcons name="magnify" size={32} color={SF.awning} />
              </View>
              <Text style={styles.noResultsTitle}>{t('noResultsFor')}</Text>
              <Text style={styles.noResultsQuery}>"{searchQuery}"</Text>
              <Text style={styles.noResultsHint}>{t('trySearchingFor')}</Text>

              {/* Offer to expand the distance radius if the search was
                  distance-scoped and returned nothing. Shows preset chip
                  options so the user controls how far to extend. */}
              {userLocation && !distanceExpanded && (
                <View style={styles.expandDistanceContainer}>
                  <Text style={styles.expandDistanceLabel}>
                    {t('noResultsWithin').replace('{km}', String(effectiveRadiusKm))}
                  </Text>
                  <Text style={styles.expandDistanceHint}>{t('searchFurther')}</Text>
                  <Text style={styles.expandDistanceHint}>{t('thisSearchOnly')}</Text>
                  <View style={styles.distanceChips}>
                    {/* Search-only radius, capped at MAX_DISTANCE_KM (100). */}
                    {[10, 25, 50, MAX_DISTANCE_KM].map(km => {
                      const current = effectiveRadiusKm || 50;
                      // Only show options that are larger than the current radius.
                      if (km <= current) return null;
                      return (
                        <FilterChip
                          key={km}
                          label={`${km} ${t('km')}`}
                          onPress={() => {
                            // Only this screen's searches use the wider radius.
                            setSearchRadiusKm(km);
                            setDistanceExpanded(true);
                            performSearch(searchQuery, km);
                          }}
                        />
                      );
                    })}
                  </View>
                </View>
              )}

              {distanceExpanded && (
                <Text style={styles.expandedHint}>
                  {t('showingWithin').replace('{km}', String(effectiveRadiusKm))}
                  {'\n'}
                  {t('thisSearchOnly')}
                </Text>
              )}
            </View>
            )
          }
        />
      )}

      <Snackbar
        visible={snackbarVisible}
        onDismiss={() => setSnackbarVisible(false)}
        // Long enough for older users to read and reach the "View cart" action.
        duration={6000}
        style={styles.snackbar}
        theme={{ colors: { inverseOnSurface: SF.onCocoa } }}
        action={{
          label: t('viewCart'),
          textColor: SF.saffron,
          onPress: () => router.push('/(main)/cart'),
        }}
      >
        {snackbarMessage}
      </Snackbar>

      <CartDistanceManager
        visible={showDistanceManager}
        onDismiss={() => setShowDistanceManager(false)}
        errorMessage={distanceError}
      />
    </View>
  );
}

/** A wholesaler/manufacturer result: 56dp cream well (shop photo, else store icon), name, meta. */
function ShopRow({ name, meta, imageUrl, onPress }: { name: string; meta?: string; imageUrl?: string; onPress: () => void }) {
  const [failed, setFailed] = useState(false);
  const showPhoto = !!imageUrl && /^https?:\/\//.test(imageUrl) && !failed;
  return (
    <Pressable
      style={styles.row}
      android_ripple={{ color: SF.cream2 }}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={[name, meta].filter(Boolean).join(', ')}
    >
      <View style={styles.rowWell}>
        {showPhoto ? (
          <Image source={{ uri: imageUrl as string }} style={styles.rowPhoto} resizeMode="cover" onError={() => setFailed(true)} />
        ) : (
          <MaterialCommunityIcons name="store-outline" size={28} color={SF.awning} />
        )}
      </View>
      <View style={styles.rowText}>
        <Text style={styles.rowTitle} numberOfLines={2}>{name}</Text>
        {!!meta && <Text style={styles.rowMeta} numberOfLines={2}>{meta}</Text>}
      </View>
      <MaterialCommunityIcons name="chevron-right" size={24} color={SF.ink2} />
    </Pressable>
  );
}

const WELL = 44;

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: SF.paper,
  },
  // Header
  header: {
    backgroundColor: SF.saffron,
    paddingLeft: 4,
    paddingRight: SPACE.lg,
    paddingBottom: 14,
    zIndex: 2,
  },
  headerRow: {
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
  headerTitleContainer: {
    flex: 1,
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
  roundButton: {
    width: MIN_TOUCH,
    height: MIN_TOUCH,
    borderRadius: MIN_TOUCH / 2,
    backgroundColor: SF.paper,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  badge: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: 24,
    minHeight: 24,
    borderRadius: 12,
    paddingHorizontal: 5,
    backgroundColor: SF.cocoa,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: SF.saffron,
  },
  badgeText: {
    color: SF.onCocoa,
    fontSize: 14,
    lineHeight: 18,
    fontWeight: '700',
  },
  searchField: {
    marginTop: 10,
    marginLeft: 12,
    minHeight: 54,
    borderRadius: RADIUS.lg,
    backgroundColor: SF.paper,
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 14,
    paddingRight: 3,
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
  well: {
    width: WELL,
    height: WELL,
    borderRadius: RADIUS.md,
    backgroundColor: SF.cream,
    borderWidth: 0,
    elevation: 0,
    shadowOpacity: 0,
  },
  wellGap: {
    marginLeft: 4,
  },
  submit: {
    minHeight: WELL,
    paddingHorizontal: 16,
    borderRadius: RADIUS.md,
    backgroundColor: SF.awning,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  submitText: {
    fontSize: 16,
    lineHeight: 21,
    color: SF.paper,
  },
  awning: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: -13,
  },
  // Sort
  itemBar: {
    flexGrow: 0,
    borderBottomWidth: 1,
    borderBottomColor: SF.line,
  },
  itemBarContent: {
    gap: SPACE.sm,
    paddingHorizontal: SPACE.lg,
    paddingTop: 13 + SPACE.sm,
    paddingBottom: SPACE.sm,
  },
  sortBar: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: SPACE.sm,
    paddingHorizontal: SPACE.lg,
    paddingTop: 13 + SPACE.sm,
    paddingBottom: SPACE.sm,
    borderBottomWidth: 1,
    borderBottomColor: SF.line,
  },
  sortLabel: {
    fontSize: 14,
    lineHeight: 19,
    color: SF.ink2,
  },
  orderHint: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACE.sm,
    marginHorizontal: SPACE.lg,
    marginTop: SPACE.md,
    padding: SPACE.md,
    borderRadius: RADIUS.md,
    backgroundColor: SF.cream,
  },
  orderHintText: {
    flex: 1,
    fontSize: 15,
    lineHeight: 21,
    color: SF.ink,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingTop: 13 + SPACE.sm,
    // Clears the floating nav and the cart bar.
    paddingBottom: 190,
    flexGrow: 1,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingBottom: 190,
  },
  loadingText: {
    marginTop: SPACE.md,
    fontSize: 16,
    color: SF.ink,
  },
  // Sections
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: SPACE.sm,
    paddingHorizontal: SPACE.lg,
    paddingTop: SPACE.sm,
    paddingBottom: SPACE.sm,
  },
  sectionHeaderSpaced: {
    marginTop: SPACE.lg,
    borderTopWidth: 6,
    borderTopColor: SF.wash,
    paddingTop: SPACE.lg,
  },
  sectionTitle: {
    fontSize: 20,
    lineHeight: 26,
    color: SF.cocoa,
  },
  sectionCount: {
    fontSize: 14,
    lineHeight: 19,
    color: SF.ink2,
  },
  itemMore: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 48,
    marginHorizontal: SPACE.lg,
    marginBottom: 8,
    borderRadius: 24,
    borderWidth: 1.5,
    borderColor: SF.awning,
  },
  itemMoreText: {
    fontSize: 16,
    fontWeight: '700',
    color: SF.awning,
    marginRight: 4,
  },
  itemEmpty: {
    paddingHorizontal: SPACE.lg,
    paddingBottom: 8,
    fontSize: 15,
    lineHeight: 21,
    color: SF.ink2,
  },
  tileWrap: {
    paddingHorizontal: SPACE.lg,
    paddingBottom: SPACE.md,
  },
  // Two cards side by side; both stretch to the taller one so Add lines up.
  tilePair: {
    flexDirection: 'row',
    alignItems: 'stretch',
    columnGap: PAIR_GAP,
  },
  // Seller and category rows: white rows with hairlines.
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 72,
    paddingHorizontal: SPACE.lg,
    paddingVertical: SPACE.sm,
    borderBottomWidth: 1,
    borderBottomColor: SF.line,
    backgroundColor: SF.paper,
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
  rowWellImage: {
    width: 46,
    height: 46,
    borderRadius: 8,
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
  // Empty / error
  noResults: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACE.xl,
    paddingVertical: 40,
  },
  noResultsIcon: {
    width: 64,
    height: 64,
    borderRadius: RADIUS.xl,
    backgroundColor: SF.cream,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: SPACE.md,
  },
  noResultsTitle: {
    fontSize: 17,
    lineHeight: 23,
    fontWeight: '600',
    color: SF.cocoa,
    textAlign: 'center',
  },
  noResultsQuery: {
    fontSize: 16,
    lineHeight: 22,
    color: SF.ink,
    textAlign: 'center',
    marginTop: SPACE.xs,
  },
  noResultsHint: {
    fontSize: 14,
    lineHeight: 19,
    color: SF.ink2,
    textAlign: 'center',
    marginTop: SPACE.sm,
  },
  expandDistanceContainer: {
    marginTop: SPACE.xl,
    alignItems: 'center',
  },
  expandDistanceLabel: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '600',
    color: SF.cocoa,
    textAlign: 'center',
  },
  expandDistanceHint: {
    fontSize: 14,
    lineHeight: 19,
    color: SF.ink2,
    textAlign: 'center',
    marginTop: SPACE.xs,
    marginBottom: SPACE.md,
  },
  distanceChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: SPACE.sm,
  },
  expandedHint: {
    marginTop: SPACE.lg,
    fontSize: 14,
    lineHeight: 19,
    color: SF.ink2,
    textAlign: 'center',
  },
  errorTitle: {
    fontSize: 17,
    lineHeight: 23,
    fontWeight: '600',
    color: SF.cocoa,
    textAlign: 'center',
    marginTop: SPACE.md,
  },
  retryButton: {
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
  retryButtonText: {
    fontSize: 17,
    lineHeight: 22,
    color: SF.paper,
  },
  snackbar: {
    backgroundColor: SF.cocoa,
    borderRadius: RADIUS.md,
    marginBottom: 190,
  },
});
