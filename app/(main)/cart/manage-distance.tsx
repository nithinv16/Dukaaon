import React, { useState, useEffect } from 'react';
import { View, StyleSheet, ScrollView, Alert, Text, Pressable, Image } from 'react-native';
import { ActivityIndicator } from 'react-native-paper';
import { Stack, useRouter } from 'expo-router';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useCartStore } from '../../../store/cart';
import { supabase } from '../../../services/supabase/supabase';
import { useInstantTranslation } from '../../../hooks/useInstantTranslation';
import { SF, RADIUS, SPACE, TYPE, MIN_TOUCH } from '../../../constants/shopfront';
import { DisplayText } from '../../../components/shopfront/DisplayText';
import { Pictogram, pictogramFor } from '../../../components/shopfront/Pictogram';
import { formatRupees } from '../../../components/shopfront/PackTile';

const TEXTS = {
  error: 'Error',
  failedToLoadSellerInfo: 'Failed to load seller information',
  failedToRemoveItem: 'Failed to remove item',
  removeAllItems: 'Remove all items',
  removeAllFromShop: 'Remove all {count} items from {shop}?',
  removeOneFromShop: 'Remove the item from {shop}?',
  cancel: 'Cancel',
  remove: 'Remove',
  failedToRemoveSomeItems: 'Failed to remove some items',
  loading: 'Loading cart analysis...',
  screenTitle: 'Manage cart distance',
  shopsInCart: '{count} shops in your cart',
  shopInCart: '{count} shop in your cart',
  cartEmpty: 'Your cart is empty',
  rule: 'One delivery can only collect from shops within 3 km of each other.',
  tooFar: 'Farthest: {km} km (more than 3 km)',
  withinLimit: 'Farthest: {km} km (within 3 km)',
  itemsAndTotal: '{count} items • ₹{amount}',
  itemAndTotal: '{count} item • ₹{amount}',
  distancesTitle: 'Distance to other shops in your cart:',
  backToShopping: 'Back to shopping',
  viewCart: 'View cart',
  removeItem: 'Remove item',
  removeShop: 'Remove all items from this shop',
  unknownSeller: 'Unknown Seller',
  back: 'Go back',
};

interface SellerWithDistance {
  user_id: string;
  business_name: string;
  latitude: number;
  longitude: number;
  items: any[];
  totalValue: number;
  distances: { [sellerId: string]: number };
}

