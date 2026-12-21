import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { supabase } from '../../services/supabase/supabase';
import { useInstantTranslation } from '../../hooks/useInstantTranslation';
import { useCartAnimation } from '../../contexts/CartAnimationContext';
import { SELLER_TOO_FAR_MESSAGE } from '../../store/cart';
import { reorderToCart } from '../orders/reorder';
import { translateNow, userFacingError, withTimeout, SELLER_OUT_OF_AREA_MESSAGE } from '../../utils/userFacingError';
import { getServiceAreaSellerIds } from '../../services/serviceArea';
import { tapHaptic, warningHaptic } from '../../utils/haptics';
import { parsePackSize } from '../../utils/packSize';
import { Pictogram, pictogramFor, PictogramName } from '../shopfront/Pictogram';
import { SectionHeader } from './SectionHeader';
import { MIN_TOUCH, RADIUS, SF, SPACE } from '../../constants/shopfront';
import { formatRupees } from '../shopfront/PackTile';

/**
 * "Order again" (Home, first section): the retailer's most recently ordered
 * products as compact chips, each with a "+" that adds the minimum quantity of
 * the product as it is today (price, stock and seller re-read at tap time, via
 * reorderToCart). It is a shortcut, so it hides itself when there is nothing to
 * show or the lookup fails.
 */

const TEXTS = {
  title: 'Order again',
  seeAll: 'See all',
  add: 'Add {name}',
};

const ORDERS_TO_SCAN = 5;
const MAX_CHIPS = 8;
const TIMEOUT_MS = 10000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Same "not sellable" values reorderToCart skips.
const UNAVAILABLE_STATUSES = new Set(['inactive', 'discontinued', 'out_of_stock', 'deleted', 'unavailable']);
const UNIT_LABEL: Record<string, string> = { kg: 'kg', g: 'g', l: 'L', ml: 'ml', pcs: 'pcs' };

interface Chip {
  id: string;
  name: string;
  unit: string;
  price: number;
  pictogram: PictogramName;
}

// Kept for the session so coming back to Home does not make the row jump in again.
const chipCache = new Map<string, Chip[]>();

