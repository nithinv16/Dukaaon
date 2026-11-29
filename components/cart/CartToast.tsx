import React, { useEffect, useRef } from 'react';
import { Animated, Easing, Pressable, StyleSheet, Text, View } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useCartAnimation } from '../../contexts/CartAnimationContext';
import { useInstantTranslation } from '../../hooks/useInstantTranslation';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { MOTION, RADIUS, SF, SHADOW, SPACE, TYPE } from '../../constants/shopfront';
const TEXTS = { tapToDismiss: 'Tap to dismiss' };
/**
 * Cart toast ("Item added to cart!", or an error). Cocoa ground with cream
 * text; errors carry a danger icon. It slides down a little and fades in
 * (DESIGN.md "Motion": short, decelerating, no bounce); under Reduce Motion it
 * only fades.
 */
export default function CartToast() {
  const { toastMessage, toastType, hideToast } = useCartAnimation();
  const { t } = useInstantTranslation(TEXTS);
  const reduced = useReducedMotion();
  const slideAnim = useRef(new Animated.Value(-24)).current;
  const opacityAnim = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (toastMessage) {
      slideAnim.setValue(reduced ? 0 : -24);
      Animated.parallel([
        Animated.timing(slideAnim, {
          toValue: 0,
          duration: reduced ? 0 : MOTION.enter,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(opacityAnim, {
          toValue: 1,
          duration: MOTION.state,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
      ]).start();
    } else {
      // Exits run faster than entrances.
      Animated.parallel([
        Animated.timing(slideAnim, {
          toValue: reduced ? 0 : -24,
          duration: reduced ? 0 : MOTION.enter * MOTION.exitFactor,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(opacityAnim, {
          toValue: 0,
          duration: MOTION.state * MOTION.exitFactor,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
      ]).start();
    }
  }, [toastMessage, reduced, slideAnim, opacityAnim]);
  if (!toastMessage) return null;
  const isSuccess = toastType === 'success';
  return (
    <Animated.View
      style={[
        styles.container,
        {
          transform: [{ translateY: slideAnim }],
          opacity: opacityAnim,
        },
      ]}
      accessibilityLiveRegion="polite"
    >
      <Pressable
        style={styles.toast}
        onPress={hideToast}
        android_ripple={{ color: 'rgba(255, 240, 217, 0.15)' }}
        accessibilityRole="button"
        accessibilityLabel={`${toastMessage}. ${t.tapToDismiss}`}
      >
        <View style={[styles.iconContainer, isSuccess ? styles.iconSuccess : styles.iconError]}>
          <MaterialCommunityIcons name={isSuccess ? 'check' : 'alert-circle-outline'} size={22} color={SF.paper} />
        </View>
        <View style={styles.textContainer}>
          <Text style={styles.message}>{toastMessage}</Text>
          <Text style={styles.hint}>{t.tapToDismiss}</Text>
        </View>
      </Pressable>
    </Animated.View>
  );
}
const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    top: 50,
    left: SPACE.lg,
    right: SPACE.lg,
    zIndex: 10000,
    elevation: 10000,
  },
  toast: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: SPACE.md,
    paddingHorizontal: 14,
    borderRadius: RADIUS.lg,
    backgroundColor: SF.cocoa,
    overflow: 'hidden',
    ...SHADOW.floating,
  },
  iconContainer: {
    width: 36,
    height: 36,
    borderRadius: 18,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: SPACE.md,
  },
  iconSuccess: {
    backgroundColor: SF.save,
  },
  iconError: {
    backgroundColor: SF.danger,
  },
  textContainer: {
    flex: 1,
  },
  message: {
    ...TYPE.label,
    fontSize: 16,
    lineHeight: 22,
    color: SF.onCocoa,
  },
  hint: {
    ...TYPE.meta,
    color: SF.onCocoa2,
    marginTop: 2,
  },
});
