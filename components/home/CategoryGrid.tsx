import React, { useState, useEffect, useCallback, useRef, forwardRef, useImperativeHandle } from 'react';
import { View, StyleSheet, Pressable, Image, ActivityIndicator, ScrollView, Text, useWindowDimensions } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { categoryImageSource, ALL_CATEGORIES_IMAGE } from '../../utils/categoryImage';
import { DisplayText } from '../shopfront/DisplayText';
import { PackTile } from '../shopfront/PackTile';
import { pictogramFor } from '../shopfront/Pictogram';
import { useFontScale } from '../../utils/fontScale';
import { useHomeCart } from './useHomeCart';
import { MIN_TOUCH, RADIUS, SF, SPACE } from '../../constants/shopfront';

// Supabase is used for location-based filtering and product queries
import { supabase } from '../../services/supabase/supabase';
// DynamicCategoryService provides access to normalized categories and subcategories tables
import { dynamicCategoryService } from '../../services/dynamic/dynamicCategoryService';
import { useLocationStore } from '../../store/location';
import { useAuthStore } from '../../store/auth';
import { useLanguage } from '../../contexts/LanguageContext';
import { useTranslateDynamic } from '../../utils/translationUtils';
import { useCategoryTranslation } from '../../hooks/useCategoryTranslation';
import { translationService } from '../../services/translationService';
import { ScaledTextInput } from '../common/ScaledTextInput';

/**
 * Category interface matching DynamicCategoryService types
 * 
 * This interface represents categories from the normalized 'categories' table.
 * Each category has a unique ID (UUID) which eliminates duplicates that occurred
 * when using string-based category names from the products table.
 */
// Used when the user's location is known but no seller falls inside the
// distance radius. Filtering seller_id on this id matches nothing, so the
// product list comes back empty instead of unfiltered.
// Matches SEARCH_DEBOUNCE_MS in hooks/useScalableProducts.ts so search feels
// consistent across the app. Long enough to collapse a burst of typing into one
// request, short enough to still feel immediate.
const SEARCH_DEBOUNCE_MS = 300;

interface Category {
  id: string;              // Unique UUID - prevents duplicates
  name: string;            // Canonical category name
  slug: string;            // URL-friendly identifier for routing
  image_url?: string;      // Remote image URL from database
  icon_url?: string;       // Optional icon
  parent_id?: string;      // For hierarchical categories
  description?: string;    // Category description
  display_order: number;   // Sort order for display
  is_active: boolean;      // Active status filter
  metadata?: any;          // Additional data
}

/**
 * Subcategory interface matching DynamicCategoryService types
 * 
 * Subcategories are linked to parent categories via category_id foreign key.
 * This relational approach replaces the old string-based subcategory field.
 */
interface SubCategory {
  id: string;              // Unique UUID
  category_id: string;     // Foreign key to parent category
  name: string;            // Subcategory name
  slug: string;            // URL-friendly identifier
  image_url?: string;      // Remote image URL
  display_order: number;   // Sort order
  is_active: boolean;      // Active status
  metadata?: any;          // Additional data
}

/**
 * Product interface with both legacy and new category fields
 * 
 * Products contain both:
 * - Legacy string-based fields (category, subcategory) - kept for backward compatibility
 * - New ID-based fields (category_id, subcategory_id) - used for proper relational queries
 * 
 * The new approach uses category_id instead of string matching to eliminate duplicates
 * and ensure consistent category relationships.
 */
interface Product {
  id: string;
  name: string;
  category: string;          // Legacy string field (kept for compatibility)
  subcategory: string;       // Legacy string field (kept for compatibility)
  category_id?: string;      // Foreign key to categories table (NEW - preferred)
  subcategory_id?: string;   // Foreign key to subcategories table (NEW - preferred)
  brand?: string;
  image_url?: string;
  // Returned by search_products_ranked; used by the pack tiles in search results.
  price?: number | string | null;
  mrp?: number | null;
  unit?: string | null;
  min_quantity?: number | null;
  seller_id?: string | null;
  stock_available?: number | null;
  stock_quantity?: number | null;
}

interface Brand {
  id: string;
  name: string;
  category?: string;
}

export interface CategoryGridHandle {
  toggleSearch: () => void;
}

export interface CategoryGridProps {
  hideHeader?: boolean;
  onScroll?: (event: any) => void;
  scrollEventThrottle?: number;
}

