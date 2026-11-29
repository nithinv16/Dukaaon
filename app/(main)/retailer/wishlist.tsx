import React, { useEffect, useState, useCallback } from 'react';
import { View, StyleSheet, FlatList, Pressable, Alert, Text, ActivityIndicator, useWindowDimensions } from 'react-native';
import { useWishlistStore } from '../../../store/wishlist';
import { useCartStore } from '../../../store/cart';
import { useRouter } from 'expo-router';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useTranslateDynamic } from '../../../utils/translationUtils';
import { useLanguage } from '../../../contexts/LanguageContext';
import { useCartAnimation } from '../../../contexts/CartAnimationContext';
import { SystemStatusBar } from '../../../components/SystemStatusBar';
import { useInstantTranslation } from '../../../hooks/useInstantTranslation';
import { userFacingError } from '../../../utils/userFacingError';
import { warningHaptic } from '../../../utils/haptics';
import { PackTile } from '../../../components/shopfront/PackTile';
import { pictogramFor } from '../../../components/shopfront/Pictogram';
import { DisplayText } from '../../../components/shopfront/DisplayText';
import { useHomeCart } from '../../../components/home/useHomeCart';
import { MIN_TOUCH, RADIUS, SF, SPACE } from '../../../constants/shopfront';

const TEXTS = {
  title: 'My Wishlist',
  empty: 'Your wishlist is empty',
  emptySub: 'Explore products and save your favorites here for later.',
  browse: 'Browse Products',
  addToCart: 'Add to cart',
  added: 'Added to cart',
  addFailed: 'Could not add to cart. Please try again.',
  sellerTooFar: 'This seller is too far from the sellers already in your cart. Place or clear your current cart first.',
  minQty: 'Min. order: {count}',
  removeTitle: 'Remove from wishlist?',
  remove: 'Remove',
  keep: 'Keep',
  loadError: 'Could not load your wishlist. Please try again.',
  tryAgain: 'Try Again',
  goBack: 'Go back',
  openCart: 'Open cart',
  refresh: 'Refresh',
  decrease: 'Decrease quantity',
  increase: 'Increase quantity',
};

/** "₹450" for whole prices, "₹12.50" otherwise. */
function formatPrice(value: unknown): string {
  const amount = Number(value);
  if (!isFinite(amount)) return '₹0';
  return Number.isInteger(amount) ? `₹${amount}` : `₹${amount.toFixed(2)}`;
}

