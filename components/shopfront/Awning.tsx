import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, LayoutChangeEvent, StyleSheet, View, ViewStyle } from 'react-native';
import { MOTION, SF } from '../../constants/shopfront';
import { isReducedMotion } from '../../hooks/useReducedMotion';

/**
 * The logo's scalloped awning edge: the one signature element of the
 * Shopfront design. Place it directly under a saffron header; it hangs over the
 * content below.
 *
 * `unroll` plays the "shop opens" moment: the scallops drop in one after
 * another, left to right, like an awning being let down. It runs at most once
 * per app start (shared across screens) and never under Reduce Motion.
 */
const SCALLOP = 26; // width of one scallop
const DEPTH = 13; // how far it hangs

let hasUnrolledThisSession = false;

interface AwningProps {
  color?: string;
  unroll?: boolean;
  style?: ViewStyle;
}

export function Awning({ color = SF.saffron, unroll = false, style }: AwningProps) {
  const [count, setCount] = useState(0);
  const shouldAnimate = useRef(unroll && !hasUnrolledThisSession && !isReducedMotion()).current;
  const progress = useRef<Animated.Value[]>([]);

  const onLayout = (e: LayoutChangeEvent) => {
    const next = Math.ceil(e.nativeEvent.layout.width / SCALLOP) + 1;
    if (next !== count) setCount(next);
  };

  if (progress.current.length !== count) {
    progress.current = Array.from({ length: count }, (_, i) =>
      progress.current[i] ?? new Animated.Value(shouldAnimate ? 0 : 1)
    );
  }

  useEffect(() => {
    if (!shouldAnimate || count === 0) return;
    hasUnrolledThisSession = true;
    const stagger = Math.max(6, Math.floor((MOTION.signature - 200) / count));
    Animated.stagger(
      stagger,
      progress.current.map((value) =>
        Animated.timing(value, {
          toValue: 1,
          duration: 200,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        })
      )
    ).start();
  }, [count, shouldAnimate]);

  return (
    <View
      style={[styles.strip, style]}
      onLayout={onLayout}
      pointerEvents="none"
      accessible={false}
      importantForAccessibility="no-hide-descendants"
    >
      {progress.current.map((value, i) => (
        <Animated.View
          key={i}
          style={[
            styles.scallop,
            {
              backgroundColor: color,
              left: i * SCALLOP,
              opacity: value,
              transform: [
                { translateY: value.interpolate({ inputRange: [0, 1], outputRange: [-DEPTH, 0] }) },
                { scaleY: value },
              ],
            },
          ]}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  strip: {
    height: DEPTH,
    overflow: 'hidden',
    zIndex: 2,
  },
  scallop: {
    position: 'absolute',
    top: 0,
    width: SCALLOP,
    height: DEPTH,
    borderBottomLeftRadius: DEPTH,
    borderBottomRightRadius: DEPTH,
    transformOrigin: 'top',
  },
});

export default Awning;
