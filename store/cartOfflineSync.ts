/**
 * Offline persistence and reconciliation for the cart.
 *
 * WHAT WAS WRONG
 * --------------
 * The cart claimed offline support but had none. The only AsyncStorage write in
 * store/cart.ts was `clearCart` setting `cart_items` to `[]` — a key that was
 * never populated and never read back. So the cart existed only in memory and in
 * the database: killing the app or losing signal lost it, and every database
 * write was fire-and-forget, meaning a write that failed while offline was simply
 * gone with no record that it had ever been attempted.
 *
 * HOW THIS FIXES IT
 * -----------------
 * Two pieces:
 *
 *   1. A snapshot. Every state change writes the cart to AsyncStorage, and a cold
 *      start hydrates from it before the network responds. The cart survives a
 *      restart and is visible immediately, offline or not.
 *
 *   2. Convergent reconciliation instead of a replay log. When a write fails the
 *      cart is marked dirty; on reconnect the local cart is treated as the desired
 *      state and the server is brought to match it — insert what is missing,
 *      correct quantities that differ, delete server lines that are no longer
 *      local.
 *
 * Why desired-state and not a queue of operations: a queue of add/update/remove
 * deltas has to be replayed in order and exactly once, and any duplicate or
 * dropped entry leaves the cart quietly wrong. Reconciliation is idempotent by
 * construction — running it twice produces the same result as running it once —
 * so a retry, a crash mid-flush, or two listeners firing at the same time are all
 * harmless.
 *
 * A cart line is identified by (product_id, variant_id), the same identity
 * addToCart and updateQuantity use.
 *
 * This module deliberately does not import the cart store: store/cart.ts wires it
 * up and passes state in, so there is no import cycle. The CartItem import is
 * type-only and erased at build time.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../services/supabase/supabase';
import type { CartItem } from './cart';

/** Snapshot of the cart, per retailer so switching accounts cannot cross wires. */
const SNAPSHOT_KEY_PREFIX = 'cart_snapshot_';

/** Set when a database write failed and the server is behind the local cart. */
const DIRTY_KEY_PREFIX = 'cart_pending_sync_';

const snapshotKey = (retailerId: string) => `${SNAPSHOT_KEY_PREFIX}${retailerId}`;
const dirtyKey = (retailerId: string) => `${DIRTY_KEY_PREFIX}${retailerId}`;

/** Identity of a cart line. Two variants of one product are two lines. */
const lineKey = (productId: string, variantId?: string | null) =>
  `${productId}::${variantId ?? ''}`;

// ---------------------------------------------------------------------------
// Snapshot
// ---------------------------------------------------------------------------

export async function persistCartSnapshot(
  retailerId: string | undefined,
  items: CartItem[]
): Promise<void> {
  if (!retailerId) return;
  try {
    await AsyncStorage.setItem(snapshotKey(retailerId), JSON.stringify(items));
  } catch (error) {
    // Losing a snapshot must never break the cart the user is looking at.
    console.warn('[CartOfflineSync] Could not persist cart snapshot:', error);
  }
}

export async function readCartSnapshot(
  retailerId: string | undefined
): Promise<CartItem[] | null> {
  if (!retailerId) return null;
  try {
    const raw = await AsyncStorage.getItem(snapshotKey(retailerId));
    if (!raw) return null;

    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;

    // Only keep entries that still look like cart lines: a snapshot written by an
    // older build should degrade to "no snapshot", not to a corrupt cart.
    return parsed.filter(
      (item: any) => item && typeof item.product_id === 'string' && item.quantity > 0
    ) as CartItem[];
  } catch (error) {
    console.warn('[CartOfflineSync] Could not read cart snapshot:', error);
    return null;
  }
}

export async function clearCartSnapshot(retailerId: string | undefined): Promise<void> {
  if (!retailerId) return;
  try {
    await AsyncStorage.multiRemove([snapshotKey(retailerId), dirtyKey(retailerId)]);
  } catch (error) {
    console.warn('[CartOfflineSync] Could not clear cart snapshot:', error);
  }
}

// ---------------------------------------------------------------------------
// Dirty flag
// ---------------------------------------------------------------------------

