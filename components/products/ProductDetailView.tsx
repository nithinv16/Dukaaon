/**
 * ProductDetailView - Product detail view with variant support
 * 
 * Implements Requirements 3.2, 3.3, 3.4:
 * - Display variant options as selectable chips or dropdown in the product detail screen
 * - Update the displayed price, stock availability, and product image on variant selection
 * - Show the price difference between variants
 */

import React, { useState, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  ScrollView,
  Image,
  Pressable,
  StyleSheet,
  Dimensions,
} from 'react-native';
import {
  ProductVariant,
  ProductWithVariants,
  getDefaultVariant,
  isVariantInStock,
  createVariantGroups,
  calculatePriceDifference,
} from '../../services/products/VariantService';
import VariantSelector from './VariantSelector';
import { useInstantTranslation } from '../../hooks/useInstantTranslation';
import { SF, RADIUS, SPACE, TYPE, MIN_TOUCH } from '../../constants/shopfront';
import { DisplayText } from '../shopfront/DisplayText';
import { Pictogram, pictogramFor } from '../shopfront/Pictogram';
import { formatRupees } from '../shopfront/PackTile';
import { tapHaptic } from '../../utils/haptics';

const TEXTS = {
  noImage: 'No image available',
  outOfStock: 'Out of stock',
  unitsAvailable: '{count} units available',
  currentlyOutOfStock: 'Currently out of stock',
  selectVariant: 'Select variant',
  allOptions: 'All options',
  description: 'Description',
  addToCart: 'Add to cart',
  save: 'Save ₹{amount}',
  selected: 'Selected: {value}',
  decrease: 'Decrease quantity',
  increase: 'Increase quantity',
};

const { width: SCREEN_WIDTH } = Dimensions.get('window');

interface ProductDetailViewProps {
  /** Product data with optional variants */
  product: ProductWithVariants;
  /** Callback when add to cart is pressed */
  onAddToCart?: (product: ProductWithVariants, variant?: ProductVariant, quantity: number) => void;
  /** Callback when back is pressed */
  onBack?: () => void;
}

/**
 * ProductDetailView displays full product details with variant selection
 */
