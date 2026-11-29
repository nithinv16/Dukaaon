import React, { useState, useEffect } from 'react';
import { View, StyleSheet, Alert, ScrollView, Text, Pressable } from 'react-native';
import { ActivityIndicator } from 'react-native-paper';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useCartStore, SELLER_TOO_FAR_MESSAGE } from '../store/cart';
import { useRouter } from 'expo-router';
import { supabase } from '../services/supabase/supabase';
import { useInstantTranslation } from '../hooks/useInstantTranslation';
import { SF, RADIUS, SPACE, TYPE } from '../constants/shopfront';
import { DisplayText } from './shopfront/DisplayText';

const TEXTS = {
  title: 'Shop too far',
  subtitle: 'These shops are too far apart for one delivery',
  tooFar: SELLER_TOO_FAR_MESSAGE,
  cartSummary: 'Your cart now',
  itemsFromSellers: '{items} · {sellers}',
  itemsCount: '{count} items',
  itemCount: '{count} item',
  shopsCount: '{count} shops',
  shopCount: '{count} shop',
  unknownSeller: 'Unknown Seller',
  whatToDo: 'What would you like to do?',
  completeOrder: 'Place current order',
  manageItems: 'Manage cart items',
  clearAll: 'Clear all items',
  cancel: 'Cancel',
  clearTitle: 'Clear cart?',
  clearMessage: 'All items will be removed from your cart.',
  clear: 'Clear cart',
  clearFailed: 'Could not clear the cart. Please try again.',
  error: 'Error',
};

interface CartDistanceManagerProps {
  visible: boolean;
  onDismiss: () => void;
  errorMessage: string;
}

