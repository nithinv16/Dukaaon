import React, { useEffect, useRef } from 'react';
import { Animated, StyleSheet, View, Pressable, Text } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useCartStore } from '../../store/cart';
import { useCartAnimation } from '../../contexts/CartAnimationContext';
import { useInstantTranslation } from '../../hooks/useInstantTranslation';
import { MIN_TOUCH, SF } from '../../constants/shopfront';
const TEXTS = { cart: 'Cart' };

export default function AnimatedCartIcon() {
  const router = useRouter();
  const { items, loading, loadCart, cleanup } = useCartStore();
  const { cartScale, setCartPosition } = useCartAnimation();
  const containerRef = useRef<View>(null);
  const { t } = useInstantTranslation(TEXTS);

  useEffect(() => {
    loadCart();
    return () => cleanup();
  }, []);

  // Measure and report cart icon position
  useEffect(() => {
    const measurePosition = () => {
      if (containerRef.current) {
        containerRef.current.measureInWindow((x, y, width, height) => {
          if (x !== undefined && y !== undefined) {
            // Set position to center of cart icon
            // The flying product image is 80x80, so offset by half (40)
            // to make the product land centered on the cart icon
            setCartPosition({
              x: x + width / 2 - 40,
              y: y + height / 2 - 40,
            });
          }
        });
      }
    };

    // Measure after a short delay to ensure layout is complete
    const timer = setTimeout(measurePosition, 500);

    // Also re-measure when component mounts or updates
    measurePosition();

    return () => clearTimeout(timer);
  }, [setCartPosition]);

  const productCount = items.length;

  return (
    <Animated.View
      ref={containerRef}
      style={[
        styles.container,
        {
          transform: [{ scale: cartScale }],
        },
      ]}
    >
      <Pressable
        onPress={() => router.push('/(main)/cart')}
        style={styles.icon}
        android_ripple={{ color: SF.cream2, borderless: true }}
        accessibilityRole="button"
        accessibilityLabel={`${t.cart}${productCount > 0 ? `, ${productCount}` : ''}`}
      >
        <MaterialCommunityIcons name="cart-outline" size={26} color={SF.cocoa} />
      </Pressable>
      {productCount > 0 && !loading && (
        <Animated.View
          style={[
            styles.badgeContainer,
            {
              transform: [{ scale: cartScale }],
            },
          ]}
          pointerEvents="none"
        >
          <View style={styles.badge}>
            <Text style={styles.badgeText}>{productCount > 99 ? '99+' : productCount}</Text>
          </View>
        </Animated.View>
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'relative',
    marginRight: 8,
  },
  icon: {
    width: MIN_TOUCH,
    height: MIN_TOUCH,
    borderRadius: MIN_TOUCH / 2,
    backgroundColor: SF.paper,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeContainer: {
    position: 'absolute',
    top: -4,
    right: -4,
  },
  badge: {
    minWidth: 24,
    height: 24,
    borderRadius: 12,
    paddingHorizontal: 5,
    backgroundColor: SF.cocoa,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: SF.saffron,
  },
  badgeText: {
    color: SF.onCocoa,
    fontSize: 13,
    lineHeight: 16,
    fontWeight: '700',
  },
});