export async function markCartDirty(retailerId: string | undefined): Promise<void> {
  if (!retailerId) return;
  try {
    await AsyncStorage.setItem(dirtyKey(retailerId), new Date().toISOString());
  } catch (error) {
    console.warn('[CartOfflineSync] Could not mark cart dirty:', error);
  }
}

export async function isCartDirty(retailerId: string | undefined): Promise<boolean> {
  if (!retailerId) return false;
  try {
    return (await AsyncStorage.getItem(dirtyKey(retailerId))) !== null;
  } catch {
    return false;
  }
}

async function clearCartDirty(retailerId: string): Promise<void> {
  try {
    await AsyncStorage.removeItem(dirtyKey(retailerId));
  } catch (error) {
    console.warn('[CartOfflineSync] Could not clear dirty flag:', error);
  }
}

// ---------------------------------------------------------------------------
// Reconciliation
// ---------------------------------------------------------------------------

/** Guards against two listeners reconciling at once. */
let reconcileInFlight: Promise<boolean> | null = null;

/**
 * Bring the server's cart in line with the local one.
 *
 * Returns true when the server now matches local state. Idempotent: the result of
 * running this twice is the same as running it once.
 */
export function reconcileCartWithServer(
  retailerId: string | undefined,
  localItems: CartItem[]
): Promise<boolean> {
  if (!retailerId) return Promise.resolve(false);

  if (reconcileInFlight) return reconcileInFlight;

  reconcileInFlight = (async () => {
    try {
      const { data: serverRows, error: fetchError } = await supabase
        .from('cart_items')
        .select('id, product_id, variant_id, quantity')
        .eq('retailer_id', retailerId);

      if (fetchError) {
        // Still offline, or the request failed. Stay dirty and try again later.
        console.warn('[CartOfflineSync] Reconcile deferred:', fetchError.message);
        return false;
      }

      const serverByKey = new Map<string, { id: string; quantity: number }>();
      for (const row of serverRows || []) {
        serverByKey.set(lineKey(row.product_id, row.variant_id), {
          id: row.id,
          quantity: row.quantity,
        });
      }

      const localByKey = new Map<string, CartItem>();
      for (const item of localItems) {
        // Last one wins if the local cart somehow holds a duplicate line.
        localByKey.set(lineKey(item.product_id, item.variant_id), item);
      }

      let failures = 0;

      // Local lines the server is missing or disagrees about.
      for (const [key, item] of localByKey) {
        const server = serverByKey.get(key);

        if (!server) {
          const insertData: Record<string, any> = {
            retailer_id: retailerId,
            product_id: item.product_id,
            seller_id: item.seller_id,
            quantity: item.quantity,
            price: parseFloat(String(item.price)),
          };
          if (item.variant_id) insertData.variant_id = item.variant_id;
          if (item.variant_sku) insertData.variant_sku = item.variant_sku;
          if (item.variant_details) insertData.variant_details = item.variant_details;

          const { error } = await supabase.from('cart_items').insert(insertData);
          if (error) {
            failures += 1;
            console.warn('[CartOfflineSync] Insert failed during reconcile:', error.message);
          }
          continue;
        }

        if (server.quantity !== item.quantity) {
          const { error } = await supabase
            .from('cart_items')
            .update({ quantity: item.quantity })
            .eq('id', server.id);
          if (error) {
            failures += 1;
            console.warn('[CartOfflineSync] Update failed during reconcile:', error.message);
          }
        }
      }

      // Lines the user removed while offline.
      for (const [key, server] of serverByKey) {
        if (localByKey.has(key)) continue;

        const { error } = await supabase.from('cart_items').delete().eq('id', server.id);
        if (error) {
          failures += 1;
          console.warn('[CartOfflineSync] Delete failed during reconcile:', error.message);
        }
      }

      if (failures > 0) {
        // Partial success stays dirty, so the next reconnect finishes the job.
        return false;
      }

      await clearCartDirty(retailerId);
      console.log('[CartOfflineSync] Cart reconciled with server', {
        lines: localByKey.size,
      });
      return true;
    } catch (error) {
      console.warn('[CartOfflineSync] Reconcile threw:', error);
      return false;
    } finally {
      reconcileInFlight = null;
    }
  })();

  return reconcileInFlight;
}
