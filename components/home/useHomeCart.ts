import { useCallback } from 'react';
import { useCartStore, isSellerTooFarError, type CartItem } from '../../store/cart';
import { useCartAnimation } from '../../contexts/CartAnimationContext';
import { translateNow, userFacingError } from '../../utils/userFacingError';
import { warningHaptic } from '../../utils/haptics';

/**
 * Cart wiring for pack tiles on Home: Add puts the minimum quantity in, the
 * stepper changes the cart line by one, and stepping below the minimum removes
 * the line (the store clamps updates to min_quantity, so it cannot go lower).
 *
 * Feedback follows the category screen: a toast once the item is in, and a
 * plain translated message when it could not be added (seller too far, offline,
 * or the save failed).
 */
export interface HomeCartProduct {
  id: string;
  name: string;
  price: number;
  image_url?: string | null;
  unit?: string | null;
  seller_id?: string | null;
  category?: string | null;
  subcategory?: string | null;
  min_quantity?: number | null;
}

export function useHomeCart() {
  const items = useCartStore((s) => s.items);
  const { showToast } = useCartAnimation();

  const quantityOf = useCallback(
    (productId: string) => items.find((i) => i.product_id === productId && !i.variant_id)?.quantity ?? 0,
    [items]
  );

  const add = useCallback(
    async (product: HomeCartProduct) => {
      if (!product.seller_id) {
        warningHaptic();
        showToast(translateNow('Could not add to cart. Please try again.'), 'error');
        return;
      }
      const minQuantity = Math.max(1, Math.round(Number(product.min_quantity) || 1));
      const item: CartItem = {
        uniqueId: '',
        product_id: product.id,
        name: product.name,
        price: String(product.price),
        quantity: minQuantity,
        image_url: product.image_url || '',
        unit: product.unit || '',
        seller_id: product.seller_id,
        category: product.category || undefined,
        subcategory: product.subcategory || undefined,
        min_quantity: minQuantity,
      };
      try {
        const { synced } = await useCartStore.getState().addToCart(item);
        showToast(translateNow('Item added to cart!'), 'success');
        synced.then((result) => {
          if (result === 'failed') {
            warningHaptic();
            showToast(
              translateNow("Couldn't add {name} to cart. Please try again.").replace('{name}', product.name),
              'error'
            );
          } else if (result === 'queued') {
            showToast(translateNow('Added to cart. It will be saved when you are back online.'), 'success');
          }
        });
      } catch (error: any) {
        console.warn('[Home] addToCart failed:', error);
        warningHaptic();
        showToast(
          isSellerTooFarError(error) && error?.userMessage
            ? error.userMessage
            : userFacingError(error, 'Could not add to cart. Please try again.'),
          'error'
        );
      }
    },
    [showToast]
  );

  const step = useCallback(
    (productId: string, delta: 1 | -1) => {
      const line = useCartStore
        .getState()
        .items.find((i) => i.product_id === productId && !i.variant_id);
      if (!line) return;
      const next = line.quantity + delta;
      const min = Math.max(1, line.min_quantity || 1);
      if (next < min) {
        useCartStore.getState().removeItem(line.uniqueId);
        showToast(translateNow('Removed from cart'), 'success');
      } else {
        useCartStore.getState().updateQuantity(line.uniqueId, next);
      }
    },
    [showToast]
  );

  return { quantityOf, add, step };
}
