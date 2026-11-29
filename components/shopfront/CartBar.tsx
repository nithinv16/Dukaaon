import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Pressable, StyleSheet, Text, View } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import Svg, { Path } from 'react-native-svg';
import { useRouter } from 'expo-router';
import { DisplayText } from './DisplayText';
import { useCartStore } from '../../store/cart';
import { useCartAnimation } from '../../contexts/CartAnimationContext';
import { useInstantTranslation } from '../../hooks/useInstantTranslation';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { MIN_TOUCH, MOTION, RADIUS, SF, SHADOW } from '../../constants/shopfront';

/**
 * Floating running total above the bottom bar (DESIGN.md "Cart bar"): keeps
 * "how much am I spending" in view while browsing. Rises in when the first item
 * is added and drops away when the cart empties; the total ticks on change.
 */
const TEXTS = {
  itemsInCart: 'items in cart',
  oneItemInCart: '1 item in cart',
  viewCart: 'View cart',
};

export const CART_BAR_HEIGHT = 56;
const CORNER = 18;

/**
 * Bar outline: a rounded rectangle with a semicircular notch cut up from the
 * bottom-centre edge. The raised Call button sits in the notch, half inside the
 * bar, with a thin transparent gap all round (DESIGN.md "Cart bar").
 */
function notchedBarPath(w: number, h: number, r: number): string {
  const c = Math.min(CORNER, h / 2);
  const cx = w / 2;
  const notch = r > 0 && w > 2 * (r + c)
    ? `H ${cx + r} A ${r} ${r} 0 0 0 ${cx - r} ${h} `
    : '';
  return [
    `M ${c} 0 H ${w - c} A ${c} ${c} 0 0 1 ${w} ${c}`,
    `V ${h - c} A ${c} ${c} 0 0 1 ${w - c} ${h}`,
    notch,
    `H ${c} A ${c} ${c} 0 0 1 0 ${h - c} V ${c} A ${c} ${c} 0 0 1 ${c} 0 Z`,
  ].join(' ');
}

