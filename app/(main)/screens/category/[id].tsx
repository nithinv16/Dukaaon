import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { View, Text, FlatList, StyleSheet, BackHandler, Pressable, ScrollView, RefreshControl, useWindowDimensions, PixelRatio } from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { useFocusEffect } from '@react-navigation/native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { IconButton, Checkbox, RadioButton } from 'react-native-paper';
import { Modal, Portal } from 'react-native-paper';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { supabase } from '../../../../services/supabase/supabase';
import { useCartStore, isSellerTooFarError } from '../../../../store/cart';
import { useWishlistStore } from '../../../../store/wishlist';
import { useTranslateDynamic } from '../../../../utils/translationUtils';
import { useCategoryTranslation } from '../../../../hooks/useCategoryTranslation';
import { useLanguage } from '../../../../contexts/LanguageContext';
import { translationService } from '../../../../services/translationService';
import { PRODUCT_CATEGORIES } from '../../../../constants/categories';
import { useLocationStore } from '../../../../store/location';
import { useAuthStore } from '../../../../store/auth';
import CartDistanceManager from '../../../../components/CartDistanceManager';
import {
  ALL_CATEGORIES_KEY,
  NavCategory,
} from '../../../../components/products/CategoryNavBar';
import { CategoryRail, CategoryRailItem, CATEGORY_RAIL_WIDTH } from '../../../../components/products/CategoryRail';
import { FilterChip } from '../../../../components/products/FilterChip';
import { PackTile } from '../../../../components/shopfront/PackTile';
import { pictogramFor } from '../../../../components/shopfront/Pictogram';
import { DisplayText } from '../../../../components/shopfront/DisplayText';
import { Awning } from '../../../../components/shopfront/Awning';
import { MIN_TOUCH, RADIUS, SF, SPACE } from '../../../../constants/shopfront';
import { categoryImageSource, ALL_CATEGORIES_IMAGE } from '../../../../utils/categoryImage';
import { isReducedMotion } from '../../../../hooks/useReducedMotion';
import { tapHaptic, warningHaptic } from '../../../../utils/haptics';
import { dynamicCategoryService } from '../../../../services/dynamic/dynamicCategoryService';
import { useCartAnimation } from '../../../../contexts/CartAnimationContext';
import { useBottomNav } from '../../../../contexts/BottomNavContext';
import { userFacingError, withTimeout, translateNow } from '../../../../utils/userFacingError';
import { useFontScale } from '../../../../utils/fontScale';
import { ScaledTextInput } from '../../../../components/common/ScaledTextInput';

// ============================================================================
// TYPES
// ============================================================================
interface Product {
  id: string;
  name: string;
  price: number;
  image_url: string;
  min_quantity: number;
  unit: string;
  seller_id: string;
  brand?: string;
  incrementUnit?: number;
  image?: any;
  category?: string;
  subcategory?: string;
  category_id?: string;
  subcategory_id?: string;
  status?: string | null;
  is_active?: boolean | null;
  stock_available?: number | null;
  stock_quantity?: number | null;
  seller_details?: {
    business_name: string;
    seller_type: string;
  };
  isSkeleton?: boolean;
  /**
   * Invisible filler used to pad the final grid row to an even item count.
   * Without it a lone trailing card, being flex: 1, stretches across the whole
   * row and looks twice the size of every other card.
   */
  isSpacer?: boolean;
}

interface Category {
  id: string;
  name: string;
  subcategories?: string[];
  icon?: any;
}

interface CartItem {
  uniqueId: string;
  product_id: string;
  name: string;
  price: string;
  quantity: number;
  image_url: string;
  unit: string;
  seller_id: string;
}

// ============================================================================
// MODULE-LEVEL CACHE - Persists across component instances for instant re-navigation
// ============================================================================
interface CacheEntry {
  products: Product[];
  categories: Category[];
  wholesalerName: string | null;
  brands: string[];
  totalCount: number;
  timestamp: number;
}

const dataCache = new Map<string, CacheEntry>();
const CACHE_TTL = 2 * 60 * 1000; // 2 minutes

const getCacheKey = (id: string, sellerId?: string) => `${id}-${sellerId || 'none'}`;

const getFromCache = (key: string): CacheEntry | null => {
  const cached = dataCache.get(key);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL) {
    return cached;
  }
  dataCache.delete(key);
  return null;
};

const setCache = (key: string, data: CacheEntry) => {
  dataCache.set(key, { ...data, timestamp: Date.now() });
};

// ============================================================================
// CONSTANTS
// ============================================================================
const PRODUCTS_PER_PAGE = 20;

// Space at the bottom of scrolling lists for the floating nav and cart bar.
const BOTTOM_CLEARANCE = 190;
// List padding around the single column of pack tiles in the right pane.
const LIST_PAD = 12;
const COLUMN_GAP = 10;
// Narrowest product tile (at 1x text) that still fits a readable name, price
// and stepper. Below it, the left rail turns into a chip strip above the grid.
const MIN_TILE_WIDTH = 140;
// Used when the user's location is known but no seller falls inside the
// distance radius. Filtering seller_id on this id matches nothing, so the
// product list comes back empty instead of unfiltered.
const NO_NEARBY_SELLER_SENTINEL = '00000000-0000-0000-0000-000000000000';
const DEFAULT_IMAGE = require('../../../../assets/images/products/dummy_product_image.jpg');

// Transform PRODUCT_CATEGORIES to match our Category interface
const SIDEBAR_CATEGORIES: Category[] = PRODUCT_CATEGORIES.map(cat => ({
  id: cat.id,
  name: cat.name,
  subcategories: cat.subcategories.map(sub => sub.name)
}));

// Legacy slug -> canonical category name.
//
// These slugs appear in links, bookmarks and pushed notifications created before
// the taxonomy was consolidated. Their old target names ('Dairy Products',
// 'Household Care', 'Health & Beauty', ...) no longer exist on any product, so
// without this redirect an old link resolves to a name that matches nothing and
// the screen renders an empty list.
//
// Canonical names come from constants/categories.ts. When renaming a category,
// add its previous slug here rather than dropping it.
const CATEGORY_MAPPINGS: Record<string, string> = {
  // Old grocery buckets, all consolidated
  'groceries': 'Rice & Grains',
  'food-groceries': 'Rice & Grains',
  'food-&-groceries': 'Rice & Grains',
  'staples': 'Rice & Grains',
  'regional-spices': 'Masala & Spices',

  // Dairy
  'dairy-products': 'Milk & Dairy',

  // Drinks
  'beverages': 'Tea, Coffee & Drinks',
  'energy-drinks': 'Tea, Coffee & Drinks',
  'nutrition-health': 'Tea, Coffee & Drinks',

  // Snacks
  'snacks': 'Biscuits & Snacks',
  'snacks-packaged-foods': 'Biscuits & Snacks',
  'snacks-&-packaged-foods': 'Biscuits & Snacks',
  'biscuits-cookies': 'Biscuits & Snacks',
  'biscuits-&-cookies': 'Biscuits & Snacks',
  'sweets-and-confectionaries': 'Biscuits & Snacks',

  // Packet food
  'packaged-foods': 'Packet Food',
  'food-beverages': 'Packet Food',
  'food-&-beverages': 'Packet Food',
  'regional-pickles': 'Packet Food',

  // Cleaning
  'home-care': 'Cleaning & Washing',
  'household-care': 'Cleaning & Washing',
  'household': 'Cleaning & Washing',

  // Personal care (old beauty/health buckets folded in)
  'personal-care': 'Soap & Personal Care',
  'baby-care': 'Soap & Personal Care',
  'oral-care': 'Soap & Personal Care',
  'health-beauty': 'Soap & Personal Care',
  'health-and-beauty': 'Soap & Personal Care',
  'health-wellness': 'Soap & Personal Care',
  'health-&-personal-care': 'Soap & Personal Care',
  'beauty': 'Soap & Personal Care',
  'health': 'Soap & Personal Care',

  // Feed / farm
  'animal-feed': 'Cattle Feed & Farm',
  'poultry-farming': 'Cattle Feed & Farm',
  'agiriculture-&-farming-supplies': 'Cattle Feed & Farm',

  // Fresh
  'vegetables': 'Vegetables & Fruits',

  // Stationery
  'stationery': 'Stationery & Books'
};

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================
const getCategoryNameFromId = (categoryId: string): string => {
  if (CATEGORY_MAPPINGS[categoryId]) {
    return CATEGORY_MAPPINGS[categoryId];
  }

  for (const category of PRODUCT_CATEGORIES) {
    if (category.id === categoryId) return category.name;
    for (const sub of category.subcategories) {
      if (sub.id === categoryId) return sub.name;
    }
  }

  return categoryId;
};

const extractBrands = (products: Product[]): string[] => {
  const brands = new Set<string>();
  const skipWords = new Set(['The', 'A', 'An', 'And', 'Or', 'But', 'In', 'On', 'At', 'To', 'For', 'Of', 'With', 'By', 'New', 'Old', 'Big', 'Small']);

  products.forEach(p => {
    if (p.brand?.trim()) brands.add(p.brand.trim());
    const firstWord = p.name?.split(' ')[0];
    if (firstWord?.length > 2 && !skipWords.has(firstWord)) brands.add(firstWord);
  });

  return Array.from(brands).sort();
};