function orderItems(raw: unknown): any[] {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

async function loadChips(userId: string): Promise<Chip[]> {
  const { data: orders, error } = await withTimeout(
    supabase
      .from('orders')
      .select('items, created_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(ORDERS_TO_SCAN),
    TIMEOUT_MS
  );
  if (error) throw error;

  // Most recent first, each product once.
  const ids: string[] = [];
  for (const order of (orders || []) as any[]) {
    for (const item of orderItems(order.items)) {
      const id = String(item?.product_id ?? item?.id ?? '');
      if (UUID_RE.test(id) && !ids.includes(id)) ids.push(id);
    }
  }
  if (ids.length === 0) return [];

  const candidates = ids.slice(0, MAX_CHIPS * 2); // room for some that are no longer sold
  const { data: products, error: productError } = await withTimeout(
    supabase
      .from('products')
      .select('id, name, price, status, stock_available, stock_quantity, min_quantity, seller_id, unit, category, subcategory')
      .in('id', candidates),
    TIMEOUT_MS
  );
  if (productError) throw productError;

  const byId = new Map<string, any>();
  for (const row of (products || []) as any[]) byId.set(String(row.id), row);

  // Leave out sellers that don't deliver to the shop (more than 100 km away).
  const area = await getServiceAreaSellerIds(userId);
  const areaSellerIds = area.status === 'ok' ? area.sellerIds : null;

  const chips: Chip[] = [];
  for (const id of candidates) {
    const p = byId.get(id);
    if (!p || !p.seller_id) continue;
    if (areaSellerIds && !areaSellerIds.has(String(p.seller_id))) continue;
    const price = Number(p.price);
    const status = String(p.status || '').toLowerCase().trim();
    const rawStock = p.stock_available ?? p.stock_quantity;
    const stock = rawStock === null || rawStock === undefined ? null : Number(rawStock);
    const min = Math.max(1, Number(p.min_quantity) || 1);
    if (!isFinite(price) || price <= 0 || UNAVAILABLE_STATUSES.has(status)) continue;
    if (stock !== null && !isNaN(stock) && stock < min) continue;
    chips.push({
      id,
      name: p.name || '',
      unit: p.unit || '',
      price,
      pictogram: pictogramFor(`${p.category || ''} ${p.subcategory || ''} ${p.name || ''}`),
    });
    if (chips.length >= MAX_CHIPS) break;
  }
  return chips;
}

export function OrderAgainRow({ userId }: { userId?: string }) {
  const router = useRouter();
  const { t } = useInstantTranslation(TEXTS);
  const { showToast } = useCartAnimation();
  const [chips, setChips] = useState<Chip[]>(() => (userId ? chipCache.get(userId) ?? [] : []));
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    if (!userId) {
      setChips([]);
      return;
    }
    let alive = true;
    loadChips(userId)
      .then((result) => {
        if (!alive) return;
        chipCache.set(userId, result);
        setChips(result);
      })
      .catch((error) => {
        // A shortcut, not essential: hide the row rather than show an error.
        console.warn('[OrderAgainRow] could not load recent products:', error);
        if (alive && !chipCache.has(userId)) setChips([]);
      });
    return () => {
      alive = false;
    };
  }, [userId]);

  // Product names are proper nouns (brand + pack size): shown exactly as the
  // seller typed them, so the chip matches the pack on the shelf.

  const label = useCallback(
    (chip: Chip) => {
      const name = chip.name;
      // The name usually carries the pack ("Atta 10 kg"); add it from the unit when it doesn't.
      if (parsePackSize(chip.name, null)) return name;
      const pack = parsePackSize(null, chip.unit);
      return pack ? `${name} ${pack.value} ${translateNow(UNIT_LABEL[pack.unit])}` : name;
    },
    []
  );

  const handleAdd = async (chip: Chip) => {
    if (busyId) return;
    tapHaptic();
    setBusyId(chip.id);
    try {
      // Re-reads today's price, stock, minimum and seller, then adds through the cart store.
      const summary = await reorderToCart([{ product_id: chip.id, quantity: 1 }]);
      if (summary.added > 0) {
        showToast(translateNow('Item added to cart!'), 'success');
      } else {
        warningHaptic();
        if (summary.outOfArea > 0) {
          showToast(translateNow(SELLER_OUT_OF_AREA_MESSAGE), 'error');
          setChips((prev) => prev.filter((c) => c.id !== chip.id));
        } else if (summary.sellerTooFar) {
          showToast(translateNow(SELLER_TOO_FAR_MESSAGE), 'error');
        } else if (summary.unavailable > 0) {
          showToast(translateNow('This item is not available now.'), 'error');
          setChips((prev) => prev.filter((c) => c.id !== chip.id));
        } else {
          showToast(translateNow('Could not add to cart. Please try again.'), 'error');
        }
      }
    } catch (error) {
      console.warn('[OrderAgainRow] add failed:', error);
      warningHaptic();
      showToast(userFacingError(error, 'Could not add to cart. Please try again.'), 'error');
    } finally {
      setBusyId(null);
    }
  };

  if (!userId || chips.length === 0) return null;

  return (
    <View style={styles.section}>
      <SectionHeader title={t.title} actionLabel={t.seeAll} onAction={() => router.push('/(main)/orders')} />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
        {chips.map((chip, index) => {
          const text = label(chip);
          const busy = busyId === chip.id;
          return (
            <View key={chip.id} style={[styles.chip, index > 0 && styles.chipGap]}>
              <Pressable
                onPress={() => router.push(`/(main)/screens/product/${chip.id}`)}
                android_ripple={{ color: SF.cream2 }}
                style={styles.chipBody}
                accessibilityRole="button"
                accessibilityLabel={`${text}, ${formatRupees(chip.price)}`}
              >
                <Pictogram name={chip.pictogram} size={30} />
                <View style={styles.chipText}>
                  <Text style={styles.chipName} numberOfLines={2}>
                    {text}
                  </Text>
                  <Text style={styles.chipPrice}>{formatRupees(chip.price)}</Text>
                </View>
              </Pressable>
              <Pressable
                onPress={() => handleAdd(chip)}
                disabled={!!busyId}
                hitSlop={(MIN_TOUCH - PLUS) / 2}
                android_ripple={{ color: SF.cream2, borderless: false }}
                style={styles.plus}
                accessibilityRole="button"
                accessibilityLabel={t.add.replace('{name}', text)}
                accessibilityState={{ busy, disabled: !!busyId }}
              >
                {busy ? (
                  <ActivityIndicator size="small" color={SF.awning} />
                ) : (
                  <MaterialCommunityIcons name="plus" size={24} color={SF.awning} />
                )}
              </Pressable>
            </View>
          );
        })}
      </ScrollView>
    </View>
  );
}

const PLUS = 40;

const styles = StyleSheet.create({
  section: {
    marginTop: 4,
  },
  row: {
    paddingHorizontal: SPACE.lg,
    paddingTop: 2,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 60,
    borderRadius: RADIUS.lg,
    backgroundColor: SF.cream,
    paddingRight: SPACE.sm,
    overflow: 'hidden',
  },
  chipGap: {
    marginLeft: SPACE.sm,
  },
  chipBody: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'stretch',
    paddingVertical: SPACE.sm,
    paddingLeft: SPACE.md,
    paddingRight: SPACE.sm,
    minHeight: 60,
  },
  chipText: {
    marginLeft: 10,
    maxWidth: 150,
  },
  chipName: {
    fontSize: 15,
    lineHeight: 19,
    fontWeight: '600',
    color: SF.cocoa,
  },
  chipPrice: {
    fontSize: 14,
    lineHeight: 19,
    color: SF.ink2,
  },
  plus: {
    width: PLUS,
    height: PLUS,
    borderRadius: RADIUS.md,
    borderWidth: 1.5,
    borderColor: SF.awning,
    backgroundColor: SF.paper,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 4,
    overflow: 'hidden',
  },
});

export default OrderAgainRow;
