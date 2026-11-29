import React, { useEffect, useRef } from 'react';
import { Animated, Easing, Pressable, StyleSheet, Text, View, ViewStyle } from 'react-native';
import { DisplayText } from './DisplayText';
import { MIN_TOUCH, MOTION, RADIUS, SF, SHADOW } from '../../constants/shopfront';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { tapHaptic } from '../../utils/haptics';

/**
 * "Add" that becomes "− 2 +" (DESIGN.md "Add / stepper").
 *
 * The change is the motion: the Add button hands over to the stepper growing
 * out of the same right edge, so the user sees the item went in and where to
 * change the quantity. A light haptic confirms every tap.
 *
 * Visual height is 40dp to sit on the tile corner; hitSlop extends each control
 * to the 48dp minimum.
 */
interface AddStepperProps {
  quantity: number;
  onAdd: () => void;
  onIncrement: () => void;
  onDecrement: () => void;
  addLabel: string;
  increaseLabel: string;
  decreaseLabel: string;
  /** e.g. "2 in cart"; read by screen readers on the quantity. */
  quantityLabel?: string;
  /** Not orderable (out of stock). Add is replaced by a plain, non-button label. */
  disabled?: boolean;
  /** Translated text for the disabled label, e.g. "Out of stock". */
  unavailableLabel?: string;
  style?: ViewStyle;
  /** Fill the width the parent gives (two-per-row cards); default is a compact corner control. */
  fullWidth?: boolean;
}

const HEIGHT = 40;
// − / + are 48dp wide; hitSlop adds height so each touch area is 48 x 48.
const STEP_W = MIN_TOUCH;
const SLOP = { top: (MIN_TOUCH - HEIGHT) / 2, bottom: (MIN_TOUCH - HEIGHT) / 2, left: 0, right: 0 };

export function AddStepper({
  quantity,
  onAdd,
  onIncrement,
  onDecrement,
  addLabel,
  increaseLabel,
  decreaseLabel,
  quantityLabel,
  disabled,
  unavailableLabel,
  style,
  fullWidth = false,
}: AddStepperProps) {
  const reduced = useReducedMotion();
  const inCart = quantity > 0;
  const mode = useRef(new Animated.Value(inCart ? 1 : 0)).current; // 0 = Add, 1 = stepper
  const tick = useRef(new Animated.Value(1)).current;
  const lastQty = useRef(quantity);

  useEffect(() => {
    Animated.timing(mode, {
      toValue: inCart ? 1 : 0,
      duration: reduced ? 0 : inCart ? MOTION.state : MOTION.state * MOTION.exitFactor,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [inCart, reduced, mode]);

  useEffect(() => {
    if (quantity !== lastQty.current && quantity > 0 && lastQty.current > 0 && !reduced) {
      tick.setValue(1.18);
      Animated.timing(tick, { toValue: 1, duration: MOTION.feedback, easing: Easing.out(Easing.quad), useNativeDriver: true }).start();
    }
    lastQty.current = quantity;
  }, [quantity, reduced, tick]);

  const press = (fn: () => void) => () => {
    tapHaptic();
    fn();
  };

  const stepperScale = reduced ? 1 : mode.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] });

  return (
    <View style={[styles.wrap, fullWidth && styles.wrapFull, style]} pointerEvents="box-none">
      {/* Add */}
      <Animated.View
        style={[styles.layer, fullWidth && styles.layerFull, { opacity: mode.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }) }]}
        pointerEvents={inCart ? 'none' : 'auto'}
      >
        {disabled ? (
          // Out of stock: a plain label, not a button that does nothing on tap.
          <View
            style={[styles.add, styles.disabled, fullWidth && styles.addFull]}
            accessible
            accessibilityLabel={unavailableLabel ?? addLabel}
            accessibilityState={{ disabled: true }}
          >
            <Text style={styles.disabledText} numberOfLines={2}>
              {unavailableLabel ?? addLabel}
            </Text>
          </View>
        ) : (
          <Pressable
            onPress={press(onAdd)}
            hitSlop={SLOP}
            android_ripple={{ color: SF.cream2 }}
            style={[styles.add, fullWidth && styles.addFull]}
            accessibilityRole="button"
            accessibilityLabel={addLabel}
          >
            <DisplayText style={styles.addText}>{addLabel}</DisplayText>
          </Pressable>
        )}
      </Animated.View>

      {/* Stepper, grows from the right edge */}
      <Animated.View
        style={[styles.layer, fullWidth && styles.layerFull, { opacity: mode, transform: [{ scaleX: stepperScale }] }, styles.fromRight]}
        pointerEvents={inCart ? 'auto' : 'none'}
      >
        <View style={[styles.stepper, fullWidth && styles.stepperFull]}>
          <Pressable
            onPress={press(onDecrement)}
            hitSlop={SLOP}
            android_ripple={{ color: 'rgba(255,255,255,0.25)', borderless: true }}
            style={styles.stepBtn}
            accessibilityRole="button"
            accessibilityLabel={decreaseLabel}
          >
            <DisplayText style={styles.stepSign}>−</DisplayText>
          </Pressable>
          <Animated.View style={{ transform: [{ scale: tick }] }} accessible accessibilityLabel={quantityLabel ?? String(quantity)}>
            <DisplayText style={styles.qty}>{quantity}</DisplayText>
          </Animated.View>
          <Pressable
            onPress={press(onIncrement)}
            hitSlop={SLOP}
            android_ripple={{ color: 'rgba(255,255,255,0.25)', borderless: true }}
            style={styles.stepBtn}
            accessibilityRole="button"
            accessibilityLabel={increaseLabel}
          >
            <DisplayText style={styles.stepSign}>+</DisplayText>
          </Pressable>
        </View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    height: HEIGHT,
    minWidth: STEP_W * 2 + 28,
    alignItems: 'flex-end',
  },
  wrapFull: {
    alignSelf: 'stretch',
    minWidth: 0,
    alignItems: 'stretch',
  },
  layerFull: {
    left: 0,
  },
  addFull: {
    flex: 1,
    minWidth: 0,
  },
  stepperFull: {
    flex: 1,
    minWidth: 0,
  },
  layer: {
    position: 'absolute',
    right: 0,
    top: 0,
    height: HEIGHT,
  },
  fromRight: {
    transformOrigin: 'right',
  },
  add: {
    height: HEIGHT,
    minWidth: 76,
    paddingHorizontal: 14,
    borderRadius: RADIUS.md,
    borderWidth: 2,
    borderColor: SF.awning,
    backgroundColor: SF.paper,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    ...SHADOW.raised,
  },
  disabled: {
    borderWidth: 0,
    backgroundColor: SF.wash,
    minWidth: STEP_W * 2 + 28,
    paddingHorizontal: 10,
    elevation: 0,
    shadowOpacity: 0,
  },
  disabledText: {
    fontSize: 14,
    lineHeight: 18,
    fontWeight: '600',
    color: SF.ink2,
    textAlign: 'center',
  },
  addText: {
    fontSize: 17,
    lineHeight: 22,
    color: SF.awning,
  },
  stepper: {
    height: HEIGHT,
    minWidth: STEP_W * 2 + 28,
    borderRadius: RADIUS.md,
    backgroundColor: SF.awning,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    ...SHADOW.raised,
  },
  stepBtn: {
    width: STEP_W,
    height: HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepSign: {
    fontSize: 22,
    lineHeight: 26,
    color: SF.paper,
  },
  qty: {
    fontSize: 17,
    lineHeight: 22,
    minWidth: 24,
    textAlign: 'center',
    color: SF.paper,
  },
});

export default AddStepper;
