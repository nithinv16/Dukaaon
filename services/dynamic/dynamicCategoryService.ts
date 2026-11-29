/**
 * Dynamic Category Service
 * 
 * Manages categories and subcategories from database
 * instead of hardcoded constants
 */

import { supabase } from '../supabase/supabase';
import { supabaseConfig, supabaseAuthStorageKey } from '../../config/secrets';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  CANONICAL_CATEGORY_NAMES,
  CANONICAL_CATEGORY_SLUGS,
} from '../../constants/categories';

// Helper to get auth key
const SUPABASE_AUTH_KEY = supabaseAuthStorageKey;

interface Category {
  id: string;
  name: string;
  slug: string;
  image_url?: string;
  icon_url?: string;
  parent_id?: string;
  description?: string;
  display_order: number;
  is_active: boolean;
  metadata?: any;
}

interface Subcategory {
  id: string;
  category_id: string;
  name: string;
  slug: string;
  image_url?: string;
  display_order: number;
  is_active: boolean;
  metadata?: any;
}

class DynamicCategoryService {
  private categoriesCache: Category[] = [];
  private subcategoriesCache: Map<string, Subcategory[]> = new Map();
  private lastFetch: number = 0;
  private CACHE_DURATION = 10 * 60 * 1000; // 10 minutes

  // Key is versioned. Bumping it retires every previously persisted cache, which
  // is required whenever category UUIDs change: the old format was a bare array
  // with no timestamp that was returned unconditionally, so a device could serve
  // a pre-migration category list indefinitely. See getCategoriesFromStorage.
  private STORAGE_KEY = '@dynamic_categories_v2';

  // How long a persisted list may be served without revalidating. Past this the
  // network is preferred, but the stale copy is still used if the fetch fails --
  // offline browsing beats an empty category screen.
  private STORAGE_TTL = 24 * 60 * 60 * 1000; // 24 hours
  private isInitialized = false;
  private initPromise: Promise<void> | null = null;

  /**
   * Initialize the service - loads cache from AsyncStorage
   * Call this at app startup for fastest category loading
   */
  async initialize(): Promise<void> {
    if (this.isInitialized) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = this._doInitialize();
    return this.initPromise;
  }

  private async _doInitialize(): Promise<void> {
    try {
      const stored = await this.getCategoriesFromStorage();
      if (stored && stored.categories.length > 0) {
        // Seed the in-memory cache for instant first paint, but carry the real
        // savedAt through so isCacheValid() reflects actual age.
        //
        // This previously set lastFetch to `now - CACHE_DURATION / 2`, which
        // reported the cache as still valid regardless of how old it really was,
        // so getCategories() kept serving it instead of refreshing.
        this.categoriesCache = stored.categories;
        this.lastFetch = stored.savedAt;
        console.log(
          `[DynamicCategoryService] Initialized with ${stored.categories.length} cached categories ` +
            `(age ${Math.round((Date.now() - stored.savedAt) / 1000)}s)`
        );
      }
      this.isInitialized = true;
    } catch (error) {
      console.warn('[DynamicCategoryService] Failed to initialize from cache:', error);
      this.isInitialized = true;
    }
  }

  /**
   * Get cached categories synchronously (for instant UI)
   * Returns empty array if not cached - caller should also call getCategories() in background
   */
  getCategoriesSync(): Category[] {
    return this.categoriesCache;
  }

