import React from 'react';
import { Pressable, StyleSheet, ActivityIndicator, StyleProp, ViewStyle, Text } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { MIN_TOUCH, RADIUS, SF, SPACE, TYPE } from '../../constants/shopfront';
import { DisplayText } from '../shopfront/DisplayText';

/**
 * Shopfront buttons for onboarding forms.
 * primary: awning fill, white display label 17, min 52dp, radius 16.
 * secondary: white, 1.5px line border, cocoa label.
 * text: awning label, no border (links such as "Remove photo").
 */
type Variant = 'primary' | 'secondary' | 'text' | 'danger-text';

interface KycButtonProps {
  label: string;
  onPress: () => void;
  variant?: Variant;
  icon?: string;
  loading?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
  accessibilityHint?: string;
}

export function KycButton({
  label,
  onPress,
  variant = 'primary',
  icon,
  loading = false,
  disabled = false,
  style,
  accessibilityLabel,
  accessibilityHint,
}: KycButtonProps) {
  const isPrimary = variant === 'primary';
  const color =
    variant === 'primary' ? SF.paper : variant === 'secondary' ? SF.cocoa : variant === 'danger-text' ? SF.danger : SF.awning;
  const iconColor = variant === 'secondary' ? SF.awning : color;
  const inactive = disabled || loading;

  return (
    <Pressable
      onPress={onPress}
      disabled={inactive}
      style={[
        styles.base,
        isPrimary && styles.primary,
        variant === 'secondary' && styles.secondary,
        (variant === 'text' || variant === 'danger-text') && styles.text,
        disabled && !loading && styles.disabled,
        style,
      ]}
      android_ripple={{ color: isPrimary ? 'rgba(255,255,255,0.25)' : SF.cream2 }}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: inactive, busy: loading }}
    >
      {loading ? (
        <ActivityIndicator size="small" color={iconColor} style={styles.icon} />
      ) : icon ? (
        <MaterialCommunityIcons name={icon as any} size={22} color={iconColor} style={styles.icon} />
      ) : null}
      {isPrimary ? (
        <DisplayText style={[styles.primaryLabel, { color }]}>{label}</DisplayText>
      ) : (
        <Text style={[styles.label, { color }]}>{label}</Text>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: MIN_TOUCH + 4,
    borderRadius: RADIUS.lg,
    paddingHorizontal: SPACE.lg,
    paddingVertical: SPACE.sm,
    overflow: 'hidden',
  },
  primary: {
    backgroundColor: SF.awning,
  },
  secondary: {
    backgroundColor: SF.paper,
    borderWidth: 1.5,
    borderColor: SF.line,
  },
  text: {
    minHeight: MIN_TOUCH,
    paddingHorizontal: SPACE.md,
  },
  disabled: {
    opacity: 0.5,
  },
  icon: {
    marginRight: SPACE.sm,
  },
  primaryLabel: {
    ...TYPE.button,
    textAlign: 'center',
    flexShrink: 1,
  },
  label: {
    ...TYPE.label,
    fontSize: 16,
    lineHeight: 21,
    textAlign: 'center',
    flexShrink: 1,
  },
});

export default KycButton;
