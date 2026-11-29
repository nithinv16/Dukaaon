import React from 'react';
import { View, StyleSheet, Pressable, Text } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useInstantTranslation } from '../../hooks/useInstantTranslation';
import { RADIUS, SF, SPACE } from '../../constants/shopfront';
import { tapHaptic } from '../../utils/haptics';

interface RoleSelectorProps {
  value: string;
  onChange: (value: string) => void;
}

// Original English text. Bundled in constants/translations/auth.ts so it shows before login.
const TEXTS = {
  retailer: 'Retailer',
  seller: 'Seller',
  retailerDesc: 'I run a shop and buy stock',
  sellerDesc: 'I supply goods to shops',
};

/**
 * Two large selectable rows (radio group). Selected: cream ground with a 2px
 * awning border and an awning radio; unselected: white with a line border.
 */
export function RoleSelector({ value, onChange }: RoleSelectorProps) {
  const { t: translations } = useInstantTranslation(TEXTS);

  const renderOption = (role: string, icon: string, label: string, desc: string) => {
    const isSelected = value === role;

    return (
      <Pressable
        key={role}
        style={[styles.option, isSelected ? styles.optionSelected : styles.optionUnselected]}
        android_ripple={{ color: SF.cream2 }}
        onPress={() => {
          if (!isSelected) tapHaptic();
          onChange(role);
        }}
        accessibilityRole="radio"
        accessibilityState={{ selected: isSelected, checked: isSelected }}
        accessibilityLabel={`${label}. ${desc}`}
      >
        <View style={[styles.iconWell, isSelected && styles.iconWellSelected]}>
          <MaterialCommunityIcons name={icon as any} size={28} color={SF.awning} />
        </View>
        <View style={styles.textContainer}>
          <Text style={styles.optionLabel}>{label}</Text>
          <Text style={styles.optionDesc}>{desc}</Text>
        </View>
        <MaterialCommunityIcons
          name={isSelected ? 'radiobox-marked' : 'radiobox-blank'}
          size={26}
          color={isSelected ? SF.awning : SF.ink2}
        />
      </Pressable>
    );
  };

  return (
    <View style={styles.container} accessibilityRole="radiogroup">
      {renderOption('retailer', 'storefront-outline', translations.retailer, translations.retailerDesc)}
      {renderOption('seller', 'truck-outline', translations.seller, translations.sellerDesc)}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: SPACE.md,
    marginBottom: SPACE.xl,
  },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 76,
    paddingHorizontal: SPACE.md + 2,
    paddingVertical: SPACE.md,
    borderRadius: RADIUS.lg,
    overflow: 'hidden',
  },
  optionUnselected: {
    backgroundColor: SF.paper,
    borderWidth: 1.5,
    borderColor: SF.line,
    // Keep the row the same size as the selected one (2px border).
    margin: 0.5,
  },
  optionSelected: {
    backgroundColor: SF.cream,
    borderWidth: 2,
    borderColor: SF.awning,
  },
  iconWell: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: SF.cream,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: SPACE.md,
  },
  iconWellSelected: {
    backgroundColor: SF.paper,
  },
  textContainer: {
    flex: 1,
    marginRight: SPACE.sm,
  },
  optionLabel: {
    fontSize: 17,
    lineHeight: 22,
    fontWeight: '600',
    color: SF.cocoa,
  },
  optionDesc: {
    fontSize: 15,
    lineHeight: 20,
    color: SF.ink,
    marginTop: 2,
  },
});