  /**
   * Fetch all active categories
   */
  async getCategories(forceRefresh: boolean = false): Promise<Category[]> {
    // Declared outside the try so the catch can fall back to it.
    let staleCategories: Category[] | null = null;

    try {
      // Return cache if valid
      if (!forceRefresh && this.isCacheValid() && this.categoriesCache.length > 0) {
        return this.categoriesCache;
      }

      // Persisted cache: serve it only while still fresh.
      //
      // This branch previously returned any stored list unconditionally, with no
      // timestamp check, so a device kept serving whatever it first cached. After
      // the taxonomy migration that meant the old category list with old UUIDs,
      // and CategoryGrid counts products by category_id -- every stale id matched
      // zero products, so the whole grid filtered itself down to nothing.
      //
      // A stale copy is still kept as a fallback for a failed fetch below.
      if (!forceRefresh) {
        const stored = await this.getCategoriesFromStorage();
        if (stored && stored.categories.length > 0) {
          if (Date.now() - stored.savedAt < this.STORAGE_TTL) {
            this.categoriesCache = stored.categories;
            this.lastFetch = stored.savedAt;
            return stored.categories;
          }
          staleCategories = stored.categories;
        }
      }

      // Fetch from database using direct fetch API
      console.log('[DynamicCategoryService] getCategories: Fetching from database...');

      const sessionStr = await AsyncStorage.getItem(SUPABASE_AUTH_KEY);
      let accessToken = '';
      if (sessionStr) {
        const sessionData = JSON.parse(sessionStr);
        accessToken = sessionData?.access_token || '';
      }

      if (!accessToken) {
        console.warn('[DynamicCategoryService] getCategories: No access token');
        return staleCategories ?? this.categoriesCache;
      }

      const response = await fetch(
        `${supabaseConfig.url}/rest/v1/categories?is_active=eq.true&parent_id=is.null&order=display_order.asc`,
        {
          method: 'GET',
          headers: {
            'apikey': supabaseConfig.anonKey,
            'Authorization': `Bearer ${accessToken}`,
            'Content-Type': 'application/json'
          }
        }
      );

      if (!response.ok) {
        console.error('[DynamicCategoryService] getCategories: Fetch failed');
        return staleCategories ?? this.categoriesCache;
      }

      const data = await response.json();
      console.log('[DynamicCategoryService] getCategories: Fetched', data?.length, 'categories');

      // An empty result is treated as a failed refresh rather than truth. The
      // categories table is never legitimately empty, so persisting [] here would
      // blank the category screen and then be re-served from storage.
      if (!Array.isArray(data) || data.length === 0) {
        console.warn('[DynamicCategoryService] getCategories: empty result, keeping previous list');
        return staleCategories ?? this.categoriesCache;
      }

      this.categoriesCache = data;
      this.lastFetch = Date.now();

      // Save to storage for offline access
      await this.saveCategoriesToStorage(this.categoriesCache);

      return this.categoriesCache;
    } catch (error: any) {
      console.error('[DynamicCategoryService] getCategories: Error:', error?.message);
      // Prefer a stale persisted list over nothing.
      return staleCategories ?? this.categoriesCache;
    }
  }

  /**
   * Get subcategories for a category
   */
  async getSubcategories(categoryId: string, forceRefresh: boolean = false): Promise<Subcategory[]> {
    try {
      // Return cache if valid
      if (!forceRefresh && this.subcategoriesCache.has(categoryId)) {
        return this.subcategoriesCache.get(categoryId) || [];
      }

      console.log('[DynamicCategoryService] getSubcategories: Fetching for categoryId:', categoryId);

      const sessionStr = await AsyncStorage.getItem(SUPABASE_AUTH_KEY);
      let accessToken = '';
      if (sessionStr) {
        const sessionData = JSON.parse(sessionStr);
        accessToken = sessionData?.access_token || '';
      }

      if (!accessToken) {
        console.warn('[DynamicCategoryService] getSubcategories: No access token');
        return this.subcategoriesCache.get(categoryId) || [];
      }

      const response = await fetch(
        `${supabaseConfig.url}/rest/v1/subcategories?category_id=eq.${categoryId}&is_active=eq.true&order=display_order.asc`,
        {
          method: 'GET',
          headers: {
            'apikey': supabaseConfig.anonKey,
            'Authorization': `Bearer ${accessToken}`,
            'Content-Type': 'application/json'
          }
        }
      );

      if (!response.ok) {
        console.error('[DynamicCategoryService] getSubcategories: Fetch failed');
        return this.subcategoriesCache.get(categoryId) || [];
      }

      const data = await response.json();
      console.log('[DynamicCategoryService] getSubcategories: Fetched', data?.length, 'subcategories');

      const subcategories = data || [];
      this.subcategoriesCache.set(categoryId, subcategories);

      return subcategories;
    } catch (error: any) {
      console.error('[DynamicCategoryService] getSubcategories: Error:', error?.message);
      return this.subcategoriesCache.get(categoryId) || [];
    }
  }

