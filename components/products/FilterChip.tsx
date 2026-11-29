/**
 * FilterChip: the 40dp chip used for filter, sort, brand and distance choices on
 * browsing screens. White with a hairline border; active = cocoa fill with cream
 * text. hitSlop brings the touch target to 48dp.
 */
import React from 'react';
import { Pressable, StyleSheet, Text, View, ViewStyle } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { RADIUS, SF } from '../../constants/shopfront';

interface FilterChipProps {
  label: string;
  onPress: () => void;
  active?: boolean;
  icon?: React.ComponentProps<typeof MaterialCommunityIcons>['name'];
  /** Icon after the label (e.g. chevron-down for a picker). */
  trailingIcon?: React.ComponentProps<typeof MaterialCommunityIcons>['name'];
  accessibilityLabel?: string;
  style?: ViewStyle;
}

export function FilterChip({ label, onPress, active = false, icon, trailingIcon, accessibilityLabel, style }: FilterChipProps) {
  const color = active ? SF.onCocoa : SF.cocoa;
  return (
    <Pressable
      onPress={onPress}
      hitSlop={4}
      android_ripple={{ color: SF.cream2 }}
      style={[styles.chip, active && styles.chipActive, style]}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ selected: active }}
    >
      {!!icon && <MaterialCommunityIcons name={icon} size={18} color={color} style={styles.lead} />}
      <Text style={[styles.label, { color }]} numberOfLines={1}>
        {label}
      </Text>
      {!!trailingIcon && <MaterialCommunityIcons name={trailingIcon} size={18} color={color} style={styles.trail} />}
    </Pressable>
  );
}

/** A horizontal row of chips with even spacing. */
export function ChipRow({ children, style }: { children: React.ReactNode; style?: ViewStyle }) {
  return <View style={[styles.row, style]}>{children}</View>;
}

const styles = StyleSheet.create({
  chip: {
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
    borderColor: SF.line,
    backgroundColor: SF.paper,
    overflow: 'hidden',
  },
  chipActive: {
    backgroundColor: SF.cocoa,
    borderColor: SF.cocoa,
  },
  label: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '600',
  },
  lead: {
    marginRight: 6,
  },
  trail: {
    marginLeft: 4,
  },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
});

export default FilterChip;
