/**
 * VariantSelector - Component for selecting product variants
 * 
 * Implements Requirements 3.2, 3.4, 3.5:
 * - Display variant options as selectable chips or dropdown
 * - Show the price difference between variants
 * - Visually indicate unavailability with "Out of Stock" label
 */

import React, { useState, useCallback } from 'react';
import {
  View,
  Text,
  Pressable,
  StyleSheet,
  ScrollView,
} from 'react-native';
import {
  ProductVariant,
  VariantGroup,
  VariantType,
  calculatePriceDifference,
  isVariantInStock,
} from '../../services/products/VariantService';
import { SF, RADIUS, TYPE } from '../../constants/shopfront';
import { tapHaptic } from '../../utils/haptics';
import { useInstantTranslation } from '../../hooks/useInstantTranslation';

const TEXTS = {
  outOfStock: 'Out of stock',
  size: 'Size',
  flavor: 'Flavor',
  color: 'Color',
  weight: 'Weight',
  pack: 'Pack',
};

interface VariantSelectorProps {
  /** Available variants for the product */
  variants: ProductVariant[];
  /** Variant groups for organized display */
  variantGroups: VariantGroup[];
  /** Currently selected variant */
  selectedVariant?: ProductVariant;
  /** Base price for calculating differences */
  basePrice: number;
  /** Callback when a variant is selected */
  onVariantSelect: (variant: ProductVariant) => void;
  /** Display mode: 'chips' for inline, 'compact' for smaller cards */
  displayMode?: 'chips' | 'compact';
  /** Whether to show price differences */
  showPriceDiff?: boolean;
}

/**
 * VariantSelector displays variant options as selectable chips
 * with price differences and stock status
 */
const VariantSelector: React.FC<VariantSelectorProps> = ({
  variants,
  variantGroups,
  selectedVariant,
  basePrice,
  onVariantSelect,
  displayMode = 'chips',
  showPriceDiff = true,
}) => {
  const { t } = useInstantTranslation(TEXTS);
  const groupLabels: Record<string, string> = {
    Size: t.size,
    Flavor: t.flavor,
    Color: t.color,
    Weight: t.weight,
    Pack: t.pack,
  };
  // Group variants by type for organized display
  const getVariantsByType = useCallback((type: VariantType): ProductVariant[] => {
    return variants
      .filter(v => v.variant_type === type && v.is_active)
      .sort((a, b) => a.display_order - b.display_order);
  }, [variants]);

  // Check if a variant is selected
  const isSelected = useCallback((variant: ProductVariant): boolean => {
    return selectedVariant?.id === variant.id;
  }, [selectedVariant]);

  // Render a single variant chip
  const renderVariantChip = (variant: ProductVariant) => {
    const selected = isSelected(variant);
    const inStock = isVariantInStock(variant);
    const priceDiff = calculatePriceDifference(basePrice, variant.price);

    return (
      <Pressable
        key={variant.id}
        style={[
          styles.chip,
          selected && styles.chipSelected,
          !inStock && styles.chipOutOfStock,
          displayMode === 'compact' && styles.chipCompact,
        ]}
        onPress={() => {
          tapHaptic();
          onVariantSelect(variant);
        }}
        disabled={!inStock}
        hitSlop={CHIP_SLOP}
        android_ripple={{ color: SF.cream2 }}
        accessibilityRole="button"
        accessibilityState={{ selected, disabled: !inStock }}
        accessibilityLabel={`${variant.variant_value}${!inStock ? `, ${t.outOfStock}` : ''}`}
      >
        <Text
          style={[
            styles.chipText,
            selected && styles.chipTextSelected,
            !inStock && styles.chipTextOutOfStock,
            displayMode === 'compact' && styles.chipTextCompact,
          ]}
          numberOfLines={1}
        >
          {variant.variant_value}
        </Text>
        
        {/* Price difference indicator */}
        {showPriceDiff && priceDiff.formatted && inStock && (
          <Text
            style={[
              styles.priceDiff,
              priceDiff.difference > 0 ? styles.priceDiffPositive : styles.priceDiffNegative,
              selected && styles.priceDiffSelected,
              displayMode === 'compact' && styles.priceDiffCompact,
            ]}
          >
            {priceDiff.formatted}
          </Text>
        )}

        {/* Out of stock label */}
        {!inStock && (
          <Text style={styles.outOfStockLabel}>{t.outOfStock}</Text>
        )}
      </Pressable>
    );
  };

  // Render variant group with label
  const renderVariantGroup = (group: VariantGroup) => {
    const groupVariants = getVariantsByType(group.type);
    
    if (groupVariants.length === 0) return null;

    return (
      <View key={group.type} style={styles.groupContainer}>
        <Text style={styles.groupLabel}>{groupLabels[group.display_name] || group.display_name}</Text>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chipsContainer}
        >
          {groupVariants.map(renderVariantChip)}
        </ScrollView>
      </View>
    );
  };

  // If no variant groups provided, create them from variants
  const effectiveGroups = variantGroups.length > 0
    ? variantGroups
    : createGroupsFromVariants(variants);

  return (
    <View style={styles.container}>
      {effectiveGroups.map(renderVariantGroup)}
    </View>
  );
};

