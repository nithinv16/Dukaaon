import { create } from 'zustand';
import { supabase } from '../services/supabase/supabase';
import { useAuthStore } from './auth';
import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo from '@react-native-community/netinfo';
import {
  persistCartSnapshot,
  readCartSnapshot,
  clearCartSnapshot,
  markCartDirty,
  isCartDirty,
  reconcileCartWithServer,
} from './cartOfflineSync';
import { RealtimeChannel } from '@supabase/supabase-js';
import { translateNow } from '../utils/userFacingError';
import { assertSellerDeliversToShop } from '../services/serviceArea';

/** Short, translated text for the "shop too far" refusal. Bundled in constants/translations/purchase.ts. */
export const SELLER_TOO_FAR_MESSAGE =
  'This shop is too far from the shop already in your cart. Place that order first, or remove those items.';

/**
 * Thrown by addToCart when the new seller is more than 3 km from a seller
 * already in the cart.
 *
 * `message` keeps the original English wording ("Cannot add products from …
 * Distance to …") because several screens detect this error by that text.
 * Show `userMessage` (translated, plain) to the buyer instead.
 */
export class SellerTooFarError extends Error {
  readonly code = 'SELLER_TOO_FAR';
  readonly userMessage: string;
  constructor(technicalMessage: string) {
    super(technicalMessage);
    this.name = 'SellerTooFarError';
    this.userMessage = translateNow(SELLER_TOO_FAR_MESSAGE);
  }
}

export function isSellerTooFarError(error: unknown): boolean {
  const e = error as any;
  return (
    e?.code === 'SELLER_TOO_FAR' ||
    (typeof e?.message === 'string' &&
      (e.message.includes('Distance to') || e.message.includes('Cannot add products from')))
  );
}

/** What happened to the background save of an added item. */
export type CartSyncResult = 'saved' | 'queued' | 'failed';

export interface AddToCartResult {
  /** Resolves when the server write finished ('queued' = offline, kept locally). */
  synced: Promise<CartSyncResult>;
}

// Helper function to generate a UUID v4
/**
 * A cart line is (product, variant). Server rows are matched by this identity,
 * never by the client id: right after an add, the line's uniqueId is a
 * temporary client UUID that does not exist in the database.
 */
function lineKey(productId: string, variantId?: string | null): string {
  return `${productId}::${variantId ?? ''}`;
}
/** Background add/update writes still in flight, per line. */
const pendingLineWrites = new Map<string, Promise<unknown>>();
/**
 * Lines the user removed whose server delete has not finished. A cart refresh
 * that lands in that window must not bring them back.
 */
const pendingRemovals = new Set<string>();
/**
 * Runs `write` after every earlier write for the same line has settled, so an
 * add, a remove and a re-add of one item always reach the server in the order
 * the user made them.
 */
function queueLineWrite<T>(key: string, write: () => Promise<T>): Promise<T> {
  const previous = pendingLineWrites.get(key) ?? Promise.resolve();
  const run = previous.catch(() => {}).then(write);
  const tracked = run.finally(() => {
    if (pendingLineWrites.get(key) === tracked) pendingLineWrites.delete(key);
  });
  pendingLineWrites.set(key, tracked.catch(() => {}));
  return run;
}
async function waitForLineWrite(key: string): Promise<void> {
  const pending = pendingLineWrites.get(key);
  if (pending) await pending.catch(() => {});
}
function uuidv4() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
    const r = Math.random() * 16 | 0, v = c === 'x' ? r : (r & 0x3 | 0x8);
    return v.toString(16);
  });
}

// Cache for validated sellers (avoids repeated DB calls).
//
// Keyed by the new seller AND the sellers already in the cart: a seller that
// passed the 3 km check against one cart has not passed it against a different
// cart. An empty cart is never cached, because nothing was checked.
const validatedSellersCache = new Map<string, number>(); // key -> timestamp
const SELLER_CACHE_TTL = 5 * 60 * 1000; // 5 minutes

const sellerCacheKey = (sellerId: string, cartSellerIds: string[]) =>
  `${sellerId}|${[...new Set(cartSellerIds)].sort().join(',')}`;

