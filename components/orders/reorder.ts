import { Alert } from 'react-native';
import { supabase } from '../../services/supabase/supabase';
import { useCartStore, type CartItem } from '../../store/cart';
import { translateNow, userFacingError, withTimeout, serviceAreaErrorKind, SELLER_OUT_OF_AREA_MESSAGE } from '../../utils/userFacingError';

/**
 * "Order again": put the items of a past order back in the cart, using today's
 * product data (price, stock, minimum quantity, seller). Never creates an order;
 * the retailer reviews the cart and checks out as usual.
 */

const PRODUCT_FETCH_TIMEOUT_MS = 15000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// products.status carries two conventions ('available'/'out_of_stock'/'discontinued'
// and 'active'/'inactive'), so exclude the "not sellable" values rather than
// requiring one specific value (same approach as get_products_cursor).
const UNAVAILABLE_STATUSES = new Set(['inactive', 'discontinued', 'out_of_stock', 'deleted', 'unavailable']);

export interface ReorderSourceItem {
  product_id?: string;
  id?: string | number;
  name?: string;
  quantity?: number | string;
  price?: number | string;
  unit?: string;
}

export interface ReorderSummary {
  added: number;
  unavailable: number;
  priceChanged: number;
  quantityChanged: number;
  /** Items addToCart rejected (e.g. seller too far from sellers already in the cart). */
  failed: number;
  sellerTooFar: boolean;
  /** Items whose seller does not deliver to the shop (more than 100 km away). */
  outOfArea: number;
}

interface ProductRow {
  id: string;
  name: string | null;
  price: number | string | null;
  status: string | null;
  stock_available: number | null;
  stock_quantity: number | null;
  min_quantity: number | null;
  seller_id: string | null;
  image_url: string | null;
  unit: string | null;
  category: string | null;
  subcategory: string | null;
}

export async function reorderToCart(items: ReorderSourceItem[] | null | undefined): Promise<ReorderSummary> {
  const summary: ReorderSummary = {
    added: 0,
    unavailable: 0,
    priceChanged: 0,
    quantityChanged: 0,
    failed: 0,
    sellerTooFar: false,
    outOfArea: 0,
  };

  const lines = (items || []).filter(Boolean);
  // Only real product UUIDs: one malformed id would make the whole `in` query fail.
  const productIds = [
    ...new Set(lines.map((line) => String(line.product_id ?? line.id ?? '')).filter((id) => UUID_RE.test(id))),
  ];
  if (productIds.length === 0) {
    summary.unavailable = lines.length;
    return summary;
  }

  const { data, error } = await withTimeout(
    supabase
      .from('products')
      .select(
        'id, name, price, status, stock_available, stock_quantity, min_quantity, seller_id, image_url, unit, category, subcategory'
      )
      .in('id', productIds),
    PRODUCT_FETCH_TIMEOUT_MS
  );
  if (error) throw error;

  const products = new Map<string, ProductRow>();
  for (const row of (data || []) as ProductRow[]) products.set(String(row.id), row);

  const { addToCart } = useCartStore.getState();

  for (const line of lines) {
    const product = products.get(String(line.product_id ?? line.id ?? ''));
    const price = Number(product?.price);
    const status = (product?.status || '').toLowerCase().trim();
    const rawStock = product?.stock_available ?? product?.stock_quantity;
    const stock = rawStock === null || rawStock === undefined ? null : Number(rawStock);
    const minQuantity = Math.max(1, Number(product?.min_quantity) || 1);

    if (
      !product ||
      !product.seller_id ||
      !isFinite(price) ||
      price <= 0 ||
      UNAVAILABLE_STATUSES.has(status) ||
      (stock !== null && !isNaN(stock) && stock < minQuantity)
    ) {
      summary.unavailable += 1;
      continue;
    }

    const wanted = Math.max(1, Math.round(Number(line.quantity) || 1));
    let quantity = Math.max(minQuantity, wanted);
    if (stock !== null && !isNaN(stock)) quantity = Math.min(quantity, Math.floor(stock));

    const cartItem: CartItem = {
      uniqueId: '',
      product_id: product.id,
      name: product.name || line.name || '',
      price: price.toString(),
      quantity,
      image_url: product.image_url || '',
      unit: product.unit || line.unit || '',
      seller_id: product.seller_id,
      category: product.category || undefined,
      subcategory: product.subcategory || undefined,
      min_quantity: minQuantity,
    };

    try {
      // Sequential on purpose: addToCart checks the seller distance against what
      // is already in the cart, including items added a moment ago.
      await addToCart(cartItem);
      summary.added += 1;
      if (quantity !== wanted) summary.quantityChanged += 1;
      const oldPrice = Number(line.price);
      if (isFinite(oldPrice) && Math.abs(oldPrice - price) > 0.005) summary.priceChanged += 1;
    } catch (addError: any) {
      console.warn('[reorder] addToCart failed for product', product.id, addError);
      if (serviceAreaErrorKind(addError) === 'out_of_area') {
        summary.outOfArea += 1;
        continue;
      }
      summary.failed += 1;
      const message = String(addError?.message || '');
      if (message.includes('Distance to') || message.includes('Cannot add products from')) {
        summary.sellerTooFar = true;
      }
    }
  }

  return summary;
}

const fill = (english: string, count: number) => translateNow(english).replace('{count}', String(count));

/** Plain, translated summary lines for a reorder result. */
export function reorderSummaryMessage(summary: ReorderSummary): string {
  const parts: string[] = [];
  if (summary.added > 0) parts.push(fill('Items added to cart: {count}', summary.added));
  if (summary.unavailable > 0) parts.push(fill('Items no longer available: {count}', summary.unavailable));
  if (summary.priceChanged > 0) parts.push(fill('Items with a new price: {count}', summary.priceChanged));
  if (summary.quantityChanged > 0) {
    parts.push(fill('Items with quantity changed to match stock or minimum order: {count}', summary.quantityChanged));
  }
  if (summary.failed > 0) parts.push(fill('Items that could not be added: {count}', summary.failed));
  if (summary.outOfArea > 0) parts.push(translateNow(SELLER_OUT_OF_AREA_MESSAGE));
  if (summary.sellerTooFar) {
    parts.push(
      translateNow('Some sellers are too far from the sellers already in your cart. Place or clear your current cart first.')
    );
  }
  if (summary.added > 0 && (summary.priceChanged > 0 || summary.quantityChanged > 0)) {
    parts.push(translateNow('Please check your cart before placing the order.'));
  }
  return parts.join('\n');
}

/**
 * Full "Order again" flow for a button: add items, then show the summary and
 * open the cart if anything was added. Resolves when done; never throws.
 */
export async function orderAgain(
  items: ReorderSourceItem[] | null | undefined,
  router: { push: (href: any) => void }
): Promise<void> {
  try {
    const summary = await reorderToCart(items);
    const message = reorderSummaryMessage(summary);
    if (summary.added > 0) {
      router.push('/(main)/cart');
      Alert.alert(translateNow('Added to cart'), message, [{ text: translateNow('OK') }]);
    } else {
      Alert.alert(
        translateNow('Could not add these items'),
        message || translateNow('None of these items are available now.'),
        [{ text: translateNow('OK') }]
      );
    }
  } catch (error) {
    console.error('[reorder] Order again failed:', error);
    Alert.alert(
      translateNow('Could not add these items'),
      userFacingError(error, 'Could not add items to cart. Please try again.'),
      [{ text: translateNow('OK') }]
    );
  }
}