  /**
   * Get a single category by slug
   */
  async getCategoryBySlug(slug: string): Promise<Category | null> {
    try {
      console.log('[DynamicCategoryService] getCategoryBySlug: Checking slug:', slug);

      // Get access token for direct fetch
      const sessionStr = await AsyncStorage.getItem(SUPABASE_AUTH_KEY);
      let accessToken = '';
      if (sessionStr) {
        const sessionData = JSON.parse(sessionStr);
        accessToken = sessionData?.access_token || '';
      }

      if (!accessToken) {
        console.warn('[DynamicCategoryService] getCategoryBySlug: No access token');
        return null;
      }

      const response = await fetch(
        `${supabaseConfig.url}/rest/v1/categories?slug=eq.${encodeURIComponent(slug)}&is_active=eq.true&limit=1`,
        {
          method: 'GET',
          headers: {
            'apikey': supabaseConfig.anonKey,
            'Authorization': `Bearer ${accessToken}`,
            'Content-Type': 'application/json'
          }
        }
      );

      if (!response.ok) {
        console.warn('[DynamicCategoryService] getCategoryBySlug: Fetch failed');
        return null;
      }

      const data = await response.json();
      console.log('[DynamicCategoryService] getCategoryBySlug: Found', data?.length, 'results');
      return data && data.length > 0 ? data[0] : null;
    } catch (error: any) {
      console.error('[DynamicCategoryService] getCategoryBySlug: Error:', error?.message);
      return null;
    }
  }

  /**
   * Get a single category by ID
   */
  async getCategoryById(id: string): Promise<Category | null> {
    try {
      const { data, error } = await supabase
        .from('categories')
        .select('*')
        .eq('id', id)
        .eq('is_active', true)
        .single();

      if (error) throw error;
      return data;
    } catch (error) {
      console.error('Error fetching category by ID:', error);
      return null;
    }
  }

  /**
   * Search categories by name
   */
  async searchCategories(query: string): Promise<Category[]> {
    try {
      const { data, error } = await supabase
        .from('categories')
        .select('*')
        .eq('is_active', true)
        .ilike('name', `%${query}%`)
        .order('display_order', { ascending: true })
        .limit(20);

      if (error) throw error;
      return data || [];
    } catch (error) {
      console.error('Error searching categories:', error);
      return [];
    }
  }

  /**
   * Search subcategories by name across all categories
   */
  async searchSubcategories(query: string): Promise<Subcategory[]> {
    try {
      const { data, error } = await supabase
        .from('subcategories')
        .select('*')
        .eq('is_active', true)
        .ilike('name', `%${query}%`)
        .order('display_order', { ascending: true })
        .limit(20);

      if (error) throw error;
      return data || [];
    } catch (error) {
      console.error('Error searching subcategories:', error);
      return [];
    }
  }

  /**
   * Get all categories with their subcategories
   */
  async getCategoriesWithSubcategories(): Promise<(Category & { subcategories: Subcategory[] })[]> {
    try {
      const categories = await this.getCategories();

      const categoriesWithSubs = await Promise.all(
        categories.map(async (category) => {
          const subcategories = await this.getSubcategories(category.id);
          return {
            ...category,
            subcategories,
          };
        })
      );

      return categoriesWithSubs;
    } catch (error) {
      console.error('Error fetching categories with subcategories:', error);
      return [];
    }
  }