const isSellerCacheValid = (sellerId: string, cartSellerIds: string[]): boolean => {
  const cached = validatedSellersCache.get(sellerCacheKey(sellerId, cartSellerIds));
  if (cached && Date.now() - cached < SELLER_CACHE_TTL) {
    return true;
  }
  return false;
};

const cacheSellerValidation = (sellerId: string, cartSellerIds: string[]) => {
  if (cartSellerIds.length === 0) return;
  validatedSellersCache.set(sellerCacheKey(sellerId, cartSellerIds), Date.now());
};

interface CartItemDB {
  id: string;
  quantity: number;
  price: number;
  product: {
    id: string;
    name: string;
    images?: string[] | null;
    image_url?: string | null;
    unit?: string | null;
  };
  seller: {
    id: string;
    business_details?: any;
  };
}

export interface CartItem {
  uniqueId: string;
  product_id: string;
  name: string;
  price: string;
  quantity: number;
  image_url: string;
  unit: string;
  seller_id: string;
  category?: string;
  subcategory?: string;
  has_volatile_pricing?: boolean;
  min_quantity?: number; // Minimum quantity requirement for the product
  // Variant support - Requirements 3.6
  variant_id?: string;
  variant_sku?: string;
  variant_details?: string; // e.g., "500ml", "Chocolate"
  seller_name?: string;
  /**
   * The seller's price is a placeholder (products.price_review_required): the
   * price is confirmed and paid on delivery, so the order must be cash on delivery.
   */
  price_pending?: boolean;
  /**
   * Set when the price saved with this cart line differs from the product's
   * current price: the old price, for "Price changed ₹A → ₹B". `price` is
   * always the current price.
   */
  previous_price?: string;
}

interface CartStore {
  items: CartItem[];
  loading: boolean;
  subscription: RealtimeChannel | null;
  subscribedUserId: string | null;
  isInitializing: boolean;
  loadCart: () => Promise<void>;
  removeItem: (id: string) => Promise<void>;
  updateQuantity: (id: string, quantity: number) => Promise<void>;
  cleanup: () => void;
  fetchCartItems: () => Promise<void>;
  addToCart: (item: CartItem) => Promise<AddToCartResult>;
  /** Last background save that failed and was rolled back (for a visible error). */
  lastSyncError: { productId: string; name: string; at: number } | null;
  clearLastSyncError: () => void;
  getTotal: () => number;
  removeAll: () => void;
  clearCart: () => Promise<void>;
  calculateDeliveryFee: (subtotal: number, itemCount: number, srcLat: number, srcLng: number, destLat: number, destLng: number) => { fee: number, vehicleType: string, distance: number };
  validateSellerDistance: (newSellerId: string) => Promise<void>;
  splitCartBySeller: () => { [sellerId: string]: CartItem[] };
}