/**
 * Helper to create variant groups from variants list
 */
function createGroupsFromVariants(variants: ProductVariant[]): VariantGroup[] {
  const typeMap = new Map<VariantType, Set<string>>();
  
  for (const variant of variants) {
    if (!variant.is_active) continue;
    
    const values = typeMap.get(variant.variant_type) || new Set();
    values.add(variant.variant_value);
    typeMap.set(variant.variant_type, values);
  }

  const displayNames: Record<VariantType, string> = {
    size: 'Size',
    flavor: 'Flavor',
    color: 'Color',
    weight: 'Weight',
    pack: 'Pack',
  };

  const groups: VariantGroup[] = [];
  for (const [type, values] of typeMap) {
    groups.push({
      type,
      display_name: displayNames[type],
      values: Array.from(values),
    });
  }

  return groups;
}

// Chips are 44dp tall; hitSlop brings the touch target to 48dp.
const CHIP_HEIGHT = 44;
const CHIP_SLOP = { top: 2, bottom: 2, left: 0, right: 0 };

const styles = StyleSheet.create({
  container: {
    marginVertical: 4,
  },
  groupContainer: {
    marginBottom: 12,
  },
  groupLabel: {
    ...TYPE.label,
    color: SF.cocoa,
    marginBottom: 8,
  },
  chipsContainer: {
    flexDirection: 'row',
    paddingVertical: 2,
  },
  chip: {
    paddingHorizontal: 16,
    minHeight: CHIP_HEIGHT,
    borderRadius: RADIUS.md,
    backgroundColor: SF.paper,
    borderWidth: 1.5,
    borderColor: SF.line,
    flexDirection: 'row',
    alignItems: 'center',
    marginRight: 8,
    overflow: 'hidden',
  },
  chipCompact: {
    paddingHorizontal: 12,
  },
  chipSelected: {
    backgroundColor: SF.cocoa,
    borderColor: SF.cocoa,
  },
  chipOutOfStock: {
    backgroundColor: SF.wash,
    borderColor: SF.line,
  },
  chipText: {
    fontSize: 16,
    lineHeight: 21,
    color: SF.cocoa,
    fontWeight: '600',
  },
  chipTextCompact: {
    fontSize: 14,
    lineHeight: 19,
  },
  chipTextSelected: {
    color: SF.onCocoa,
  },
  chipTextOutOfStock: {
    color: SF.ink2,
    textDecorationLine: 'line-through',
  },
  priceDiff: {
    fontSize: 14,
    lineHeight: 19,
    marginLeft: 6,
    fontWeight: '600',
  },
  priceDiffCompact: {
    marginLeft: 4,
  },
  priceDiffPositive: {
    color: SF.ink2,
  },
  priceDiffNegative: {
    color: SF.save,
  },
  priceDiffSelected: {
    color: SF.onCocoa2,
  },
  outOfStockLabel: {
    fontSize: 14,
    lineHeight: 19,
    color: SF.ink2,
    marginLeft: 6,
  },
});

export default VariantSelector;

// Export for testing
export { createGroupsFromVariants };