function formatRupees(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return `₹${rounded.toLocaleString('en-IN', {
    minimumFractionDigits: Number.isInteger(rounded) ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

interface CartBarProps {
  /** Whether the current screen is a browsing screen where the bar belongs. */
  visible: boolean;
  /** Distance from the bottom of the parent, in dp. */
  bottom: number;
  /** Radius of the notch for the call button (button radius + gap); 0 for none. */
  notchRadius?: number;
  /** Measured height (it grows with the text size setting); 0 when hidden. */
  onHeight?: (height: number) => void;
}

export function CartBar({ visible, bottom, notchRadius = 0, onHeight }: CartBarProps) {
  const [size, setSize] = useState({ w: 0, h: CART_BAR_HEIGHT });
  const router = useRouter();
  const { t } = useInstantTranslation(TEXTS);
  const reduced = useReducedMotion();
  const count = useCartStore((s) => s.items.length);
  const total = useCartStore((s) =>
    s.items.reduce((sum, item) => sum + (parseFloat(item.price) || 0) * (item.quantity || 0), 0)
  );
  const show = visible && count > 0;
  const { setCartPosition } = useCartAnimation();
  const barRef = useRef<View>(null);
  // Added items fly into this bar (the flying image is 80x80, so centre it on the total).
  const measureTarget = () => {
    barRef.current?.measureInWindow((x, y, _w, height) => {
      if (typeof x === 'number' && typeof y === 'number' && height > 0) {
        setCartPosition({ x: x + 8, y: y + height / 2 - 40 });
      }
    });
  };

  const rise = useRef(new Animated.Value(show ? 1 : 0)).current;
  const tick = useRef(new Animated.Value(1)).current;
  const [mounted, setMounted] = useState(show);
  const lastTotal = useRef(total);

  useEffect(() => {
    if (show) setMounted(true);
    Animated.timing(rise, {
      toValue: show ? 1 : 0,
      duration: reduced ? 0 : show ? MOTION.enter : MOTION.enter * MOTION.exitFactor,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished && !show) setMounted(false);
      // Measure where added items should land once the bar has settled.
      if (finished && show) measureTarget();
    });
  }, [show, reduced, rise]);

  useEffect(() => {
    if (total !== lastTotal.current && lastTotal.current > 0 && !reduced) {
      tick.setValue(1.08);
      Animated.timing(tick, { toValue: 1, duration: MOTION.state, easing: Easing.out(Easing.quad), useNativeDriver: true }).start();
    }
    lastTotal.current = total;
  }, [total, reduced, tick]);

  useEffect(() => {
    if (!mounted) onHeight?.(0);
  }, [mounted, onHeight]);
  if (!mounted) return null;

  const itemsText = count === 1 ? t.oneItemInCart : `${count} ${t.itemsInCart}`;

  return (
    <Animated.View
      style={[
        styles.wrap,
        {
          bottom,
          opacity: rise,
          transform: [{ translateY: reduced ? 0 : rise.interpolate({ inputRange: [0, 1], outputRange: [24, 0] }) }],
        },
      ]}
      pointerEvents={show ? 'auto' : 'none'}
    >
      <Pressable
        ref={barRef}
        onLayout={(e) => {
          const { width, height } = e.nativeEvent.layout;
          if (width !== size.w || height !== size.h) setSize({ w: width, h: height });
          onHeight?.(height);
          measureTarget();
        }}
        onPress={() => router.push('/(main)/cart')}
        // No ripple: it would paint the transparent notch. Dim on press instead.
        style={({ pressed }) => [styles.bar, pressed && { opacity: 0.88 }]}
        accessibilityRole="button"
        accessibilityLabel={`${t.viewCart}, ${itemsText}, ${formatRupees(total)}`}
      >
        {size.w > 0 && (
          <Svg width={size.w} height={size.h} style={StyleSheet.absoluteFill} pointerEvents="none">
            <Path d={notchedBarPath(size.w, size.h, notchRadius)} fill={SF.cocoa} />
          </Svg>
        )}
        <View style={[styles.left, notchRadius > 0 && { marginRight: notchRadius + 8 }]}>
          <Text style={styles.items} numberOfLines={1}>{itemsText}</Text>
          <Animated.View style={{ transform: [{ scale: tick }], alignSelf: 'flex-start' }}>
            <DisplayText style={styles.total}>{formatRupees(total)}</DisplayText>
          </Animated.View>
        </View>
        <View style={[styles.go, notchRadius > 0 && { maxWidth: size.w / 2 - notchRadius - 8 }]}>
          <DisplayText style={styles.goText} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>{t.viewCart}</DisplayText>
          <MaterialCommunityIcons name="chevron-right" size={22} color={SF.cocoa} />
        </View>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    left: 16,
    right: 16,
    zIndex: 60,
  },
  // Shape is drawn by the SVG behind (so the notch is truly transparent). The
  // shadow follows that shape on iOS; Android has no shadow for a transparent
  // view, and the dark bar needs none on white.
  bar: {
    minHeight: CART_BAR_HEIGHT,
    borderRadius: CORNER,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingLeft: 16,
    paddingRight: 8,
    paddingVertical: 6,
    shadowColor: SHADOW.floating.shadowColor,
    shadowOffset: SHADOW.floating.shadowOffset,
    shadowOpacity: SHADOW.floating.shadowOpacity,
    shadowRadius: SHADOW.floating.shadowRadius,
  },
  left: {
    flexShrink: 1,
    marginRight: 8,
  },
  items: {
    fontSize: 14,
    lineHeight: 18,
    color: SF.onCocoa2,
  },
  total: {
    fontSize: 20,
    lineHeight: 24,
    color: SF.onCocoa,
  },
  go: {
    minHeight: 42,
    minWidth: MIN_TOUCH,
    paddingHorizontal: 14,
    borderRadius: RADIUS.md,
    backgroundColor: SF.saffron,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  goText: {
    fontSize: 17,
    lineHeight: 22,
    color: SF.cocoa,
  },
});

export default CartBar;