export const useCartStore = create<CartStore>((set, get) => ({
  items: [],
  loading: true,
  subscription: null,
  subscribedUserId: null,
  isInitializing: false,
  lastSyncError: null,

  clearLastSyncError: () => set({ lastSyncError: null }),

  getTotal: () => {
    return get().items.reduce((total, item) => {
      return total + (Number(item.price) * item.quantity);
    }, 0);
  },

  removeAll: () => {
    set({ items: [] });
  },

  // Calculate delivery fee based on cart subtotal, item count, and distance using Haversine formula
  calculateDeliveryFee: (subtotal: number, itemCount: number, srcLat: number, srcLng: number, destLat: number, destLng: number) => {
    // Calculate distance using Haversine formula
    const calculateDistance = (lat1: number, lon1: number, lat2: number, lon2: number): number => {
      const R = 6371; // Radius of the earth in km
      const dLat = deg2rad(lat2 - lat1);
      const dLon = deg2rad(lon2 - lon1);
      const a =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(deg2rad(lat1)) * Math.cos(deg2rad(lat2)) *
        Math.sin(dLon / 2) * Math.sin(dLon / 2);
      const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
      const distance = R * c; // Distance in km
      return distance;
    };

    const deg2rad = (deg: number): number => {
      return deg * (Math.PI / 180);
    };

    // Calculate distance between source and destination
    const distance = calculateDistance(srcLat, srcLng, destLat, destLng);

    // Determine vehicle type and calculate fee based on requirements
    let vehicleType: string;
    let fee: number;

    // 1. Two-wheeler condition
    if (subtotal < 5000 || itemCount < 10) {
      vehicleType = '2 wheeler';
      // Minimum ₹20 for distance up to 2 km and after that ₹8/km
      if (distance <= 2) {
        fee = 20;
      } else {
        fee = 20 + (distance - 2) * 8;
      }
    }
    // 2. Three-wheeler condition (for mid-range orders)
    else if ((subtotal >= 5000 && subtotal <= 15000) || (itemCount >= 10 && itemCount <= 30)) {
      vehicleType = '3 wheeler';
      // Minimum ₹30 for distance up to 1.5 km and after that ₹15/km
      if (distance <= 1.5) {
        fee = 30;
      } else {
        fee = 30 + (distance - 1.5) * 15;
      }
    }
    // 3. Four-wheeler condition (for large orders)
    else {
      vehicleType = '4 wheeler';
      // Minimum ₹40 for distance up to 1.5 km and after that ₹25/km
      if (distance <= 1.5) {
        fee = 40;
      } else {
        fee = 40 + (distance - 1.5) * 25;
      }
    }

    // Round fee to nearest integer
    fee = Math.round(fee);

    return {
      fee,
      vehicleType,
      distance: Math.round(distance * 100) / 100 // Round to 2 decimal places
    };
  },

  // Enhanced clear cart function that properly removes items from database
  clearCart: async () => {
    try {
      set({ loading: true });
      const user = useAuthStore.getState().user;

      if (!user) {
        console.log('No user found for clear cart');
        set({ items: [], loading: false });
        return;
      }

      // Delete all cart items for this user from the database
      const { error } = await supabase
        .from('cart_items')
        .delete()
        .eq('retailer_id', user.id);

      if (error) {
        console.error('Error clearing cart items:', error);
        throw error;
      }

      // Clear items in local state
      set({ items: [] });
      console.log('Cart cleared successfully');

      // Drop the offline snapshot and any pending-sync flag together. Writing an
      // empty array to a legacy `cart_items` key (which nothing ever read) was the
      // entire extent of the previous "offline support".
      await clearCartSnapshot(useAuthStore.getState().user?.id);
      await AsyncStorage.removeItem('cart_items');

    } catch (error) {
      console.error('Error in clearCart:', error);
      // Still clear local items even if DB operation fails
      set({ items: [] });
    } finally {
      set({ loading: false });
    }
  },

  loadCart: async () => {
    // Prevent duplicate initialization
    if (get().isInitializing) {
      console.log('[CartStore] Already initializing, skipping duplicate loadCart call');
      return;
    }

    try {
      set({ loading: true, isInitializing: true });
      const user = useAuthStore.getState().user;

      if (!user) {
        console.log('No user found');
        set({ items: [], loading: false, isInitializing: false });
        return;
      }

      // Show the last known cart immediately, before the network is consulted.
      // On a cold start or a slow connection this is the difference between an
      // empty cart and the user's actual cart; fetchCartItems below replaces it
      // with server state as soon as that arrives.
      await hydrateCartFromSnapshot();

      // If a previous session left writes unsent, push them before reading, so the
      // fetch does not overwrite local changes that never reached the server.
      if (await isCartDirty(user.id)) {
        await reconcileCartWithServer(user.id, get().items);
      }

      // Clean up existing subscription if user changed
      const existingSub = get().subscription;
      if (existingSub) {
        existingSub.unsubscribe();
        set({ subscription: null, subscribedUserId: null });
      }

      // Create new subscription with unique channel per user
      const subscription = supabase
        .channel(`cart_changes_${user.id}`)
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'cart_items',
            filter: `retailer_id=eq.${user.id}`,
          },
          async (payload) => {
            // Guard: only process if still subscribed for this user
            if (get().subscribedUserId === user.id) {
              console.log('Cart change detected:', payload);
              await get().fetchCartItems();
            }
          }
        )
        .subscribe();

      set({ subscription, subscribedUserId: user.id });

      // Fetch initial cart data
      await get().fetchCartItems();
    } catch (error) {
      console.error('Error loading cart:', error);
    } finally {
      set({ loading: false, isInitializing: false });
    }
  },

  fetchCartItems: async () => {
    try {
      const user = useAuthStore.getState().user;
      if (!user) return;

      // Step 1: fetch raw cart rows without embedded relations
      // Include variant fields for Requirements 3.6
      const { data: rows, error: cartErr } = await supabase
        .from('cart_items')
        .select('id, quantity, price, product_id, seller_id, variant_id, variant_sku, variant_details')
        .eq('retailer_id', user.id);

      if (cartErr) throw cartErr;

      // Only log in development mode to reduce noise
      if (__DEV__ && rows && rows.length > 0) {
        console.log(`[CartStore] Fetched ${rows.length} cart items`);
      }

      if (!rows || rows.length === 0) {
        set({ items: [] });
        return;
      }

      // Step 2: fetch products for all product_ids in cart
      const productIds = [...new Set(rows.map(r => r.product_id).filter(Boolean))];
      let productMap = new Map<string, any>();
      if (productIds.length > 0) {
        const { data: products, error: prodErr } = await supabase
          .from('products')
          .select('id, name, image_url, unit, min_quantity, price, price_review_required')
          .in('id', productIds);
        if (prodErr) throw prodErr;
        productMap = new Map(products.map(p => [p.id, p]));
      }

      // Step 3: fetch variant details for items with variant_id
      const variantIds = [...new Set(rows.map(r => r.variant_id).filter(Boolean))];
      let variantMap = new Map<string, any>();
      if (variantIds.length > 0) {
        const { data: variants, error: varErr } = await supabase
          .from('product_variants')
          .select('id, sku, variant_type, variant_value, image_url, price')
          .in('id', variantIds);
        if (!varErr && variants) {
          variantMap = new Map(variants.map(v => [v.id, v]));
        }
      }

      // Step 3.5: fetch seller details (business_name)
      const sellerIds = [...new Set(rows.map(r => r.seller_id).filter(Boolean))];
      let sellerMap = new Map<string, string>();
      if (sellerIds.length > 0) {
        const { data: sellers, error: sellerErr } = await supabase
          .from('seller_details')
          .select('user_id, business_name')
          .in('user_id', sellerIds);

        if (!sellerErr && sellers) {
          sellerMap = new Map(sellers.map(s => [s.user_id, s.business_name]));
        }
      }

      // Step 4: map to CartItem[], using placeholders when related data is unavailable
      // Requirements 3.6: Display variant details in cart (e.g., "Mirinda 500ml")
      const cartItems = rows.map(row => {
        const product = productMap.get(row.product_id);
        const variant = row.variant_id ? variantMap.get(row.variant_id) : null;

        // Build display name with variant details
        let displayName = product?.name || 'Unknown product';
        let variantDetails = row.variant_details || '';

        if (variant) {
          // Use variant details from the variant record if not stored in cart
          if (!variantDetails) {
            variantDetails = variant.variant_value;
          }
          // Append variant to name for display (e.g., "Mirinda 500ml")
          displayName = `${displayName} ${variantDetails}`;
        }

        // Price: the product's (or variant's) CURRENT price, not the one frozen
        // into cart_items when the line was added. A difference is flagged so
        // the cart can show "Price changed ₹A → ₹B" before the order is placed.
        const savedPrice = Number(row.price || 0);
        const livePrice = Number(variant ? variant.price : product?.price);
        const currentPrice = Number.isFinite(livePrice) && livePrice > 0 ? livePrice : savedPrice;
        const priceChanged = savedPrice > 0 && Math.abs(currentPrice - savedPrice) >= 0.01;

        return {
          uniqueId: row.id,
          name: displayName,
          price: currentPrice.toString(),
          previous_price: priceChanged ? savedPrice.toString() : undefined,
          quantity: row.quantity || 1,
          image_url: variant?.image_url || product?.image_url || '',
          unit: product?.unit || '',
          product_id: row.product_id || '',
          seller_id: row.seller_id || '',
          category: product?.category || '',
          subcategory: product?.subcategory || '',
          has_volatile_pricing: product?.has_volatile_pricing || false,
          min_quantity: product?.min_quantity || 1, // Default to 1 if not set
          // Variant fields (Requirements 3.6)
          variant_id: row.variant_id || undefined,
          variant_sku: row.variant_sku || variant?.sku || undefined,
          variant_details: variantDetails || undefined,
          seller_name: sellerMap.get(row.seller_id || '') || undefined,
          price_pending: product?.price_review_required === true || undefined,
        };
      });

      // Lines removed while this refresh was in flight stay removed.
      set({ items: pendingRemovals.size ? cartItems.filter((i) => !pendingRemovals.has(lineKey(i.product_id, i.variant_id))) : cartItems });
    } catch (error) {
      console.error('Error in fetchCartItems:', error);

      // Do NOT clear the cart. This previously set `items: []` on any failure, so
      // a dropped connection or a transient error emptied the user's cart — the
      // most destructive possible response to a read that simply did not answer.
      // Fall back to the last known good cart instead, and keep whatever is
      // already on screen if there is no snapshot.
      const snapshot = await readCartSnapshot(useAuthStore.getState().user?.id);
      if (snapshot && snapshot.length > 0 && get().items.length === 0) {
        set({ items: snapshot, loading: false });
        if (__DEV__) {
          console.log(`[CartStore] Restored ${snapshot.length} items from snapshot after fetch failure`);
        }
      } else {
        set({ loading: false });
      }
    }
  },

  cleanup: () => {
    const { subscription } = get();
    if (subscription) {
      subscription.unsubscribe();
      set({ subscription: null, subscribedUserId: null });
    }
  },

  removeItem: async (id: string) => {
    // Remove locally first so the UI responds even with no connectivity, then
    // persist. A failed delete marks the cart dirty instead of being discarded,
    // so the removal is reapplied on the next reconnect rather than reappearing.
    const removed = get().items.find(item => item.uniqueId === id);
    set(state => ({
      items: state.items.filter(item => item.uniqueId !== id)
    }));
    if (!removed) return;
    // Delete by line identity, after any add for this line has reached the
    // server. Deleting by `id` silently matched nothing when the line still had
    // its temporary client id, so the row survived and the item came back.
    const key = lineKey(removed.product_id, removed.variant_id);
    pendingRemovals.add(key);
    try {
      const retailerId = useAuthStore.getState().user?.id;
      if (!retailerId) throw new Error('No signed-in retailer');
      await queueLineWrite(key, async () => {
        let del = supabase
          .from('cart_items')
          .delete()
          .eq('retailer_id', retailerId)
          .eq('product_id', removed.product_id);
        del = removed.variant_id ? del.eq('variant_id', removed.variant_id) : del.is('variant_id', null);
        const { error } = await del;
        if (error) throw error;
      });
    } catch (error) {
      console.error('Error removing item:', error);
      await markCartDirty(useAuthStore.getState().user?.id);
      if (removed && __DEV__) {
        console.log('[CartStore] Removal queued for reconcile:', removed.product_id);
      }
    } finally {
      pendingRemovals.delete(key);
    }
  },

  updateQuantity: async (id: string, quantity: number) => {
    try {
      // Get the item — try uniqueId first, then fall back to product_id.
      // During the window between an optimistic addToCart and the background
      // fetchCartItems refresh, the item's uniqueId is a temp client UUID that
      // does not exist in the database. The caller (handleUpdateCartQuantity)
      // already looks up by product_id and passes what it found, which may be
      // that temp id. Matching on product_id here ensures the update still
      // reaches the real DB row.
      const state = get();
      let item = state.items.find(i => i.uniqueId === id);
      if (!item) {
        item = state.items.find(i => i.product_id === id);
      }
      
      if (item) {
        const target = item;
        const minQuantity = target.min_quantity || 1;
        // Ensure quantity doesn't go below min_quantity
        const validatedQuantity = Math.max(minQuantity, quantity);

        // A cart line is identified by (product, variant), not by product alone.
        // Matching on product_id only meant that for a product held in two
        // variants — 500ml and 1L of the same oil — changing the quantity of one
        // updated BOTH rows in the UI, and updated an arbitrary one of them in the
        // database. addToCart already scopes by variant; this did not.
        const isSameLine = (i: CartItem) =>
          i.uniqueId === target.uniqueId ||
          (i.product_id === target.product_id &&
            (target.variant_id ? i.variant_id === target.variant_id : !i.variant_id));

        // Optimistically update local state first so the UI responds instantly
        set(state => ({
          items: state.items.map(i =>
            isSameLine(i) ? { ...i, quantity: validatedQuantity } : i
          )
        }));

        // Then persist to DB, resolving the row by the same (retailer, product,
        // variant) identity. The retailer filter is explicit rather than left to
        // RLS: a query that only happens to be scoped is a query that stops being
        // scoped the moment a policy changes.
        const retailerId = useAuthStore.getState().user?.id;
        if (!retailerId) return;
        // If the add for this line is still in flight, its row does not exist yet.
        await waitForLineWrite(lineKey(target.product_id, target.variant_id));
        let dbItemQuery = supabase
          .from('cart_items')
          .select('id')
          .eq('retailer_id', retailerId)
          .eq('product_id', target.product_id);

        dbItemQuery = target.variant_id
          ? dbItemQuery.eq('variant_id', target.variant_id)
          : dbItemQuery.is('variant_id', null);

        const { data: dbItem } = await dbItemQuery.limit(1).maybeSingle();

        if (dbItem) {
          const { error } = await supabase
            .from('cart_items')
            .update({ quantity: validatedQuantity })
            .eq('id', dbItem.id);

          if (error) {
            console.error('Error updating quantity in DB:', error);
            // The local cart is ahead of the server. Record that so the next
            // reconnect reconciles instead of silently keeping the old quantity.
            await markCartDirty(retailerId);
          }
        } else {
          // No matching server row — either offline, or the row was never written.
          await markCartDirty(retailerId);
        }
      }
    } catch (error) {
      console.error('Error updating quantity:', error);
      await markCartDirty(useAuthStore.getState().user?.id);
    }
  },

  addToCart: async (item: CartItem) => {
    const user = useAuthStore.getState().user;
    if (!user) throw new Error('User not authenticated');

    const profileId = user.id;
    if (!profileId) throw new Error('Profile ID not available');

    // Sellers deliver only within 100 km of the shop. Checked once per seller:
    // a seller already in the cart has passed it.
    if (!get().items.some(i => i.seller_id === item.seller_id)) {
      await assertSellerDeliversToShop(profileId, item.seller_id);
    }

    // Check seller distance constraint (use cache if available)
    const cartSellerIds = get().items.map(i => i.seller_id);
    if (!isSellerCacheValid(item.seller_id, cartSellerIds)) {
      await get().validateSellerDistance(item.seller_id);
      cacheSellerValidation(item.seller_id, cartSellerIds);
    }

    // Generate a temporary unique ID for optimistic update
    const tempUniqueId = uuidv4();
    const newItem: CartItem = {
      ...item,
      uniqueId: tempUniqueId,
    };

    // OPTIMISTIC UPDATE: Immediately update local state
    const currentItems = get().items;
    // Check if item already exists in local state (by product_id and variant)
    const existingIndex = currentItems.findIndex(i =>
      i.product_id === item.product_id &&
      (item.variant_id ? i.variant_id === item.variant_id : !i.variant_id)
    );

    if (existingIndex >= 0) {
      // Update quantity optimistically
      const updatedItems = [...currentItems];
      updatedItems[existingIndex] = {
        ...updatedItems[existingIndex],
        quantity: updatedItems[existingIndex].quantity + item.quantity,
      };
      set({ items: updatedItems });
    } else {
      // Add new item optimistically
      set({ items: [...currentItems, newItem] });
    }

    // BACKGROUND SYNC: Persist to database without blocking UI
    const syncToDb = async (): Promise<CartSyncResult> => {
      try {
        // Check if item already exists in DB
        let existingItemQuery = supabase
          .from('cart_items')
          .select('id, quantity')
          .eq('retailer_id', profileId)
          .eq('product_id', item.product_id);

        if (item.variant_id) {
          existingItemQuery = existingItemQuery.eq('variant_id', item.variant_id);
        } else {
          existingItemQuery = existingItemQuery.is('variant_id', null);
        }

        const { data: existingItem, error: checkError } = await existingItemQuery.maybeSingle();

        if (checkError) {
          console.error('Error checking for existing item:', checkError);
        }

        if (existingItem) {
          // Update existing item in DB
          const { error: updateError } = await supabase
            .from('cart_items')
            .update({
              quantity: existingItem.quantity + item.quantity,
              price: parseFloat(item.price)
            })
            .eq('id', existingItem.id);
          if (updateError) throw updateError;
        } else {
          // Insert new item in DB
          const insertData: any = {
            retailer_id: profileId,
            seller_id: item.seller_id,
            product_id: item.product_id,
            quantity: item.quantity,
            price: parseFloat(item.price)
          };

          if (item.variant_id) insertData.variant_id = item.variant_id;
          if (item.variant_sku) insertData.variant_sku = item.variant_sku;
          if (item.variant_details) insertData.variant_details = item.variant_details;

          const { error: insertError } = await supabase.from('cart_items').insert(insertData);
          if (insertError) throw insertError;
        }

        // After successful DB sync, do a silent background refresh to get correct IDs
        get().fetchCartItems().catch((err) => {
          console.error('Error refreshing cart after sync:', err);
        });
        return 'saved';

      } catch (error) {
        console.error('Error syncing cart to DB:', error);

        // Offline is not a rejection. Rolling the item back would make adding to
        // the cart silently impossible without a connection, which is exactly the
        // situation offline support exists for. Keep the item, record that the
        // server is behind, and let reconnect reconcile it.
        let connected = true;
        try {
          connected = (await NetInfo.fetch()).isConnected !== false;
        } catch {
          connected = true;
        }

        if (!connected) {
          await markCartDirty(profileId);
          if (__DEV__) {
            console.log('[CartStore] Offline add kept locally, queued for reconcile');
          }
          return 'queued';
        }

        // Rollback only THIS item's optimistic addition (not entire state)
        if (existingIndex >= 0) {
          // Was a quantity update — revert just that item's quantity
          set(state => ({
            items: state.items.map(i =>
              i.product_id === item.product_id &&
              (item.variant_id ? i.variant_id === item.variant_id : !i.variant_id)
                ? { ...i, quantity: i.quantity - item.quantity }
                : i
            )
          }));
        } else {
          // Was a new item — remove only it by tempUniqueId
          set(state => ({
            items: state.items.filter(i => i.uniqueId !== tempUniqueId)
          }));
        }
        // Make the rollback visible: screens show "Couldn't add … to cart".
        set({ lastSyncError: { productId: item.product_id, name: item.name, at: Date.now() } });
        return 'failed';
      }
    };

    // Fire without blocking the caller, but don't use setTimeout
    const key = lineKey(item.product_id, item.variant_id);
    // Queued behind any earlier write for this line (e.g. a removal still in
    // flight), so the insert can never land before a delete and be wiped by it.
    const synced = queueLineWrite(key, syncToDb).catch((err): CartSyncResult => {
      console.error('Unhandled error in cart DB sync:', err);
      return 'failed';
    });
    return { synced };
  },

  validateSellerDistance: async (newSellerId: string) => {
    try {
      const currentItems = get().items;

      // If cart is empty, allow adding any seller
      if (currentItems.length === 0) {
        return;
      }

      // Get unique seller IDs from current cart
      const currentSellerIds = [...new Set(currentItems.map(item => item.seller_id))];

      // If the new seller is already in cart, allow it
      if (currentSellerIds.includes(newSellerId)) {
        return;
      }

      // Fetch seller locations for distance calculation
      const allSellerIds = [...currentSellerIds, newSellerId];

      const { data: sellerLocations, error } = await supabase
        .from('seller_details')
        .select('user_id, latitude, longitude, business_name')
        .in('user_id', allSellerIds);

      if (error) {
        console.error('Error fetching seller locations:', error);
        throw new Error('Unable to verify seller locations');
      }

      if (!sellerLocations || sellerLocations.length !== allSellerIds.length) {
        throw new Error('Some seller location data is missing');
      }

      // Calculate distances between all sellers
      const calculateDistance = (lat1: number, lon1: number, lat2: number, lon2: number): number => {
        const R = 6371; // Radius of the earth in km
        const dLat = (lat2 - lat1) * (Math.PI / 180);
        const dLon = (lon2 - lon1) * (Math.PI / 180);
        const a =
          Math.sin(dLat / 2) * Math.sin(dLat / 2) +
          Math.cos(lat1 * (Math.PI / 180)) * Math.cos(lat2 * (Math.PI / 180)) *
          Math.sin(dLon / 2) * Math.sin(dLon / 2);
        const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
        return R * c; // Distance in km
      };

      // Check if any seller pair exceeds 3km distance
      for (let i = 0; i < sellerLocations.length; i++) {
        for (let j = i + 1; j < sellerLocations.length; j++) {
          const seller1 = sellerLocations[i];
          const seller2 = sellerLocations[j];

          if (!seller1.latitude || !seller1.longitude || !seller2.latitude || !seller2.longitude) {
            throw new Error('Seller location coordinates are missing');
          }

          const distance = calculateDistance(
            seller1.latitude, seller1.longitude,
            seller2.latitude, seller2.longitude
          );

          if (distance > 3) {
            const newSellerName = sellerLocations.find(s => s.user_id === newSellerId)?.business_name || 'Unknown Seller';
            const conflictingSellerName = seller1.user_id === newSellerId ? seller2.business_name : seller1.business_name;

            throw new SellerTooFarError(
              `Cannot add products from ${newSellerName}. ` +
              `Distance to ${conflictingSellerName} is ${distance.toFixed(1)}km (max 3km allowed). ` +
              `Please complete your current order or remove items from distant sellers.`
            );
          }
        }
      }
    } catch (error) {
      console.error('Error validating seller distance:', error);
      throw error;
    }
  },

  splitCartBySeller: () => {
    const items = get().items;
    const sellerGroups: { [sellerId: string]: CartItem[] } = {};

    items.forEach(item => {
      if (!sellerGroups[item.seller_id]) {
        sellerGroups[item.seller_id] = [];
      }
      sellerGroups[item.seller_id].push(item);
    });

    return sellerGroups;
  }
}));