export const CartDistanceManager: React.FC<CartDistanceManagerProps> = ({
  visible,
  onDismiss,
  errorMessage
}) => {
  const { items, removeItem, clearCart, splitCartBySeller } = useCartStore();
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const { t } = useInstantTranslation(TEXTS);
  // errorMessage is the store's technical English text; the buyer sees the
  // short translated message instead. Kept in the props for compatibility.
  void errorMessage;

  const handleCompleteCurrentOrder = () => {
    onDismiss();
    router.push('/(main)/cart');
  };

  const handleClearCart = async () => {
    Alert.alert(
      t.clearTitle,
      t.clearMessage,
      [
        { text: t.cancel, style: 'cancel' },
        {
          text: t.clear,
          style: 'destructive',
          onPress: async () => {
            setLoading(true);
            try {
              await clearCart();
              onDismiss();
            } catch (error) {
              console.error('Error clearing cart:', error);
              Alert.alert(t.error, t.clearFailed);
            } finally {
              setLoading(false);
            }
          }
        }
      ]
    );
  };

  const handleRemoveDistantSellers = async () => {
    // The distance screen lists each shop with its distance to the others and
    // lets the buyer remove a whole shop's items in one tap.
    onDismiss();
    router.push('/(main)/cart/manage-distance');
  };

  const sellerGroups = splitCartBySeller();
  const sellerCount = Object.keys(sellerGroups).length;

  // Resolve seller business names. Cart items carry seller_name when loaded
  // from DB, but items added in-session may not have it yet.
  const [sellerNames, setSellerNames] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!visible) return;

    const idsWithoutName = Object.entries(sellerGroups)
      .filter(([id, items]) => !items[0]?.seller_name)
      .map(([id]) => id);

    if (idsWithoutName.length === 0) return;

    (async () => {
      try {
        const { data } = await supabase
          .from('seller_details')
          .select('user_id, business_name')
          .in('user_id', idsWithoutName);

        if (data) {
          const map: Record<string, string> = {};
          data.forEach((s: any) => { map[s.user_id] = s.business_name; });
          setSellerNames(map);
        }
      } catch (e) {
        // Non-critical: worst case the name stays "Unknown Seller"
      }
    })();
  }, [visible]);

  if (!visible) return null;

  return (
    <View style={styles.overlay}>
      <View style={styles.sheet}>
        <ScrollView>
          <View style={styles.titleRow}>
            <View style={styles.iconWell}>
              <MaterialCommunityIcons name="map-marker-distance" size={24} color={SF.awning} />
            </View>
            <View style={styles.titleText}>
              <DisplayText style={styles.cardTitle}>{t.title}</DisplayText>
              <Text style={styles.cardSubtitle}>{t.subtitle}</Text>
            </View>
          </View>

          <Text style={styles.errorText}>{t.tooFar}</Text>

          <View style={styles.divider} />

          <Text style={styles.sectionTitle}>{t.cartSummary}</Text>
          <Text style={styles.cartInfo}>
            {t.itemsFromSellers
              .replace('{items}', (items.length === 1 ? t.itemCount : t.itemsCount).replace('{count}', String(items.length)))
              .replace('{sellers}', (sellerCount === 1 ? t.shopCount : t.shopsCount).replace('{count}', String(sellerCount)))}
          </Text>

          {Object.entries(sellerGroups).map(([sellerId, sellerItems], index) => (
            <View key={sellerId} style={[styles.sellerGroup, index > 0 && styles.sellerDivider]}>
              <Text style={styles.sellerName}>
                {sellerItems[0]?.seller_name || sellerNames[sellerId] || t.unknownSeller}
              </Text>
              <Text style={styles.itemCount}>
                {(sellerItems.length === 1 ? t.itemCount : t.itemsCount).replace('{count}', String(sellerItems.length))}
              </Text>
            </View>
          ))}

          <View style={styles.divider} />

          <Text style={styles.sectionTitle}>{t.whatToDo}</Text>

          <Pressable
            onPress={handleCompleteCurrentOrder}
            android_ripple={{ color: SF.cream2 }}
            style={[styles.button, styles.buttonPrimary]}
            accessibilityRole="button"
            accessibilityLabel={t.completeOrder}
          >
            <MaterialCommunityIcons name="cart-check" size={20} color={SF.paper} style={styles.buttonIcon} />
            <DisplayText style={styles.buttonLabelPrimary}>{t.completeOrder}</DisplayText>
          </Pressable>

          <Pressable
            onPress={handleRemoveDistantSellers}
            android_ripple={{ color: SF.cream2 }}
            style={[styles.button, styles.buttonSecondary]}
            accessibilityRole="button"
            accessibilityLabel={t.manageItems}
          >
            <MaterialCommunityIcons name="map-marker-remove-outline" size={20} color={SF.cocoa} style={styles.buttonIcon} />
            <Text style={styles.buttonLabelSecondary}>{t.manageItems}</Text>
          </Pressable>

          <Pressable
            onPress={handleClearCart}
            disabled={loading}
            android_ripple={{ color: SF.cream2 }}
            style={[styles.button, styles.buttonSecondary]}
            accessibilityRole="button"
            accessibilityLabel={t.clearAll}
            accessibilityState={{ disabled: loading, busy: loading }}
          >
            {loading ? (
              <ActivityIndicator size="small" color={SF.danger} style={styles.buttonIcon} />
            ) : (
              <MaterialCommunityIcons name="cart-remove" size={20} color={SF.danger} style={styles.buttonIcon} />
            )}
            <Text style={[styles.buttonLabelSecondary, styles.dangerLabel]}>{t.clearAll}</Text>
          </Pressable>

          <Pressable
            onPress={onDismiss}
            android_ripple={{ color: SF.cream2 }}
            style={styles.button}
            accessibilityRole="button"
            accessibilityLabel={t.cancel}
          >
            <Text style={[styles.buttonLabelSecondary, styles.underline]}>{t.cancel}</Text>
          </Pressable>
        </ScrollView>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(46, 33, 29, 0.5)', // SF.cocoa scrim
    justifyContent: 'flex-end',
    zIndex: 1000,
  },
  // Sheet: white, top radius 20
  sheet: {
    backgroundColor: SF.paper,
    borderTopLeftRadius: RADIUS.xl,
    borderTopRightRadius: RADIUS.xl,
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: SPACE.lg,
    maxHeight: '90%',
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: SPACE.md,
  },
  iconWell: {
    width: 44,
    height: 44,
    borderRadius: RADIUS.md,
    backgroundColor: SF.cream,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: SPACE.md,
  },
  titleText: {
    flex: 1,
  },
  cardTitle: {
    fontSize: 22,
    lineHeight: 28,
    color: SF.cocoa,
  },
  cardSubtitle: {
    ...TYPE.meta,
    color: SF.ink2,
  },
  errorText: {
    ...TYPE.body,
    color: SF.danger,
  },
  divider: {
    height: 1,
    backgroundColor: SF.line,
    marginVertical: SPACE.lg,
  },
  sectionTitle: {
    ...TYPE.label,
    fontSize: 16,
    color: SF.cocoa,
    marginBottom: SPACE.sm,
  },
  cartInfo: {
    ...TYPE.meta,
    color: SF.ink2,
    marginBottom: SPACE.sm,
  },
  sellerGroup: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    minHeight: 44,
    paddingVertical: SPACE.sm,
  },
  sellerDivider: {
    borderTopWidth: 1,
    borderTopColor: SF.line,
  },
  sellerName: {
    ...TYPE.body,
    flex: 1,
    color: SF.cocoa,
    marginRight: SPACE.sm,
  },
  itemCount: {
    ...TYPE.meta,
    color: SF.ink2,
  },
  button: {
    minHeight: 52,
    borderRadius: RADIUS.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 18,
    paddingVertical: SPACE.sm,
    marginBottom: 10,
    overflow: 'hidden',
  },
  buttonPrimary: {
    backgroundColor: SF.awning,
  },
  buttonSecondary: {
    backgroundColor: SF.paper,
    borderWidth: 1.5,
    borderColor: SF.line,
  },
  buttonIcon: {
    marginRight: SPACE.sm,
  },
  buttonLabelPrimary: {
    ...TYPE.button,
    color: SF.paper,
    textAlign: 'center',
  },
  buttonLabelSecondary: {
    ...TYPE.label,
    fontSize: 16,
    color: SF.cocoa,
    textAlign: 'center',
    flexShrink: 1,
  },
  dangerLabel: {
    color: SF.danger,
  },
  underline: {
    textDecorationLine: 'underline',
  },
});

export default CartDistanceManager;