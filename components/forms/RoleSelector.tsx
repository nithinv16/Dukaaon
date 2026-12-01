import React from 'react';
import { View, StyleSheet, Pressable, Text, Alert } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useInstantTranslation } from '../../hooks/useInstantTranslation';
import { RADIUS, SF, SPACE } from '../../constants/shopfront';
import { tapHaptic } from '../../utils/haptics';
import { translateNow } from '../../utils/userFacingError';

interface RoleSelectorProps {
  /** Called with 'retailer' or 'seller' once the choice is made (and confirmed for wholesaler). */
  onChoose: (role: 'retailer' | 'seller') => void;
  disabled?: boolean;
}

// Original English text. Bundled in constants/translations/auth.ts so it shows offline.
// "Seller" confused shop owners (they sell to customers too), so the words say
// who each option is for.
const TEXTS = {
  retailer: 'Shop owner',
  seller: 'Wholesaler / Distributor',
  retailerDesc: 'I run a kirana or retail shop and buy stock for it',
  sellerDesc: 'I supply goods to other shops',
};

/**
 * Ask once more before the wholesaler path: most people who picked it by
 * mistake run a shop. Resolves true for wholesaler, false for shop owner.
 */
export function confirmWholesaler(): Promise<boolean> {
  return new Promise((resolve) => {
    Alert.alert(
      translateNow('Do you supply goods to other shops?'),
      translateNow('Choose this only if you are a wholesaler or distributor. If you run a shop and buy stock, choose Shop owner.'),
      [
        { text: translateNow('No, I run a shop'), style: 'cancel', onPress: () => resolve(false) },
        { text: translateNow('Yes, I supply shops'), onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) }
    );
  });
}

/**
 * Two large choice cards. Tapping one IS the choice (no separate Continue):
 * Shop owner goes straight on; Wholesaler asks confirmWholesaler first.
 */
export function RoleSelector({ onChoose, disabled = false }: RoleSelectorProps) {
  const { t: translations } = useInstantTranslation(TEXTS);

  const choose = async (role: 'retailer' | 'seller') => {
    if (disabled) return;
    tapHaptic();
    if (role === 'seller') {
      const isWholesaler = await confirmWholesaler();
      onChoose(isWholesaler ? 'seller' : 'retailer');
      return;
    }
    onChoose('retailer');
  };

  const renderOption = (role: 'retailer' | 'seller', icon: string, label: string, desc: string) => (
    <Pressable
      key={role}
      style={({ pressed }) => [styles.option, pressed && styles.optionPressed, disabled && styles.optionDisabled]}
      android_ripple={{ color: SF.cream2 }}
      onPress={() => choose(role)}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={`${label}. ${desc}`}
    >
      <View style={styles.iconWell}>
        <MaterialCommunityIcons name={icon as any} size={34} color={SF.awning} />
      </View>
      <View style={styles.textContainer}>
        <Text style={styles.optionLabel}>{label}</Text>
        <Text style={styles.optionDesc}>{desc}</Text>
      </View>
      <MaterialCommunityIcons name="chevron-right" size={28} color={SF.awning} />
    </Pressable>
  );

  return (
    <View style={styles.container}>
      {renderOption('retailer', 'storefront-outline', translations.retailer, translations.retailerDesc)}
      {renderOption('seller', 'truck-delivery-outline', translations.seller, translations.sellerDesc)}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: SPACE.md,
  },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 96,
    paddingHorizontal: SPACE.md + 2,
    paddingVertical: SPACE.md,
    borderRadius: RADIUS.lg,
    borderWidth: 1.5,
    borderColor: SF.line,
    backgroundColor: SF.paper,
    overflow: 'hidden',
  },
  optionPressed: {
    backgroundColor: SF.cream,
    borderColor: SF.awning,
  },
  optionDisabled: {
    opacity: 0.6,
  },
  iconWell: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: SF.cream,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: SPACE.md,
  },
  textContainer: {
    flex: 1,
    marginRight: SPACE.sm,
  },
  optionLabel: {
    fontSize: 18,
    lineHeight: 24,
    fontWeight: '700',
    color: SF.cocoa,
  },
  optionDesc: {
    fontSize: 15,
    lineHeight: 21,
    color: SF.ink,
    marginTop: 2,
  },
});