// Update the subscription when auth state changes
// Capture unsubscribe function to prevent memory leak
const unsubscribeAuthListener = useAuthStore.subscribe((state) => {
  if (!state.session) {
    useCartStore.getState().cleanup();
    useCartStore.getState().removeAll();
  }
});

export { unsubscribeAuthListener };

// ---------------------------------------------------------------------------
// Offline persistence
//
// Wired here rather than inside each action so there is one place that decides
// when a snapshot is written: any change to items, whatever caused it. An action
// that forgets to persist cannot exist.
// ---------------------------------------------------------------------------

let lastSnapshotSerialized = '';

const unsubscribeCartSnapshot = useCartStore.subscribe((state) => {
  // The store touches `loading` and `isInitializing` constantly; only write when
  // the items themselves changed, so an unchanged cart costs no disk writes.
  const serialized = JSON.stringify(state.items);
  if (serialized === lastSnapshotSerialized) return;
  lastSnapshotSerialized = serialized;

  void persistCartSnapshot(useAuthStore.getState().user?.id, state.items);
});

/**
 * Restore the cart from disk.
 *
 * Call on a cold start so the cart is on screen before the network answers. Never
 * overwrites a populated cart: a fresh server fetch is better data than a snapshot.
 */
export async function hydrateCartFromSnapshot(): Promise<boolean> {
  const retailerId = useAuthStore.getState().user?.id;
  if (!retailerId) return false;
  if (useCartStore.getState().items.length > 0) return false;

  const snapshot = await readCartSnapshot(retailerId);
  if (!snapshot || snapshot.length === 0) return false;

  useCartStore.setState({ items: snapshot, loading: false });
  if (__DEV__) {
    console.log(`[CartStore] Hydrated ${snapshot.length} items from snapshot`);
  }
  return true;
}

/**
 * Reconcile whenever connectivity returns and the local cart is ahead of the
 * server.
 *
 * Convergent rather than a replay of queued deltas, so a duplicate event, a crash
 * part-way through, or two listeners firing together are all harmless. See
 * store/cartOfflineSync.ts for why that property was worth choosing.
 */
const unsubscribeCartNetInfo = NetInfo.addEventListener((state) => {
  if (!state.isConnected) return;

  const retailerId = useAuthStore.getState().user?.id;
  if (!retailerId) return;

  void (async () => {
    if (!(await isCartDirty(retailerId))) return;

    const reconciled = await reconcileCartWithServer(
      retailerId,
      useCartStore.getState().items
    );

    // Pull the authoritative rows back so ids and prices match the server.
    if (reconciled) {
      await useCartStore.getState().fetchCartItems();
    }
  })();
});

export { unsubscribeCartSnapshot, unsubscribeCartNetInfo };