// ============================================================================
// MAIN COMPONENT
// ============================================================================
export default function CategoryProducts() {
  const router = useRouter();
  const params = useLocalSearchParams<{
    id: string;
    subcategory?: string;
    // Subcategory *name*, used to preselect the second nav row when arriving
    // from the nav bar itself. Distinct from `subcategory`, which search results
    // populate with a slug id.
    subcategory_name?: string;
    type?: string;
    name?: string;
    category_id?: string;
  }>();
  const {
    id,
    subcategory,
    subcategory_name: paramSubcategoryName,
    type,
    name: paramName,
    category_id: parentCategoryId,
  } = params;

  const { translateArrayFields } = useTranslateDynamic();
  const { translateCategoryOrSubcategory } = useCategoryTranslation();
  const { distanceFilter } = useLocationStore();
  const user = useAuthStore(state => state.user);
  const [userLocation, setUserLocation] = useState<{ latitude: number; longitude: number } | null>(null);
  // Set once the registered location has been read, so the "not detected"
  // message is never shown while the read is still in flight.
  const [locationChecked, setLocationChecked] = useState(false);
  const { currentLanguage } = useLanguage();
  const { addToCart, items: cartItems, updateQuantity, removeItem } = useCartStore();
  const { addToWishlist, removeFromWishlist, isInWishlist, loadWishlist } = useWishlistStore();
  const { addFlyingProduct, showToast } = useCartAnimation();
  const { show: showBottomNav } = useBottomNav();
  const [loadError, setLoadError] = useState<string | null>(null);

  // Helper to get cart quantity for a product
  const getCartQuantity = useCallback((productId: string): number => {
    const cartItem = cartItems.find(item => item.product_id === productId);
    return cartItem ? cartItem.quantity : 0;
  }, [cartItems]);

  // Handler to update cart quantity.
  //
  // The card knows the product id, but the cart store keys on `uniqueId` (the
  // cart_items row id) in both updateQuantity and removeItem. Passing a
  // product_id made `items.find(i => i.uniqueId === id)` miss, so the update
  // silently did nothing — the "+ does not work after adding to cart" bug.
  // Translate product_id -> uniqueId here.
  const handleUpdateCartQuantity = useCallback((productId: string, quantity: number) => {
    const cartItem = cartItems.find(item => item.product_id === productId);
    if (!cartItem) {
      console.warn('[CategoryProducts] No cart item found for product', productId);
      return;
    }

    if (quantity <= 0) {
      // Remove from cart
      removeItem(cartItem.uniqueId);
      // Use cached translation for toast message
      const removedText = translationService.getCachedTranslationSync('Removed from cart', currentLanguage as any) || 'Removed from cart';
      showToast(removedText, 'success');
    } else {
      // Update quantity
      updateQuantity(cartItem.uniqueId, quantity);
    }
  }, [cartItems, removeItem, updateQuantity, showToast, currentLanguage]);

  // Refs for preventing duplicate operations
  const abortControllerRef = useRef<AbortController | null>(null);
  const initialLoadDoneRef = useRef(false);
  const isLoadingRef = useRef(false);
  const categoriesLoadedRef = useRef(false);

  // Navigation type detection
  const isCategoryId = type === 'category';
  const isSubcategoryId = type === 'subcategory';
  const isBrandFilter = type === 'brand';
  const isWholesalerId = !type && id && id.includes('-') && id !== 'personal-care' && id !== 'more' && id.length > 10;
  const shouldShowWholesalerView = isWholesalerId || id === 'more' || id === 'personal-care';

  // ============================================================================
  // TRANSLATION TEXTS
  // ============================================================================
  const originalTexts = {
    filter: 'Filter',
    sort: 'Sort',
    brand: 'Brand',
    brands: 'Brands',
    all: 'All',
    allBrands: 'All Brands',
    clearFilters: 'Clear',
    apply: 'Apply',
    cancel: 'Cancel',
    sortBy: 'Sort By',
    popularity: 'Popularity',
    priceLowToHigh: 'Price: Low to High',
    priceHighToLow: 'Price: High to Low',
    nameAZ: 'Name: A to Z',
    nameZA: 'Name: Z to A',
    products: 'Products',
    noProducts: 'No products found',
    tryDifferentFilter: 'Try adjusting your filters',
    loading: 'Loading...',
    addToCart: 'Add to Cart',
    addedToCart: 'Item added to cart!',
    failedToAdd: 'Failed to add item.',
    removedFromCart: 'Removed from cart',
    minQty: 'Min',
    inStock: 'in stock',
    perUnit: 'per',
    searchProducts: 'Search products...',
    allCategories: 'All categories',
    itemsCount: '{count} items',
    itemCount: '{count} item',
    itemsWithin: '{count} items, within {km} km',
    itemWithin: '{count} item, within {km} km',
    addToWishlist: 'Add to wishlist',
    removeFromWishlist: 'Remove from wishlist',
    clearSearch: 'Clear search',
    subcategories: 'Sub-categories',
    selectBrand: 'Select Brand',
    priceRange: 'Price Range',
    distance: 'Distance',
    km: 'km',
    pullToRefresh: 'Pull to refresh',
  };

  const [translations, setTranslations] = useState(originalTexts);

  // ============================================================================
  // STATE - Consolidated for fewer re-renders
  // ============================================================================
  const [dataState, setDataState] = useState({
    products: [] as Product[],
    categories: SIDEBAR_CATEGORIES,
    wholesalerName: null as string | null,
    brands: [] as string[],
    totalCount: 0,
  });

  const [uiState, setUiState] = useState({
    loading: true,
    isLoadingMore: false,
    isRefreshing: false,
    hasMoreProducts: true,
    currentPage: 0,
  });

  const [filterState, setFilterState] = useState({
    selectedCategory: 'all',
    // Preseeded from the route so that navigating category -> subcategory via
    // the nav bar lands with the chip already active.
    selectedSubcategory: (paramSubcategoryName || null) as string | null,
    selectedBrands: [] as string[],
    sortBy: 'popularity',
    searchQuery: '',
    priceRange: [0, 5000] as [number, number],
    categoryClickCount: 0, // Used to force reload on category re-click
  });

  const [modalState, setModalState] = useState({
    filterVisible: false,
    sortVisible: false,
    brandVisible: false,
    distanceVisible: false,
  });

  // Categories for the horizontal nav on non-seller routes.
  //
  // These have to come from the `categories`/`subcategories` tables rather than
  // the hardcoded PRODUCT_CATEGORIES, because switching category here navigates
  // to /category/<id>?type=category and that route expects the DB UUID. The
  // hardcoded list only has slugs, which the type=category branch of the query
  // builder cannot resolve.
  const [navCategories, setNavCategories] = useState<NavCategory[]>([]);
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [distanceError, setDistanceError] = useState('');
  const [isSearching, setIsSearching] = useState(false);

  // ============================================================================
  // HORIZONTAL CATEGORY NAV - derived state
  //
  // Declared ahead of the scroll animations because those need the bar's exact
  // height to compute the content offset.
  // ============================================================================

  // A seller-inventory view navigates nowhere: its category list is built from
  // that seller's own products and is filtered in place. Every other route uses
  // the DB-backed list, so that a tap can navigate to a real category UUID.
  const navBarCategories: NavCategory[] = shouldShowWholesalerView
    ? dataState.categories
    : navCategories;

  const navSelectedCategoryId = useMemo(() => {
    if (shouldShowWholesalerView) return filterState.selectedCategory;
    if (isSubcategoryId && parentCategoryId) return parentCategoryId;
    if (isCategoryId && id) return id;
    // Legacy slug route (/category/groceries with no type param): resolve the
    // slug to a DB category by name so the pill still highlights correctly.
    if (id && id !== 'all' && id !== 'more') {
      const slugName = getCategoryNameFromId(id).toLowerCase();
      const match = navCategories.find(c => c.name.toLowerCase() === slugName);
      if (match) return match.id;
    }
    return ALL_CATEGORIES_KEY;
  }, [
    shouldShowWholesalerView,
    filterState.selectedCategory,
    isSubcategoryId,
    parentCategoryId,
    isCategoryId,
    id,
    navCategories,
  ]);

  // On a type=subcategory route the route itself *is* the subcategory, so the
  // chip is driven by the route's name until the user picks a different one.
  const navSelectedSubcategory =
    filterState.selectedSubcategory ?? (isSubcategoryId ? paramName ?? null : null);

  // ============================================================================
  // SCROLL TRACKING (nothing hides on scroll)
  // ============================================================================
  const scrollY = useRef(0);
  // Seller distances (km) from the nearby-seller lookup, for the tile's seller line.
  const sellerDistanceRef = useRef<Record<string, number>>({});
  // Image and slug for each nav category / subcategory name, for the rail wells.
  const [navImages, setNavImages] = useState<Record<string, { image_url?: string | null; slug?: string | null }>>({});
  // English subcategory name by id: a type=subcategory route arrives with a
  // possibly translated name, so the rail matches on the id instead.
  const [subcategoryNameById, setSubcategoryNameById] = useState<Record<string, string>>({});

  // No auto-hiding UI: the app bar, category bar, filter row and bottom nav stay
  // visible while scrolling. The old hide/show animations were removed.
  const handleScroll = useCallback((event: any) => {
    scrollY.current = event.nativeEvent.contentOffset.y;
  }, []);

  useFocusEffect(
    useCallback(() => {
      showBottomNav();
    }, [showBottomNav])
  );

  // ============================================================================
  // DERIVED VALUES
  // ============================================================================
  const categoryName = useMemo(() => {
    if (paramName) return paramName;
    if (isWholesalerId) return dataState.wholesalerName || 'Wholesaler Products';
    if (!id) return 'Products';
    if (id === 'more') return 'All Products';
    return id.charAt(0).toUpperCase() + id.slice(1).replace(/-/g, ' ');
  }, [paramName, isWholesalerId, dataState.wholesalerName, id]);

  // Memoized filtered and sorted products
  const filteredProducts = useMemo(() => {
    let result = [...dataState.products];

    // Apply brand filter
    if (filterState.selectedBrands.length > 0) {
      result = result.filter(p =>
        filterState.selectedBrands.some(b =>
          p.brand?.toLowerCase().includes(b.toLowerCase()) ||
          p.name?.toLowerCase().startsWith(b.toLowerCase())
        )
      );
    }

    // Apply price range filter
    result = result.filter(p =>
      p.price >= filterState.priceRange[0] && p.price <= filterState.priceRange[1]
    );

    // Apply search filter
    if (filterState.searchQuery) {
      const query = filterState.searchQuery.toLowerCase();
      result = result.filter(p =>
        p.name?.toLowerCase().includes(query) ||
        p.brand?.toLowerCase().includes(query) ||
        p.category?.toLowerCase().includes(query) ||
        p.subcategory?.toLowerCase().includes(query)
      );
    }

    // Apply sorting
    switch (filterState.sortBy) {
      case 'price_low_high':
        result.sort((a, b) => a.price - b.price);
        break;
      case 'price_high_low':
        result.sort((a, b) => b.price - a.price);
        break;
      case 'name_a_z':
        result.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
        break;
      case 'name_z_a':
        result.sort((a, b) => (b.name || '').localeCompare(a.name || ''));
        break;
    }

    return result;
  }, [dataState.products, filterState.selectedBrands, filterState.priceRange, filterState.searchQuery, filterState.sortBy]);

  // ============================================================================
  // OPTIMIZED DATA FETCHING - Single entry point
  // ============================================================================
  const loadData = useCallback(async (page = 0, isRefresh = false) => {
    if (isLoadingRef.current && !isRefresh) return;
    isLoadingRef.current = true;
    if (page === 0) setLoadError(null);

    // Cancel any in-flight requests
    abortControllerRef.current?.abort();
    abortControllerRef.current = new AbortController();

    const cacheKey = getCacheKey(id || '', isWholesalerId ? id : undefined);

    // Try cache first for instant display (only for initial load)
    if (page === 0 && !isRefresh) {
      const cached = getFromCache(cacheKey);
      if (cached) {
        setDataState({
          products: cached.products,
          categories: cached.categories,
          wholesalerName: cached.wholesalerName,
          brands: cached.brands,
          totalCount: cached.totalCount,
        });
        setUiState(prev => ({
          ...prev,
          loading: false,
          hasMoreProducts: cached.totalCount > PRODUCTS_PER_PAGE,
        }));
        isLoadingRef.current = false;
        initialLoadDoneRef.current = true;
        categoriesLoadedRef.current = true; // Categories already loaded from cache
        return;
      }
    }

    const isInitialLoad = page === 0;

    if (isInitialLoad) {
      setUiState(prev => ({ ...prev, loading: true }));
    } else {
      setUiState(prev => ({ ...prev, isLoadingMore: true }));
    }

    try {
      const startTime = Date.now();

      // ========== PARALLEL FETCH ALL DATA ==========
      const fetchPromises: Promise<any>[] = [];

      // 1. Fetch wholesaler name if needed (only for wholesaler view)
      let wholesalerNamePromise: Promise<string | null> = Promise.resolve(null);
      if (isWholesalerId && isInitialLoad) {
        wholesalerNamePromise = supabase
          .from('seller_details')
          .select('business_name')
          .eq('user_id', id)
          .single()
          .then(({ data }) => data?.business_name || null);
      }

      // 1b. Fetch category name if we have category UUID but no paramName
      let categoryName: string | null = paramName || null;
      if (isCategoryId && id && !categoryName && isInitialLoad) {
        try {
          const { data } = await supabase
            .from('categories')
            .select('name')
            .eq('id', id)
            .single();
          categoryName = data?.name || null;
        } catch {
          // Category not found in categories table, will try category_id as fallback
          categoryName = null;
        }
      }

      // 2. Build and execute product query
      let query = supabase
        .from('products')
        // status / stock_* drive the out-of-stock state on the card. They were
        // previously not selected at all, so the card had no way to know and a
        // buyer could add an unavailable item to the cart.
        .select(
          'id, name, price, image_url, min_quantity, unit, category, subcategory, brand, seller_id, status, is_active, stock_available, stock_quantity',
          { count: 'exact' }
        );

      // Visibility rule: is_active gates whether a listing is shown at all;
      // status only decides how it is presented.
      //
      //   is_active = false            -> hidden
      //   status    = 'inactive' / 'discontinued' -> hidden (same as search_products_ranked)
      //   status    = 'out_of_stock'   -> shown, with a warning and no Add button
      //
      // Out-of-stock items stay visible on purpose. Hiding them meant a retailer
      // searching for something they buy every week got an empty result and
      // concluded the platform did not carry it, which reads as a worse failure
      // than a labelled one.
      query = query.eq('is_active', true).not('status', 'in', '("inactive","discontinued")');

      // Apply seller filter for wholesaler view
      if (isWholesalerId) {
        query = query.eq('seller_id', id);
      } else if (shouldShowWholesalerView && !isWholesalerId) {
        // For 'more' or 'personal-care', get all wholesaler products
        const { data: wholesalers } = await supabase
          .from('seller_details')
          .select('user_id')
          .eq('seller_type', 'wholesaler');

        if (wholesalers?.length) {
          query = query.in('seller_id', wholesalers.map(w => w.user_id));
          if (id === 'personal-care') {
            query = query.eq('category', 'personal-care');
          }
        }
      } else if (isCategoryId && id) {
        // For category UUIDs, prefer using category_id for exact matching
        // Also try matching by category name for backwards compatibility
        console.log('[CategoryProducts] Filtering by category:', {
          id,
          categoryName,
          type: 'category'
        });

        // Use category_id first since it's more reliable
        // If categoryName is available, also try matching by name using OR
        if (categoryName) {
          // Escape the category name for use in filter string
          const escapedName = categoryName.replace(/"/g, '\\"');
          query = query.or(`category_id.eq.${id},category.eq."${escapedName}"`);
        } else {
          query = query.eq('category_id', id);
        }
      } else if (isSubcategoryId && id) {
        query = query.eq('subcategory_id', id);
        if (parentCategoryId) {
          query = query.eq('category_id', parentCategoryId);
        }
      } else if (id && id !== 'all' && id !== 'more') {
        const catName = getCategoryNameFromId(id);
        const catData = PRODUCT_CATEGORIES.find(c => c.id === id || c.name === catName);

        if (catData?.subcategories?.length) {
          const subNames = catData.subcategories.map(s => s.name);
          const filters = [
            `category.eq.${catName}`,
            `subcategory.in.(${subNames.map(s => `"${s}"`).join(',')})`
          ];
          query = query.or(filters.join(','));
        } else {
          query = query.eq('category', catName);
        }
      }

      // Apply selected category/subcategory filter
      if (filterState.selectedSubcategory) {
        query = query.eq('subcategory', filterState.selectedSubcategory);
      } else if (filterState.selectedCategory && filterState.selectedCategory !== 'all') {
        // Look up category from dataState.categories first (for dynamically built categories)
        const categoryFromState = dataState.categories.find(c => c.id === filterState.selectedCategory);
        const catName = categoryFromState?.name || getCategoryNameFromId(filterState.selectedCategory);

        // If category has subcategories, include products from all subcategories
        if (categoryFromState?.subcategories?.length) {
          // Filter: category = catName OR subcategory in (subcategories)
          const subcatList = categoryFromState.subcategories.map(s => `"${s}"`).join(',');
          query = query.or(`category.eq.${catName},subcategory.in.(${subcatList})`);
        } else {
          query = query.eq('category', catName);
        }
      }

      // Apply distance filter (only if not viewing a specific wholesaler's inventory)
      // Filter products to only show those from sellers within the distanceFilter radius
      // No location and we have already finished trying to get one: the
      // distance rule cannot be applied, so return nothing rather than every
      // product in the database. The wholesaler-inventory view is exempt -
      // that screen shows one specific seller the user already navigated to.
      if (!userLocation && locationChecked && !isWholesalerId) {
        console.log('[CategoryProducts] No location available, showing no products');
        query = query.in('seller_id', [NO_NEARBY_SELLER_SENTINEL]);
      }

      if (userLocation && !isWholesalerId) {
        try {
          // Get nearby wholesalers and manufacturers within distance range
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

          const nearbySellerIds: string[] = [];

          // Add wholesaler IDs
          if (!wholesalersResult.error && wholesalersResult.data) {
            nearbySellerIds.push(...wholesalersResult.data.map((seller: any) => seller.user_id));
          }

          // Add manufacturer IDs
          if (!manufacturersResult.error && manufacturersResult.data) {
            nearbySellerIds.push(...manufacturersResult.data.map((seller: any) => seller.user_id));
          }

          // Remember each seller's distance for the "Seller, 1.2 km" line on the tiles.
          [...(wholesalersResult.data || []), ...(manufacturersResult.data || [])].forEach((seller: any) => {
            const km = Number(seller?.distance);
            if (seller?.user_id && isFinite(km)) sellerDistanceRef.current[seller.user_id] = km;
          });

          // Only treat an empty list as "nothing nearby" when both RPCs
          // actually succeeded. A failed RPC must not be mistaken for
          // "no sellers in range".
          const nearbyLookupFailed = !!wholesalersResult.error || !!manufacturersResult.error;

          if (nearbyLookupFailed) {
            console.warn(
              '[CategoryProducts] Nearby seller lookup failed, cannot apply distance filter:',
              wholesalersResult.error || manufacturersResult.error
            );
          } else {
            // Filter to nearby sellers only. When the list is empty the user's
            // location is known and nothing is in range, so we filter on a
            // sentinel id that matches no seller, yielding zero products.
            // Previously this fell through with no filter at all, which showed
            // every product in the database and let users order from sellers
            // 100+ km away.
            if (nearbySellerIds.length === 0) {
              console.log('[CategoryProducts] No sellers within', distanceFilter, 'km. Showing no products.');
            }
            query = query.in(
              'seller_id',
              nearbySellerIds.length > 0 ? nearbySellerIds : [NO_NEARBY_SELLER_SENTINEL]
            );
          }
        } catch (error) {
          console.error('[CategoryProducts] Error fetching nearby sellers:', error);
          // Continue without distance filter if there's an error
        }
      }

      // Pagination
      const start = page * PRODUCTS_PER_PAGE;
      const end = start + PRODUCTS_PER_PAGE - 1;
      query = query.order('name').range(start, end);

      // Execute queries in parallel
      const [productsResult, wholesalerName] = await withTimeout(
        Promise.all([query, wholesalerNamePromise]),
        20000
      );

      // PGRST103 ("Requested range not satisfiable") means the requested offset
      // is past the end of the result set - i.e. there is no further page. That
      // is a normal boundary condition, not a failure, so treat it as "no more
      // products" instead of throwing. The guard in loadMoreProducts should stop
      // this happening, but a stale count or a concurrent delete can still race.
      if (productsResult.error?.code === 'PGRST103') {
        console.log('[CategoryProducts] Requested page is past the end; no more products.');
        setUiState(prev => ({
          ...prev,
          loading: false,
          isLoadingMore: false,
          isRefreshing: false,
          hasMoreProducts: false,
        }));
        return;
      }

      if (productsResult.error) throw productsResult.error;

      const { data: products, count: totalCount } = productsResult;

      console.log('[CategoryProducts] Products fetched:', {
        count: products?.length || 0,
        totalCount,
        sampleProducts: products?.slice(0, 2).map(p => ({ id: p.id, name: p.name, category: p.category }))
      });

      // Fetch seller details for all unique seller IDs (if not wholesaler view)
      let sellerDetailsMap: Record<string, { business_name: string; seller_type: string }> = {};
      if (!isWholesalerId && products && products.length > 0) {
        const uniqueSellerIds = [...new Set(products.map(p => p.seller_id).filter(Boolean))];
        if (uniqueSellerIds.length > 0) {
          try {
            const { data: sellers } = await supabase
              .from('seller_details')
              .select('user_id, business_name, seller_type')
              .in('user_id', uniqueSellerIds);

            if (sellers) {
              sellers.forEach(seller => {
                sellerDetailsMap[seller.user_id] = {
                  business_name: seller.business_name || 'Unknown Seller',
                  seller_type: seller.seller_type || 'wholesaler'
                };
              });
            }
          } catch (error) {
            console.error('Error fetching seller details:', error);
          }
        }
      }

      // Transform products
      const transformedProducts: Product[] = (products || []).map(p => {
        // For wholesaler view, use the fetched wholesaler name (or cached value from previous load)
        // For category view, use seller details from map
        const effectiveWholesalerName = wholesalerName || dataState.wholesalerName;
        const sellerInfo = isWholesalerId
          ? { business_name: effectiveWholesalerName || 'Unknown Seller', seller_type: 'wholesaler' }
          : (sellerDetailsMap[p.seller_id] || { business_name: 'Unknown Seller', seller_type: 'wholesaler' });

        return {
          ...p,
          seller_details: sellerInfo,
          image_url: p.image_url || DEFAULT_IMAGE,
        };
      });

      // Translate if not English (in background for non-blocking UI)
      // Note: Product names should NOT be translated - they are brand names/proper nouns
      let finalProducts = transformedProducts;
      if (currentLanguage !== 'en' && transformedProducts.length > 0) {
        try {
          // Only translate brand field, not product names
          finalProducts = await translateArrayFields(transformedProducts, ['brand'], currentLanguage);
        } catch {
          // Translation failed, use original
        }
      }

      // Extract brands from current products
      const brands = extractBrands(finalProducts);

      // Build categories from ALL products on initial load or after refresh
      // Categories need to be rebuilt when categoriesLoadedRef is false (fresh load or refresh)
      const shouldBuildCategories = shouldShowWholesalerView && isInitialLoad && !categoriesLoadedRef.current && isWholesalerId;

      let categories: Category[] = SIDEBAR_CATEGORIES; // Default categories

      if (shouldBuildCategories && products?.length) {
        // Fetch ALL products (without category filter) to build complete category list
        const { data: allProducts } = await supabase
          .from('products')
          .select('category, subcategory')
          .eq('seller_id', id);

        if (allProducts?.length) {
          const catMap = new Map<string, Set<string>>();
          allProducts.forEach(p => {
            if (p.category) {
              const normalizedCat = p.category.trim();
              if (!catMap.has(normalizedCat)) catMap.set(normalizedCat, new Set());
              if (p.subcategory) catMap.get(normalizedCat)!.add(p.subcategory.trim());
            }
          });

          const structuredCats: Category[] = [{ id: 'all', name: 'All Products' }];
          const usedIds = new Set<string>(['all']);

          catMap.forEach((subs, catName) => {
            let catId = catName.toLowerCase().replace(/\s+/g, '-');
            let uniqueId = catId;
            let counter = 1;
            while (usedIds.has(uniqueId)) {
              uniqueId = `${catId}-${counter}`;
              counter++;
            }
            usedIds.add(uniqueId);

            structuredCats.push({
              id: uniqueId,
              name: catName,
              subcategories: Array.from(subs)
            });
          });
          categories = structuredCats;
        }
      }

      // Update state
      if (isInitialLoad) {
        setDataState(prev => ({
          products: finalProducts,
          // Only update categories if we built new ones, otherwise keep existing
          categories: shouldBuildCategories && categories.length > 1 ? categories : prev.categories,
          wholesalerName: wholesalerName || prev.wholesalerName,
          brands,
          totalCount: totalCount || 0,
        }));

        // Only cache on true first load (not category filter changes)
        if (shouldBuildCategories) {
          categoriesLoadedRef.current = true; // Mark categories as loaded
          setCache(cacheKey, {
            products: finalProducts,
            categories,
            wholesalerName,
            brands,
            totalCount: totalCount || 0,
            timestamp: Date.now(),
          });
        }
      } else {
        setDataState(prev => ({
          ...prev,
          products: [...prev.products, ...finalProducts],
        }));
      }

      setUiState(prev => ({
        ...prev,
        loading: false,
        isLoadingMore: false,
        currentPage: page,
        hasMoreProducts: (totalCount || 0) > (page + 1) * PRODUCTS_PER_PAGE,
      }));

      if (__DEV__) {
        console.log(`[CategoryProducts] Loaded ${finalProducts.length} products in ${Date.now() - startTime}ms`);
      }

    } catch (error) {
      console.error('[CategoryProducts] Error:', error);
      // A failed load is not "no products": the list shows an error with Retry.
      if (page === 0) {
        setLoadError(userFacingError(error, 'Could not load products. Please try again.'));
      }
      setUiState(prev => ({
        ...prev,
        loading: false,
        isLoadingMore: false,
        hasMoreProducts: false,
      }));
    } finally {
      isLoadingRef.current = false;
      initialLoadDoneRef.current = true;
    }
  }, [id, paramName, isWholesalerId, shouldShowWholesalerView, isCategoryId, isSubcategoryId, parentCategoryId, currentLanguage, filterState.selectedCategory, filterState.selectedSubcategory, dataState.categories, translateArrayFields, userLocation, locationChecked, distanceFilter]);

  // ============================================================================
  // EFFECTS
  // ============================================================================

  // Load translations when language changes
  useEffect(() => {
    const loadTranslations = async () => {
      try {
        if (!currentLanguage || currentLanguage === 'en') {
          setTranslations(originalTexts);
          return;
        }

        // Use batch translation for efficiency
        const keys = Object.keys(originalTexts);
        const values = Object.values(originalTexts);

        const translatedResults = await translationService.translateBatch(values, currentLanguage);

        const newTranslations: Record<string, string> = {};
        keys.forEach((key, index) => {
          newTranslations[key] = translatedResults[index]?.translatedText || originalTexts[key as keyof typeof originalTexts];
        });

        setTranslations(newTranslations as typeof originalTexts);
      } catch (error) {
        console.error('[CategoryProducts] Error loading translations:', error);
        setTranslations(originalTexts);
      }
    };

    loadTranslations();
  }, [currentLanguage]);

  // Initial load
  useEffect(() => {
    // Reset categories loaded flag when navigating to a new screen
    categoriesLoadedRef.current = false;
    initialLoadDoneRef.current = false;

    loadData(0, false);

    // Load wishlist in background (non-blocking)
    setTimeout(() => loadWishlist(), 500);

    return () => {
      abortControllerRef.current?.abort();
    };
  }, [id, type]);

  // Load the DB category tree that backs the horizontal nav.
  //
  // Skipped for seller-inventory views, which build their own list from the
  // seller's products in loadData.
  useEffect(() => {
    if (shouldShowWholesalerView) return;

    let cancelled = false;

    (async () => {
      try {
        const withSubs = await dynamicCategoryService.getCategoriesWithSubcategories();
        if (cancelled) return;

        // Wells in the rail show each category's own image (categoryImageSource).
        const images: Record<string, { image_url?: string | null; slug?: string | null }> = {};
        const subNames: Record<string, string> = {};
        withSubs.forEach(c => {
          images[c.name] = { image_url: c.image_url, slug: c.slug };
          (c.subcategories || []).forEach(sub => {
            images[sub.name] = { image_url: sub.image_url, slug: sub.slug };
            subNames[sub.id] = sub.name;
          });
        });
        setNavImages(images);
        setSubcategoryNameById(subNames);

        setNavCategories(
          withSubs.map(c => ({
            id: c.id,
            name: c.name,
            // The product query filters the free-text `products.subcategory`
            // column, so names are what the nav has to hand back on selection.
            subcategories: (c.subcategories || []).map(s => s.name),
          }))
        );
      } catch (error) {
        if (cancelled) return;
        // The nav degrades to the category row alone; browsing still works
        // through the route the user arrived on.
        console.warn('[CategoryProducts] Could not load categories for nav:', error);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [shouldShowWholesalerView]);

  // Re-seed the subcategory filter from the route.
  //
  // router.replace within the same [id] route can swap params without
  // remounting, so the useState initialiser is not enough. Keyed on the route
  // identity only, which means an in-place chip selection (no param change) is
  // left alone, while switching category correctly clears any subcategory that
  // belonged to the previous one.
  useEffect(() => {
    const fromRoute = paramSubcategoryName || null;
    setFilterState(prev =>
      prev.selectedSubcategory === fromRoute ? prev : { ...prev, selectedSubcategory: fromRoute }
    );
  }, [id, type, paramSubcategoryName]);

  // The retailer's shop location is fixed: captured during KYC and stored on
  // the profile. It is the authoritative location for distance filtering and
  // delivery, so it is read from profiles and never replaced by device GPS -
  // a retailer who travels must not start seeing a different set of sellers.
  // Changing it goes through the profile change request flow.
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
      } else {
        console.log('[CategoryProducts] No registered location on profile');
        setUserLocation(null);
      }
    } catch (error) {
      console.error('[CategoryProducts] Error fetching registered location:', error);
      setUserLocation(null);
    } finally {
      setLocationChecked(true);
    }
  }, [user?.id]);

  useEffect(() => {
    fetchUserLocation();
  }, [fetchUserLocation]);

  // Retry re-reads the stored location, it does not acquire a new one.
  const retryLocation = useCallback(async () => {
    setLocationChecked(false);
    await fetchUserLocation();
  }, [fetchUserLocation]);

  // Reload when category selection changes or category is clicked again
  useEffect(() => {
    if (initialLoadDoneRef.current) {
      loadData(0, true);
    }
  }, [filterState.selectedCategory, filterState.selectedSubcategory, filterState.categoryClickCount, loadData]);

  // Reload when distance filter changes (user adjusts the distance slider),
  // when a location arrives (so the radius gets applied), and also when we
  // conclusively fail to get one - otherwise products fetched during the
  // initial load, before the location resolved, would stay on screen
  // unfiltered.
  useEffect(() => {
    if (!initialLoadDoneRef.current) return;
    if (userLocation || locationChecked) {
      loadData(0, true);
    }
  }, [distanceFilter, userLocation, locationChecked, loadData]);

  // Handle back button. closeSearch is defined further down; the ref lets the
  // handler call the latest one without depending on it.
  const closeSearchRef = useRef<() => void>(() => {});
  useFocusEffect(
    useCallback(() => {
      const handler = BackHandler.addEventListener('hardwareBackPress', () => {
        if (modalState.filterVisible) {
          setModalState(prev => ({ ...prev, filterVisible: false }));
          return true;
        }
        if (modalState.sortVisible) {
          setModalState(prev => ({ ...prev, sortVisible: false }));
          return true;
        }
        if (modalState.brandVisible) {
          setModalState(prev => ({ ...prev, brandVisible: false }));
          return true;
        }
        // In-screen search open: Back closes the search first.
        if (isSearching) {
          closeSearchRef.current();
          return true;
        }
        // Opened with nothing behind it (e.g. from a notification): go Home
        // rather than closing the app.
        if (!router.canGoBack()) {
          router.replace('/(main)/home');
          return true;
        }
        // Otherwise let the navigator handle Back (keeps Android's predictive back).
        return false;
      });
      return () => handler.remove();
    }, [modalState, isSearching, router])
  );

  // ============================================================================
  // HANDLERS
  // ============================================================================
  // Add through the cart store (it runs the seller-distance check). Success
  // feedback is shown only after addToCart resolves; failures get a plain,
  // translated message.
  const addProductToCart = useCallback((product: Product, quantity: number, startX?: number, startY?: number) => {
    addToCart({
      uniqueId: '',
      product_id: product.id,
      name: product.name,
      price: product.price.toString(),
      image_url: typeof product.image_url === 'string' ? product.image_url : '',
      unit: product.unit,
      quantity,
      seller_id: product.seller_id,
      min_quantity: product.min_quantity,
    }).then(() => {
      // Flying item skipped under Reduce Motion (DESIGN.md "Motion").
      if (startX !== undefined && startY !== undefined && !isReducedMotion()) {
        addFlyingProduct({
          id: `${product.id}-${Date.now()}`,
          imageUrl: typeof product.image_url === 'string' ? product.image_url : '',
          startX,
          startY,
        });
      }
      showToast(translateNow('Item added to cart!'), 'success');
    }).catch((error: any) => {
      console.error('[CategoryProducts] addToCart failed:', error);
      warningHaptic();
      if (error?.message?.includes('Distance to')) {
        setDistanceError(error.message);
        setModalState(prev => ({ ...prev, distanceVisible: true }));
      } else {
        showToast(
          isSellerTooFarError(error) && error?.userMessage
            ? error.userMessage
            : userFacingError(error, 'Could not add to cart. Please try again.'),
          'error'
        );
      }
    });
  }, [addToCart, addFlyingProduct, showToast]);

  const handleQuantityChange = useCallback((productId: string, increment: boolean, incrementUnit: number, minQty: number) => {
    setQuantities(prev => ({
      ...prev,
      [productId]: Math.max(minQty, (prev[productId] || minQty) + (increment ? incrementUnit : -incrementUnit))
    }));
  }, []);

  const handleAddToCart = useCallback((product: Product, startX?: number, startY?: number) => {
    const quantity = quantities[product.id] || product.min_quantity;
    addProductToCart(product, quantity, startX, startY);
  }, [quantities, addProductToCart]);

  const handleProductPress = useCallback((productId: string) => {
    router.push(`/(main)/screens/product/${productId}`);
  }, [router]);

  const handleSearch = useCallback((text: string) => {
    setFilterState(prev => ({ ...prev, searchQuery: text }));
    if (!text) setIsSearching(false);
  }, []);

  const loadMoreProducts = useCallback(() => {
    // `hasMoreProducts` starts optimistically true, before any count is known.
    // FlatList fires onEndReached during initial layout whenever the content is
    // shorter than the viewport - which is always the case for an empty list -
    // so without the length check this requested page 1 (.range(20, 39)) against
    // a category that returned zero rows. PostgREST answers that with
    // PGRST103 "Requested range not satisfiable", surfacing as an error toast on
    // what is really just an empty category.
    if (dataState.products.length === 0) return;

    if (!uiState.isLoadingMore && uiState.hasMoreProducts && !uiState.loading) {
      loadData(uiState.currentPage + 1, false);
    }
  }, [
    dataState.products.length,
    uiState.isLoadingMore,
    uiState.hasMoreProducts,
    uiState.loading,
    uiState.currentPage,
    loadData,
  ]);

  // Pull-to-refresh handler
  const handleRefresh = useCallback(async () => {
    setUiState(prev => ({ ...prev, isRefreshing: true }));

    // Clear cache for this screen to force fresh data from database
    const cacheKey = getCacheKey(id || '', isWholesalerId ? id : undefined);
    dataCache.delete(cacheKey);

    // Reset flags to allow rebuilding categories but keep current selection
    categoriesLoadedRef.current = false;
    initialLoadDoneRef.current = false;

    // Reset pagination but keep current filters (category, subcategory, etc.)
    setUiState(prev => ({
      ...prev,
      currentPage: 0,
      hasMoreProducts: true,
    }));

    // Clear current products to show loading state, but keep categories
    setDataState(prev => ({
      ...prev,
      products: [],
      totalCount: 0,
    }));

    // Reload data from database with current filter selection
    await loadData(0, true);

    // Also refresh wishlist in background
    loadWishlist();

    setUiState(prev => ({ ...prev, isRefreshing: false }));
  }, [id, isWholesalerId, loadData, loadWishlist]);

  /**
   * Switching category is a navigation, not a filter change.
   *
   * loadData applies the route's own category filter (the isCategoryId /
   * isSubcategoryId branches) AND the filterState selection. Pointing
   * selectedCategory at a different category while the route still pins the
   * original one intersects two disjoint filters, so the list comes back empty.
   * Navigating replaces the route filter instead of fighting it.
   *
   * Seller-inventory views are exempt: they scope by seller_id only, so there is
   * no route category filter to conflict with, and filtering in place avoids a
   * screen transition.
   */
  const handleSelectCategory = useCallback(
    (categoryId: string) => {
      if (shouldShowWholesalerView) {
        setFilterState(prev => ({
          ...prev,
          selectedCategory: categoryId,
          selectedSubcategory: null,
          categoryClickCount: prev.categoryClickCount + 1,
        }));
        return;
      }

      if (categoryId === ALL_CATEGORIES_KEY) {
        // On a category route the query builder always scopes to one category,
        // so "All" belongs on the browse grid rather than here.
        router.replace('/(main)/screens/categories');
        return;
      }

      const target = navCategories.find(c => c.id === categoryId);
      const query = new URLSearchParams({ type: 'category', name: target?.name ?? '' });
      // replace, not push: hopping across five categories should not leave five
      // screens on the stack for the back button to walk through.
      router.replace(`/(main)/screens/category/${categoryId}?${query.toString()}`);
    },
    [shouldShowWholesalerView, navCategories, router]
  );

  const handleSelectSubcategory = useCallback(
    (subcategoryName: string | null) => {
      // A type=subcategory route pins subcategory_id, so choosing a sibling here
      // would AND two different subcategories together. Move up to the parent
      // category route and carry the choice across as a filter.
      if (isSubcategoryId && parentCategoryId) {
        const parent = navCategories.find(c => c.id === parentCategoryId);
        const query = new URLSearchParams({ type: 'category', name: parent?.name ?? '' });
        if (subcategoryName) query.set('subcategory_name', subcategoryName);
        router.replace(`/(main)/screens/category/${parentCategoryId}?${query.toString()}`);
        return;
      }

      // Category routes and seller views filter in place - no navigation, so the
      // grid updates without a screen transition. This is the common path.
      setFilterState(prev => ({
        ...prev,
        selectedSubcategory: subcategoryName,
        categoryClickCount: prev.categoryClickCount + 1,
      }));
    },
    [isSubcategoryId, parentCategoryId, navCategories, router]
  );

  const toggleBrandFilter = useCallback((brand: string) => {
    setFilterState(prev => ({
      ...prev,
      selectedBrands: prev.selectedBrands.includes(brand)
        ? prev.selectedBrands.filter(b => b !== brand)
        : [...prev.selectedBrands, brand]
    }));
  }, []);

  // ============================================================================
  // RENDER FUNCTIONS
  // ============================================================================
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  // Effective text scale: the app's text-size setting times the phone's font size.
  const textScale = useFontScale() * PixelRatio.getFontScale();

  // Pack-tile cart wiring: Add puts the minimum quantity in (through
  // addProductToCart, so the seller-distance check, toast and flying item stay
  // the same); the stepper moves the cart line by one and removes it below the
  // minimum.
  const handleTileAdd = useCallback((product: Product, startX?: number, startY?: number) => {
    const qty = quantities[product.id] || product.min_quantity || 1;
    addProductToCart(product, qty, startX, startY);
  }, [quantities, addProductToCart]);

  const handleTileStep = useCallback((product: Product, delta: 1 | -1) => {
    const current = getCartQuantity(product.id);
    if (current <= 0) return;
    const min = Math.max(1, Number(product.min_quantity) || 1);
    const next = current + delta;
    handleUpdateCartQuantity(product.id, next < min ? 0 : next);
  }, [getCartQuantity, handleUpdateCartQuantity]);

  // Seller line on a tile opens that seller's products (as it did before the redesign).
  const handleSellerOpen = useCallback((sellerId: string) => {
    router.push(`/(main)/screens/category/${sellerId}`);
  }, [router]);
  const handleWishlistToggle = useCallback((product: Product, add: boolean) => {
    tapHaptic();
    if (add) {
      addToWishlist(product as any);
    } else {
      removeFromWishlist(product.id);
    }
  }, [addToWishlist, removeFromWishlist]);

  const sellerLineFor = useCallback((product: Product): string | null => {
    const name = product.seller_details?.business_name;
    if (!name || name === 'Unknown Seller') return null;
    const km = sellerDistanceRef.current[product.seller_id];
    if (km === undefined || isWholesalerId) return name;
    return `${name}, ${km < 10 ? km.toFixed(1) : Math.round(km)} ${translations.km}`;
  }, [isWholesalerId, translations.km]);

  // ---------------------------------------------------------------------------
  // Left rail (sub-categories of the open category; the seller's own categories
  // on a seller view). Every well uses categoryImageSource.
  // ---------------------------------------------------------------------------
  const railImage = useCallback((name: string) => {
    const meta = navImages[name];
    return categoryImageSource({ name, slug: meta?.slug, image_url: meta?.image_url }, name);
  }, [navImages]);

  const rail = useMemo(() => {
    const items: CategoryRailItem[] = [];
    let selected: string | null = null;

    if (shouldShowWholesalerView) {
      items.push({ key: `cat:${ALL_CATEGORIES_KEY}`, label: translations.all, image: ALL_CATEGORIES_IMAGE });
      navBarCategories.forEach(c => {
        if (c.id === ALL_CATEGORIES_KEY) return;
        items.push({ key: `cat:${c.id}`, label: translateCategoryOrSubcategory(c.name, true), image: railImage(c.name) });
        if (c.id === filterState.selectedCategory && c.subcategories?.length) {
          c.subcategories.forEach(sub =>
            items.push({ key: `sub:${sub}`, label: translateCategoryOrSubcategory(sub, false), image: railImage(sub), nested: true })
          );
        }
      });
      selected = navSelectedSubcategory ? `sub:${navSelectedSubcategory}` : `cat:${filterState.selectedCategory || ALL_CATEGORIES_KEY}`;
      return { items, selected };
    }

    const active = navCategories.find(c => c.id === navSelectedCategoryId);
    if (active && active.subcategories?.length) {
      items.push({ key: 'all-of-category', label: translations.all, image: railImage(active.name) });
      active.subcategories.forEach(sub =>
        items.push({ key: `sub:${sub}`, label: translateCategoryOrSubcategory(sub, false), image: railImage(sub) })
      );
      const routeSub = isSubcategoryId && id ? subcategoryNameById[id] : undefined;
      const sub = filterState.selectedSubcategory ?? routeSub ?? navSelectedSubcategory;
      selected = sub ? `sub:${sub}` : 'all-of-category';
    } else {
      navCategories.forEach(c =>
        items.push({ key: `cat:${c.id}`, label: translateCategoryOrSubcategory(c.name, true), image: railImage(c.name) })
      );
      selected = `cat:${navSelectedCategoryId}`;
    }
    if (items.length > 0) {
      items.push({ key: 'all-categories', label: translations.allCategories, image: ALL_CATEGORIES_IMAGE });
    }
    return { items, selected };
  }, [
    shouldShowWholesalerView,
    navBarCategories,
    navCategories,
    navSelectedCategoryId,
    navSelectedSubcategory,
    filterState.selectedCategory,
    filterState.selectedSubcategory,
    isSubcategoryId,
    id,
    subcategoryNameById,
    translations.all,
    translations.allCategories,
    translateCategoryOrSubcategory,
    railImage,
  ]);

  const handleRailSelect = useCallback((key: string) => {
    if (key === 'all-categories') {
      handleSelectCategory(ALL_CATEGORIES_KEY);
    } else if (key === 'all-of-category') {
      handleSelectSubcategory(null);
    } else if (key.startsWith('sub:')) {
      handleSelectSubcategory(key.slice(4));
    } else if (key.startsWith('cat:')) {
      handleSelectCategory(key.slice(4));
    }
  }, [handleSelectCategory, handleSelectSubcategory]);

  const showRail = rail.items.length > 0;
  // Two product cards per row (vertical layout). If the left rail would squeeze
  // the tiles below MIN_TILE_WIDTH (scaled with the text size), show the rail
  // as a chip strip above the grid instead, so the tiles get the full width.
  const tileWidthWithRail = Math.floor((windowWidth - CATEGORY_RAIL_WIDTH - LIST_PAD * 2 - COLUMN_GAP) / 2);
  const railAsStrip = showRail && tileWidthWithRail < MIN_TILE_WIDTH * textScale;
  const paneWidth = windowWidth - (showRail && !railAsStrip ? CATEGORY_RAIL_WIDTH : 0) - LIST_PAD * 2;
  const tileWidth = Math.floor((paneWidth - COLUMN_GAP) / 2);

  const renderProductItem = useCallback(({ item }: { item: Product }) => {
    if (item.isSpacer) return null;
    if (item.isSkeleton) {
      // Quiet placeholder in the tile's shape: nothing moves.
      return <View style={[styles.tilePlaceholder, { width: tileWidth }]} />;
    }
    return (
      <CategoryPackRow
        product={item}
        width={tileWidth}
        quantity={getCartQuantity(item.id)}
        sellerLine={sellerLineFor(item)}
        inWishlist={isInWishlist(item.id)}
        wishlistLabels={{ add: translations.addToWishlist, remove: translations.removeFromWishlist }}
        onPress={handleProductPress}
        onAdd={handleTileAdd}
        onStep={handleTileStep}
        onToggleWishlist={handleWishlistToggle}
        onSellerPress={isWholesalerId ? undefined : handleSellerOpen}
      />
    );
  }, [tileWidth, getCartQuantity, sellerLineFor, isInWishlist, translations.addToWishlist, translations.removeFromWishlist, handleProductPress, handleTileAdd, handleTileStep, handleWishlistToggle]);

  // Single column; placeholder tiles while the first page or the next page loads.
  const listData = useMemo(() => {
    let items: Product[] = filteredProducts;
    if (uiState.loading && items.length === 0 && !loadError) {
      items = Array.from({ length: 4 }, (_, i) => ({ id: `skeleton-first-${i}`, isSkeleton: true } as Product));
    } else if (uiState.isLoadingMore) {
      items = [
        ...items,
        ...Array.from({ length: 2 }, (_, i) => ({ id: `skeleton-${i}`, isSkeleton: true } as Product)),
      ];
    }
    return items;
  }, [filteredProducts, uiState.loading, uiState.isLoadingMore, loadError]);

  const hasClientFilter = filterState.selectedBrands.length > 0 || !!filterState.searchQuery;
  const itemCount = hasClientFilter ? filteredProducts.length : dataState.totalCount;
  const subtitle = uiState.loading || itemCount <= 0
    ? null
    : userLocation && !isWholesalerId
      ? (itemCount === 1 ? translations.itemWithin : translations.itemsWithin).replace('{count}', String(itemCount)).replace('{km}', String(distanceFilter))
      : (itemCount === 1 ? translations.itemCount : translations.itemsCount).replace('{count}', String(itemCount));

  const goBack = () => (router.canGoBack() ? router.back() : router.replace('/(main)/home'));
  const closeSearch = () => {
    handleSearch('');
    setIsSearching(false);
  };
  closeSearchRef.current = closeSearch;

  // ============================================================================
  // MAIN RENDER
  // ============================================================================
  return (
    <View style={styles.container}>
      {/* Saffron header ending in the awning (DESIGN.md, mockup "Category"). */}
      <View style={[styles.header, { paddingTop: insets.top + 4 }]}>
        <View style={styles.headerRow}>
          <Pressable
            onPress={goBack}
            style={styles.backButton}
            android_ripple={{ color: SF.cream2, borderless: true }}
            accessibilityRole="button"
            accessibilityLabel={translateNow('Go back')}
          >
            <MaterialCommunityIcons name="arrow-left" size={26} color={SF.cocoa} />
          </Pressable>
          {isSearching ? (
            <View style={styles.searchField}>
              <MaterialCommunityIcons name="magnify" size={22} color={SF.ink2} style={styles.searchIcon} />
              <ScaledTextInput
                style={styles.searchInput}
                placeholder={translations.searchProducts}
                placeholderTextColor={SF.ink2}
                value={filterState.searchQuery}
                onChangeText={handleSearch}
                returnKeyType="search"
                autoFocus
                accessibilityLabel={translations.searchProducts}
              />
            </View>
          ) : (
            <View style={styles.titleBlock}>
              <DisplayText style={styles.title} numberOfLines={2}>
                {translateCategoryOrSubcategory(categoryName, true)}
              </DisplayText>
              {!!subtitle && (
                <Text style={styles.subtitle} numberOfLines={1}>
                  {subtitle}
                </Text>
              )}
            </View>
          )}
          <Pressable
            onPress={isSearching ? closeSearch : () => setIsSearching(true)}
            style={styles.roundButton}
            android_ripple={{ color: SF.cream2 }}
            accessibilityRole="button"
            accessibilityLabel={isSearching ? translations.clearSearch : translations.searchProducts}
          >
            <MaterialCommunityIcons name={isSearching ? 'close' : 'magnify'} size={24} color={SF.cocoa} />
          </Pressable>
        </View>
        <View style={styles.awning} pointerEvents="none">
          <Awning />
        </View>
      </View>

      {/* Filter / Sort / Brand */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.chipBar}
        contentContainerStyle={styles.chipRow}
      >
        <FilterChip
          label={translations.filter}
          icon="filter-variant"
          active={filterState.selectedBrands.length > 0}
          onPress={() => setModalState(prev => ({ ...prev, filterVisible: true }))}
        />
        <FilterChip
          label={translations.sort}
          icon="sort"
          active={filterState.sortBy !== 'popularity'}
          onPress={() => setModalState(prev => ({ ...prev, sortVisible: true }))}
        />
        <FilterChip
          label={
            filterState.selectedBrands.length === 1
              ? filterState.selectedBrands[0]
              : translations.brand
          }
          trailingIcon="chevron-down"
          active={filterState.selectedBrands.length > 0}
          onPress={() => setModalState(prev => ({ ...prev, brandVisible: true }))}
        />
      </ScrollView>

      {railAsStrip && (
        <CategoryRail
          layout="strip"
          items={rail.items}
          selectedKey={rail.selected}
          onSelect={handleRailSelect}
          accessibilityLabel={translations.subcategories}
        />
      )}
      <View style={styles.split}>
        {showRail && !railAsStrip && (
          <CategoryRail
            items={rail.items}
            selectedKey={rail.selected}
            onSelect={handleRailSelect}
            bottomInset={BOTTOM_CLEARANCE}
            accessibilityLabel={translations.subcategories}
          />
        )}
        <FlatList
          style={styles.list}
          data={listData}
          renderItem={renderProductItem}
          numColumns={2}
          columnWrapperStyle={styles.columnRow}
          keyExtractor={(item, index) => item.isSkeleton ? `skeleton-${index}` : `${item.id}-${index}`}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.productsList}
          ItemSeparatorComponent={TileGap}
          onEndReached={loadMoreProducts}
          onEndReachedThreshold={0.3}
          onScroll={handleScroll}
          scrollEventThrottle={16}
          // Performance optimizations
          removeClippedSubviews={true}
          maxToRenderPerBatch={6}
          windowSize={5}
          initialNumToRender={6}
          updateCellsBatchingPeriod={50}
          refreshControl={
            <RefreshControl
              refreshing={uiState.isRefreshing}
              onRefresh={handleRefresh}
              colors={[SF.awning]}
              tintColor={SF.awning}
              title={translations.pullToRefresh}
              titleColor={SF.ink2}
            />
          }
          ListEmptyComponent={
            // A failed load is not "no products": say so and offer Retry.
            loadError && filteredProducts.length === 0 ? (
              <View style={styles.emptyContainer}>
                <MaterialCommunityIcons name="wifi-off" size={40} color={SF.ink2} />
                <Text style={styles.emptyText}>{loadError}</Text>
                <PrimaryButton label={translateNow('Retry')} onPress={() => loadData(0, true)} />
              </View>
            ) : !userLocation && locationChecked && !isWholesalerId ? (
              // Location unknown: products are distance gated, so there is
              // nothing we can legitimately show. Say so and offer a retry.
              <View style={styles.emptyContainer}>
                <View style={styles.emptyWell}>
                  <MaterialCommunityIcons name="map-marker-outline" size={32} color={SF.awning} />
                </View>
                <Text style={styles.emptyText}>{translateNow('Location not detected. Please retry.')}</Text>
                <Text style={styles.emptySubtext}>
                  {translateNow('Your shop location is needed to show products from sellers near you. You can update it from your profile.')}
                </Text>
                <PrimaryButton label={translateNow('Retry')} onPress={retryLocation} />
              </View>
            ) : (
              <View style={styles.emptyContainer}>
                <View style={styles.emptyWell}>
                  <MaterialCommunityIcons name="package-variant" size={32} color={SF.awning} />
                </View>
                <Text style={styles.emptyText}>{translations.noProducts}</Text>
                <Text style={styles.emptySubtext}>
                  {isSearching
                    ? `${translations.noProducts} "${filterState.searchQuery}"`
                    : translations.tryDifferentFilter}
                </Text>
              </View>
            )
          }
        />
      </View>

      {/* Filter Modal */}
      <Portal>
        <Modal
          visible={modalState.filterVisible}
          onDismiss={() => setModalState(prev => ({ ...prev, filterVisible: false }))}
          contentContainerStyle={styles.modalContainer}
        >
          <View style={styles.modalHeader}>
            <DisplayText style={styles.modalTitle}>{translations.filter}</DisplayText>
            <IconButton
              icon="close"
              size={24}
              iconColor={SF.cocoa}
              onPress={() => setModalState(prev => ({ ...prev, filterVisible: false }))}
              accessibilityLabel={translateNow('Close')}
            />
          </View>

          <ScrollView style={styles.modalContent}>
            <Text style={styles.filterSectionTitle}>{translations.priceRange}</Text>
            <View style={styles.priceRangeContainer}>
              <Text style={styles.priceRangeText}>₹{filterState.priceRange[0]} - ₹{filterState.priceRange[1]}</Text>
            </View>

            <Text style={styles.filterSectionTitle}>{translations.brands}</Text>
            {dataState.brands.map(brand => (
              <Checkbox.Item
                key={brand}
                label={brand}
                color={SF.awning}
                labelStyle={styles.optionLabel}
                status={filterState.selectedBrands.includes(brand) ? 'checked' : 'unchecked'}
                onPress={() => toggleBrandFilter(brand)}
              />
            ))}
          </ScrollView>

          <View style={styles.modalFooter}>
            <PrimaryButton
              label={translations.apply}
              onPress={() => setModalState(prev => ({ ...prev, filterVisible: false }))}
              style={styles.footerButton}
            />
          </View>
        </Modal>
      </Portal>

      {/* Sort Modal */}
      <Portal>
        <Modal
          visible={modalState.sortVisible}
          onDismiss={() => setModalState(prev => ({ ...prev, sortVisible: false }))}
          contentContainerStyle={styles.modalContainer}
        >
          <View style={styles.modalHeader}>
            <DisplayText style={styles.modalTitle}>{translations.sortBy}</DisplayText>
            <IconButton
              icon="close"
              size={24}
              iconColor={SF.cocoa}
              onPress={() => setModalState(prev => ({ ...prev, sortVisible: false }))}
              accessibilityLabel={translateNow('Close')}
            />
          </View>

          <View style={styles.modalContent}>
            <RadioButton.Group
              onValueChange={value => {
                setFilterState(prev => ({ ...prev, sortBy: value }));
                setModalState(prev => ({ ...prev, sortVisible: false }));
              }}
              value={filterState.sortBy}
            >
              <RadioButton.Item label={translations.popularity} value="popularity" color={SF.awning} labelStyle={styles.optionLabel} />
              <RadioButton.Item label={translations.priceLowToHigh} value="price_low_high" color={SF.awning} labelStyle={styles.optionLabel} />
              <RadioButton.Item label={translations.priceHighToLow} value="price_high_low" color={SF.awning} labelStyle={styles.optionLabel} />
              <RadioButton.Item label={translations.nameAZ} value="name_a_z" color={SF.awning} labelStyle={styles.optionLabel} />
              <RadioButton.Item label={translations.nameZA} value="name_z_a" color={SF.awning} labelStyle={styles.optionLabel} />
            </RadioButton.Group>
          </View>
        </Modal>
      </Portal>

      {/* Brand Modal */}
      <Portal>
        <Modal
          visible={modalState.brandVisible}
          onDismiss={() => setModalState(prev => ({ ...prev, brandVisible: false }))}
          contentContainerStyle={styles.modalContainer}
        >
          <View style={styles.modalHeader}>
            <DisplayText style={styles.modalTitle}>{translations.selectBrand}</DisplayText>
            <IconButton
              icon="close"
              size={24}
              iconColor={SF.cocoa}
              onPress={() => setModalState(prev => ({ ...prev, brandVisible: false }))}
              accessibilityLabel={translateNow('Close')}
            />
          </View>

          <ScrollView style={styles.modalContent}>
            {dataState.brands.map(brand => (
              <Checkbox.Item
                key={brand}
                label={brand}
                color={SF.awning}
                labelStyle={styles.optionLabel}
                status={filterState.selectedBrands.includes(brand) ? 'checked' : 'unchecked'}
                onPress={() => toggleBrandFilter(brand)}
              />
            ))}
          </ScrollView>

          <View style={styles.modalFooter}>
            <SecondaryButton
              label={translations.clearFilters}
              onPress={() => setFilterState(prev => ({ ...prev, selectedBrands: [] }))}
              style={styles.footerButton}
            />
            <PrimaryButton
              label={translations.apply}
              onPress={() => setModalState(prev => ({ ...prev, brandVisible: false }))}
              style={styles.footerButton}
            />
          </View>
        </Modal>
      </Portal>

      {/* Distance Manager Modal */}
      <CartDistanceManager
        visible={modalState.distanceVisible}
        onDismiss={() => setModalState(prev => ({ ...prev, distanceVisible: false }))}
        errorMessage={distanceError}
      />
    </View>
  );
}

