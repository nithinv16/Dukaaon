import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, StyleSheet, ScrollView, ActivityIndicator, Alert, Text, Pressable, Image } from 'react-native';
import { Portal, Snackbar, Modal } from 'react-native-paper';
import { useRouter } from 'expo-router';
import { useFocusEffect } from '@react-navigation/native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import NetInfo from '@react-native-community/netinfo';
import { useCartStore, CartItem } from '../../../store/cart';
import { usePaymentStore } from '../../../store/payment';
import { useInstantTranslation } from '../../../hooks/useInstantTranslation';
import { userFacingError, withTimeout, translateNow, SELLER_OUT_OF_AREA_MESSAGE } from '../../../utils/userFacingError';
import { MAX_DISTANCE_KM } from '../../../store/location';
import { SF, RADIUS, SPACE, TYPE, MIN_TOUCH } from '../../../constants/shopfront';
import { DisplayText } from '../../../components/shopfront/DisplayText';
import { Pictogram, pictogramFor } from '../../../components/shopfront/Pictogram';
import { formatRupees } from '../../../components/shopfront/PackTile';
import { parsePackSize } from '../../../utils/packSize';
import { thumbUrl } from '../../../utils/imageThumb';
import { tapHaptic } from '../../../utils/haptics';
import { callNumber } from '../../../constants/support';
import { useHideBottomNavWhileFocused } from '../../../contexts/BottomNavContext';
import { PendingPaymentBanner } from '../../../components/payment/PendingPaymentBanner';
import { supabase } from '../../../services/supabase/supabase';
import { useAuthStore } from '../../../store/auth';
import { useEdgeToEdge, getSafeAreaStyles } from '../../../utils/android15EdgeToEdge';
import { useLanguage } from '../../../contexts/LanguageContext';
import { translationService } from '../../../services/translationService';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useTranslateDynamic } from '../../../utils/translationUtils';
import { SuccessTick } from '../../../components/shopfront/SuccessTick';
import { MasterOrderService } from '../../../services/masterOrderService';
import { ScaledTextInput } from '../../../components/common/ScaledTextInput';
import { quoteDeliveryFee } from '../../../services/delivery/deliveryQuote';