  /**
   * Get products count for each category
   */
  /**
   * Get product count for each category.
   *
   * One grouped request for every category. This previously issued one
   * `count: 'exact'` request PER category inside a Promise.all, so rendering the
   * category screen cost as many round trips as there are categories — each one
   * a separate COUNT over products. On a slow connection that is the difference
   * between one wait and twenty.
   *
   * @param sellerIds Optional seller scope. Passing the in-range sellers makes the
   *                  count agree with what tapping the category actually shows;
   *                  omitting it counts across all sellers.
   */
  async getCategoriesWithProductCount(
    sellerIds?: string[]
  ): Promise<(Category & { product_count: number })[]> {
    try {
      const categories = await this.getCategories();

      const { data, error } = await supabase.rpc('get_category_product_counts', {
        p_seller_ids: sellerIds && sellerIds.length > 0 ? sellerIds : null,
      });

      if (error) {
        // Counts are decoration; the category list is the content. Degrade to
        // zeroes rather than failing the screen, which is what the previous
        // per-category catch effectively did on error.
        console.warn(
          '[DynamicCategoryService] Category counts unavailable, returning categories without counts:',
          error.message
        );
        return categories.map(category => ({ ...category, product_count: 0 }));
      }

      // The RPC only returns categories that have at least one visible product,
      // so the payload stays proportional to what is actually in stock.
      const countsByCategoryId = new Map<string, number>(
        (data || []).map((row: { category_id: string; product_count: number | string }) => [
          row.category_id,
          Number(row.product_count) || 0,
        ])
      );

      return categories.map(category => ({
        ...category,
        product_count: countsByCategoryId.get(category.id) || 0,
      }));
    } catch (error) {
      console.error('Error fetching categories with product count:', error);
      return [];
    }
  }

  /**
   * Create a new category
   */
  async createCategory(name: string): Promise<Category | null> {
    try {
      console.log('[DynamicCategoryService] createCategory: Starting with name:', name);
      const slug = name.trim().toLowerCase().replace(/\s+/g, '-');

      // Check if exists first
      const existing = await this.getCategoryBySlug(slug);
      if (existing) {
        console.log('[DynamicCategoryService] createCategory: Category already exists');
        return existing;
      }

      // Top-level categories are a closed set.
      //
      // Free-text creation here is what produced the duplicate browsable
      // categories this taxonomy work had to clean up: 'Groceries',
      // 'food & groceries' and 'Food & Beverages' all existed side by side,
      // splitting the same products across three departments and making the
      // category screen unusable. Every new spelling a seller typed became a
      // new department.
      //
      // The canonical set in constants/categories.ts covers general trade
      // including lines not yet stocked, so a genuinely new department is rare
      // and should be a deliberate change (add it to the constant AND to the
      // seed migration), not a side effect of adding one product.
      //
      // Subcategories remain creatable via createSubcategory: they are scoped
      // to a parent, so they cannot fragment the top level.
      const isCanonical =
        CANONICAL_CATEGORY_SLUGS.includes(slug) ||
        CANONICAL_CATEGORY_NAMES.includes(name.trim().toLowerCase());

      if (!isCanonical) {
        console.warn(
          '[DynamicCategoryService] createCategory: refusing to create ' +
            `non-canonical category "${name}". Pick an existing category, or add ` +
            'it to constants/categories.ts and the taxonomy seed migration.'
        );
        return null;
      }

      // Get access token for direct fetch
      const sessionStr = await AsyncStorage.getItem(SUPABASE_AUTH_KEY);
      let accessToken = '';
      if (sessionStr) {
        const sessionData = JSON.parse(sessionStr);
        accessToken = sessionData?.access_token || '';
      }

      if (!accessToken) {
        console.warn('[DynamicCategoryService] createCategory: No access token');
        return null;
      }

      console.log('[DynamicCategoryService] createCategory: Using direct fetch API...');

      const response = await fetch(
        `${supabaseConfig.url}/rest/v1/categories`,
        {
          method: 'POST',
          headers: {
            'apikey': supabaseConfig.anonKey,
            'Authorization': `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
            'Prefer': 'return=representation'
          },
          body: JSON.stringify({
            name: name.trim(),
            slug,
            is_active: true,
            display_order: 999,
          })
        }
      );

      console.log('[DynamicCategoryService] createCategory: Response status:', response.status);

      if (!response.ok) {
        const errorText = await response.text();
        console.error('[DynamicCategoryService] createCategory: Error:', errorText);
        throw new Error(errorText);
      }

      const data = await response.json();
      console.log('[DynamicCategoryService] createCategory: Created successfully:', data[0]?.id);

      this.clearCache();
      return data[0] || data;
    } catch (error: any) {
      console.error('[DynamicCategoryService] createCategory: Error:', error?.message || error);
      return null;
    }
  }

  /**
   * Create a new subcategory
   */
  async createSubcategory(categoryId: string, name: string): Promise<Subcategory | null> {
    try {
      console.log('[DynamicCategoryService] createSubcategory: Starting with categoryId:', categoryId, 'name:', name);
      const slug = name.trim().toLowerCase().replace(/\s+/g, '-');

      // Get access token for direct fetch
      const sessionStr = await AsyncStorage.getItem(SUPABASE_AUTH_KEY);
      let accessToken = '';
      if (sessionStr) {
        const sessionData = JSON.parse(sessionStr);
        accessToken = sessionData?.access_token || '';
      }

      if (!accessToken) {
        console.warn('[DynamicCategoryService] createSubcategory: No access token');
        return null;
      }

      console.log('[DynamicCategoryService] createSubcategory: Using direct fetch API...');

      const response = await fetch(
        `${supabaseConfig.url}/rest/v1/subcategories`,
        {
          method: 'POST',
          headers: {
            'apikey': supabaseConfig.anonKey,
            'Authorization': `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
            'Prefer': 'return=representation'
          },
          body: JSON.stringify({
            category_id: categoryId,
            name: name.trim(),
            slug,
            is_active: true,
            display_order: 999,
          })
        }
      );

      console.log('[DynamicCategoryService] createSubcategory: Response status:', response.status);

      if (!response.ok) {
        const errorText = await response.text();
        console.error('[DynamicCategoryService] createSubcategory: Error:', errorText);
        throw new Error(errorText);
      }

      const data = await response.json();
      console.log('[DynamicCategoryService] createSubcategory: Created successfully:', data[0]?.id);

      this.subcategoriesCache.delete(categoryId);
      return data[0] || data;
    } catch (error: any) {
      console.error('[DynamicCategoryService] createSubcategory: Error:', error?.message || error);
      return null;
    }
  }