export default function WishlistScreen() {
  const { items, removeFromWishlist, loadWishlist, loading, error } = useWishlistStore();
  const { addToCart } = useCartStore();
  const router = useRouter();
  const { translateArrayFields } = useTranslateDynamic();
  const { currentLanguage } = useLanguage();
  const { showToast } = useCartAnimation();
  const { t } = useInstantTranslation(TEXTS);
  const cart = useHomeCart();
  const { width: windowWidth } = useWindowDimensions();
  const tileWidth = windowWidth - SPACE.lg * 2;

  // The (main) layout already pads this route for the status bar, so the
  // header must not add the inset again (it showed a double gap on Android).

  const [quantities, setQuantities] = useState<{ [key: string]: number }>({});
  const [translatedItems, setTranslatedItems] = useState<any[]>([]);
  const [addingId, setAddingId] = useState<string | null>(null);

  useEffect(() => {
    loadWishlist();
    // Initialize quantities
    const initialQuantities: { [key: string]: number } = {};
    items.forEach(item => {
      initialQuantities[item.id] = item.min_quantity || 1;
    });
    setQuantities(initialQuantities);
  }, []);

  // Update quantities and translate items when items change
  useEffect(() => {
    const updateItemsAndQuantities = async () => {
      if (items.length > 0) {
        try {
          const translated = await translateArrayFields(
            items,
            ['name']
          );
          setTranslatedItems(translated);
        } catch (error) {
          console.error('Error translating wishlist items:', error);
          setTranslatedItems(items);
        }
      } else {
        setTranslatedItems([]);
      }

      setQuantities(prev => {
        const updatedQuantities: { [key: string]: number } = { ...prev };
        items.forEach(item => {
          if (!updatedQuantities[item.id]) {
            updatedQuantities[item.id] = item.min_quantity || 1;
          }
        });
        return updatedQuantities;
      });
    };

    updateItemsAndQuantities();
  }, [items, translateArrayFields, currentLanguage]);

  const handleRefresh = useCallback(() => {
    loadWishlist();
  }, [loadWishlist]);

  const handleQuantityChange = useCallback((id: string, value: number) => {
    const product = items.find(item => item.id === id);
    if (!product) return;

    const minQuantity = product.min_quantity || 1;
    const newValue = Math.max(minQuantity, value);

    setQuantities(prev => ({
      ...prev,
      [id]: newValue
    }));
  }, [items]);

  const increaseQuantity = useCallback((id: string) => {
    const current = quantities[id] || 1;
    handleQuantityChange(id, current + 1);
  }, [quantities, handleQuantityChange]);

  const decreaseQuantity = useCallback((id: string) => {
    const current = quantities[id] || 1;
    const product = items.find(item => item.id === id);
    const minQuantity = product?.min_quantity || 1;

    if (current > minQuantity) {
      handleQuantityChange(id, current - 1);
    }
  }, [quantities, items, handleQuantityChange]);

  const confirmRemove = useCallback((id: string) => {
    Alert.alert(t.removeTitle, undefined, [
      { text: t.keep, style: 'cancel' },
      { text: t.remove, style: 'destructive', onPress: () => removeFromWishlist(id) },
    ]);
  }, [t, removeFromWishlist]);

  const handleAddToCart = useCallback(async (product: any) => {
    if (!product || !product.id || addingId) return;

    const quantity = quantities[product.id] || product.min_quantity || 1;

    // Use the untranslated item so the cart keeps the product's real name.
    const source = items.find(item => item.id === product.id) || product;

    const cartItem = {
      uniqueId: '',
      product_id: source.id,
      name: source.name || '',
      price: (source.price || 0).toString(),
      quantity: quantity,
      image_url: typeof source.image_url === 'string' ? source.image_url : '',
      unit: source.unit || 'pc',
      seller_id: source.seller_id || '',
      min_quantity: source.min_quantity || 1,
    };

    setAddingId(product.id);
    try {
      await addToCart(cartItem);
      showToast(t.added, 'success');
    } catch (error: any) {
      console.error('Error in handleAddToCart:', error);
      warningHaptic();
      const message = String(error?.message || '');
      if (message.includes('Distance to') || message.includes('Cannot add products from')) {
        showToast(t.sellerTooFar, 'error');
      } else {
        showToast(userFacingError(error, TEXTS.addFailed), 'error');
      }
    } finally {
      setAddingId(null);
    }
  }, [quantities, items, addToCart, showToast, t, addingId]);

  const renderItem = useCallback(({ item }: { item: any }) => {
    const min = Math.max(1, Number(item.min_quantity) || 1);
    // Untranslated item for the pack size and category pictogram.
    const source = items.find(i => i.id === item.id) || item;
    const stock = source.stock_available ?? source.stock_quantity ?? null;
    const unavailable =
      (String(source.status || '')).toLowerCase() === 'out_of_stock' ||
      (stock !== null && stock !== undefined && Number(stock) < min);
    const mrp = source.mrp === null || source.mrp === undefined ? null : Number(source.mrp);

    return (
      <View style={styles.item}>
        <PackTile
          width={tileWidth}
          name={item.name || ''}
          packSizeFrom={source.name}
          price={Number(item.price || 0)}
          mrp={isFinite(Number(mrp)) ? mrp : null}
          unit={source.unit}
          sellerLine={item.seller_name || null}
          minQuantity={min}
          imageUrl={typeof item.image_url === 'string' ? item.image_url : null}
          pictogram={pictogramFor(`${source.category || ''} ${source.subcategory || ''} ${source.name || ''}`)}
          quantity={cart.quantityOf(item.id)}
          unavailable={unavailable}
          onPress={() => router.push(`/(main)/screens/product/${item.id}`)}
          onAdd={() => handleAddToCart(item)}
          onIncrement={() => cart.step(item.id, 1)}
          onDecrement={() => cart.step(item.id, -1)}
        />
        <Pressable
          style={styles.removeButton}
          onPress={() => confirmRemove(item.id)}
          android_ripple={{ color: SF.cream2 }}
          accessibilityRole="button"
          accessibilityLabel={`${t.removeTitle} ${item.name || ''}`}
        >
          <MaterialCommunityIcons name="heart-remove-outline" size={20} color={SF.awning} />
          <Text style={styles.removeText}>{t.remove}</Text>
        </Pressable>
      </View>
    );
  }, [items, tileWidth, cart, router, handleAddToCart, confirmRemove, t]);

  const renderBody = () => {
    if (loading && items.length === 0) {
      return (
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" color={SF.awning} />
        </View>
      );
    }

    if (error && items.length === 0) {
      return (
        <View style={styles.emptyContainer}>
          <MaterialCommunityIcons name="wifi-off" size={40} color={SF.ink2} />
          <Text style={styles.errorText}>{userFacingError(error, TEXTS.loadError)}</Text>
          <Pressable
            style={styles.primaryButton}
            android_ripple={{ color: 'rgba(255,255,255,0.25)' }}
            onPress={handleRefresh}
            accessibilityRole="button"
          >
            <DisplayText style={styles.primaryButtonText}>{t.tryAgain}</DisplayText>
          </Pressable>
        </View>
      );
    }

    if (items.length === 0) {
      return (
        <View style={styles.emptyContainer}>
          <View style={styles.emptyIconBg}>
            <MaterialCommunityIcons name="heart-outline" size={36} color={SF.awning} />
          </View>
          <DisplayText style={styles.emptyTitle}>{t.empty}</DisplayText>
          <Text style={styles.emptySubtitle}>{t.emptySub}</Text>
          <Pressable
            style={styles.primaryButton}
            android_ripple={{ color: 'rgba(255,255,255,0.25)' }}
            onPress={() => router.push('/(main)/screens/categories')}
            accessibilityRole="button"
          >
            <DisplayText style={styles.primaryButtonText}>{t.browse}</DisplayText>
          </Pressable>
        </View>
      );
    }

    return (
      <FlatList
        data={translatedItems.length > 0 ? translatedItems : items}
        renderItem={renderItem}
        keyExtractor={item => item.id}
        contentContainerStyle={styles.listContent}
        showsVerticalScrollIndicator={false}
        refreshing={loading}
        onRefresh={handleRefresh}
        ListHeaderComponent={
          error ? (
            <View style={styles.inlineError}>
              <Text style={styles.inlineErrorText}>{userFacingError(error, TEXTS.loadError)}</Text>
              <Pressable
                style={styles.inlineRetry}
                android_ripple={{ color: SF.cream2 }}
                onPress={handleRefresh}
                accessibilityRole="button"
              >
                <Text style={styles.inlineRetryText}>{t.tryAgain}</Text>
              </Pressable>
            </View>
          ) : null
        }
      />
    );
  };

  return (
    <View style={styles.container}>
      <SystemStatusBar style="dark" />

      {/* Task-screen header: white, 48dp back button, display title. */}
      <View style={styles.header}>
        <Pressable
          onPress={() => router.back()}
          style={styles.headerButton}
          android_ripple={{ color: SF.cream2, borderless: true }}
          accessibilityRole="button"
          accessibilityLabel={t.goBack}
        >
          <MaterialCommunityIcons name="arrow-left" size={26} color={SF.cocoa} />
        </Pressable>
        <DisplayText style={styles.headerTitle} numberOfLines={1}>{t.title}</DisplayText>
        <Pressable
          onPress={handleRefresh}
          disabled={loading}
          style={styles.headerButton}
          android_ripple={{ color: SF.cream2, borderless: true }}
          accessibilityRole="button"
          accessibilityLabel={t.refresh}
          accessibilityState={{ disabled: loading }}
        >
          <MaterialCommunityIcons name="refresh" size={24} color={loading ? SF.ink2 : SF.cocoa} />
        </Pressable>
        <Pressable
          onPress={() => router.push('/(main)/cart')}
          style={styles.headerButton}
          android_ripple={{ color: SF.cream2, borderless: true }}
          accessibilityRole="button"
          accessibilityLabel={t.openCart}
        >
          <MaterialCommunityIcons name="cart-outline" size={26} color={SF.cocoa} />
        </Pressable>
      </View>

      {renderBody()}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: SF.paper,
  },
  centerContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 4,
    minHeight: 60,
    backgroundColor: SF.paper,
    borderBottomWidth: 1,
    borderBottomColor: SF.line,
  },
  headerButton: {
    width: MIN_TOUCH,
    height: MIN_TOUCH,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    flex: 1,
    fontSize: 21,
    lineHeight: 26,
    color: SF.cocoa,
    marginLeft: 4,
  },
  // List
  listContent: {
    paddingHorizontal: SPACE.lg,
    paddingTop: SPACE.lg,
    // Clears the floating nav and the cart bar.
    paddingBottom: 190,
  },
  item: {
    marginBottom: SPACE.md,
  },
  removeButton: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    minHeight: MIN_TOUCH,
    paddingHorizontal: SPACE.sm,
    borderRadius: RADIUS.md,
    overflow: 'hidden',
  },
  removeText: {
    marginLeft: 6,
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '600',
    color: SF.awning,
  },
  // Errors
  errorText: {
    fontSize: 17,
    lineHeight: 24,
    color: SF.cocoa,
    textAlign: 'center',
    marginTop: SPACE.lg,
    marginBottom: SPACE.xl,
  },
  inlineError: {
    backgroundColor: SF.cream,
    borderRadius: RADIUS.md,
    padding: SPACE.md,
    marginBottom: SPACE.md,
    alignItems: 'center',
  },
  inlineErrorText: {
    fontSize: 15,
    lineHeight: 21,
    color: SF.danger,
    textAlign: 'center',
  },
  inlineRetry: {
    minHeight: MIN_TOUCH,
    paddingHorizontal: SPACE.lg,
    justifyContent: 'center',
    borderRadius: RADIUS.md,
    overflow: 'hidden',
  },
  inlineRetryText: {
    fontSize: 16,
    fontWeight: '700',
    color: SF.awning,
  },
  // Empty
  emptyContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 40,
  },
  emptyIconBg: {
    width: 72,
    height: 72,
    borderRadius: RADIUS.xl,
    backgroundColor: SF.cream,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: SPACE.xl,
  },
  emptyTitle: {
    fontSize: 21,
    lineHeight: 26,
    color: SF.cocoa,
    marginBottom: SPACE.sm,
    textAlign: 'center',
  },
  emptySubtitle: {
    fontSize: 16,
    lineHeight: 22,
    color: SF.ink2,
    textAlign: 'center',
    marginBottom: 32,
  },
  primaryButton: {
    backgroundColor: SF.awning,
    minHeight: 52,
    minWidth: 180,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 32,
    borderRadius: RADIUS.lg,
    overflow: 'hidden',
  },
  primaryButtonText: {
    color: SF.paper,
    fontSize: 17,
    lineHeight: 22,
  },
});