const ProductDetailView: React.FC<ProductDetailViewProps> = ({
  product,
  onAddToCart,
  onBack,
}) => {
  // Get default variant if product has variants
  const defaultVariant = useMemo(() => {
    if (product.has_variants && product.variants.length > 0) {
      return getDefaultVariant(product.variants);
    }
    return undefined;
  }, [product.has_variants, product.variants]);

  // Track selected variant and quantity
  const [selectedVariant, setSelectedVariant] = useState<ProductVariant | undefined>(
    defaultVariant
  );
  const [quantity, setQuantity] = useState(1);
  const { t } = useInstantTranslation(TEXTS);

  // Calculate current display values based on selected variant
  const displayPrice = selectedVariant?.price ?? product.price;
  const displayMrp = selectedVariant?.mrp ?? undefined;
  const displayStock = selectedVariant?.stock_quantity ?? product.stock_quantity;
  const displayImage = selectedVariant?.image_url ?? product.images?.[0];
  const inStock = selectedVariant 
    ? isVariantInStock(selectedVariant) 
    : product.stock_quantity > 0;

  // Create variant groups for display
  const variantGroups = useMemo(() => {
    if (!product.has_variants || product.variants.length === 0) {
      return [];
    }
    return product.variant_groups.length > 0 
      ? product.variant_groups 
      : createVariantGroups(product.variants);
  }, [product.has_variants, product.variants, product.variant_groups]);

  // Handle variant selection
  const handleVariantSelect = useCallback((variant: ProductVariant) => {
    setSelectedVariant(variant);
    // Reset quantity if new variant has less stock
    if (variant.stock_quantity < quantity) {
      setQuantity(Math.max(1, variant.stock_quantity));
    }
  }, [quantity]);

  // Handle quantity change
  const handleQuantityChange = useCallback((delta: number) => {
    setQuantity(prev => {
      const newQty = prev + delta;
      if (newQty < 1) return 1;
      if (newQty > displayStock) return displayStock;
      return newQty;
    });
  }, [displayStock]);

  // Handle add to cart
  const handleAddToCart = useCallback(() => {
    onAddToCart?.(product, selectedVariant, quantity);
  }, [onAddToCart, product, selectedVariant, quantity]);

  // Format price display
  const formatPrice = (price: number) => formatRupees(price);

  // Calculate savings
  const savings = displayMrp && displayMrp > displayPrice 
    ? displayMrp - displayPrice 
    : 0;

  // Check if we should show variant selector
  const showVariantSelector = product.has_variants && 
    product.variants.length > 0 && 
    variantGroups.length > 0;

  return (
    <View style={styles.container}>
      <ScrollView 
        style={styles.scrollView}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* Product Image */}
        <View style={styles.imageContainer}>
          {displayImage ? (
            <Image
              source={{ uri: displayImage }}
              style={styles.image}
              resizeMode="contain"
            />
          ) : (
            <View style={styles.imagePlaceholder} accessible accessibilityLabel={t.noImage}>
              <Pictogram name={pictogramFor(product.name)} size={72} />
            </View>
          )}
        </View>

        {/* Product Info */}
        <View style={styles.infoContainer}>
          {/* Product Name */}
          <DisplayText style={styles.name}>{product.name}</DisplayText>

          {/* Selected Variant */}
          {selectedVariant && (
            <Text style={styles.selectedVariant}>
              {t.selected.replace('{value}', selectedVariant.variant_value)}
            </Text>
          )}

          {/* Price Section */}
          <View style={styles.priceSection}>
            <DisplayText style={styles.price}>{formatPrice(displayPrice)}</DisplayText>
            {displayMrp && displayMrp > displayPrice && (
              <>
                <Text style={styles.mrp}>{formatPrice(displayMrp)}</Text>
                <Text style={styles.savings}>{t.save.replace('{amount}', formatPrice(savings).slice(1))}</Text>
              </>
            )}
          </View>

          {/* Stock Status */}
          <View style={styles.stockSection}>
            <View style={[styles.stockIndicator, inStock ? styles.stockInStock : styles.stockOutOfStock]} />
            <Text style={[styles.stockText, !inStock && styles.stockTextOutOfStock]}>
              {inStock ? t.unitsAvailable.replace('{count}', String(displayStock)) : t.currentlyOutOfStock}
            </Text>
          </View>

          {/* Variant Selector */}
          {showVariantSelector && (
            <View style={styles.variantSection}>
              <DisplayText style={styles.sectionTitle}>{t.selectVariant}</DisplayText>
              <VariantSelector
                variants={product.variants}
                variantGroups={variantGroups}
                selectedVariant={selectedVariant}
                basePrice={product.price}
                onVariantSelect={handleVariantSelect}
                displayMode="chips"
                showPriceDiff={true}
              />
            </View>
          )}

          {/* All Variants with Prices */}
          {showVariantSelector && (
            <View style={styles.allVariantsSection}>
              <DisplayText style={styles.sectionTitle}>{t.allOptions}</DisplayText>
              {product.variants.filter(v => v.is_active).map(variant => {
                const priceDiff = calculatePriceDifference(product.price, variant.price);
                const variantInStock = isVariantInStock(variant);
                const isSelected = selectedVariant?.id === variant.id;

                return (
                  <Pressable
                    key={variant.id}
                    android_ripple={{ color: SF.cream2 }}
                    style={[
                      styles.variantRow,
                      isSelected && styles.variantRowSelected,
                      !variantInStock && styles.variantRowOutOfStock,
                    ]}
                    onPress={() => {
                      tapHaptic();
                      handleVariantSelect(variant);
                    }}
                    disabled={!variantInStock}
                    accessibilityRole="button"
                    accessibilityState={{ selected: isSelected, disabled: !variantInStock }}
                  >
                    <View style={styles.variantInfo}>
                      <Text style={[
                        styles.variantName,
                        !variantInStock && styles.variantNameOutOfStock,
                      ]}>
                        {variant.variant_value}
                      </Text>
                      {!variantInStock && (
                        <Text style={styles.variantOutOfStockLabel}>{t.outOfStock}</Text>
                      )}
                    </View>
                    <View style={styles.variantPriceInfo}>
                      <Text style={[
                        styles.variantPrice,
                        !variantInStock && styles.variantPriceOutOfStock,
                      ]}>
                        {formatPrice(variant.price)}
                      </Text>
                      {priceDiff.formatted && (
                        <Text style={[
                          styles.variantPriceDiff,
                          priceDiff.difference > 0 ? styles.priceDiffPositive : styles.priceDiffNegative,
                        ]}>
                          {priceDiff.formatted}
                        </Text>
                      )}
                    </View>
                  </Pressable>
                );
              })}
            </View>
          )}

          {/* Description */}
          {product.description && (
            <View style={styles.descriptionSection}>
              <DisplayText style={styles.sectionTitle}>{t.description}</DisplayText>
              <Text style={styles.description}>{product.description}</Text>
            </View>
          )}
        </View>
      </ScrollView>

      {/* Bottom Action Bar */}
      <View style={styles.actionBar}>
        {/* Quantity Selector */}
        <View style={styles.quantitySelector}>
          <Pressable
            style={styles.quantityButton}
            onPress={() => {
              tapHaptic();
              handleQuantityChange(-1);
            }}
            disabled={quantity <= 1}
            android_ripple={{ color: SF.cream2, borderless: true }}
            accessibilityRole="button"
            accessibilityLabel={t.decrease}
          >
            <Text style={[styles.quantityButtonText, quantity <= 1 && styles.quantityButtonTextOff]}>−</Text>
          </Pressable>
          <Text style={styles.quantityText}>{quantity}</Text>
          <Pressable
            style={styles.quantityButton}
            onPress={() => {
              tapHaptic();
              handleQuantityChange(1);
            }}
            disabled={quantity >= displayStock || !inStock}
            android_ripple={{ color: SF.cream2, borderless: true }}
            accessibilityRole="button"
            accessibilityLabel={t.increase}
          >
            <Text style={[styles.quantityButtonText, (quantity >= displayStock || !inStock) && styles.quantityButtonTextOff]}>+</Text>
          </Pressable>
        </View>

        {/* Add to Cart Button */}
        <Pressable
          style={[styles.addToCartButton, !inStock && styles.addToCartButtonDisabled]}
          onPress={() => {
            tapHaptic();
            handleAddToCart();
          }}
          disabled={!inStock}
          android_ripple={{ color: SF.cream2 }}
          accessibilityRole="button"
          accessibilityState={{ disabled: !inStock }}
        >
          {inStock ? (
            <>
              <DisplayText style={styles.addToCartButtonText}>{t.addToCart}</DisplayText>
              <DisplayText style={styles.addToCartButtonText}>{formatPrice(displayPrice * quantity)}</DisplayText>
            </>
          ) : (
            <Text style={styles.addToCartOffText}>{t.outOfStock}</Text>
          )}
        </Pressable>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: SF.paper,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingBottom: 110,
  },
  imageContainer: {
    width: SCREEN_WIDTH - SPACE.lg * 2,
    height: (SCREEN_WIDTH - SPACE.lg * 2) * 0.8,
    marginHorizontal: SPACE.lg,
    marginTop: SPACE.md,
    borderRadius: RADIUS.lg,
    backgroundColor: SF.cream,
    overflow: 'hidden',
  },
  image: {
    width: '100%',
    height: '100%',
  },
  imagePlaceholder: {
    width: '100%',
    height: '100%',
    justifyContent: 'center',
    alignItems: 'center',
  },
  infoContainer: {
    padding: SPACE.lg,
  },
  name: {
    fontSize: 22,
    lineHeight: 28,
    color: SF.cocoa,
    marginBottom: SPACE.xs,
  },
  selectedVariant: {
    ...TYPE.meta,
    color: SF.ink2,
    marginBottom: SPACE.sm,
  },
  priceSection: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    columnGap: 10,
    marginBottom: SPACE.sm,
  },
  price: {
    fontSize: 26,
    lineHeight: 32,
    color: SF.cocoa,
  },
  mrp: {
    fontSize: 15,
    lineHeight: 20,
    color: SF.ink2,
    textDecorationLine: 'line-through',
  },
  savings: {
    fontSize: 15,
    lineHeight: 20,
    color: SF.save,
    fontWeight: '700',
  },
  stockSection: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: SPACE.lg,
  },
  stockIndicator: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginRight: SPACE.sm,
  },
  stockInStock: {
    backgroundColor: SF.save,
  },
  stockOutOfStock: {
    backgroundColor: SF.danger,
  },
  stockText: {
    ...TYPE.meta,
    color: SF.save,
  },
  stockTextOutOfStock: {
    color: SF.danger,
  },
  variantSection: {
    marginBottom: SPACE.lg,
  },
  sectionTitle: {
    fontSize: 18,
    lineHeight: 24,
    color: SF.cocoa,
    marginBottom: SPACE.sm,
  },
  allVariantsSection: {
    marginBottom: SPACE.lg,
  },
  variantRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    minHeight: 56,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: SF.line,
  },
  variantRowSelected: {
    backgroundColor: SF.cream,
  },
  variantRowOutOfStock: {
    opacity: 0.7,
  },
  variantInfo: {
    flex: 1,
    paddingLeft: SPACE.sm,
  },
  variantName: {
    ...TYPE.label,
    color: SF.cocoa,
  },
  variantNameOutOfStock: {
    textDecorationLine: 'line-through',
    color: SF.ink2,
  },
  variantOutOfStockLabel: {
    ...TYPE.meta,
    color: SF.ink2,
    marginTop: 2,
  },
  variantPriceInfo: {
    alignItems: 'flex-end',
    paddingRight: SPACE.sm,
  },
  variantPrice: {
    ...TYPE.label,
    color: SF.cocoa,
  },
  variantPriceOutOfStock: {
    color: SF.ink2,
  },
  variantPriceDiff: {
    ...TYPE.meta,
    marginTop: 2,
  },
  priceDiffPositive: {
    color: SF.ink2,
  },
  priceDiffNegative: {
    color: SF.save,
  },
  descriptionSection: {
    marginTop: SPACE.sm,
  },
  description: {
    ...TYPE.body,
    lineHeight: 24,
    color: SF.ink,
  },
  actionBar: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: SPACE.lg,
    paddingTop: SPACE.md,
    paddingBottom: SPACE.lg,
    backgroundColor: SF.paper,
    borderTopWidth: 1,
    borderTopColor: SF.line,
    gap: SPACE.md,
  },
  quantitySelector: {
    flexDirection: 'row',
    alignItems: 'center',
    height: MIN_TOUCH,
    borderRadius: RADIUS.md,
    borderWidth: 1.5,
    borderColor: SF.awning,
    backgroundColor: SF.paper,
  },
  quantityButton: {
    width: 44,
    height: MIN_TOUCH - 3,
    justifyContent: 'center',
    alignItems: 'center',
  },
  quantityButtonText: {
    fontSize: 24,
    lineHeight: 28,
    fontWeight: '700',
    color: SF.awning,
  },
  quantityButtonTextOff: {
    color: SF.ink2,
  },
  quantityText: {
    fontSize: 18,
    fontWeight: '700',
    color: SF.cocoa,
    minWidth: 32,
    textAlign: 'center',
  },
  addToCartButton: {
    flex: 1,
    minHeight: 56,
    borderRadius: RADIUS.lg,
    backgroundColor: SF.awning,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACE.lg,
    overflow: 'hidden',
  },
  addToCartButtonDisabled: {
    backgroundColor: SF.line,
    justifyContent: 'center',
  },
  addToCartButtonText: {
    ...TYPE.button,
    color: SF.paper,
  },
  addToCartOffText: {
    ...TYPE.label,
    fontSize: 16,
    color: SF.ink2,
  },
});

export default ProductDetailView;