  /**
   * @deprecated DO NOT CALL. Retained for reference only; returns immediately.
   *
   * This is the function that created the duplicate-category problem. It reads
   * every DISTINCT free-text value from products.category and inserts one
   * `categories` row per value, so misspellings and casing variants each became
   * their own browsable department ('Groceries', 'food & groceries',
   * 'Food & Beverages', 'Agiriculture & farming supplies').
   *
   * Categories are now a curated set, seeded by
   * supabase/migrations/20260827000000_seed_canonical_taxonomy.sql, with
   * products mapped onto it by 20260827000001. Running this again would
   * resurrect junk departments from any residual non-canonical text and undo
   * that work.
   *
   * To change the taxonomy, edit constants/categories.ts and add a migration.
   */
  async migrateOldCategories(): Promise<void> {
    console.warn(
      '[DynamicCategoryService] migrateOldCategories is deprecated and does ' +
        'nothing. Categories are curated; see the taxonomy seed migration.'
    );
    return;

    // eslint-disable-next-line no-unreachable
    try {
      console.log('Starting category migration...');

      // Get unique categories from products
      const { data: products, error } = await supabase
        .from('products')
        .select('category, subcategory')
        .not('category', 'is', null);

      if (error) throw error;

      // Extract unique categories
      const categorySet = new Set<string>();
      products?.forEach((p) => {
        if (p.category) categorySet.add(p.category);
      });

      // Insert categories into new table
      const categories = await this.getCategories(true);
      const existingSlugs = new Set(categories.map((c) => c.slug));

      for (const categoryName of categorySet) {
        const slug = categoryName.toLowerCase().replace(/\s+/g, '-');

        if (existingSlugs.has(slug)) {
          console.log(`Category ${categoryName} already exists, skipping...`);
          continue;
        }

        const { data: newCategory, error: insertError } = await supabase
          .from('categories')
          .insert({
            name: categoryName,
            slug: slug,
            is_active: true,
            display_order: 999,
          })
          .select()
          .single();

        if (insertError) {
          console.error(`Error inserting category ${categoryName}:`, insertError);
          continue;
        }

        console.log(`✅ Migrated category: ${categoryName}`);

        // Now migrate subcategories
        const uniqueSubcategories = new Set<string>();
        products?.forEach((p) => {
          if (p.category === categoryName && p.subcategory) {
            uniqueSubcategories.add(p.subcategory);
          }
        });

        for (const subcategoryName of uniqueSubcategories) {
          const subSlug = subcategoryName.toLowerCase().replace(/\s+/g, '-');

          await supabase.from('subcategories').insert({
            category_id: newCategory.id,
            name: subcategoryName,
            slug: subSlug,
            is_active: true,
            display_order: 999,
          });

          console.log(`  ✅ Migrated subcategory: ${subcategoryName}`);
        }
      }

      // Now update products to use category_id and subcategory_id
      console.log('Updating products with category IDs...');
      await this.updateProductCategoryReferences();

      console.log('✅ Migration completed!');
    } catch (error) {
      console.error('Error during migration:', error);
    }
  }