export const CategoryGrid = forwardRef<CategoryGridHandle, CategoryGridProps>((props, ref) => {
  const router = useRouter();
  const { distanceFilter } = useLocationStore();
  const user = useAuthStore(state => state.user);
  const [userLocation, setUserLocation] = useState<{ latitude: number; longitude: number } | null>(null);
  const { currentLanguage } = useLanguage();
  const { translateArrayFields } = useTranslateDynamic();
  const { translateCategoryOrSubcategory } = useCategoryTranslation();
  const cart = useHomeCart();
  const { width: windowWidth } = useWindowDimensions();
  const tileWidth = windowWidth - SPACE.lg * 2;
  // At Large / Extra Large text, four columns cut names like "Vegetables"
  // mid-word, so use three wider columns and allow a third line.
  const fontScale = useFontScale();
  const largeText = fontScale > 1;
  const gridTileStyle = largeText ? [styles.gridTile, styles.gridTileWide] : styles.gridTile;
  const nameLines = largeText ? 3 : 2;
  // English names by id: category images are matched on the English name, and
  // the names held in state are translated.
  const englishNamesRef = useRef<Record<string, string>>({});

  // Define original texts for translation
  const originalTexts = {
    browseAllCategories: 'Browse All Categories',
    searchPlaceholder: 'Search categories, products, brands...',
    loadingCategories: 'Loading categories...',
    categories: 'Categories',
    allCategories: 'All Categories',
    products: 'Products',
    brands: 'Brands',
    noResults: 'No results for',
    tryDifferentSearch: 'Try a different search term',
    availableItems: 'Available Items',
    errorLoadingCategories: 'Unable to load categories',
    errorLoadingSubcategories: 'Unable to load subcategories',
    errorLoadingProducts: 'Unable to load products',
    errorLoadingBrands: 'Unable to load brands',
    retry: 'Retry',
    noCategoriesAvailable: 'No categories available',
    checkConnectionAndRetry: 'Please check your connection and try again',
    locationUnavailable: 'Location not detected. Please retry.',
    error: 'Error'
  };

  // State for translations
  const [translations, setTranslations] = useState(originalTexts);

  const [categories, setCategories] = useState<Category[]>([]);
  const [subCategories, setSubCategories] = useState<SubCategory[]>([]);
  const [brands, setBrands] = useState<Brand[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [filteredCategories, setFilteredCategories] = useState<Category[]>([]);
  const [filteredSubCategories, setFilteredSubCategories] = useState<SubCategory[]>([]);
  const [filteredProducts, setFilteredProducts] = useState<Product[]>([]);
  const [filteredBrands, setFilteredBrands] = useState<Brand[]>([]);
  const [isSearchVisible, setIsSearchVisible] = useState(false);

  /**
   * Nearby seller scope, cached from fetchProducts so search can reuse it.
   *
   * `null` means "not determined" (no location, or the lookup failed) and must
   * NOT be treated as "nobody nearby" - search passes null through to the RPC,
   * which then applies no distance filter. An empty `ids` array with
   * ok: true genuinely means nothing is in range and search must return zero
   * products. Caching this avoids re-running the two find_nearby_* RPCs on
   * every search.
   */
  const [nearbySellerScope, setNearbySellerScope] = useState<{ ok: boolean; ids: string[] } | null>(null);

  const toggleSearch = () => {
    setIsSearchVisible(!isSearchVisible);
    if (isSearchVisible && searchQuery) {
      setSearchQuery('');
    }
  };

  useImperativeHandle(ref, () => ({
    toggleSearch
  }));

  // Error handling states
  const [error, setError] = useState<string | null>(null);
  const [isLocationUnavailable, setIsLocationUnavailable] = useState(false);

  // Load translations when language changes - OPTIMIZED: Use batch translation
  useEffect(() => {
    const loadTranslations = async () => {
      try {
        if (!currentLanguage || currentLanguage === 'en') {
          setTranslations(originalTexts);
          return;
        }

        // OPTIMIZATION: Use batch translation (single API call) instead of individual calls
        const keys = Object.keys(originalTexts);
        const values = Object.values(originalTexts);

        const translatedResults = await translationService.translateBatch(values, currentLanguage);

        const newTranslations: Record<string, string> = {};
        keys.forEach((key, index) => {
          newTranslations[key] = translatedResults[index]?.translatedText || originalTexts[key as keyof typeof originalTexts];
        });

        setTranslations(newTranslations as typeof originalTexts);
      } catch (error) {
        console.error('Error loading translations:', error);
        setTranslations(originalTexts); // Fallback to original texts
      }
    };

    loadTranslations();
  }, [currentLanguage]);


  // Read the retailer's registered shop location from the profile. This is the
  // location captured during KYC and is authoritative for distance filtering;
  // device GPS is deliberately not used as a fallback.
  const fetchUserLocation = useCallback(async () => {
    if (!user?.id) return;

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
        setIsLocationUnavailable(false);
      } else {
        console.log('[CategoryGrid] No registered location on profile');
        setUserLocation(null);
      }
    } catch (error) {
      console.error('[CategoryGrid] Error fetching registered location:', error);
      setUserLocation(null);
    }
  }, [user?.id]);

  useEffect(() => {
    fetchUserLocation();
  }, [fetchUserLocation]);

  useEffect(() => {
    fetchCategoriesFromDatabase();
    fetchSubCategories();
    resolveNearbySellerScope();
    fetchBrands();

    // Language persistence is now handled by LanguageContext
    // No need for manual language resets
  }, [currentLanguage, userLocation, distanceFilter]);

  // Filter data based on search query using DynamicCategoryService.
  //
  // This effect used to run on every keystroke with no debounce, issuing two
  // sequential Supabase queries plus two translation calls each time. Typing
  // "biscuit" fired 14 queries and 7 translation round-trips, with no
  // cancellation, so slow responses could overwrite newer ones. It now
  // debounces, parallelises the two lookups, discards stale responses, and
  // renders results before translating them.
  useEffect(() => {
    // Clearing the box restores the default lists immediately. There is no
    // network work here, so debouncing it would only add lag.
    if (!searchQuery.trim()) {
      setFilteredCategories(categories);
      setFilteredSubCategories(subCategories);
      setFilteredProducts([]);
      setFilteredBrands([]);
      return;
    }

    // Guards against out-of-order responses: without it a slow request for
    // "bis" can land after a fast one for "biscuit" and clobber the newer
    // results. Checked after every await.
    let cancelled = false;

    const timeoutId = setTimeout(async () => {
      const query = searchQuery.toLowerCase();

      try {
        // Issued in parallel. These were previously awaited one after the
        // other, doubling the round-trip latency of every search.
        const [searchedCategories, searchedSubcategories] = await Promise.all([
          dynamicCategoryService.searchCategories(query),
          dynamicCategoryService.searchSubcategories(query),
        ]);

        if (cancelled) return;

        [...searchedCategories, ...searchedSubcategories].forEach((c: any) => {
          if (c?.id && c?.name && !englishNamesRef.current[c.id]) englishNamesRef.current[c.id] = c.name;
        });

        /**
         * Product search runs in the DATABASE, not over the prefetched array.
         *
         * It used to filter the `products` state, which holds an arbitrary 100
         * of 790 rows fetched with no ORDER BY. Anything outside that window was
         * unfindable - searching "rice" returned no rice products at all, so the
         * user only saw matching category names. The old filter also never
         * looked at `description`, and leaned on brand / category_id /
         * subcategory_id, which are populated on a small minority of rows.
         *
         * search_products_ranked matches against products.search_vector (name,
         * brand, category, subcategory AND description) with a trigram ILIKE
         * fallback for partial terms, ordered by relevance, across all 790 rows.
         */
        const { data: rpcProducts, error: rpcError } = await supabase.rpc('search_products_ranked', {
          p_query: query,
          // null = no distance scope known, so do not filter. An empty array
          // means location is known and nothing is in range, which must return
          // zero products rather than everything.
          p_seller_ids: nearbySellerScope?.ok ? nearbySellerScope.ids : null,
          p_limit: 50,
        });

        if (cancelled) return;

        if (rpcError) {
          // Surface it, then fall through to the catch-free path below with an
          // empty product list rather than failing the whole search: category
          // and brand results are still useful on their own.
          console.error('CategoryGrid: search_products_ranked failed:', rpcError);
        }

        const filteredProds = (rpcProducts || []) as Product[];

        // Filter brands
        const filteredBrandsList = brands.filter(brand =>
          brand.name && brand.name.toLowerCase().includes(query)
        );

        // Render what we already have before translating. Translation is a
        // further network hop, and awaiting it kept results invisible even
        // though the data had arrived.
        setFilteredCategories(searchedCategories);
        setFilteredSubCategories(searchedSubcategories);
        setFilteredProducts(filteredProds);
        setFilteredBrands(filteredBrandsList);

        // Nothing to translate for the default language.
        if (!currentLanguage || currentLanguage === 'en') return;

        const [translatedCategories, translatedSubcategories] = await Promise.all([
          translateArrayFields(searchedCategories, ['name'], currentLanguage),
          translateArrayFields(searchedSubcategories, ['name'], currentLanguage),
        ]);

        if (cancelled) return;

        setFilteredCategories(translatedCategories);
        setFilteredSubCategories(translatedSubcategories);
      } catch (error) {
        if (cancelled) return;
        console.error('Error performing search:', error);
        // Fallback to local filtering if service fails
        const filteredCats = categories.filter(category =>
          category.name && category.name.toLowerCase().includes(query)
        );
        const filteredSubCats = subCategories.filter(subCategory =>
          subCategory.name && subCategory.name.toLowerCase().includes(query)
        );
        setFilteredCategories(filteredCats);
        setFilteredSubCategories(filteredSubCats);
        setFilteredProducts([]);
        setFilteredBrands([]);
      }
    }, SEARCH_DEBOUNCE_MS);

    // Runs on every re-render of this effect, so a keystroke both cancels the
    // pending timer and invalidates any request already in flight.
    return () => {
      cancelled = true;
      clearTimeout(timeoutId);
    };
    // `products` is no longer read here - product results come from the RPC -
    // but `nearbySellerScope` is, so the search re-runs once the distance scope
    // is known rather than staying unscoped.
  }, [searchQuery, categories, subCategories, brands, nearbySellerScope, currentLanguage, translateArrayFields]);

  // Helper function to get nearby seller IDs.
  // Returns `ok: false` when the lookup could not be performed at all, so
  // callers can tell "no sellers within range" (ids: [], ok: true) apart from
  // "we don't know" (ok: false). Conflating the two is what previously caused
  // products from 100+ km away to be shown.
  const getNearbySellerIds = async (): Promise<{ ok: boolean; ids: string[] }> => {
    if (!userLocation) return { ok: false, ids: [] };

    try {
      const [wholesalersResult, manufacturersResult] = await Promise.all([
        supabase.rpc('find_nearby_wholesalers', {
          user_lat: userLocation.latitude,
          user_lng: userLocation.longitude,
          radius_km: distanceFilter
        }),
        supabase.rpc('find_nearby_manufacturers', {
          user_lat: userLocation.latitude,
          user_lng: userLocation.longitude,
          radius_km: distanceFilter
        })
      ]);

      if (wholesalersResult.error || manufacturersResult.error) {
        console.warn(
          'CategoryGrid: Nearby seller lookup failed:',
          wholesalersResult.error || manufacturersResult.error
        );
        return { ok: false, ids: [] };
      }

      const nearbySellerIds: string[] = [];

      if (wholesalersResult.data) {
        nearbySellerIds.push(...wholesalersResult.data.map((seller: any) => seller.user_id));
      }

      if (manufacturersResult.data) {
        nearbySellerIds.push(...manufacturersResult.data.map((seller: any) => seller.user_id));
      }

      return { ok: true, ids: nearbySellerIds };
    } catch (error) {
      console.error('Error fetching nearby sellers:', error);
      return { ok: false, ids: [] };
    }
  };

  /**
   * Fetch categories from normalized categories table using DynamicCategoryService
   * 
   * WHY DynamicCategoryService?
   * - Provides access to normalized 'categories' table with unique IDs
   * - Eliminates duplicates caused by inconsistent string-based category names
   * - Includes caching and offline support
   * - Consistent with other components (CategoryCarousel)
   * 
   * CATEGORY_ID vs STRING-BASED APPROACH:
   * Old: Extract unique category strings from products table → duplicates due to casing
   * New: Query categories table by ID → guaranteed unique categories
   */
  const fetchCategoriesFromDatabase = async () => {
    setLoading(true);
    setError(null);

    try {
      // Use DynamicCategoryService to fetch all categories from normalized table
      const allCategories = await dynamicCategoryService.getCategories();
      (allCategories || []).forEach(c => { englishNamesRef.current[c.id] = c.name; });

      if (!allCategories || allCategories.length === 0) {
        console.log('CategoryGrid: No categories returned from service');
        setCategories([]);
        setLoading(false);
        return;
      }

      // Debug: Log fetched categories count and sample names (Requirements 1.1)
      console.log(`CategoryGrid: Fetched ${allCategories.length} categories from database`);
      if (allCategories.length > 0) {
        console.log('CategoryGrid: Sample category names:', allCategories.slice(0, 3).map(c => c.name));
      }

      // If user location is available, filter categories by nearby sellers
      if (userLocation) {
        setIsLocationUnavailable(false);
        const nearbyLookup = await getNearbySellerIds();
        const nearbySellerIds = nearbyLookup.ids;

        if (nearbyLookup.ok && nearbySellerIds.length === 0) {
          // Location is known and nothing is within the radius: there are no
          // locally available categories. Showing all categories here is what
          // let users browse into sellers 100+ km away.
          console.log('CategoryGrid: No sellers within distance filter, showing no categories');
          setCategories([]);
          setLoading(false);
          return;
        }

        if (!nearbyLookup.ok) {
          // Lookup failed (not "nothing nearby") - keep the previous lenient
          // behaviour rather than showing an empty screen on a transient error.
          console.warn('CategoryGrid: Nearby lookup unavailable, showing all categories');
          const translatedCategories = await translateArrayFields(
            allCategories,
            ['name'],
            currentLanguage
          );
          // Debug: Log translated category names (Requirements 1.2)
          console.log(`CategoryGrid: Translated ${translatedCategories.length} categories to ${currentLanguage}`);
          if (translatedCategories.length > 0) {
            console.log('CategoryGrid: Sample translated names:', translatedCategories.slice(0, 3).map(c => c.name));
          }
          setCategories(translatedCategories);
          setLoading(false);
          return;
        }

        /**
         * For each category, check if there are products from nearby sellers
         * 
         * LOCATION-BASED FILTERING WITH CATEGORY_ID:
         * - Query products table using category_id foreign key
         * - Filter by seller_id to find nearby sellers
         * - Only show categories that have products available locally
         * 
         * This replaces the old approach of filtering products first, then extracting
         * category strings, which led to duplicates and inconsistencies.
         */
        const categoriesWithProducts = await Promise.all(
          allCategories.map(async (category) => {
            const { count } = await supabase
              .from('products')
              .select('*', { count: 'exact', head: true })
              .eq('category_id', category.id)  // Use category_id for proper relationship
              .in('seller_id', nearbySellerIds);

            return count && count > 0 ? category : null;
          })
        );

        const filteredCategories = categoriesWithProducts.filter((cat): cat is Category => cat !== null);

        // Use optimized batch translation for better performance
        const translatedCategories = await translateArrayFields(
          filteredCategories,
          ['name'],
          currentLanguage
        );
        // Debug: Log translated category names (Requirements 1.2)
        console.log(`CategoryGrid: Translated ${translatedCategories.length} filtered categories to ${currentLanguage}`);
        if (translatedCategories.length > 0) {
          console.log('CategoryGrid: Sample translated names:', translatedCategories.slice(0, 3).map(c => c.name));
        }
        setCategories(translatedCategories);
      } else {
        // No location available - show all categories without filtering (Requirements 1.5)
        console.log('CategoryGrid: Location unavailable, showing all categories without filtering');
        setIsLocationUnavailable(true);
        const translatedCategories = await translateArrayFields(
          allCategories,
          ['name'],
          currentLanguage
        );
        // Debug: Log translated category names (Requirements 1.2)
        console.log(`CategoryGrid: Translated ${translatedCategories.length} categories (no location) to ${currentLanguage}`);
        if (translatedCategories.length > 0) {
          console.log('CategoryGrid: Sample translated names:', translatedCategories.slice(0, 3).map(c => c.name));
        }
        setCategories(translatedCategories);
      }
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      console.error('CategoryGrid: Error fetching categories:', errorMessage, error);
      // The full-screen error state below (with Retry) explains this; no extra Alert.
      setError(translations.errorLoadingCategories);
      setCategories([]);
    } finally {
      setLoading(false);
    }
  };

  /**
   * Fetch subcategories from normalized subcategories table using DynamicCategoryService
   * 
   * WHY DynamicCategoryService?
   * - Provides access to normalized 'subcategories' table with unique IDs
   * - Subcategories are linked to parent categories via category_id foreign key
   * - Eliminates duplicates caused by inconsistent string-based subcategory names
   * 
   * Requirements: 2.1, 2.2, 2.5
   */
  const fetchSubCategories = async () => {
    try {
      // Get all categories first using DynamicCategoryService
      const categoriesData = await dynamicCategoryService.getCategories();

      if (!categoriesData || categoriesData.length === 0) {
        console.log('CategoryGrid: No categories available for subcategory fetch');
        setSubCategories([]);
        return;
      }

      // For each category, fetch subcategories using the service
      const allSubcategories: SubCategory[] = [];
      for (const category of categoriesData) {
        const subs = await dynamicCategoryService.getSubcategories(category.id);
        subs.forEach(sub => { englishNamesRef.current[sub.id] = sub.name; });
        allSubcategories.push(...subs);
      }

      // Debug: Log fetched subcategories count and sample names (Requirements 2.1)
      console.log(`CategoryGrid: Fetched ${allSubcategories.length} subcategories from database`);
      if (allSubcategories.length > 0) {
        console.log('CategoryGrid: Sample subcategory names:', allSubcategories.slice(0, 5).map(s => s.name));
        console.log('CategoryGrid: Sample subcategory fields:', allSubcategories.slice(0, 2).map(s => ({
          id: s.id,
          name: s.name,
          slug: s.slug,
          category_id: s.category_id
        })));
      }

      if (allSubcategories.length === 0) {
        console.log('CategoryGrid: No subcategories found');
        setSubCategories([]);
        return;
      }

      // Use optimized batch translation for subcategories (Requirements 2.2)
      // translateArrayFields translates the 'name' field to currentLanguage
      const translatedSubCategories = await translateArrayFields(
        allSubcategories,
        ['name'],
        currentLanguage
      );

      // Debug: Log translated subcategory names (Requirements 2.2, 2.5)
      console.log(`CategoryGrid: Translated ${translatedSubCategories.length} subcategories to ${currentLanguage}`);
      if (translatedSubCategories.length > 0) {
        console.log('CategoryGrid: Sample translated subcategory names:', translatedSubCategories.slice(0, 5).map(s => s.name));
      }

      setSubCategories(translatedSubCategories);
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      console.error('CategoryGrid: Error fetching subcategories:', errorMessage, error);
      // Don't show alert for subcategories - they're secondary content
      // Just log the error and continue with empty subcategories
      setSubCategories([]);
    }
  };

  /**
   * Resolve which sellers fall inside the retailer's distance radius, and cache
   * it for the search effect.
   *
   * This replaces the old fetchProducts(). That function pulled 100 products -
   * including image_url, which on some rows holds a base64 data URI up to
   * 216 KB - and then ran batch translation across 4 fields x 100 rows on every
   * home screen load. All of it existed solely to back the in-memory search
   * filter ("they're used for search only", per the original comment). Search
   * now queries the database through search_products_ranked, so the prefetch and
   * its translation pass are gone; only the distance scope is still needed.
   *
   * Delegates to getNearbySellerIds() so there is one implementation of the
   * "ok vs nothing-in-range" distinction rather than two that can drift.
   */
  const resolveNearbySellerScope = async () => {
    setNearbySellerScope(await getNearbySellerIds());
  };

  const fetchBrands = async () => {
    try {
      const { data: productsData, error } = await supabase
        .from('products')
        .select('name, brand, category')
        .not('name', 'is', null);

      if (error) {
        throw new Error(`Failed to fetch brands: ${error.message}`);
      }

      if (productsData) {
        const brandSet = new Set<string>();

        productsData.forEach(product => {
          // Add existing brand field if available
          if (product.brand && product.brand.trim()) {
            brandSet.add(product.brand.trim());
          }

          // Extract brand from product name (first word)
          if (product.name && product.name.trim()) {
            const words = product.name.trim().split(' ');
            if (words.length > 0) {
              const potentialBrand = words[0];
              // Only add if it looks like a brand (not too short, not a common word)
              if (potentialBrand.length > 2 &&
                !['The', 'A', 'An', 'And', 'Or', 'But', 'In', 'On', 'At', 'To', 'For', 'Of', 'With', 'By', 'New', 'Old', 'Big', 'Small'].includes(potentialBrand)) {
                brandSet.add(potentialBrand);
              }
            }
          }
        });

        // Convert to array and create brand objects
        const uniqueBrands = Array.from(brandSet).map(brandName => {
          // Find a product with this brand to get its category
          const product = productsData.find(p =>
            p.brand === brandName ||
            (p.name && p.name.startsWith(brandName + ' '))
          );
          return {
            id: brandName,
            name: brandName,
            category: product?.category
          };
        }).sort((a, b) => a.name.localeCompare(b.name));

        console.log('CategoryGrid: Extracted brands:', uniqueBrands.length);

        // Brand names are proper nouns: never machine-translated. (Translating
        // ~200 brands on every Home load also used up the per-user translation quota.)
        setBrands(uniqueBrands);
      }
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      console.error('CategoryGrid: Error fetching brands:', errorMessage, error);
      // Don't show alert for brands - they're used for search only
      setBrands([]);
    }
  };

  const handleCategoryPress = (category: Category) => {
    /**
     * NAVIGATION FIX: Use category.id (UUID) instead of slug
     * 
     * Requirements 3.1, 3.3:
     * - Navigate with category UUID for reliable product filtering
     * - The category detail screen will detect this is a category UUID
     *   and query products using category_id field
     * 
     * The category.id is a UUID from the normalized categories table,
     * which ensures consistent product filtering without string matching issues.
     */
    console.log('CategoryGrid: Navigating to category:', {
      id: category.id,
      name: category.name,
      slug: category.slug
    });

    // Pass category ID and type=category to help detail screen identify this is a category
    const categoryParams = new URLSearchParams({
      type: 'category',
      name: category.name
    });
    router.push(`/(main)/screens/category/${category.id}?${categoryParams.toString()}`);
  };

  const handleSubCategoryPress = (subcategory: SubCategory) => {
    /**
     * NAVIGATION FIX: Use subcategory.id (UUID) and category_id for proper filtering
     * 
     * Requirements 3.2, 3.4:
     * - Navigate with subcategory UUID in path
     * - Pass category_id as query parameter for parent category context
     * - The category detail screen will filter products by subcategory_id
     * 
     * The subcategory.id is a UUID from the normalized subcategories table,
     * and category_id links to the parent category for proper hierarchy.
     */
    console.log('CategoryGrid: Navigating to subcategory:', {
      id: subcategory.id,
      name: subcategory.name,
      slug: subcategory.slug,
      category_id: subcategory.category_id
    });

    // Pass subcategory ID with type=subcategory and parent category_id
    const subCategoryParams = new URLSearchParams({
      type: 'subcategory',
      name: subcategory.name,
      category_id: subcategory.category_id
    });
    router.push(`/(main)/screens/category/${subcategory.id}?${subCategoryParams.toString()}`);
  };

  const handleProductPress = (productId: string) => {
    router.push(`/(main)/screens/product/${productId}`);
  };

  const handleBrandPress = (brandName: string) => {
    const brandParams = new URLSearchParams({
      id: brandName,
      brand: brandName,
      type: 'brand' // Add type to distinguish brand filtering
    });
    router.push(`/(main)/screens/category/${encodeURIComponent(brandName)}?${brandParams.toString()}`);
  };

  /**
   * Image for a category or subcategory tile: categoryImageSource (DB image_url
   * first, else the closest bundled or bucket photo, else "more"), matched on the
   * English name because the names in state are translated.
   */
  const getImageSource = (item: Category | SubCategory) =>
    categoryImageSource(item, englishNamesRef.current[item.id]);

  /**
   * A category or subcategory tile: the same cream well as Home's grid.
   * Names are translated before they are stored in state, so item.name is shown
   * as is. Requirements: 1.3, 1.4, 2.3, 2.4
   */
  const renderItem = (item: Category | SubCategory) => {
    // Determine if this is a main category by checking for category_id field
    const isMainCategory = !('category_id' in item);
    return (
      <Pressable
        key={item.id}
        style={gridTileStyle}
        android_ripple={{ color: SF.cream2 }}
        onPress={() =>
          isMainCategory
            ? handleCategoryPress(item as Category)
            : handleSubCategoryPress(item as SubCategory)
        }
        accessibilityRole="button"
        accessibilityLabel={item.name}
      >
        <View style={styles.well}>
          <Image source={getImageSource(item)} style={styles.wellImage} resizeMode="contain" accessible={false} />
        </View>
        <Text style={styles.gridName} numberOfLines={nameLines}>
          {item.name}
        </Text>
      </Pressable>
    );
  };

  const renderGrid = (items: (Category | SubCategory)[]) => (
    <View style={styles.grid}>{items.map(renderItem)}</View>
  );

  // Product search results: pack tiles wired to the cart like Home.
  const renderProduct = (item: Product) => {
    const min = Math.max(1, Number(item.min_quantity) || 1);
    const stock = item.stock_available ?? item.stock_quantity ?? null;
    const unavailable = stock !== null && stock !== undefined && Number(stock) < min;
    const price = Number(item.price || 0);
    return (
      <PackTile
        key={item.id}
        width={tileWidth}
        style={styles.tile}
        name={item.name}
        price={price}
        mrp={typeof item.mrp === 'number' ? item.mrp : null}
        unit={item.unit}
        minQuantity={min}
        imageUrl={item.image_url}
        pictogram={pictogramFor(`${item.category || ''} ${item.subcategory || ''} ${item.name || ''}`)}
        quantity={cart.quantityOf(item.id)}
        unavailable={unavailable}
        onPress={() => handleProductPress(item.id)}
        onAdd={() =>
          cart.add({
            id: item.id,
            name: item.name,
            price,
            image_url: item.image_url,
            unit: item.unit,
            seller_id: item.seller_id,
            category: item.category,
            subcategory: item.subcategory,
            min_quantity: min,
          })
        }
        onIncrement={() => cart.step(item.id, 1)}
        onDecrement={() => cart.step(item.id, -1)}
      />
    );
  };

  const renderBrand = (item: Brand) => {
    return (
      <Pressable
        key={item.id}
        style={gridTileStyle}
        android_ripple={{ color: SF.cream2 }}
        onPress={() => handleBrandPress(item.name)}
        accessibilityRole="button"
        accessibilityLabel={item.name}
      >
        <View style={styles.well}>
          <DisplayText style={styles.brandInitial}>{item.name ? item.name.charAt(0).toUpperCase() : 'B'}</DisplayText>
        </View>
        <Text style={styles.gridName} numberOfLines={nameLines}>{item.name}</Text>
        {item.category && (
          <Text style={styles.categoryText} numberOfLines={1}>
            {translateCategoryOrSubcategory(item.category, true)}
          </Text>
        )}
      </Pressable>
    );
  };

  // Handle retry for error state
  const handleRetry = () => {
    setError(null);
    fetchCategoriesFromDatabase();
    fetchSubCategories();
    resolveNearbySellerScope();
    fetchBrands();
  };

  if (loading) {
    return (
      <View style={styles.loadingContainer}>
        <ActivityIndicator size="large" color={SF.awning} />
        <Text style={styles.loadingText}>{translations.loadingCategories}</Text>
      </View>
    );
  }

  // Error state with retry button (Requirements 1.1, 1.2)
  if (error && categories.length === 0) {
    return (
      <View style={styles.emptyStateContainer}>
        <MaterialCommunityIcons name="wifi-off" size={36} color={SF.ink2} />
        <DisplayText style={styles.emptyStateTitle}>{translations.errorLoadingCategories}</DisplayText>
        <Text style={styles.emptyStateSubtext}>{translations.checkConnectionAndRetry}</Text>
        <Pressable style={styles.retryButton} android_ripple={{ color: 'rgba(255,255,255,0.25)' }} onPress={handleRetry} accessibilityRole="button">
          <DisplayText style={styles.retryButtonText}>{translations.retry}</DisplayText>
        </Pressable>
      </View>
    );
  }

  // Empty state with retry button (Requirements 1.1)
  if (!loading && categories.length === 0) {
    return (
      <View style={styles.emptyStateContainer}>
        <View style={styles.emptyWell}>
          <Image source={ALL_CATEGORIES_IMAGE} style={styles.wellImage} resizeMode="contain" accessible={false} />
        </View>
        <DisplayText style={styles.emptyStateTitle}>{translations.noCategoriesAvailable}</DisplayText>
        <Text style={styles.emptyStateSubtext}>{translations.checkConnectionAndRetry}</Text>
        <Pressable style={styles.retryButton} android_ripple={{ color: 'rgba(255,255,255,0.25)' }} onPress={handleRetry} accessibilityRole="button">
          <DisplayText style={styles.retryButtonText}>{translations.retry}</DisplayText>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {/* Header with Categories title and Search toggle */}
      {!props.hideHeader && (
        <View style={styles.headerContainer}>
          <DisplayText style={styles.headerTitle}>{translations.categories}</DisplayText>
          <Pressable
            style={styles.headerSearchButton}
            android_ripple={{ color: SF.cream2 }}
            onPress={toggleSearch}
            accessibilityRole="button"
            accessibilityLabel={translations.searchPlaceholder}
          >
            <MaterialCommunityIcons name={isSearchVisible ? 'close' : 'magnify'} size={24} color={SF.cocoa} />
          </Pressable>
        </View>
      )}

      {/* Conditional Search Bar */}
      {isSearchVisible && (
        <View style={styles.searchContainer}>
          <View style={styles.searchField}>
            <MaterialCommunityIcons name="magnify" size={22} color={SF.ink2} style={styles.searchIcon} />
            <ScaledTextInput
              placeholder={translations.searchPlaceholder}
              placeholderTextColor={SF.ink2}
              onChangeText={setSearchQuery}
              value={searchQuery}
              style={styles.searchInput}
              autoFocus={true}
              returnKeyType="search"
              accessibilityLabel={translations.searchPlaceholder}
            />
          </View>
        </View>
      )}

      {/* Location unavailable indicator (Requirements 1.5).
          Categories are still listed, but the products behind each one are
          distance gated downstream, so nothing far away is reachable from here. */}
      {isLocationUnavailable && (
        <Pressable
          style={styles.locationWarningContainer}
          android_ripple={{ color: SF.cream2 }}
          onPress={fetchUserLocation}
          accessibilityRole="button"
          accessibilityLabel={`${translations.locationUnavailable} ${translations.retry}`}
        >
          <MaterialCommunityIcons name="map-marker-alert-outline" size={20} color={SF.awning} style={styles.locationWarningIcon} />
          <Text style={styles.locationWarningText}>
            {translations.locationUnavailable}{'  '}
            <Text style={styles.locationWarningRetry}>{translations.retry}</Text>
          </Text>
        </Pressable>
      )}

      <ScrollView
        style={styles.scrollContainer}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={true}
        onScroll={props.onScroll}
        scrollEventThrottle={props.scrollEventThrottle}
        keyboardShouldPersistTaps="handled"
      >
        {searchQuery.trim() ? (
          // Search Results.
          //
          // Products come FIRST. Categories used to lead, which meant a search
          // for "rice" showed the "Rice" subcategory tile above (or instead of)
          // the actual rice products - reading as though the search had failed
          // to find any items. Someone typing a product name wants products;
          // categories are a navigational fallback, so they now sit below.
          <>
            {/* Products Results */}
            {filteredProducts.length > 0 && (
              <View style={styles.searchSection}>
                <DisplayText style={styles.sectionTitle}>{translations.products}</DisplayText>
                <View style={styles.tileList}>{filteredProducts.map(renderProduct)}</View>
              </View>
            )}

            {/* Brands Results */}
            {filteredBrands.length > 0 && (
              <View style={styles.searchSection}>
                <DisplayText style={styles.sectionTitle}>{translations.brands}</DisplayText>
                <View style={styles.grid}>{filteredBrands.map(renderBrand)}</View>
              </View>
            )}

            {/* Categories Results - below products, as a way to browse wider
                when the exact item was not found. */}
            {filteredCategories.length > 0 && (
              <View style={styles.searchSection}>
                <DisplayText style={styles.sectionTitle}>{translations.categories}</DisplayText>
                {renderGrid(filteredCategories)}
              </View>
            )}

            {/* Subcategories Results */}
            {filteredSubCategories.length > 0 && (
              <View style={styles.searchSection}>
                <DisplayText style={styles.sectionTitle}>{translations.allCategories}</DisplayText>
                {renderGrid(filteredSubCategories)}
              </View>
            )}

            {/* No Results */}
            {filteredCategories.length === 0 &&
              filteredSubCategories.length === 0 &&
              filteredProducts.length === 0 &&
              filteredBrands.length === 0 && (
                <View style={styles.noResultsContainer}>
                  <Text style={styles.noResultsText}>{translations.noResults} "{searchQuery}"</Text>
                  <Text style={styles.noResultsSubtext}>{translations.tryDifferentSearch}</Text>
                </View>
              )}
          </>
        ) : (
          // Default View
          <>
            {/* Categories Section */}
            <View style={styles.categoriesSection}>{renderGrid(categories)}</View>

            {/* Available Items Section */}
            {subCategories.length > 0 && (
              <View style={styles.subCategoriesSection}>
                <DisplayText style={styles.sectionTitle}>{translations.availableItems}</DisplayText>
                {renderGrid(subCategories)}
              </View>
            )}
          </>
        )}
      </ScrollView>
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: SF.paper,
  },
  headerContainer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingLeft: SPACE.lg,
    paddingRight: SPACE.sm,
    minHeight: 56,
    backgroundColor: SF.paper,
    borderBottomWidth: 1,
    borderBottomColor: SF.line,
  },
  headerTitle: {
    fontSize: 21,
    lineHeight: 26,
    color: SF.cocoa,
  },
  headerSearchButton: {
    width: MIN_TOUCH,
    height: MIN_TOUCH,
    borderRadius: MIN_TOUCH / 2,
    backgroundColor: SF.cream,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  searchContainer: {
    paddingHorizontal: SPACE.lg,
    paddingTop: SPACE.sm,
    paddingBottom: SPACE.sm,
    backgroundColor: SF.paper,
  },
  searchField: {
    minHeight: MIN_TOUCH,
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: RADIUS.md,
    borderWidth: 1.5,
    borderColor: SF.line,
    backgroundColor: SF.paper,
    paddingHorizontal: SPACE.md,
  },
  searchIcon: {
    marginRight: SPACE.sm,
  },
  searchInput: {
    flex: 1,
    minHeight: 44,
    fontSize: 16,
    paddingVertical: 6,
    paddingHorizontal: 0,
    color: SF.cocoa,
  },
  scrollContainer: {
    flex: 1,
  },
  scrollContent: {
    paddingTop: SPACE.sm,
    // Clears the floating nav and the cart bar.
    paddingBottom: 190,
    flexGrow: 1,
  },
  categoriesSection: {
    paddingTop: SPACE.sm,
  },
  subCategoriesSection: {
    paddingTop: SPACE.xl,
  },
  sectionTitle: {
    fontSize: 20,
    lineHeight: 26,
    color: SF.cocoa,
    marginBottom: SPACE.sm,
    paddingHorizontal: SPACE.lg,
  },
  searchSection: {
    paddingTop: SPACE.lg,
  },
  // 4 columns of cream wells, as on Home.
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingHorizontal: SPACE.md,
    rowGap: 6,
  },
  gridTileWide: {
    width: '33.333%',
  },
  gridTile: {
    width: '25%',
    alignItems: 'center',
    paddingHorizontal: 4,
    paddingTop: 2,
    paddingBottom: 6,
    borderRadius: RADIUS.lg,
    overflow: 'hidden',
  },
  well: {
    alignSelf: 'stretch',
    height: 66,
    borderRadius: RADIUS.xl,
    backgroundColor: SF.cream,
    alignItems: 'center',
    justifyContent: 'center',
  },
  wellImage: {
    width: '86%',
    height: '86%',
    borderRadius: RADIUS.md,
  },
  gridName: {
    marginTop: 6,
    fontSize: 13.5,
    lineHeight: 17,
    color: SF.cocoa,
    textAlign: 'center',
    fontWeight: '600',
  },
  categoryText: {
    fontSize: 13,
    lineHeight: 17,
    color: SF.ink2,
    textAlign: 'center',
    marginTop: 2,
  },
  brandInitial: {
    fontSize: 28,
    lineHeight: 34,
    color: SF.awning,
  },
  tileList: {
    paddingHorizontal: SPACE.lg,
  },
  tile: {
    marginBottom: SPACE.md,
  },
  noResultsContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingVertical: 40,
    paddingHorizontal: SPACE.xl,
  },
  noResultsText: {
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '600',
    color: SF.cocoa,
    textAlign: 'center',
    marginBottom: SPACE.sm,
  },
  noResultsSubtext: {
    fontSize: 15,
    lineHeight: 21,
    color: SF.ink2,
    textAlign: 'center',
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingBottom: 190,
  },
  loadingText: {
    fontSize: 16,
    color: SF.ink,
    marginTop: SPACE.sm,
  },
  emptyStateContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 32,
    paddingBottom: 190,
  },
  emptyWell: {
    width: 72,
    height: 72,
    borderRadius: RADIUS.xl,
    backgroundColor: SF.cream,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyStateTitle: {
    fontSize: 20,
    lineHeight: 26,
    color: SF.cocoa,
    textAlign: 'center',
    marginTop: SPACE.md,
    marginBottom: SPACE.sm,
  },
  emptyStateSubtext: {
    fontSize: 15,
    lineHeight: 21,
    color: SF.ink2,
    textAlign: 'center',
    marginBottom: SPACE.xl,
  },
  retryButton: {
    backgroundColor: SF.awning,
    paddingHorizontal: 32,
    minHeight: 52,
    minWidth: 160,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: RADIUS.lg,
    overflow: 'hidden',
  },
  retryButtonText: {
    color: SF.paper,
    fontSize: 17,
    lineHeight: 22,
  },
  locationWarningContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: SF.cream,
    paddingHorizontal: SPACE.lg,
    paddingVertical: SPACE.sm,
    minHeight: MIN_TOUCH,
  },
  locationWarningIcon: {
    marginRight: SPACE.sm,
  },
  locationWarningText: {
    flex: 1,
    fontSize: 14,
    lineHeight: 19,
    color: SF.ink,
  },
  locationWarningRetry: {
    fontSize: 14,
    color: SF.awning,
    fontWeight: '700',
    textDecorationLine: 'underline',
  },
});