export default function ManageCartDistance() {
  const { items, removeItem, splitCartBySeller } = useCartStore();
  const router = useRouter();
  const [sellers, setSellers] = useState<SellerWithDistance[]>([]);
  const [loading, setLoading] = useState(true);
  const [removing, setRemoving] = useState<string[]>([]);
  const { t } = useInstantTranslation(TEXTS);
  const getTranslatedText = (key: keyof typeof TEXTS): string => t[key];

  const calculateDistance = (lat1: number, lon1: number, lat2: number, lon2: number): number => {
    const R = 6371; // Radius of the earth in km
    const dLat = (lat2 - lat1) * (Math.PI/180);
    const dLon = (lon2 - lon1) * (Math.PI/180);
    const a = 
      Math.sin(dLat/2) * Math.sin(dLat/2) +
      Math.cos(lat1 * (Math.PI/180)) * Math.cos(lat2 * (Math.PI/180)) * 
      Math.sin(dLon/2) * Math.sin(dLon/2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
    return R * c; // Distance in km
  };

  useEffect(() => {
    loadSellerData();
  }, [items]);

  const loadSellerData = async () => {
    try {
      setLoading(true);
      const sellerGroups = splitCartBySeller();
      const sellerIds = Object.keys(sellerGroups);

      if (sellerIds.length === 0) {
        setSellers([]);
        setLoading(false);
        return;
      }

      // Fetch seller details
      const { data: sellerDetails, error } = await supabase
        .from('seller_details')
        .select('user_id, business_name, latitude, longitude')
        .in('user_id', sellerIds);

      if (error) throw error;

      // Calculate distances between all sellers
      const sellersWithDistances: SellerWithDistance[] = sellerDetails.map(seller => {
        const sellerItems = sellerGroups[seller.user_id] || [];
        const totalValue = sellerItems.reduce((sum, item) => sum + (parseFloat(item.price) * item.quantity), 0);
        
        const distances: { [sellerId: string]: number } = {};
        sellerDetails.forEach(otherSeller => {
          if (otherSeller.user_id !== seller.user_id) {
            distances[otherSeller.user_id] = calculateDistance(
              seller.latitude, seller.longitude,
              otherSeller.latitude, otherSeller.longitude
            );
          }
        });

        return {
          ...seller,
          items: sellerItems,
          totalValue,
          distances
        };
      });

      setSellers(sellersWithDistances);
    } catch (error) {
      console.error('Error loading seller data:', error);
      Alert.alert(getTranslatedText('error'), getTranslatedText('failedToLoadSellerInfo'));
    } finally {
      setLoading(false);
    }
  };

  const handleRemoveItem = async (itemId: string) => {
    try {
      setRemoving(prev => [...prev, itemId]);
      await removeItem(itemId);
    } catch (error) {
      console.error('Error removing item:', error);
      Alert.alert(getTranslatedText('error'), getTranslatedText('failedToRemoveItem'));
    } finally {
      setRemoving(prev => prev.filter(id => id !== itemId));
    }
  };

  const handleRemoveAllFromSeller = (sellerId: string) => {
    const seller = sellers.find(s => s.user_id === sellerId);
    if (!seller) return;

    Alert.alert(
      getTranslatedText('removeAllItems'),
      (seller.items.length === 1 ? t.removeOneFromShop : t.removeAllFromShop)
        .replace('{count}', String(seller.items.length))
        .replace('{shop}', seller.business_name || t.unknownSeller),
      [
        { text: getTranslatedText('cancel'), style: 'cancel' },
        {
          text: getTranslatedText('remove'),
          style: 'destructive',
          onPress: async () => {
            try {
              await Promise.all(
                seller.items.map(item => removeItem(item.uniqueId))
              );
            } catch (error) {
              console.error('Error removing seller items:', error);
              Alert.alert(getTranslatedText('error'), getTranslatedText('failedToRemoveSomeItems'));
            }
          }
        }
      ]
    );
  };

  const getDistanceStatus = (distances: { [sellerId: string]: number }) => {
    const values = Object.values(distances);
    if (values.length === 0) {
      return { status: 'ok', color: SF.save, text: '' };
    }
    const maxDistance = Math.max(...values);
    if (maxDistance > 3) {
      return { status: 'violation', color: SF.danger, text: t.tooFar.replace('{km}', maxDistance.toFixed(1)) };
    }
    return { status: 'ok', color: SF.save, text: t.withinLimit.replace('{km}', maxDistance.toFixed(1)) };
  };

  const header = (
    <View style={styles.header}>
      <Pressable
        onPress={() => router.back()}
        style={styles.headerButton}
        android_ripple={{ color: SF.cream2, borderless: true }}
        accessibilityRole="button"
        accessibilityLabel={t.back}
      >
        <MaterialCommunityIcons name="arrow-left" size={26} color={SF.cocoa} />
      </Pressable>
      <DisplayText style={styles.headerTitle} numberOfLines={1}>
        {t.screenTitle}
      </DisplayText>
    </View>
  );

  if (loading) {
    return (
      <SafeAreaView style={styles.safe} edges={['top']}>
        {header}
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={SF.awning} />
          <Text style={styles.loadingText}>{t.loading}</Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      {/* Local types/expo-router.d.ts marks `name` as required; it is not for an in-page screen. */}
      <Stack.Screen {...({ options: { title: t.screenTitle } } as any)} />
      {header}

      <ScrollView style={styles.container} contentContainerStyle={styles.content}>
        <View style={styles.summary}>
          <View style={styles.iconWell}>
            <MaterialCommunityIcons name="map-marker-distance" size={24} color={SF.awning} />
          </View>
          <View style={styles.summaryText}>
            <Text style={styles.summaryTitle}>{sellers.length === 0
              ? t.cartEmpty
              : (sellers.length === 1 ? t.shopInCart : t.shopsInCart).replace('{count}', String(sellers.length))}</Text>
            <Text style={styles.infoText}>{t.rule}</Text>
          </View>
        </View>

        {sellers.map(seller => {
          const distanceStatus = getDistanceStatus(seller.distances);

          return (
            <View key={seller.user_id}>
              <View style={styles.band} />
              <View style={styles.sellerSection}>
                <View style={styles.sellerHead}>
                  <View style={styles.sellerHeadText}>
                    <DisplayText style={styles.sellerName} numberOfLines={2}>
                      {seller.business_name || t.unknownSeller}
                    </DisplayText>
                    <Text style={styles.sellerMeta}>
                      {(seller.items.length === 1 ? t.itemAndTotal : t.itemsAndTotal)
                        .replace('{count}', String(seller.items.length))
                        .replace('{amount}', formatRupees(seller.totalValue).slice(1))}
                    </Text>
                    {!!distanceStatus.text && (
                      <Text style={[styles.statusText, { color: distanceStatus.color }]}>{distanceStatus.text}</Text>
                    )}
                  </View>
                  <Pressable
                    onPress={() => handleRemoveAllFromSeller(seller.user_id)}
                    style={styles.iconButton}
                    android_ripple={{ color: SF.cream2, borderless: true }}
                    accessibilityRole="button"
                    accessibilityLabel={t.removeShop}
                  >
                    <MaterialCommunityIcons name="trash-can-outline" size={24} color={SF.danger} />
                  </Pressable>
                </View>

                {Object.entries(seller.distances).length > 0 && (
                  <View style={styles.distanceInfo}>
                    <Text style={styles.distanceTitle}>{t.distancesTitle}</Text>
                    {Object.entries(seller.distances).map(([otherId, distance]) => {
                      const otherSeller = sellers.find(s => s.user_id === otherId);
                      return (
                        <Text
                          key={otherId}
                          style={[styles.distanceText, { color: distance > 3 ? SF.danger : SF.ink2 }]}
                        >
                          • {otherSeller?.business_name || t.unknownSeller}: {distance.toFixed(1)} km
                        </Text>
                      );
                    })}
                  </View>
                )}

                {seller.items.map((item, index) => (
                  <View key={`${item.uniqueId}-${index}`} style={[styles.itemRow, index > 0 && styles.itemDivider]}>
                    <View style={styles.itemThumb}>
                      {item.image_url && /^https?:\/\//.test(item.image_url) ? (
                        <Image source={{ uri: item.image_url }} style={styles.itemImage} resizeMode="contain" />
                      ) : (
                        <Pictogram name={pictogramFor(item.name)} size={26} />
                      )}
                    </View>
                    <View style={styles.itemDetails}>
                      <Text style={styles.itemName}>{item.name}</Text>
                      <Text style={styles.itemPrice}>
                        {formatRupees(Number(item.price))} × {item.quantity} {item.unit}
                      </Text>
                    </View>
                    <Pressable
                      onPress={() => handleRemoveItem(item.uniqueId)}
                      disabled={removing.includes(item.uniqueId)}
                      style={styles.iconButton}
                      android_ripple={{ color: SF.cream2, borderless: true }}
                      accessibilityRole="button"
                      accessibilityLabel={t.removeItem}
                      accessibilityState={{ disabled: removing.includes(item.uniqueId) }}
                    >
                      {removing.includes(item.uniqueId) ? (
                        <ActivityIndicator size="small" color={SF.danger} />
                      ) : (
                        <MaterialCommunityIcons name="close" size={24} color={SF.danger} />
                      )}
                    </Pressable>
                  </View>
                ))}
              </View>
            </View>
          );
        })}

        <View style={styles.band} />
        <View style={styles.actionButtons}>
          <Pressable
            onPress={() => router.back()}
            android_ripple={{ color: SF.cream2 }}
            style={[styles.button, styles.buttonPrimary]}
            accessibilityRole="button"
            accessibilityLabel={t.backToShopping}
          >
            <MaterialCommunityIcons name="arrow-left" size={20} color={SF.paper} style={styles.buttonIcon} />
            <DisplayText style={styles.buttonLabelPrimary}>{t.backToShopping}</DisplayText>
          </Pressable>
          <Pressable
            onPress={() => router.push('/(main)/cart')}
            android_ripple={{ color: SF.cream2 }}
            style={[styles.button, styles.buttonSecondary]}
            accessibilityRole="button"
            accessibilityLabel={t.viewCart}
          >
            <MaterialCommunityIcons name="cart-outline" size={20} color={SF.cocoa} style={styles.buttonIcon} />
            <Text style={styles.buttonLabelSecondary}>{t.viewCart}</Text>
          </Pressable>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: SF.paper,
  },
  // Task header: white, 48dp back button, title 21.
  header: {
    minHeight: 60,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 4,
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
  container: {
    flex: 1,
    backgroundColor: SF.paper,
  },
  content: {
    paddingBottom: 140, // clears the floating nav
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  loadingText: {
    ...TYPE.body,
    marginTop: SPACE.lg,
    color: SF.ink2,
  },
  summary: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    padding: SPACE.lg,
  },
  iconWell: {
    width: 40,
    height: 40,
    borderRadius: RADIUS.md,
    backgroundColor: SF.cream,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: SPACE.md,
  },
  summaryText: {
    flex: 1,
  },
  summaryTitle: {
    ...TYPE.bodyStrong,
    color: SF.cocoa,
  },
  infoText: {
    ...TYPE.meta,
    color: SF.ink,
    marginTop: 2,
  },
  band: {
    height: 6,
    backgroundColor: SF.wash,
  },
  sellerSection: {
    paddingHorizontal: SPACE.lg,
    paddingVertical: 14,
  },
  sellerHead: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  sellerHeadText: {
    flex: 1,
    marginRight: SPACE.sm,
  },
  sellerName: {
    fontSize: 18,
    lineHeight: 22,
    color: SF.cocoa,
  },
  sellerMeta: {
    ...TYPE.meta,
    color: SF.ink2,
    marginTop: 2,
  },
  statusText: {
    ...TYPE.label,
    fontSize: 14,
    marginTop: 4,
  },
  iconButton: {
    width: MIN_TOUCH,
    height: MIN_TOUCH,
    borderRadius: MIN_TOUCH / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  distanceInfo: {
    marginTop: SPACE.sm,
    marginBottom: SPACE.xs,
  },
  distanceTitle: {
    ...TYPE.label,
    fontSize: 14,
    color: SF.cocoa,
    marginBottom: 2,
  },
  distanceText: {
    ...TYPE.meta,
    marginLeft: SPACE.sm,
  },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
  },
  itemDivider: {
    borderTopWidth: 1,
    borderTopColor: SF.line,
  },
  itemThumb: {
    width: 44,
    height: 44,
    borderRadius: RADIUS.sm,
    backgroundColor: SF.cream,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  itemImage: {
    width: 40,
    height: 40,
  },
  itemDetails: {
    flex: 1,
    marginLeft: SPACE.md,
  },
  itemName: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '600',
    color: SF.cocoa,
  },
  itemPrice: {
    ...TYPE.meta,
    color: SF.ink2,
    marginTop: 2,
  },
  actionButtons: {
    padding: SPACE.lg,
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
  },
});
