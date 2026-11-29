/**
 * ProductCardSkeleton - placeholder occupying exactly one product card slot.
 *
 * Region heights are imported from OptimizedProductCard rather than restated, so
 * the placeholder cannot drift out of step with the real card. That matters here:
 * these are appended to the live FlatList data while the next page loads, so a
 * mismatched height would make the grid jump at the moment more products arrive.
 */

import React from 'react';
import { View, StyleSheet, Animated, Easing, StyleProp, ViewStyle } from 'react-native';
// Metrics only - deliberately not importing OptimizedProductCard, which would
// pull LanguageContext and AsyncStorage into every consumer of this placeholder.
import { CARD_IMAGE_HEIGHT, PRODUCT_CARD_HEIGHT } from '../products/productCardMetrics';

interface ProductCardSkeletonProps {
  /**
   * Sizing from the parent grid. The card is flex-based now, so callers pass
   * `{ flex: 1 }` to make it share a row evenly.
   */
  style?: StyleProp<ViewStyle>;
}

const ProductCardSkeleton: React.FC<ProductCardSkeletonProps> = ({ style }) => {
  const animatedValue = React.useRef(new Animated.Value(0)).current;

  React.useEffect(() => {
    const animation = Animated.loop(
      Animated.sequence([
        Animated.timing(animatedValue, {
          toValue: 1,
          duration: 1000,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(animatedValue, {
          toValue: 0,
          duration: 1000,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ])
    );
    animation.start();
    return () => animation.stop();
  }, [animatedValue]);

  const opacity = animatedValue.interpolate({
    inputRange: [0, 1],
    outputRange: [0.3, 0.7],
  });

  return (
    <View style={[styles.productCard, style]}>
      <View style={styles.productCardInner}>
        {/* Image */}
        <Animated.View style={[styles.imageSkeleton, { opacity }]} />

        <View style={styles.productInfo}>
          {/* Brand */}
          <Animated.View style={[styles.bar, styles.brandSkeleton, { opacity }]} />
          {/* Name, two lines */}
          <Animated.View style={[styles.bar, styles.nameSkeleton, { opacity }]} />
          <Animated.View style={[styles.bar, styles.nameSkeletonSecond, { opacity }]} />
          {/* Price */}
          <Animated.View style={[styles.bar, styles.priceSkeleton, { opacity }]} />
          {/* Seller */}
          <Animated.View style={[styles.bar, styles.sellerSkeleton, { opacity }]} />

          <View style={styles.actionZone}>
            <Animated.View style={[styles.addButtonSkeleton, { opacity }]} />
          </View>
        </View>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  productCard: {
    height: PRODUCT_CARD_HEIGHT,
    backgroundColor: '#fff',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#EEEEEE',
  },
  productCardInner: {
    overflow: 'hidden',
    borderRadius: 16,
    flex: 1,
  },
  imageSkeleton: {
    width: '100%',
    height: CARD_IMAGE_HEIGHT,
    backgroundColor: '#E0E0E0',
  },
  productInfo: {
    flex: 1,
    padding: 10,
  },
  bar: {
    backgroundColor: '#E0E0E0',
    borderRadius: 4,
  },
  brandSkeleton: {
    height: 9,
    width: '40%',
    marginBottom: 6,
  },
  nameSkeleton: {
    height: 12,
    width: '92%',
    marginBottom: 4,
  },
  nameSkeletonSecond: {
    height: 12,
    width: '64%',
    marginBottom: 6,
  },
  priceSkeleton: {
    height: 16,
    width: '48%',
    marginBottom: 8,
  },
  sellerSkeleton: {
    height: 10,
    width: '56%',
  },
  actionZone: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  addButtonSkeleton: {
    backgroundColor: '#E0E0E0',
    borderRadius: 12,
    width: '100%',
    height: 34,
  },
});

export default ProductCardSkeleton;