  /**
   * Update products to use category_id instead of category string
   */
  private async updateProductCategoryReferences(): Promise<void> {
    try {
      const { data: products, error: fetchError } = await supabase
        .from('products')
        .select('id, category, subcategory')
        .not('category', 'is', null);

      if (fetchError) throw fetchError;

      const categories = await this.getCategories(true);

      for (const product of products || []) {
        // Find matching category
        const category = categories.find(
          (c) =>
            c.name.toLowerCase() === product.category?.toLowerCase() ||
            c.slug === product.category?.toLowerCase().replace(/\s+/g, '-')
        );

        if (category) {
          const updates: any = { category_id: category.id };

          // Find matching subcategory
          if (product.subcategory) {
            const subcategories = await this.getSubcategories(category.id);
            const subcategory = subcategories.find(
              (s) =>
                s.name.toLowerCase() === product.subcategory?.toLowerCase() ||
                s.slug === product.subcategory?.toLowerCase().replace(/\s+/g, '-')
            );

            if (subcategory) {
              updates.subcategory_id = subcategory.id;
            }
          }

          await supabase
            .from('products')
            .update(updates)
            .eq('id', product.id);
        }
      }

      console.log('✅ Product category references updated');
    } catch (error) {
      console.error('Error updating product references:', error);
    }
  }

  /**
   * Clear cache and force refresh
   */
  clearCache(): void {
    this.categoriesCache = [];
    this.subcategoriesCache.clear();
    this.lastFetch = 0;

    // Also drop the persisted copy. Without this, clearing only the in-memory
    // cache is ineffective: the next getCategories() call reads the stale list
    // straight back out of AsyncStorage. Fire-and-forget to keep this sync for
    // existing callers.
    AsyncStorage.removeItem(this.STORAGE_KEY).catch(() => {
      /* best effort */
    });
  }

  // ============ Private Helper Methods ============

  private isCacheValid(): boolean {
    return Date.now() - this.lastFetch < this.CACHE_DURATION;
  }

  /**
   * Persisted as a timestamped envelope: { savedAt, categories }.
   *
   * The previous format was a bare array, which left no way to tell how old the
   * data was, so getCategories served it forever. Anything that is not a valid
   * envelope is discarded, which also means any leftover bare-array payload from
   * the old key is ignored rather than misread.
   */
  private async saveCategoriesToStorage(categories: Category[]): Promise<void> {
    try {
      await AsyncStorage.setItem(
        this.STORAGE_KEY,
        JSON.stringify({ savedAt: Date.now(), categories })
      );
    } catch (error) {
      console.warn('Error saving categories to storage:', error);
    }
  }

  private async getCategoriesFromStorage(): Promise<
    { categories: Category[]; savedAt: number } | null
  > {
    try {
      const raw = await AsyncStorage.getItem(this.STORAGE_KEY);
      if (!raw) return null;

      const parsed = JSON.parse(raw);
      if (
        !parsed ||
        typeof parsed.savedAt !== 'number' ||
        !Array.isArray(parsed.categories)
      ) {
        // Unrecognised or legacy shape -- drop it and refetch.
        await AsyncStorage.removeItem(this.STORAGE_KEY);
        return null;
      }

      return { categories: parsed.categories, savedAt: parsed.savedAt };
    } catch (error) {
      return null;
    }
  }
}

// Export singleton instance
export const dynamicCategoryService = new DynamicCategoryService();

