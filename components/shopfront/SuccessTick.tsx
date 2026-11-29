import React, { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { SF } from '../../constants/shopfront';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { successHaptic } from '../../utils/haptics';

/**
 * "Order placed" confirmation (DESIGN.md "Motion"): a tick draws itself once
 * inside a green circle, with a success haptic. It answers "did my order go
 * through?" at the moment the retailer is most anxious about it.
 * Under Reduce Motion the tick appears drawn; the haptic still fires.
 */
const AnimatedPath = Animated.createAnimatedComponent(Path);
const TICK_LENGTH = 34; // length of the path below, in viewBox units

export function SuccessTick({ size = 72, play = true }: { size?: number; play?: boolean }) {
  const reduced = useReducedMotion();
  const draw = useRef(new Animated.Value(reduced ? 1 : 0)).current;
  const ring = useRef(new Animated.Value(reduced ? 1 : 0.85)).current;

  useEffect(() => {
    if (!play) return;
    successHaptic();
    if (reduced) {
      draw.setValue(1);
      ring.setValue(1);
      return;
    }
    Animated.parallel([
      Animated.timing(ring, { toValue: 1, duration: 200, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
      Animated.timing(draw, { toValue: 1, duration: 340, delay: 120, easing: Easing.out(Easing.cubic), useNativeDriver: false }),
    ]).start();
  }, [play, reduced, draw, ring]);

  return (
    <Animated.View
      style={[styles.circle, { width: size, height: size, borderRadius: size / 2, transform: [{ scale: ring }] }]}
      accessible={false}
    >
      <View pointerEvents="none">
        <Svg width={size * 0.56} height={size * 0.56} viewBox="0 0 40 40">
          <AnimatedPath
            d="M9 21l8 8 15-17"
            fill="none"
            stroke={SF.paper}
            strokeWidth={4.5}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeDasharray={`${TICK_LENGTH} ${TICK_LENGTH}`}
            strokeDashoffset={draw.interpolate({ inputRange: [0, 1], outputRange: [TICK_LENGTH, 0] })}
          />
        </Svg>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  circle: {
    backgroundColor: SF.save,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
  },
});

export default SuccessTick;