// ============================================================================
// PIECES
// ============================================================================
function TileGap() {
  return <View style={styles.tileGap} />;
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

/**
 * One product row: a PackTile plus a wishlist heart on its image well. The row
 * is measured on Add so the flying item starts from the tile.
 */
interface CategoryPackRowProps {
  product: Product;
  width: number;
  quantity: number;
  sellerLine: string | null;
  inWishlist: boolean;
  wishlistLabels: { add: string; remove: string };
  onPress: (productId: string) => void;
  onAdd: (product: Product, startX?: number, startY?: number) => void;
  onStep: (product: Product, delta: 1 | -1) => void;
  onToggleWishlist: (product: Product, add: boolean) => void;
  /** Open the seller's products (omit on a single seller's screen). */
  onSellerPress?: (sellerId: string) => void;
}
const CategoryPackRow = React.memo(function CategoryPackRow({
  product,
  width,
  quantity,
  sellerLine,
  inWishlist,
  wishlistLabels,
  onPress,
  onAdd,
  onStep,
  onToggleWishlist,
  onSellerPress,
}: CategoryPackRowProps) {
  const rowRef = useRef<View>(null);
  const min = Math.max(1, Number(product.min_quantity) || 1);
  // Availability from status and stock together (either can be stale).
  const stock = product.stock_available ?? product.stock_quantity ?? null;
  const unavailable =
    (product.status || '').toLowerCase() === 'out_of_stock' ||
    (stock !== null && Number(stock) < min);
  const imageUrl = typeof product.image_url === 'string' ? product.image_url : null;
  const mrp = (product as any).mrp;

  const handleAdd = () => {
    const node = rowRef.current;
    if (!node || typeof node.measureInWindow !== 'function') {
      onAdd(product);
      return;
    }
    node.measureInWindow((x, y, w, h) => onAdd(product, x + w - 70, y + h - 40));
  };

  return (
    <View ref={rowRef} collapsable={false} style={{ width }}>
      <PackTile
        layout="vertical"
        style={{ flex: 1 }}
        width={width}
        name={product.name}
        price={Number(product.price || 0)}
        mrp={typeof mrp === 'number' ? mrp : mrp ? Number(mrp) : null}
        unit={product.unit}
        sellerLine={sellerLine}
        minQuantity={min}
        imageUrl={imageUrl}
        pictogram={pictogramFor(`${product.category || ''} ${product.subcategory || ''} ${product.name || ''}`)}
        quantity={quantity}
        unavailable={unavailable}
        onPress={() => onPress(product.id)}
        onAdd={handleAdd}
        onIncrement={() => onStep(product, 1)}
        onDecrement={() => onStep(product, -1)}
        onSellerPress={onSellerPress && product.seller_id ? () => onSellerPress(product.seller_id) : undefined}
        accessory={
          <Pressable
            onPress={() => onToggleWishlist(product, !inWishlist)}
            hitSlop={8}
            android_ripple={{ color: SF.cream2, borderless: true }}
            style={styles.heart}
            accessibilityRole="button"
            accessibilityLabel={inWishlist ? wishlistLabels.remove : wishlistLabels.add}
            accessibilityState={{ selected: inWishlist }}
          >
            <MaterialCommunityIcons name={inWishlist ? 'heart' : 'heart-outline'} size={20} color={SF.awning} />
          </Pressable>
        }
      />
    </View>
  );
});

// ============================================================================
// STYLES
// ============================================================================
const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: SF.paper,
  },
  header: {
    backgroundColor: SF.saffron,
    paddingLeft: 4,
    paddingRight: 8,
    paddingBottom: 12,
    zIndex: 2,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: MIN_TOUCH,
  },
  backButton: {
    width: MIN_TOUCH,
    height: MIN_TOUCH,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleBlock: {
    flex: 1,
    paddingVertical: 2,
  },
  title: {
    fontSize: 21,
    lineHeight: 25,
    color: SF.cocoa,
  },
  subtitle: {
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
    marginLeft: 'auto',
  },
  searchField: {
    flex: 1,
    minHeight: MIN_TOUCH,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: SF.paper,
    borderRadius: RADIUS.md,
    paddingHorizontal: 10,
    marginRight: 4,
  },
  searchIcon: {
    marginRight: 6,
  },
  searchInput: {
    flex: 1,
    minHeight: 44,
    fontSize: 16,
    paddingVertical: 6,
    paddingHorizontal: 0,
    color: SF.cocoa,
  },
  awning: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: -13,
  },
  chipBar: {
    flexGrow: 0,
    borderBottomWidth: 1,
    borderBottomColor: SF.line,
  },
  chipRow: {
    paddingTop: 13 + SPACE.sm,
    paddingBottom: SPACE.sm,
    paddingHorizontal: SPACE.md,
    gap: SPACE.sm,
    alignItems: 'center',
  },
  split: {
    flex: 1,
    flexDirection: 'row',
  },
  list: {
    flex: 1,
  },
  columnRow: {
    columnGap: COLUMN_GAP,
    alignItems: 'stretch',
  },
  productsList: {
    paddingHorizontal: LIST_PAD,
    paddingTop: SPACE.md,
    paddingBottom: BOTTOM_CLEARANCE,
    flexGrow: 1,
  },
  tileGap: {
    height: SPACE.md,
  },
  tilePlaceholder: {
    minHeight: 128,
    borderRadius: RADIUS.lg,
    backgroundColor: SF.wash,
  },
  heart: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: SF.paper,
    borderWidth: 1,
    borderColor: SF.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryButton: {
    minHeight: 52,
    minWidth: 160,
    marginTop: SPACE.lg,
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
    minWidth: 120,
    marginTop: SPACE.lg,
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
  emptyContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACE.lg,
    paddingVertical: 40,
  },
  emptyWell: {
    width: 64,
    height: 64,
    borderRadius: RADIUS.xl,
    backgroundColor: SF.cream,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: SPACE.md,
  },
  emptyText: {
    fontSize: 17,
    lineHeight: 23,
    fontWeight: '600',
    color: SF.cocoa,
    textAlign: 'center',
    marginTop: SPACE.sm,
  },
  emptySubtext: {
    fontSize: 14,
    lineHeight: 19,
    color: SF.ink2,
    textAlign: 'center',
    marginTop: SPACE.xs,
  },
  modalContainer: {
    backgroundColor: SF.paper,
    margin: 20,
    borderRadius: RADIUS.xl,
    maxHeight: '80%',
    overflow: 'hidden',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingLeft: SPACE.lg,
    paddingRight: SPACE.xs,
    paddingVertical: SPACE.xs,
    borderBottomWidth: 1,
    borderBottomColor: SF.line,
  },
  modalTitle: {
    fontSize: 20,
    lineHeight: 26,
    color: SF.cocoa,
    flex: 1,
  },
  modalContent: {
    padding: SPACE.sm,
    maxHeight: 400,
  },
  modalFooter: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    paddingHorizontal: SPACE.lg,
    paddingBottom: SPACE.lg,
    borderTopWidth: 1,
    borderTopColor: SF.line,
    gap: SPACE.md,
  },
  footerButton: {
    minWidth: 120,
  },
  optionLabel: {
    fontSize: 16,
    color: SF.ink,
  },
  filterSectionTitle: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '600',
    color: SF.cocoa,
    marginBottom: SPACE.sm,
    marginTop: SPACE.sm,
    paddingHorizontal: SPACE.sm,
  },
  priceRangeContainer: {
    padding: SPACE.md,
    backgroundColor: SF.wash,
    borderRadius: RADIUS.md,
    marginBottom: SPACE.lg,
    marginHorizontal: SPACE.sm,
  },
  priceRangeText: {
    fontSize: 16,
    color: SF.ink,
  },
});