// Safe router hook with validation
const useSafeRouter = () => {
  let router;

  try {
    router = useRouter();
  } catch (error) {
    console.error('[Cart] Error initializing router:', error);
    router = null;
  }

  // Create safe router wrapper
  const safeRouter = {
    push: (path: string) => {
      if (router && typeof router.push === 'function') {
        router.push(path);
      } else {
        console.warn('[Cart] router.push not available for path:', path);
      }
    },
    replace: (path: string) => {
      if (router && typeof router.replace === 'function') {
        router.replace(path);
      } else {
        console.warn('[Cart] router.replace not available for path:', path);
      }
    },
    back: () => {
      if (router && typeof router.back === 'function') {
        router.back();
      } else {
        console.warn('[Cart] router.back not available');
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

// Add this helper function at the top of the file, outside the component
const generateOrderNumber = () => {
  const timestamp = Date.now().toString();
  const random = Math.floor(Math.random() * 1000).toString().padStart(3, '0');
  return `ORD${timestamp}${random}`;
};

// Helper function to check if a product has volatile pricing
const hasVolatilePricing = (productName: string): boolean => {
  if (!productName) return false;

  const volatileKeywords = ['onion', 'potato', 'garlic', 'rice', 'onions', 'potatoes', 'tomato', 'tomatoes'];
  const lowerName = productName.toLowerCase();

  return volatileKeywords.some(keyword => lowerName.includes(keyword));
};

// Nudge type definitions
type NudgeType = 'warning' | 'info' | 'success' | 'error';
type ConditionType = 'always' | 'volatile_products' | 'min_order' | 'item_count' | 'delivery_distance' | 'custom' | 'category';

interface CartNudge {
  id: string;
  nudge_id: string;
  type: NudgeType;
  title: string;
  message: string;
  icon?: string;
  priority: number;
  condition_type: ConditionType;
  condition_value?: any; // JSONB from database
  condition_description?: string;
  storage_key: string;
  display_order: number;
}

// Helper to check if product has volatile pricing (checks both database flag and category)
const checkVolatilePricing = async (
  productId: string,
  productName: string,
  hasVolatileFlag?: boolean,
  category?: string,
  subcategory?: string
): Promise<boolean> => {
  try {
    // First check if product has volatile pricing flag set
    if (hasVolatileFlag === true) {
      return true;
    }

    // If flag is not set, check the database
    const { data: product } = await supabase
      .from('products')
      .select('has_volatile_pricing, category, subcategory')
      .eq('id', productId)
      .single();

    if (product?.has_volatile_pricing === true) {
      return true;
    }

    // Check category-based volatile pricing
    const categoryToCheck = category || product?.category;
    const subcategoryToCheck = subcategory || product?.subcategory;

    if (categoryToCheck) {
      // First check for exact category + subcategory match
      if (subcategoryToCheck) {
        const { data: exactMatch } = await supabase
          .from('volatile_pricing_categories')
          .select('id')
          .eq('category', categoryToCheck)
          .eq('subcategory', subcategoryToCheck)
          .eq('is_active', true)
          .maybeSingle();

        if (exactMatch) {
          return true;
        }
      }

      // Then check for category with NULL subcategory (applies to all subcategories in that category)
      const { data: categoryMatch } = await supabase
        .from('volatile_pricing_categories')
        .select('id')
        .eq('category', categoryToCheck)
        .is('subcategory', null)
        .eq('is_active', true)
        .maybeSingle();

      if (categoryMatch) {
        return true;
      }
    }

    // Fallback to name-based check (for backward compatibility)
    return hasVolatilePricing(productName);
  } catch (error) {
    console.error('Error checking volatile pricing:', error);
    // Fallback to name-based check on error
    return hasVolatilePricing(productName);
  }
};

// Helper to evaluate nudge conditions
const evaluateNudgeCondition = async (
  nudge: CartNudge,
  items: any[],
  context: any
): Promise<boolean> => {
  switch (nudge.condition_type) {
    case 'always':
      return true;

    case 'volatile_products':
      // Check if any item has volatile pricing (using database flags and categories)
      for (const item of items) {
        const isVolatile = await checkVolatilePricing(
          item.product_id,
          item.name,
          item.has_volatile_pricing,
          item.category,
          item.subcategory
        );
        if (isVolatile) return true;
      }
      return false;

    case 'min_order':
      if (!nudge.condition_value?.min_subtotal) return false;
      return context.subtotal > 0 && context.subtotal < nudge.condition_value.min_subtotal;

    case 'item_count':
      if (!nudge.condition_value?.min_count && !nudge.condition_value?.max_count) return false;
      const count = items.reduce((sum, item) => sum + item.quantity, 0);
      if (nudge.condition_value.min_count && count < nudge.condition_value.min_count) return false;
      if (nudge.condition_value.max_count && count > nudge.condition_value.max_count) return false;
      return true;

    case 'delivery_distance':
      if (!nudge.condition_value?.max_distance) return false;
      const distance = context.deliveryDetails?.distance || 0;
      return distance > 0 && distance <= nudge.condition_value.max_distance;

    case 'category':
      if (!nudge.condition_value?.categories || !Array.isArray(nudge.condition_value.categories)) return false;
      return items.some(item => {
        const itemCategory = item.category || '';
        return nudge.condition_value.categories.includes(itemCategory);
      });

    case 'custom':
      // condition_value.rule names a rule built into the app.
      //   price_pending: the cart has a product whose price the seller has not
      //   confirmed yet (products.price_review_required); such carts are cash only.
      if (nudge.condition_value?.rule === 'price_pending') {
        return items.some((item) => item.price_pending === true);
      }
      return false;

    default:
      return false;
  }
};

/** Delivery distance in km from a fee result (number, numeric string or { distance | value }). */
function distanceKmOf(raw: any): number {
  const value = typeof raw === 'number'
    ? raw
    : typeof raw === 'string'
      ? parseFloat(raw)
      : typeof raw === 'object' && raw !== null
        ? Number(raw.distance || raw.value || 0)
        : 0;
  return Number.isFinite(value) ? value : 0;
}

const TEXTS = {
  cartCleared: 'Cart cleared',
  clearFailed: 'Could not clear the cart. Please try again.',
  clearTitle: 'Clear cart?',
  clearMessage: 'All items will be removed from your cart.',
  clearConfirm: 'Clear cart',
  cancel: 'Cancel',
  locationRequired: 'Shop location needed',
  locationRequiredMessage: 'Your shop location is not set. We need it to work out the delivery fee and deliver your order.',
  setLocation: 'Set shop location',
  ok: 'OK',
  orderError: 'Order Error',
  sellerLocationError: "Couldn't calculate delivery fee",
  sellerLocationDetail: "A shop in your cart has no location saved, so we can't work out the delivery fee. Remove its items or call support.",
  noInternet: 'No internet connection. Please check your network and try again.',
  cartSaved: 'Your cart is saved. Place the order when you are back online.',
  orderFailed: 'Could not place your order. Please try again.',
  feeChanged: 'The delivery fee changed. Please check the new total and try again.',
  addPaymentMethod: 'Add payment method',
  placeOrderCod: 'Place order',
  proceedToCheckout: 'Continue to payment',
  emptyTitle: 'Your cart is empty',
  emptyMessage: 'Add some products to get started',
  browseProducts: 'Browse products',
  orderByCall: 'Order by call',
  yourCart: 'Your cart',
  itemsLabel: 'Items',
  deliveryFee: 'Delivery fee',
  feeCalculating: 'Delivery fee: calculating…',
  feeFailed: "Couldn't calculate delivery fee",
  retry: 'Try again',
  freeDelivery: 'Free delivery',
  freeDeliveryHint: 'Add items worth ₹{amount} more for free delivery',
  toPay: 'To pay',
  totalPlusDelivery: '₹{amount} + delivery fee',
  payWith: 'Pay with {method}',
  cashOnDelivery: 'Cash on delivery',
  onlineMethod: 'UPI, card or net banking',
  change: 'Change',
  call: 'Call',
  kmAway: '{km} km away',
  each: '₹{price} each',
  sellerTotal: '{name} total',
  removeShort: 'Remove',
  quantity: 'Quantity',
  dismiss: 'Dismiss',
  removed: '{name} removed',
  undo: 'Undo',
  undoFailed: 'Could not put the item back. Please add it again.',
  priceChanged: 'Price changed ₹{old} → ₹{new}',
  items: 'items',
  item: 'item',
  unknownSeller: 'Unknown Seller',
  product: 'Product',
  twoWheeler: 'Two-wheeler',
  threeWheeler: 'Three-wheeler',
  fourWheeler: 'Four-wheeler',
  km: 'km',
  decrease: 'Decrease quantity',
  increase: 'Increase quantity',
  remove: 'Remove item',
  // Confirmation sheet
  confirmTitle: 'Check your order',
  deliverTo: 'Deliver to',
  noAddress: 'No shop address saved',
  grandTotal: 'Grand total',
  payCash: 'Pay ₹{amount} cash on delivery',
  placeOrder: 'Place order',
  goBack: 'Go back',
  // Success
  orderPlaced: 'Order placed',
  orderNumber: 'Order number',
  amount: 'Amount',
  viewMyOrders: 'View my orders',
};

type FeeStatus = 'calculating' | 'ready' | 'noLocation' | 'error';

export default function Cart() {
  const user = useAuthStore(state => state.user);
  const { insets } = useEdgeToEdge({ statusBarStyle: 'dark' });
  const [snackbarVisible, setSnackbarVisible] = useState(false);
  const [snackbarMessage, setSnackbarMessage] = useState('');
  const [undoItem, setUndoItem] = useState<CartItem | null>(null);
  const { items, removeItem, updateQuantity, loading, clearCart, calculateDeliveryFee, addToCart } = useCartStore();
  const [clearingCart, setClearingCart] = useState(false);
  const [deletingItems, setDeletingItems] = useState<Set<string>>(new Set());
  const [editableQuantities, setEditableQuantities] = useState<{ [key: string]: string }>({});
  const router = useSafeRouter();
  const { defaultMethod } = usePaymentStore();
  const { currentLanguage } = useLanguage();
  const { translateArrayFields } = useTranslateDynamic();
  const [translatedItems, setTranslatedItems] = useState<any[]>([]);
  const [dismissedNudges, setDismissedNudges] = useState<Set<string>>(new Set());
  const [visibleNudges, setVisibleNudges] = useState<CartNudge[]>([]);
  const [cartNudges, setCartNudges] = useState<CartNudge[]>([]);
  const [translatedNudges, setTranslatedNudges] = useState<CartNudge[]>([]);
  const [nudgesLoading, setNudgesLoading] = useState(true);

  // COD placement: confirmation first, one order per tap.
  const [confirmVisible, setConfirmVisible] = useState(false);
  const [isPlacing, setIsPlacing] = useState(false);
  const placingRef = useRef(false);
  const [successInfo, setSuccessInfo] = useState<{ orderNumbers: string[]; amount: number } | null>(null);
  const [feeStatus, setFeeStatus] = useState<FeeStatus>('calculating');

  const { t: tx } = useInstantTranslation(TEXTS);
  const t = (key: keyof typeof TEXTS) => tx[key];
  const fill = (key: keyof typeof TEXTS, values: Record<string, string>) =>
    Object.entries(values).reduce((acc, [k, v]) => acc.replace(`{${k}}`, v), tx[key]);

  // Task screen: the cart has its own bottom action bar, so the floating nav
  // steps aside while the cart has items, and comes back when leaving.
  const hasItems = items.length > 0;
  useHideBottomNavWhileFocused(hasItems);

  // Seller headings: distance and phone for the Call button (display only;
  // the delivery fee has its own lookup below).
  const [sellerMeta, setSellerMeta] = useState<Record<string, { latitude?: number; longitude?: number; phone?: string }>>({});
  const sellerIdsKey = useMemo(
    () => [...new Set(items.map(item => item.seller_id).filter(Boolean))].sort().join(','),
    [items]
  );
  useEffect(() => {
    const ids = sellerIdsKey ? sellerIdsKey.split(',') : [];
    if (ids.length === 0) return;
    let cancelled = false;
    (async () => {
      try {
        const [locations, phones] = await Promise.all([
          withTimeout(supabase.from('seller_details').select('user_id, latitude, longitude').in('user_id', ids), 15000),
          withTimeout(supabase.from('profiles').select('id, phone_number').in('id', ids), 15000),
        ]);
        if (cancelled) return;
        const next: Record<string, { latitude?: number; longitude?: number; phone?: string }> = {};
        ((locations as any)?.data || []).forEach((row: any) => {
          if (row?.latitude && row?.longitude) {
            next[row.user_id] = { ...next[row.user_id], latitude: Number(row.latitude), longitude: Number(row.longitude) };
          }
        });
        ((phones as any)?.data || []).forEach((row: any) => {
          if (row?.phone_number) next[row.id] = { ...next[row.id], phone: String(row.phone_number) };
        });
        setSellerMeta(next);
      } catch (error) {
        console.warn('[Cart] Could not load seller headings:', error);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [sellerIdsKey]);

  // Sync editable quantities with cart items (only add new items, don't overwrite existing edits)
  useEffect(() => {
    setEditableQuantities(prev => {
      const updated: { [key: string]: string } = { ...prev };
      items.forEach(item => {
        // Only initialize if not already set (allows user to edit without interference)
        if (!(item.uniqueId in updated)) {
          updated[item.uniqueId] = item.quantity.toString();
        }
      });
      // Remove quantities for items that no longer exist in cart
      Object.keys(updated).forEach(key => {
        if (!items.find(item => item.uniqueId === key)) {
          delete updated[key];
        }
      });
      return updated;
    });
  }, [items]);

  const handleQuantityInputChange = (itemId: string, text: string) => {
    // Allow empty string for editing, but validate on blur
    if (text === '' || /^\d+$/.test(text)) {
      setEditableQuantities(prev => ({
        ...prev,
        [itemId]: text
      }));
    }
  };

  const handleQuantityBlur = async (itemId: string, item: typeof items[0]) => {
    const textValue = editableQuantities[itemId] || item.quantity.toString();
    const numValue = parseInt(textValue, 10);
    const minQuantity = item.min_quantity || 1;

    if (textValue === '' || isNaN(numValue) || numValue < minQuantity) {
      // Reset to current quantity or min_quantity
      const finalQuantity = Math.max(minQuantity, item.quantity);
      setEditableQuantities(prev => ({
        ...prev,
        [itemId]: finalQuantity.toString()
      }));
      // If value is less than min_quantity, update to min_quantity
      if (!isNaN(numValue) && numValue < minQuantity) {
        await updateQuantity(itemId, minQuantity);
        // Sync editableQuantities after update
        setEditableQuantities(prev => ({
          ...prev,
          [itemId]: minQuantity.toString()
        }));
      } else if (textValue === '' || isNaN(numValue)) {
        // Empty or invalid input - reset to current quantity
        setEditableQuantities(prev => ({
          ...prev,
          [itemId]: item.quantity.toString()
        }));
      }
    } else {
      // Update quantity if it changed
      if (numValue !== item.quantity) {
        await updateQuantity(itemId, numValue);
      }
      // Ensure display matches the validated quantity
      setEditableQuantities(prev => ({
        ...prev,
        [itemId]: numValue.toString()
      }));
    }
  };

  const [locationLoading, setLocationLoading] = useState(true);
  const [deliveryDetails, setDeliveryDetails] = useState({
    fee: 0,
    vehicleType: '2 wheeler',
    distance: 0
  });
  // Set by the database (app_config 'delivery_fee'); null = no free delivery.
  const [freeDeliveryMin, setFreeDeliveryMin] = useState<number | null>(null);

  // Store locations for delivery calculation
  const [userLocation, setUserLocation] = useState({
    latitude: 0,
    longitude: 0
  });

  useEffect(() => {
    useCartStore.getState().loadCart();
    // Restore the remembered payment method (Cash on Delivery if none).
    usePaymentStore.getState().hydrateDefaultMethod?.();
    loadUserLocation();
    loadDismissedNudges();
    loadCartNudges();
  }, []);

  // Helper to normalize invalid icon names to valid Material Community Icons
  const normalizeIconName = (icon: string | null | undefined, type: NudgeType): string | undefined => {
    if (!icon) return undefined;

    // Map invalid icon names to valid ones
    const iconMap: Record<string, string> = {
      'alert-circle-outline': 'alert-circle',
      'information-circle-outline': 'information',
      'cash-outline': 'cash',
      'checkmark-circle-outline': 'check-circle',
      'close-circle-outline': 'close-circle',
    };

    // Check if icon needs normalization
    if (iconMap[icon]) {
      return iconMap[icon];
    }

    // Return the icon as-is if it's valid, otherwise return undefined to use default
    return icon;
  };

  // Load cart nudges from database
  const loadCartNudges = async () => {
    try {
      setNudgesLoading(true);
      const { data, error } = await supabase
        .from('cart_nudges')
        .select('*')
        .eq('is_active', true)
        .order('priority', { ascending: false })
        .order('display_order', { ascending: true });

      if (error) throw error;

      if (data) {
        // Map database data to CartNudge interface and normalize invalid icons
        const mappedNudges: CartNudge[] = data.map(nudge => {
          const nudgeType = nudge.type as NudgeType;
          const normalizedIcon = normalizeIconName(nudge.icon, nudgeType);

          return {
            id: nudge.id,
            nudge_id: nudge.nudge_id,
            type: nudgeType,
            title: nudge.title,
            message: nudge.message,
            icon: normalizedIcon,
            priority: nudge.priority,
            condition_type: nudge.condition_type as ConditionType,
            condition_value: nudge.condition_value || undefined,
            condition_description: nudge.condition_description || undefined,
            storage_key: nudge.storage_key,
            display_order: nudge.display_order
          };
        });

        setCartNudges(mappedNudges);
        // Translate nudges when language changes
        translateCartNudges(mappedNudges);
      }
    } catch (error) {
      console.error('Error loading cart nudges:', error);
      setCartNudges([]); // Fallback to empty array
    } finally {
      setNudgesLoading(false);
    }
  };

  // Translate cart nudges based on current language
  const translateCartNudges = async (nudges: CartNudge[]) => {
    if (currentLanguage === 'en' || nudges.length === 0) {
      setTranslatedNudges(nudges);
      return;
    }

    try {
      const translatedNudges = await Promise.all(
        nudges.map(async (nudge) => {
          const [translatedTitle, translatedMessage] = await Promise.all([
            translationService.translateText(nudge.title, currentLanguage),
            translationService.translateText(nudge.message, currentLanguage)
          ]);

          return {
            ...nudge,
            title: translatedTitle.translatedText || nudge.title,
            message: translatedMessage.translatedText || nudge.message
          };
        })
      );

      setTranslatedNudges(translatedNudges);
    } catch (error) {
      console.error('Error translating cart nudges:', error);
      // Keep original nudges on error
      setTranslatedNudges(nudges);
    }
  };

  // Re-translate nudges when language changes
  useEffect(() => {
    if (cartNudges.length > 0) {
      translateCartNudges(cartNudges);
    } else {
      setTranslatedNudges([]);
    }
  }, [currentLanguage, cartNudges.length]);

  // Translate cart items when language or items change
  useEffect(() => {
    const translateItems = async () => {
      if (items.length === 0) {
        setTranslatedItems([]);
        return;
      }

      if (currentLanguage === 'en') {
        setTranslatedItems(items);
        return;
      }

      try {
        // Note: Product names (item.name) should NOT be translated - they are brand names/proper nouns
        // Note: Unit should NOT be translated - it's a measurement unit (kg, liter, etc.)
        // Only translate seller_name field
        // Seller names are proper nouns too, so nothing in a cart line is translated.
        const translated = items;
        setTranslatedItems(translated);
      } catch (error) {
        console.error('Error translating cart items:', error);
        setTranslatedItems(items); // Fallback to original items
      }
    };

    translateItems();
  }, [items, currentLanguage, translateArrayFields]);

  const calculateSubtotal = () => {
    return items.reduce((total, item) => {
      return total + (Number(item.price) * item.quantity);
    }, 0);
  };

  // Check which nudges should be shown
  useEffect(() => {
    if (items.length === 0 || nudgesLoading || cartNudges.length === 0) {
      setVisibleNudges([]);
      return;
    }

    const context = {
      subtotal: calculateSubtotal(),
      itemCount: items.length,
      deliveryFee: deliveryDetails.fee,
      userLocation,
      deliveryDetails
    };

    // Evaluate conditions for each nudge asynchronously
    const evaluateNudges = async () => {
      const activeNudges: CartNudge[] = [];

      // Use translated nudges if available, otherwise use original cartNudges
      const nudgesToEvaluate = translatedNudges.length > 0 &&
        translatedNudges.length === cartNudges.length ? translatedNudges : cartNudges;

      for (const nudge of nudgesToEvaluate) {
        // Don't show if dismissed
        if (dismissedNudges.has(nudge.nudge_id)) continue;

        // Evaluate condition
        const shouldShow = await evaluateNudgeCondition(nudge, items, context);
        if (shouldShow) {
          activeNudges.push(nudge);
        }
      }

      // Sort by priority (higher first), then by display_order
      activeNudges.sort((a, b) => {
        if (b.priority !== a.priority) {
          return b.priority - a.priority;
        }
        return a.display_order - b.display_order;
      });

      setVisibleNudges(activeNudges);
    };

    evaluateNudges();
  }, [items, dismissedNudges, deliveryDetails, userLocation, cartNudges, translatedNudges, nudgesLoading]);

  // Default expiration time: 7 days (can be customized per nudge in database)
  const NUDGE_EXPIRATION_DAYS = 7;
  const NUDGE_EXPIRATION_MS = NUDGE_EXPIRATION_DAYS * 24 * 60 * 60 * 1000;

  // Load all dismissed nudges from AsyncStorage
  const loadDismissedNudges = async () => {
    try {
      const dismissed = new Set<string>();

      // Load dismissed nudges from database cart_nudges table
      const { data: nudges } = await supabase
        .from('cart_nudges')
        .select('nudge_id, storage_key')
        .eq('is_active', true);

      if (nudges) {
        const now = Date.now();
        for (const nudge of nudges) {
          const value = await AsyncStorage.getItem(nudge.storage_key);

          if (value) {
            try {
              // Try to parse as JSON (new format with timestamp)
              const dismissalData = JSON.parse(value);
              if (dismissalData.dismissed) {
                const dismissedAt = dismissalData.dismissedAt || 0;
                const elapsed = now - dismissedAt;

                // Only consider dismissed if within expiration period
                if (elapsed < NUDGE_EXPIRATION_MS) {
                  dismissed.add(nudge.nudge_id);
                } else {
                  // Expired dismissal - remove it from storage
                  await AsyncStorage.removeItem(nudge.storage_key);
                }
              }
            } catch (parseError) {
              // Legacy format: just 'true' string - treat as dismissed without expiration
              // For backward compatibility, we'll keep old dismissals but allow them to be manually reset
              if (value === 'true') {
                dismissed.add(nudge.nudge_id);
              }
            }
          }
        }
      }

      setDismissedNudges(dismissed);
    } catch (error) {
      console.error('Error loading dismissed nudges:', error);
    }
  };

  // Handle dismissing a specific nudge
  const handleDismissNudge = async (nudgeId: string, storageKey: string) => {
    try {
      // Store dismissal with timestamp
      const dismissalData = {
        dismissed: true,
        dismissedAt: Date.now()
      };

      await AsyncStorage.setItem(storageKey, JSON.stringify(dismissalData));
      setDismissedNudges(prev => new Set(prev).add(nudgeId));
      setVisibleNudges(prev => prev.filter(n => n.nudge_id !== nudgeId));
    } catch (error) {
      console.error('Error saving nudge dismissal:', error);
      // Still update state even if storage fails
      setDismissedNudges(prev => new Set(prev).add(nudgeId));
      setVisibleNudges(prev => prev.filter(n => n.nudge_id !== nudgeId));
    }
  };

  // Simplified approach to location loading and delivery calculation
  useEffect(() => {
    if (items.length > 0) {
      // Load user location only
      loadUserLocation().then(() => {
        setLocationLoading(false);
      }).catch(error => {
        console.error('Error loading user location:', error);
        setLocationLoading(false);
      });
    } else {
      setLocationLoading(false);
    }
  }, [items]);

  // Effect to calculate delivery fee when locations and loading state change
  useEffect(() => {
    if (locationLoading || items.length === 0) return;
    if (userLocation?.latitude && userLocation?.longitude) {
      calculateDeliveryFeeForCart();
    } else {
      setFeeStatus('noLocation');
    }
  }, [locationLoading, userLocation, items]);

  // Simplified user location fetching - focus on profile table only
  const loadUserLocation = async () => {
    try {
      const user = useAuthStore.getState().user;
      if (!user?.id) return false;

      // Get retailer's location directly from profiles table
      const { data, error } = await withTimeout(
        supabase
          .from('profiles')
          .select('latitude, longitude')
          .eq('id', user.id)
          .single(),
        15000
      );

      if (!error && data && data.latitude && data.longitude) {
        setUserLocation({
          latitude: Number(data.latitude),
          longitude: Number(data.longitude)
        });
        return true;
      }
      // Fall back to the signed-in profile, which may be all we have offline.
      if (Number(user.latitude) && Number(user.longitude)) {
        setUserLocation({ latitude: Number(user.latitude), longitude: Number(user.longitude) });
        return true;
      }
      console.error('No retailer location in profile:', error || 'Missing data');
      return false;
    } catch (error) {
      console.error('Error loading user location:', error);
      const fallback = useAuthStore.getState().user;
      if (Number(fallback?.latitude) && Number(fallback?.longitude)) {
        setUserLocation({ latitude: Number(fallback!.latitude), longitude: Number(fallback!.longitude) });
        return true;
      }
      return false;
    }
  };

  /** Seller coordinates for every seller in the cart, or null if any is missing. */
  const fetchSellerLocations = async (sellerIds: string[]) => {
    const { data, error } = await withTimeout(
      supabase
        .from('seller_details')
        .select('user_id, latitude, longitude')
        .in('user_id', sellerIds),
      15000
    );
    if (error) throw error;
    const map: Record<string, { latitude: number; longitude: number }> = {};
    (data || []).forEach((row: any) => {
      if (row?.latitude && row?.longitude) {
        map[row.user_id] = { latitude: Number(row.latitude), longitude: Number(row.longitude) };
      }
    });
    return sellerIds.every(id => map[id]) ? map : null;
  };

  /**
   * Delivery fee for the whole cart: one trip, priced from the farthest seller
   * and the combined order. Never shows ₹0 for "unknown": the status says
   * whether the fee is still being worked out or could not be worked out.
   */
  const computeCartDeliveryFee = async () => {
    if (!userLocation?.latitude || !userLocation?.longitude) {
      return { status: 'noLocation' as FeeStatus, details: null, farthestSellerId: '' };
    }
    const sellerIds = [...new Set(items.map(item => item.seller_id).filter(Boolean))];
    if (sellerIds.length === 0) {
      return { status: 'error' as FeeStatus, details: null, farthestSellerId: '' };
    }
    const unitCount = items.reduce((count, item) => count + item.quantity, 0);
    // The database decides the fee (quote_delivery_fee). The built-in formula
    // below is only used while the database cannot quote.
    const quote = await quoteDeliveryFee(sellerIds, calculateSubtotal(), unitCount);
    if (quote.status === 'ok') {
      setFreeDeliveryMin(quote.freeDeliveryMinSubtotal);
      return {
        status: 'ready' as FeeStatus,
        details: { fee: quote.fee, vehicleType: quote.vehicleType, distance: quote.distance },
        farthestSellerId: sellerIds.includes(quote.farthestSellerId) ? quote.farthestSellerId : sellerIds[0],
      };
    }
    if (quote.status === 'noLocation') {
      return { status: 'noLocation' as FeeStatus, details: null, farthestSellerId: '' };
    }
    if (quote.status === 'sellerLocationMissing') {
      return { status: 'error' as FeeStatus, details: null, farthestSellerId: '' };
    }
    setFreeDeliveryMin(null);
    const locations = await fetchSellerLocations(sellerIds);
    if (!locations) {
      return { status: 'error' as FeeStatus, details: null, farthestSellerId: '' };
    }
    let farthestSellerId = sellerIds[0];
    let farthestDistance = -1;
    for (const sellerId of sellerIds) {
      const loc = locations[sellerId];
      const distance = calculateDistance(
        Number(userLocation.latitude),
        Number(userLocation.longitude),
        loc.latitude,
        loc.longitude
      );
      if (distance > farthestDistance) {
        farthestDistance = distance;
        farthestSellerId = sellerId;
      }
    }
    const farthest = locations[farthestSellerId];
    const details = calculateDeliveryFee(
      calculateSubtotal(),
      unitCount,
      Number(userLocation.latitude),
      Number(userLocation.longitude),
      farthest.latitude,
      farthest.longitude
    );
    return { status: 'ready' as FeeStatus, details, farthestSellerId };
  };

  // Batch delivery fee calculation for cart display
  const calculateDeliveryFeeForCart = async () => {
    setFeeStatus('calculating');
    try {
      const result = await computeCartDeliveryFee();
      setFeeStatus(result.status);
      if (result.details) {
        setDeliveryDetails(result.details);
        return result.details.fee;
      }
      return null;
    } catch (error) {
      console.error('Error in delivery calculation wrapper:', error);
      setFeeStatus('error');
      return null;
    }
  };

  // Helper function to calculate distance
  const calculateDistance = (lat1: number, lon1: number, lat2: number, lon2: number): number => {
    const R = 6371; // Radius of the earth in km
    const dLat = deg2rad(lat2 - lat1);
    const dLon = deg2rad(lon2 - lon1);
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(deg2rad(lat1)) * Math.cos(deg2rad(lat2)) *
      Math.sin(dLon / 2) * Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c; // Distance in km
  };

  const deg2rad = (deg: number): number => {
    return deg * (Math.PI / 180);
  };

  // Nudge tones (Shopfront colours; text stays readable on each ground)
  const getNudgeStyles = (type: NudgeType) => {
    switch (type) {
      case 'warning':
        return { background: SF.cream, iconColor: SF.awning, titleColor: SF.cocoa };
      case 'error':
        return { background: SF.wash, iconColor: SF.danger, titleColor: SF.danger };
      case 'success':
        return { background: SF.wash, iconColor: SF.save, titleColor: SF.save };
      default: // info
        return { background: SF.wash, iconColor: SF.ink, titleColor: SF.cocoa };
    }
  };

  // Helper to get default icon based on nudge type (using valid Material Community Icons)
  const getDefaultIcon = (type: NudgeType): string => {
    switch (type) {
      case 'warning':
        return 'alert-circle';
      case 'error':
        return 'close-circle';
      case 'success':
        return 'check-circle';
      default:
        return 'information';
    }
  };

  const feeKnown = feeStatus === 'ready';

  // Calculate total including delivery fee (only meaningful when the fee is known)
  const calculateTotal = () => {
    const subtotal = calculateSubtotal();
    return subtotal + (feeKnown ? deliveryDetails.fee : 0);
  };

  const showSnackbar = (message: string, undo: CartItem | null = null) => {
    setUndoItem(undo);
    setSnackbarMessage(message);
    setSnackbarVisible(true);
  };

  // Clearing the cart is destructive: always ask first.
  const handleClearCart = () => {
    Alert.alert(t('clearTitle'), t('clearMessage'), [
      { text: t('cancel'), style: 'cancel' },
      {
        text: t('clearConfirm'),
        style: 'destructive',
        onPress: async () => {
          try {
            setClearingCart(true);
            await clearCart();
            showSnackbar(t('cartCleared'));
          } catch (error) {
            console.error('Error clearing cart:', error);
            showSnackbar(t('clearFailed'));
          } finally {
            setClearingCart(false);
          }
        },
      },
    ]);
  };

  // Single-item delete with Undo.
  const handleRemoveItem = (item: CartItem) => {
    const uniqueId = item.uniqueId!;
    setDeletingItems(prev => new Set(prev).add(uniqueId));
    // Small delay to allow UI to update
    setTimeout(() => {
      removeItem(uniqueId);
      setDeletingItems(prev => {
        const next = new Set(prev);
        next.delete(uniqueId);
        return next;
      });
      showSnackbar(fill('removed', { name: item.name || t('product') }), item);
    }, 50);
  };

  const handleUndoRemove = async () => {
    const item = undoItem;
    setSnackbarVisible(false);
    setUndoItem(null);
    if (!item) return;
    try {
      // Same shop as before, so the distance check passes. addToCart saves it
      // again at the current price.
      const { previous_price, ...rest } = item;
      void previous_price;
      await addToCart({ ...rest, uniqueId: '' });
    } catch (error) {
      console.error('Error undoing remove:', error);
      showSnackbar(t('undoFailed'));
    }
  };

  // A placeholder price (₹1 until the seller confirms it) is settled at the
  // door, so such a cart can only be paid by cash on delivery.
  const hasPricePending = items.some((i) => i.price_pending);
  const isCod = hasPricePending || defaultMethod?.type === 'cod';
  const orderPaymentMethod = hasPricePending ? 'cod' : defaultMethod?.type || 'cod';

  /** Items grouped under their shop, in the order they appear in the cart. */
  const sellerGroups = useMemo(() => {
    const source = translatedItems.length > 0 ? translatedItems : items;
    const groups: { sellerId: string; sellerName: string; items: any[]; subtotal: number }[] = [];
    const index: Record<string, number> = {};
    source.forEach((item: any) => {
      const original = items.find(i => i.uniqueId === item.uniqueId) || item;
      const key = original.seller_id || 'unknown';
      if (index[key] === undefined) {
        index[key] = groups.length;
        groups.push({ sellerId: key, sellerName: item.seller_name || original.seller_name || '', items: [], subtotal: 0 });
      }
      const group = groups[index[key]];
      group.items.push(item);
      group.subtotal += Number(original.price) * original.quantity;
    });
    return groups;
  }, [items, translatedItems]);

  const placeOrder = async (confirmedFee: number) => {
    // One order per tap, even if the button is pressed twice quickly.
    if (placingRef.current) return;
    placingRef.current = true;
    setIsPlacing(true);
    try {
      if (!user?.id) return;

      // Offline: say so plainly, and that nothing is lost.
      const net = await NetInfo.fetch().catch(() => null);
      if (net && net.isConnected === false) {
        Alert.alert(t('noInternet'), t('cartSaved'), [{ text: t('ok') }]);
        return;
      }

      // Basic validation
      if (!userLocation?.latitude || !userLocation?.longitude) {
        Alert.alert(t('locationRequired'), t('locationRequiredMessage'), [
          { text: t('cancel'), style: 'cancel' },
          { text: t('setLocation'), onPress: () => router.push('/(main)/settings/edit-profile') },
        ]);
        return;
      }

      // Same fee calculation as the one the buyer just confirmed.
      let feeResult;
      try {
        feeResult = await computeCartDeliveryFee();
      } catch (feeError) {
        console.error('Delivery fee lookup failed:', feeError);
        Alert.alert(t('orderError'), userFacingError(feeError, TEXTS.sellerLocationDetail), [{ text: t('ok') }]);
        return;
      }
      if (feeResult.status !== 'ready' || !feeResult.details) {
        Alert.alert(t('sellerLocationError'), t('sellerLocationDetail'), [{ text: t('ok') }]);
        return;
      }
      // Sellers deliver only within MAX_DISTANCE_KM; the database refuses it too.
      if (distanceKmOf(feeResult.details.distance) > MAX_DISTANCE_KM) {
        Alert.alert(t('orderError'), translateNow(SELLER_OUT_OF_AREA_MESSAGE), [{ text: t('ok') }]);
        return;
      }
      const totalDeliveryFee = feeResult.details.fee;
      if (Math.abs(totalDeliveryFee - confirmedFee) > 0.5) {
        // Never charge something other than what was confirmed.
        setDeliveryDetails(feeResult.details);
        setFeeStatus('ready');
        Alert.alert(t('orderError'), t('feeChanged'), [{ text: t('ok') }]);
        return;
      }

      // Group items by seller
      const itemsBySeller = items.reduce((acc, item) => {
        if (!acc[item.seller_id]) {
          acc[item.seller_id] = [];
        }
        acc[item.seller_id].push(item);
        return acc;
      }, {} as Record<string, typeof items>);

      // Prepare delivery address
      const deliveryAddress = {
        street: user.business_details?.address || '',
        city: user.business_details?.city || '',
        state: user.business_details?.state || '',
        postal_code: user.business_details?.postal_code || '',
        address: user.business_details?.address || '',
        pincode: user.business_details?.postal_code || '',
        country: 'India',
        latitude: Number(userLocation.latitude),
        longitude: Number(userLocation.longitude)
      };

      let totalAmount = 0;
      const ordersBySeller: Record<string, any> = {};

      for (const [seller_id, sellerItems] of Object.entries(itemsBySeller)) {
        const subtotal = sellerItems.reduce((total, item) =>
          total + (Number(item.price) * item.quantity), 0);
        totalAmount += subtotal;

        // Only the farthest seller gets the delivery fee, others get 0
        const deliveryFeeForThisSeller = seller_id === feeResult.farthestSellerId ? totalDeliveryFee : 0;

        ordersBySeller[seller_id] = {
          user_id: user.id,
          seller_id: seller_id,
          items: sellerItems.map(item => ({
            product_id: item.product_id,
            quantity: item.quantity,
            price: item.price,
            name: item.name,
            unit: item.unit,
            ...(item.price_pending ? { price_pending: true } : {}),
          })),
          total_amount: subtotal,
          delivery_fee: deliveryFeeForThisSeller, // Explicitly set delivery fee
          status: 'pending',
          payment_method: orderPaymentMethod,
          delivery_address: user.business_details?.shopName
            ? `${user.business_details.shopName}, ${user.business_details?.address || ''}`
            : user.business_details?.address || '',
          order_number: generateOrderNumber(),
        };
      }

      // Use MasterOrderService to place the complete order
      // (static import above: dynamic import() failed at runtime with "Requiring unknown module")

      const result = await MasterOrderService.placeCompleteOrder(
        user.id,
        ordersBySeller,
        deliveryAddress,
        totalAmount, // Pass only the subtotal without delivery fee
        totalDeliveryFee,
        orderPaymentMethod,
        undefined // delivery instructions
      );

      if (!result.success) {
        console.error('Error placing master order:', result.error);
        Alert.alert(t('orderError'), userFacingError(new Error(result.error || ''), TEXTS.orderFailed), [
          { text: t('ok') },
        ]);
        return;
      }

      // Clear cart immediately after successful order placement
      await clearCart();

      const orderNumbers = (result.orders || []).map(o => String(o.order_number)).filter(Boolean);
      setConfirmVisible(false);
      setSuccessInfo({
        orderNumbers: orderNumbers.length > 0 ? orderNumbers : result.orderNumber ? [result.orderNumber] : [],
        amount: totalAmount + totalDeliveryFee,
      });
    } catch (error) {
      console.error('Error placing order:', error);
      Alert.alert(t('orderError'), userFacingError(error, TEXTS.orderFailed), [{ text: t('ok') }]);
    } finally {
      placingRef.current = false;
      setIsPlacing(false);
    }
  };

  const handleCheckout = async () => {
    if (!feeKnown) {
      // The order can't be placed until the delivery fee is known; say why
      // instead of leaving a dead button.
      if (feeStatus === 'noLocation') {
        Alert.alert(t('locationRequired'), t('locationRequiredMessage'), [
          { text: t('cancel'), style: 'cancel' },
          { text: t('setLocation'), onPress: () => router.push('/(main)/settings/edit-profile') },
        ]);
      } else if (feeStatus === 'error') {
        Alert.alert(t('feeFailed'), t('sellerLocationDetail'), [
          { text: t('cancel'), style: 'cancel' },
          { text: t('retry'), onPress: () => calculateDeliveryFeeForCart() },
        ]);
      } else {
        setSnackbarMessage(t('feeCalculating'));
        setSnackbarVisible(true);
      }
      return;
    }
    // The farthest seller is outside the service area: say so before checkout.
    if (distanceKmOf(deliveryDetails.distance) > MAX_DISTANCE_KM) {
      Alert.alert(t('orderError'), translateNow(SELLER_OUT_OF_AREA_MESSAGE), [{ text: t('ok') }]);
      return;
    }
    if (!defaultMethod && !hasPricePending) {
      router.push(`/(main)/payment/methods?amount=${calculateTotal()}`);
    } else if (isCod) {
      // Check connectivity before showing the summary, so the problem is named.
      const net = await NetInfo.fetch().catch(() => null);
      if (net && net.isConnected === false) {
        Alert.alert(t('noInternet'), t('cartSaved'), [{ text: t('ok') }]);
        return;
      }
      setConfirmVisible(true);
    } else {
      // Pass delivery fee and total to checkout
      const subtotal = calculateSubtotal();
      const deliveryFee = deliveryDetails.fee;
      router.push({
        pathname: '/(main)/checkout',
        params: {
          subtotal: subtotal.toString(),
          deliveryFee: deliveryFee.toString(),
          total: calculateTotal().toString(),
        }
      } as any);
    }
  };

  const getButtonLabel = () => {
    if (!defaultMethod && !hasPricePending) {
      return t('addPaymentMethod');
    }
    if (isCod) {
      return t('placeOrderCod');
    }
    return t('proceedToCheckout');
  };

  const vehicleLabel = (vehicleType: string) => {
    if (vehicleType.startsWith('2')) return t('twoWheeler');
    if (vehicleType.startsWith('3')) return t('threeWheeler');
    if (vehicleType.startsWith('4')) return t('fourWheeler');
    return vehicleType;
  };

  const distanceLabel = () => `${distanceKmOf(deliveryDetails.distance).toFixed(1)} ${t('km')}`;

  if (loading) {
    return (
      <View style={[styles.container, styles.centerContent, getSafeAreaStyles(insets)]}>
        <ActivityIndicator size="large" color={SF.awning} />
      </View>
    );
  }

  const rupees = (value: number) => formatRupees(value);
  // Templates that already contain "₹" take the number without it.
  const plain = (value: number) => formatRupees(value).slice(1);

  const shopName = user?.business_details?.shopName || '';
  const addressLine = [user?.business_details?.address, user?.business_details?.city, user?.business_details?.postal_code]
    .filter(Boolean)
    .join(', ');

  const header = (
    <View style={styles.header}>
      <Pressable
        onPress={() => router.back()}
        style={styles.headerButton}
        android_ripple={{ color: SF.cream2, borderless: true }}
        accessibilityRole="button"
        accessibilityLabel={t('goBack')}
      >
        <MaterialCommunityIcons name="arrow-left" size={26} color={SF.cocoa} />
      </Pressable>
      <DisplayText style={styles.headerTitle} numberOfLines={1}>
        {t('yourCart')}
      </DisplayText>
      {items.length > 0 && (
        <Pressable
          onPress={handleClearCart}
          disabled={clearingCart}
          style={styles.headerButton}
          android_ripple={{ color: SF.cream2, borderless: true }}
          accessibilityRole="button"
          accessibilityLabel={t('clearConfirm')}
          accessibilityState={{ disabled: clearingCart }}
        >
          <MaterialCommunityIcons name="trash-can-outline" size={24} color={SF.cocoa} />
        </Pressable>
      )}
    </View>
  );

  const snackbarView = (
    <Portal>
      <Snackbar
        visible={snackbarVisible}
        onDismiss={() => setSnackbarVisible(false)}
        duration={items.length === 0 ? 5000 : undoItem ? 6000 : 3000}
        style={styles.snackbar}
        wrapperStyle={styles.snackbarWrapper}
        action={undoItem ? { label: t('undo'), onPress: handleUndoRemove, labelStyle: styles.snackbarAction } : undefined}
      >
        <Text style={styles.snackbarText}>{snackbarMessage}</Text>
      </Snackbar>
    </Portal>
  );

  const successModal = (
    <Portal>
      <Modal overlayAccessibilityLabel={translateNow('Close')}
        visible={!!successInfo}
        onDismiss={() => {
          setSuccessInfo(null);
          router.replace('/(main)/orders');
        }}
        style={styles.sheetWrap}
        contentContainerStyle={[styles.sheet, { paddingBottom: SPACE.lg + insets.bottom }]}
      >
        <View style={styles.successIcon}>
          <SuccessTick play={!!successInfo} />
        </View>
        <DisplayText style={[styles.sheetTitle, styles.centerText]}>{t('orderPlaced')}</DisplayText>
        {successInfo && successInfo.orderNumbers.length > 0 && (
          <Text style={[styles.sheetLine, styles.centerText]}>
            {t('orderNumber')}: {successInfo.orderNumbers.join(', ')}
          </Text>
        )}
        {successInfo && (
          <DisplayText style={[styles.sheetAmount, styles.centerText]}>
            {t('amount')}: {rupees(successInfo.amount)}
          </DisplayText>
        )}
        {successInfo && (
          <Text style={[styles.sheetPayCash, styles.centerText]}>
            {fill('payCash', { amount: plain(successInfo.amount) })}
          </Text>
        )}
        <PrimaryButton
          label={t('viewMyOrders')}
          onPress={() => {
            setSuccessInfo(null);
            router.replace('/(main)/orders');
          }}
        />
      </Modal>
    </Portal>
  );

  if (items.length === 0) {
    return (
      <View style={[styles.container, getSafeAreaStyles(insets)]}>
        {header}
        <PendingPaymentBanner />
        <View style={styles.emptyBody}>
          <View style={styles.emptyWell}>
            <MaterialCommunityIcons name="cart-outline" size={40} color={SF.awning} />
          </View>
          <DisplayText style={styles.emptyTitle}>{t('emptyTitle')}</DisplayText>
          <Text style={styles.emptyText}>{t('emptyMessage')}</Text>
          <View style={styles.emptyCartActions}>
            <PrimaryButton label={t('browseProducts')} onPress={() => router.push('/(main)/screens/categories')} />
            <SecondaryButton
              label={t('orderByCall')}
              icon="phone-outline"
              onPress={() => router.push('/(main)/phone-order')}
            />
          </View>
        </View>
        {successModal}
        {snackbarView}
      </View>
    );
  }

  const subtotalValue = calculateSubtotal();

  const renderFeeValue = () => {
    if (locationLoading || feeStatus === 'calculating') {
      return (
        <View style={styles.feeStatusRow}>
          <ActivityIndicator size="small" color={SF.awning} />
          <Text style={styles.feeStatusText}>{t('feeCalculating')}</Text>
        </View>
      );
    }
    if (feeStatus === 'ready') {
      return deliveryDetails.fee > 0 ? (
        <Text style={styles.billValue}>{rupees(deliveryDetails.fee)}</Text>
      ) : (
        <Text style={[styles.billValue, styles.saveText]}>{t('freeDelivery')}</Text>
      );
    }
    return <Text style={styles.feeErrorText}>{t('feeFailed')}</Text>;
  };

  const openPaymentMethods = () =>
    // The amount (used for "Pay with UPI app") is only passed once the
    // delivery fee is known, so checkout never shows a wrong total.
    router.push(feeKnown ? `/(main)/payment/methods?amount=${calculateTotal()}` : '/(main)/payment/methods');

  const renderLine = (item: any, index: number, count: number) => {
    const originalItem = items.find(i => i.uniqueId === item.uniqueId) || item;
    const uniqueId = originalItem.uniqueId!;
    const minQuantity = originalItem.min_quantity || 1;
    const atMinimum = originalItem.quantity <= minQuantity;
    const name = originalItem?.name || t('product');
    return (
      <View key={`${item.uniqueId}-${index}`} style={[styles.line, index < count - 1 && styles.lineDivider]}>
        <LineThumb name={originalItem.name} unit={originalItem.unit} imageUrl={originalItem.image_url} />
        <View style={styles.lineBody}>
          <Text style={styles.lineName} numberOfLines={2}>
            {name}
          </Text>
          {/* Line total first (what this line costs), unit price as the secondary line. */}
          <DisplayText style={styles.lineTotal}>
            {rupees((Number(originalItem.price) || 0) * (Number(originalItem.quantity) || 0))}
          </DisplayText>
          <Text style={styles.lineEach}>{fill('each', { price: plain(Number(originalItem.price)) })}</Text>
          {originalItem.previous_price && (
            <Text style={styles.priceChanged}>
              {fill('priceChanged', {
                old: plain(Number(originalItem.previous_price)),
                new: plain(Number(originalItem.price)),
              })}
            </Text>
          )}
          <Pressable
            onPress={() => {
              tapHaptic();
              handleRemoveItem(originalItem);
            }}
            disabled={deletingItems.has(uniqueId)}
            // 28dp row + 10dp above and below = 48dp tall touch area (stays inside the line's padding).
            hitSlop={{ top: 10, bottom: 10, left: 4, right: 12 }}
            style={styles.removeLink}
            accessibilityRole="button"
            accessibilityLabel={`${t('remove')}: ${name}`}
          >
            <Text style={styles.removeLinkText}>{t('removeShort')}</Text>
          </Pressable>
        </View>

        {deletingItems.has(uniqueId) ? (
          <View style={styles.stepperBusy}>
            <ActivityIndicator size="small" color={SF.awning} />
          </View>
        ) : (
          <View style={styles.stepper}>
            <Pressable
              onPress={() => {
                tapHaptic();
                if (originalItem.quantity > minQuantity) {
                  updateQuantity(uniqueId, originalItem.quantity - 1);
                  // Update editable quantity to match
                  setEditableQuantities(prev => ({
                    ...prev,
                    [uniqueId]: (originalItem.quantity - 1).toString(),
                  }));
                } else {
                  // At the minimum, minus removes the item (with Undo)
                  handleRemoveItem(originalItem);
                }
              }}
              hitSlop={STEP_SLOP}
              android_ripple={{ color: SF.cream2, borderless: true }}
              style={styles.stepButton}
              accessibilityRole="button"
              accessibilityLabel={atMinimum ? t('remove') : t('decrease')}
            >
              {atMinimum ? (
                <MaterialCommunityIcons name="delete-outline" size={20} color={SF.awning} />
              ) : (
                <Text style={styles.stepSign}>−</Text>
              )}
            </Pressable>
            <ScaledTextInput
              style={styles.quantityInput}
              value={editableQuantities[uniqueId] ?? originalItem.quantity.toString()}
              onChangeText={text => handleQuantityInputChange(uniqueId, text)}
              onBlur={() => handleQuantityBlur(uniqueId, originalItem)}
              keyboardType="number-pad"
              selectTextOnFocus
              textAlign="center"
              maxLength={5}
              accessibilityLabel={`${t('quantity')}: ${name}`}
            />
            <Pressable
              onPress={() => {
                tapHaptic();
                updateQuantity(uniqueId, originalItem.quantity + 1);
                // Update editable quantity to match
                setEditableQuantities(prev => ({
                  ...prev,
                  [uniqueId]: (originalItem.quantity + 1).toString(),
                }));
              }}
              hitSlop={STEP_SLOP}
              android_ripple={{ color: SF.cream2, borderless: true }}
              style={styles.stepButton}
              accessibilityRole="button"
              accessibilityLabel={t('increase')}
            >
              <Text style={styles.stepSign}>+</Text>
            </Pressable>
          </View>
        )}
      </View>
    );
  };

  // Only truly impossible states disable the button; a missing fee is explained on tap.
  const placeDisabled = items.length === 0 || isPlacing;
  const placeLooksOff = placeDisabled || locationLoading || !feeKnown;
  const methodName = isCod ? t('cashOnDelivery') : t('onlineMethod');
  const [payWithBefore, payWithAfter = ''] = t('payWith').split('{method}');

  return (
    <View style={[styles.container, getSafeAreaStyles(insets)]}>
      {header}

      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <PendingPaymentBanner />

        {/* Deliver to */}
        <View style={styles.deliver}>
          <View style={styles.pinWell}>
            <MaterialCommunityIcons name="map-marker-outline" size={22} color={SF.awning} />
          </View>
          <View style={styles.deliverText}>
            <Text style={styles.deliverLabel}>{t('deliverTo')}</Text>
            <Text style={styles.deliverAddress}>
              {[shopName, addressLine].filter(Boolean).join(', ') || t('noAddress')}
            </Text>
          </View>
          <Pressable
            onPress={() => router.push('/(main)/settings/edit-profile')}
            hitSlop={{ top: 12, bottom: 12, left: 8, right: 8 }}
            style={styles.linkButton}
            accessibilityRole="button"
            accessibilityLabel={`${t('change')}: ${t('deliverTo')}`}
          >
            <Text style={styles.link}>{t('change')}</Text>
          </Pressable>
        </View>

        {/* Cart nudges/warnings */}
        {visibleNudges.map(nudge => {
          const tone = getNudgeStyles(nudge.type);
          // Use default icon if nudge.icon is invalid or not provided
          const iconToUse = nudge.icon || getDefaultIcon(nudge.type);
          return (
            <View
              key={nudge.id}
              style={[
                styles.nudge,
                { backgroundColor: tone.background },
                nudge.condition_value?.dismissible === false && styles.nudgeFixed,
              ]}
            >
              <MaterialCommunityIcons name={iconToUse as any} size={22} color={tone.iconColor} style={styles.nudgeIcon} />
              <View style={styles.nudgeTextContainer}>
                <Text style={[styles.nudgeTitle, { color: tone.titleColor }]}>{nudge.title}</Text>
                <Text style={styles.nudgeMessage}>{nudge.message}</Text>
              </View>
              {nudge.condition_value?.dismissible !== false && (
              <Pressable
                onPress={() => handleDismissNudge(nudge.nudge_id, nudge.storage_key)}
                style={styles.nudgeClose}
                android_ripple={{ color: SF.cream2, borderless: true }}
                accessibilityRole="button"
                accessibilityLabel={t('dismiss')}
              >
                <MaterialCommunityIcons name="close" size={22} color={SF.ink} />
              </Pressable>
              )}
            </View>
          );
        })}

        {/* One section per seller */}
        {sellerGroups.map(group => {
          const meta = sellerMeta[group.sellerId];
          const sellerName = group.sellerName || t('unknownSeller');
          const distanceKm =
            meta?.latitude && meta?.longitude && userLocation?.latitude && userLocation?.longitude
              ? calculateDistance(userLocation.latitude, userLocation.longitude, meta.latitude, meta.longitude)
              : null;
          return (
            <View key={group.sellerId}>
              <View style={styles.band} />
              <View style={styles.sellerSection}>
                <View style={styles.sellerHead}>
                  <View style={styles.sellerHeadText}>
                    <DisplayText style={styles.sellerName} numberOfLines={2}>
                      {sellerName}
                    </DisplayText>
                    {distanceKm !== null && (
                      <Text style={styles.sellerDistance}>{fill('kmAway', { km: distanceKm.toFixed(1) })}</Text>
                    )}
                  </View>
                  {!!meta?.phone && (
                    <Pressable
                      onPress={() => callNumber(meta.phone)}
                      hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
                      android_ripple={{ color: SF.cream2 }}
                      style={styles.callButton}
                      accessibilityRole="button"
                      accessibilityLabel={`${t('call')} ${sellerName}`}
                    >
                      <MaterialCommunityIcons name="phone-outline" size={18} color={SF.cocoa} />
                      <Text style={styles.callLabel}>{t('call')}</Text>
                    </Pressable>
                  )}
                </View>

                {group.items.map((item: any, index: number) => renderLine(item, index, group.items.length))}

                <View style={styles.subRow}>
                  <Text style={styles.subLabel} numberOfLines={2}>
                    {fill('sellerTotal', { name: sellerName })}
                  </Text>
                  <DisplayText style={styles.subValue}>{rupees(group.subtotal)}</DisplayText>
                </View>
              </View>
            </View>
          );
        })}

        {/* Bill */}
        <View style={styles.band} />
        <View style={styles.bill}>
          <View style={styles.billRow}>
            <Text style={styles.billLabel}>{t('itemsLabel')}</Text>
            <Text style={styles.billValue}>{rupees(subtotalValue)}</Text>
          </View>
          <View style={styles.billRow}>
            <Text style={styles.billLabel}>{t('deliveryFee')}</Text>
            {renderFeeValue()}
          </View>
          {feeStatus === 'ready' && (
            <View style={styles.billMetaRow}>
              <MaterialCommunityIcons name="truck-delivery-outline" size={18} color={SF.ink2} />
              <Text style={styles.billMeta}>
                {distanceLabel()} · {vehicleLabel(deliveryDetails.vehicleType)}
              </Text>
            </View>
          )}
          {feeStatus === 'ready' && freeDeliveryMin !== null && deliveryDetails.fee > 0 &&
            subtotalValue > 0 && subtotalValue < freeDeliveryMin && (
            <View style={styles.billMetaRow}>
              <MaterialCommunityIcons name="tag-outline" size={18} color={SF.save} />
              <Text style={[styles.billMeta, styles.saveText]}>
                {fill('freeDeliveryHint', { amount: plain(Math.ceil(freeDeliveryMin - subtotalValue)) })}
              </Text>
            </View>
          )}

          {feeStatus === 'error' && (
            <View style={styles.feeProblem}>
              <Text style={styles.feeProblemText}>{t('sellerLocationDetail')}</Text>
              <SecondaryButton label={t('retry')} onPress={() => calculateDeliveryFeeForCart()} />
            </View>
          )}
          {feeStatus === 'noLocation' && !locationLoading && (
            <View style={styles.feeProblem}>
              <Text style={styles.feeProblemText}>{t('locationRequiredMessage')}</Text>
              <PrimaryButton
                label={t('setLocation')}
                icon="crosshairs-gps"
                onPress={() => router.push('/(main)/settings/edit-profile')}
              />
            </View>
          )}

          <DashedRule />
          <View style={styles.toPayRow}>
            <DisplayText style={styles.toPayLabel}>{t('toPay')}</DisplayText>
            <DisplayText style={feeKnown ? styles.toPayValue : styles.toPayPending}>
              {feeKnown ? rupees(calculateTotal()) : fill('totalPlusDelivery', { amount: plain(subtotalValue) })}
            </DisplayText>
          </View>
        </View>
      </ScrollView>

      {/* Bottom bar: how you pay, and the one action with the amount on it */}
      <View style={styles.payBar}>
        {(defaultMethod || hasPricePending) && (
          <View style={styles.payLine}>
            <MaterialCommunityIcons name={isCod ? 'cash' : 'shield-check-outline'} size={20} color={SF.save} />
            <Text style={styles.payText}>
              {payWithBefore}
              <Text style={styles.payMethod}>{methodName}</Text>
              {payWithAfter}
            </Text>
            {/* Cash only while the cart has unconfirmed prices; the banner says why. */}
            {!hasPricePending && (
              <Pressable
                onPress={openPaymentMethods}
                hitSlop={{ top: 12, bottom: 12, left: 8, right: 8 }}
                style={styles.linkButton}
                accessibilityRole="button"
                accessibilityLabel={`${t('change')}: ${methodName}`}
              >
                <Text style={styles.link}>{t('change')}</Text>
              </Pressable>
            )}
          </View>
        )}
        <Pressable
          onPress={handleCheckout}
          disabled={placeDisabled}
          android_ripple={{ color: SF.cream2 }}
          style={[styles.placeButton, placeLooksOff && !isPlacing && styles.placeButtonDisabled]}
          accessibilityRole="button"
          accessibilityState={{ disabled: placeDisabled, busy: isPlacing }}
          accessibilityLabel={feeKnown ? `${getButtonLabel()}, ${rupees(calculateTotal())}` : getButtonLabel()}
        >
          <DisplayText
            style={[styles.placeLabel, placeLooksOff && !isPlacing && styles.placeLabelDisabled]}
            numberOfLines={2}
          >
            {getButtonLabel()}
          </DisplayText>
          {isPlacing ? (
            <ActivityIndicator size="small" color={SF.paper} />
          ) : feeKnown ? (
            <DisplayText style={[styles.placeLabel, placeDisabled && styles.placeLabelDisabled]}>
              {rupees(calculateTotal())}
            </DisplayText>
          ) : null}
        </Pressable>
      </View>

      {/* COD confirmation: what, where, how much, before anything is placed */}
      <Portal>
        <Modal overlayAccessibilityLabel={translateNow('Close')}
          visible={confirmVisible}
          onDismiss={() => {
            if (!isPlacing) setConfirmVisible(false);
          }}
          style={styles.sheetWrap}
          contentContainerStyle={[styles.sheet, { paddingBottom: SPACE.lg + insets.bottom }]}
        >
          <ScrollView>
            <DisplayText style={styles.sheetTitle}>{t('confirmTitle')}</DisplayText>

            <Text style={styles.sheetSection}>{t('deliverTo')}</Text>
            {shopName ? <Text style={styles.sheetStrong}>{shopName}</Text> : null}
            <Text style={styles.sheetLine}>{addressLine || t('noAddress')}</Text>

            <View style={styles.sheetRule} />

            {sellerGroups.map(group => (
              <View key={`confirm-${group.sellerId}`} style={styles.sheetRow}>
                <Text style={styles.sheetRowLabel} numberOfLines={2}>
                  {group.sellerName || t('unknownSeller')} ({group.items.length} {t(group.items.length === 1 ? 'item' : 'items')})
                </Text>
                <Text style={styles.sheetRowValue}>{rupees(group.subtotal)}</Text>
              </View>
            ))}
            <View style={styles.sheetRow}>
              <Text style={styles.sheetRowLabel}>{t('deliveryFee')}</Text>
              <Text style={[styles.sheetRowValue, deliveryDetails.fee > 0 ? null : styles.saveText]}>
                {deliveryDetails.fee > 0 ? rupees(deliveryDetails.fee) : t('freeDelivery')}
              </Text>
            </View>
            <DashedRule />
            <View style={styles.sheetRow}>
              <DisplayText style={styles.sheetTotal}>{t('grandTotal')}</DisplayText>
              <DisplayText style={styles.sheetTotal}>{rupees(calculateTotal())}</DisplayText>
            </View>
            <Text style={styles.sheetPayCash}>{fill('payCash', { amount: plain(calculateTotal()) })}</Text>

            <PrimaryButton
              label={t('placeOrder')}
              trailing={rupees(calculateTotal())}
              onPress={() => placeOrder(deliveryDetails.fee)}
              disabled={isPlacing}
              loading={isPlacing}
              style={styles.sheetPrimary}
            />
            <SecondaryButton label={t('goBack')} onPress={() => setConfirmVisible(false)} disabled={isPlacing} />
          </ScrollView>
        </Modal>
      </Portal>

      {successModal}
      {snackbarView}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Presentational pieces (Shopfront, DESIGN.md)
// ---------------------------------------------------------------------------

const STEP_HEIGHT = 42;
// 48dp-wide buttons; slop adds height so each touch area is 48 x 48.
const STEP_SLOP = { top: (MIN_TOUCH - STEP_HEIGHT) / 2, bottom: (MIN_TOUCH - STEP_HEIGHT) / 2, left: 0, right: 0 };
const PACK_UNIT: Record<string, string> = { kg: 'kg', g: 'g', l: 'L', ml: 'ml', pcs: 'pcs' };

/** 52dp cream well: the product photo when it loads, else the pack size ("10\nkg"). */
function LineThumb({ name, unit, imageUrl }: { name?: string; unit?: string; imageUrl?: string }) {
  const [photo, setPhoto] = useState<'loading' | 'ok' | 'failed'>('loading');
  // Resized copy (about 2x the 52dp well) first; the original once if that fails.
  const [useOriginal, setUseOriginal] = useState(false);
  const hasPhoto = !!imageUrl && /^https?:\/\//.test(imageUrl) && photo !== 'failed';
  const small = hasPhoto ? thumbUrl(imageUrl, 112) : null;
  const photoUri = (useOriginal ? imageUrl : small) ?? imageUrl ?? '';
  const pack = parsePackSize(name, unit);
  return (
    <View style={styles.thumb} accessible={false} importantForAccessibility="no-hide-descendants">
      {(!hasPhoto || photo !== 'ok') &&
        (pack ? (
          <DisplayText style={styles.thumbPack}>{`${pack.value}\n${PACK_UNIT[pack.unit]}`}</DisplayText>
        ) : (
          <Pictogram name={pictogramFor(name)} size={30} />
        ))}
      {hasPhoto && (
        <Image
          source={{ uri: photoUri }}
          style={[styles.thumbPhoto, photo !== 'ok' && styles.hidden]}
          resizeMode="contain"
          onLoad={() => setPhoto('ok')}
          onError={() => {
            if (!useOriginal && small && small !== imageUrl) setUseOriginal(true);
            else setPhoto('failed');
          }}
        />
      )}
    </View>
  );
}

/** Dashed hairline above a total (drawn by clipping a dashed box to its top edge). */
function DashedRule() {
  return (
    <View style={styles.dashClip}>
      <View style={styles.dash} />
    </View>
  );
}

function PrimaryButton({
  label,
  onPress,
  disabled,
  loading,
  trailing,
  icon,
  style,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  loading?: boolean;
  trailing?: string;
  icon?: string;
  style?: any;
}) {
  const off = !!disabled && !loading;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || loading}
      android_ripple={{ color: SF.cream2 }}
      style={[styles.primaryButton, trailing ? styles.buttonSplit : null, off && styles.primaryButtonDisabled, style]}
      accessibilityRole="button"
      accessibilityLabel={trailing ? `${label}, ${trailing}` : label}
      accessibilityState={{ disabled: !!(disabled || loading), busy: !!loading }}
    >
      {icon && !trailing ? (
        <MaterialCommunityIcons name={icon as any} size={20} color={off ? SF.ink2 : SF.paper} style={styles.buttonIcon} />
      ) : null}
      {loading && !trailing ? (
        <ActivityIndicator size="small" color={SF.paper} />
      ) : (
        <DisplayText style={[styles.primaryLabel, off && styles.placeLabelDisabled]}>{label}</DisplayText>
      )}
      {trailing ? (
        loading ? (
          <ActivityIndicator size="small" color={SF.paper} />
        ) : (
          <DisplayText style={[styles.primaryLabel, off && styles.placeLabelDisabled]}>{trailing}</DisplayText>
        )
      ) : null}
    </Pressable>
  );
}

function SecondaryButton({
  label,
  onPress,
  disabled,
  icon,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  icon?: string;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      android_ripple={{ color: SF.cream2 }}
      style={[styles.secondaryButton, disabled && styles.secondaryDisabled]}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
    >
      {icon ? <MaterialCommunityIcons name={icon as any} size={20} color={SF.cocoa} style={styles.buttonIcon} /> : null}
      <Text style={styles.secondaryLabel}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: SF.paper,
  },
  centerContent: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  centerText: {
    textAlign: 'center',
  },
  hidden: {
    opacity: 0,
  },
  // Task header: white, 48dp back button, title 21.
  header: {
    minHeight: 60,
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 4,
    paddingRight: 8,
    backgroundColor: SF.paper,
    borderBottomWidth: 1,
    borderBottomColor: SF.line,
  },
  headerButton: {
    width: MIN_TOUCH,
    height: MIN_TOUCH,
    borderRadius: MIN_TOUCH / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    flex: 1,
    fontSize: 21,
    lineHeight: 28,
    color: SF.cocoa,
    marginLeft: 4,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingBottom: SPACE.xl,
  },
  // Deliver to
  deliver: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginTop: 14,
    marginHorizontal: SPACE.lg,
    marginBottom: 18,
  },
  pinWell: {
    width: 40,
    height: 40,
    borderRadius: RADIUS.md,
    backgroundColor: SF.cream,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: SPACE.md,
  },
  deliverText: {
    flex: 1,
    minWidth: 0,
  },
  deliverLabel: {
    ...TYPE.meta,
    color: SF.ink2,
  },
  deliverAddress: {
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '600',
    color: SF.cocoa,
  },
  linkButton: {
    minHeight: 40,
    justifyContent: 'center',
    marginLeft: SPACE.sm,
  },
  link: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '600',
    color: SF.awning,
    textDecorationLine: 'underline',
  },
  // Nudges
  nudge: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginHorizontal: SPACE.lg,
    marginBottom: SPACE.md,
    paddingLeft: SPACE.md,
    paddingVertical: SPACE.sm,
    borderRadius: RADIUS.md,
  },
  // No close button: keep the text off the right edge.
  nudgeFixed: {
    paddingRight: SPACE.md,
  },
  nudgeIcon: {
    marginTop: 4,
    marginRight: SPACE.sm,
  },
  nudgeTextContainer: {
    flex: 1,
    paddingTop: 2,
  },
  nudgeTitle: {
    ...TYPE.label,
  },
  nudgeMessage: {
    ...TYPE.meta,
    color: SF.ink,
    marginTop: 2,
  },
  nudgeClose: {
    width: MIN_TOUCH,
    height: MIN_TOUCH,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // 6dp wash band between sections
  band: {
    height: 6,
    backgroundColor: SF.wash,
  },
  // Seller section
  sellerSection: {
    paddingHorizontal: SPACE.lg,
    paddingTop: 14,
    paddingBottom: 14,
  },
  sellerHead: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 2,
  },
  sellerHeadText: {
    flex: 1,
    minWidth: 0,
    marginRight: 10,
  },
  sellerName: {
    fontSize: 18,
    lineHeight: 22,
    color: SF.cocoa,
  },
  sellerDistance: {
    fontSize: 14,
    lineHeight: 19,
    color: SF.ink2,
  },
  callButton: {
    minHeight: 40,
    paddingHorizontal: SPACE.md,
    borderRadius: RADIUS.md,
    borderWidth: 1.5,
    borderColor: SF.line,
    backgroundColor: SF.paper,
    flexDirection: 'row',
    alignItems: 'center',
    overflow: 'hidden',
  },
  callLabel: {
    fontSize: 14.5,
    lineHeight: 19,
    fontWeight: '600',
    color: SF.cocoa,
    marginLeft: 6,
  },
  // Cart line
  line: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: SPACE.md,
  },
  lineDivider: {
    borderBottomWidth: 1,
    borderBottomColor: SF.line,
  },
  thumb: {
    width: 52,
    height: 52,
    borderRadius: RADIUS.md,
    backgroundColor: SF.cream,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    marginRight: 10,
  },
  thumbPack: {
    fontSize: 15,
    lineHeight: 16,
    color: SF.awning,
    textAlign: 'center',
  },
  thumbPhoto: {
    position: 'absolute',
    top: 2,
    left: 2,
    right: 2,
    bottom: 2,
  },
  lineBody: {
    flex: 1,
    minWidth: 0,
    marginRight: 10,
  },
  lineName: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '600',
    color: SF.cocoa,
  },
  lineTotal: {
    ...TYPE.priceSm,
    color: SF.cocoa,
    marginTop: 2,
  },
  lineEach: {
    fontSize: 14,
    lineHeight: 19,
    color: SF.ink2,
  },
  priceChanged: {
    fontSize: 14,
    lineHeight: 19,
    fontWeight: '600',
    color: SF.awning,
    marginTop: 2,
  },
  removeLink: {
    alignSelf: 'flex-start',
    minHeight: 28,
    justifyContent: 'center',
  },
  removeLinkText: {
    fontSize: 14,
    lineHeight: 19,
    color: SF.ink2,
    textDecorationLine: 'underline',
  },
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    height: STEP_HEIGHT,
    borderWidth: 1.5,
    borderColor: SF.awning,
    borderRadius: RADIUS.md,
    backgroundColor: SF.paper,
  },
  stepperBusy: {
    width: MIN_TOUCH * 2 + 34,
    height: STEP_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepButton: {
    width: MIN_TOUCH,
    height: STEP_HEIGHT - 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepSign: {
    fontSize: 22,
    lineHeight: 26,
    fontWeight: '700',
    color: SF.awning,
  },
  quantityInput: {
    minWidth: 34,
    paddingHorizontal: 2,
    paddingVertical: 0,
    fontSize: 17,
    fontWeight: '700',
    color: SF.cocoa,
    textAlign: 'center',
  },
  subRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 10,
  },
  subLabel: {
    flex: 1,
    fontSize: 15,
    lineHeight: 20,
    color: SF.ink,
    marginRight: SPACE.sm,
  },
  subValue: {
    fontSize: 17,
    lineHeight: 22,
    color: SF.cocoa,
  },
  // Bill
  bill: {
    paddingHorizontal: SPACE.lg,
    paddingTop: SPACE.md,
  },
  billRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 5,
  },
  billLabel: {
    fontSize: 15.5,
    lineHeight: 21,
    color: SF.ink,
  },
  billValue: {
    fontSize: 15.5,
    lineHeight: 21,
    color: SF.ink,
  },
  saveText: {
    color: SF.save,
    fontWeight: '600',
  },
  billMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingBottom: 4,
  },
  billMeta: {
    ...TYPE.meta,
    color: SF.ink2,
    marginLeft: 6,
  },
  feeStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 1,
  },
  feeStatusText: {
    ...TYPE.meta,
    color: SF.ink2,
    marginLeft: 6,
    flexShrink: 1,
  },
  feeErrorText: {
    ...TYPE.label,
    color: SF.danger,
    flexShrink: 1,
    textAlign: 'right',
    marginLeft: SPACE.sm,
  },
  feeProblem: {
    marginTop: SPACE.sm,
    marginBottom: SPACE.xs,
  },
  feeProblemText: {
    ...TYPE.body,
    color: SF.ink,
    marginBottom: 10,
  },
  dashClip: {
    height: 1.5,
    overflow: 'hidden',
    marginTop: 6,
    marginBottom: 2,
  },
  dash: {
    height: 4,
    borderWidth: 1.5,
    borderColor: SF.line,
    borderStyle: 'dashed',
    borderRadius: 1,
  },
  toPayRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    paddingTop: 10,
  },
  toPayLabel: {
    fontSize: 22,
    lineHeight: 28,
    color: SF.cocoa,
    marginRight: SPACE.sm,
  },
  toPayValue: {
    fontSize: 22,
    lineHeight: 28,
    color: SF.cocoa,
  },
  toPayPending: {
    flexShrink: 1,
    fontSize: 18,
    lineHeight: 24,
    color: SF.cocoa,
    textAlign: 'right',
  },
  // Bottom bar
  payBar: {
    backgroundColor: SF.paper,
    paddingHorizontal: SPACE.lg,
    paddingTop: SPACE.md,
    paddingBottom: SPACE.lg,
    borderTopWidth: 1,
    borderTopColor: SF.line,
    elevation: 12,
    shadowColor: SF.cocoa,
    shadowOffset: { width: 0, height: -6 },
    shadowOpacity: 0.1,
    shadowRadius: 18,
  },
  payLine: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 6,
  },
  payText: {
    flex: 1,
    fontSize: 14.5,
    lineHeight: 20,
    color: SF.ink,
    marginLeft: SPACE.sm,
  },
  payMethod: {
    fontWeight: '700',
    color: SF.cocoa,
  },
  placeButton: {
    minHeight: 58,
    borderRadius: RADIUS.lg,
    backgroundColor: SF.awning,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: SPACE.sm,
    overflow: 'hidden',
  },
  placeButtonDisabled: {
    backgroundColor: SF.line,
  },
  placeLabel: {
    flexShrink: 1,
    fontSize: 19,
    lineHeight: 24,
    color: SF.paper,
  },
  placeLabelDisabled: {
    color: SF.ink2,
  },
  // Buttons per brief
  primaryButton: {
    minHeight: 52,
    borderRadius: RADIUS.lg,
    backgroundColor: SF.awning,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 18,
    paddingVertical: SPACE.sm,
    overflow: 'hidden',
  },
  buttonSplit: {
    justifyContent: 'space-between',
  },
  primaryButtonDisabled: {
    backgroundColor: SF.line,
  },
  primaryLabel: {
    ...TYPE.button,
    color: SF.paper,
    textAlign: 'center',
  },
  buttonIcon: {
    marginRight: SPACE.sm,
  },
  secondaryButton: {
    minHeight: 52,
    borderRadius: RADIUS.lg,
    backgroundColor: SF.paper,
    borderWidth: 1.5,
    borderColor: SF.line,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 18,
    paddingVertical: SPACE.sm,
    marginTop: 10,
    overflow: 'hidden',
  },
  secondaryDisabled: {
    opacity: 0.6,
  },
  secondaryLabel: {
    ...TYPE.label,
    fontSize: 16,
    color: SF.cocoa,
    textAlign: 'center',
  },
  // Empty
  emptyBody: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACE.xl,
    paddingBottom: 120,
  },
  emptyWell: {
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: SF.cream,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: SPACE.lg,
  },
  emptyTitle: {
    fontSize: 22,
    lineHeight: 28,
    color: SF.cocoa,
    textAlign: 'center',
  },
  emptyText: {
    ...TYPE.body,
    color: SF.ink2,
    textAlign: 'center',
    marginTop: SPACE.sm,
    marginBottom: SPACE.xl,
  },
  emptyCartActions: {
    alignSelf: 'stretch',
  },
  // Sheets: white, top radius 20
  sheetWrap: {
    justifyContent: 'flex-end',
    marginBottom: 0,
  },
  sheet: {
    backgroundColor: SF.paper,
    borderTopLeftRadius: RADIUS.xl,
    borderTopRightRadius: RADIUS.xl,
    paddingHorizontal: 20,
    paddingTop: 20,
    maxHeight: '90%',
  },
  successIcon: {
    alignItems: 'center',
    marginBottom: SPACE.md,
  },
  sheetTitle: {
    fontSize: 22,
    lineHeight: 28,
    color: SF.cocoa,
    marginBottom: SPACE.md,
  },
  sheetSection: {
    ...TYPE.meta,
    color: SF.ink2,
  },
  sheetStrong: {
    ...TYPE.bodyStrong,
    color: SF.cocoa,
  },
  sheetLine: {
    ...TYPE.body,
    color: SF.ink,
    marginBottom: SPACE.xs,
  },
  sheetRule: {
    height: 1,
    backgroundColor: SF.line,
    marginVertical: SPACE.md,
  },
  sheetRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 5,
  },
  sheetRowLabel: {
    flex: 1,
    fontSize: 15.5,
    lineHeight: 21,
    color: SF.ink,
    marginRight: SPACE.sm,
  },
  sheetRowValue: {
    fontSize: 15.5,
    lineHeight: 21,
    color: SF.ink,
  },
  sheetTotal: {
    fontSize: 22,
    lineHeight: 28,
    color: SF.cocoa,
  },
  sheetAmount: {
    fontSize: 22,
    lineHeight: 28,
    color: SF.cocoa,
    marginTop: SPACE.xs,
  },
  sheetPayCash: {
    ...TYPE.label,
    color: SF.save,
    marginTop: SPACE.xs,
    marginBottom: SPACE.lg,
  },
  sheetPrimary: {
    minHeight: 58,
  },
  // Snackbar
  snackbarWrapper: {
    bottom: 130,
    zIndex: 9999,
  },
  snackbar: {
    backgroundColor: SF.cocoa,
    marginHorizontal: SPACE.lg,
    borderRadius: RADIUS.md,
  },
  snackbarText: {
    ...TYPE.body,
    color: SF.onCocoa,
  },
  snackbarAction: {
    color: SF.saffron,
    fontWeight: '700',
    fontSize: 16,
  },
});
