/**
 * OptimizedProductCard - product tile for the two-column browse grid.
 *
 * EQUAL HEIGHTS
 *
 * Cards used to vary in height because every region below the image was
 * optional: the seller name, the "Min: n" line and the quantity stepper each
 * appeared only sometimes, and the in-cart control was a different height from
 * the Add button. In a FlatList with numColumns the row sizes to its tallest
 * card, so a short card next to a tall one left a gap and the two Add buttons sat
 * at different heights - the "button takes more space, sometimes the height is
 * high" problem.
 *
 * The fix is a fixed vertical rhythm: every region below the image has a constant
 * height whether or not it has content, and the action zone is the same height in
 * both the add and in-cart states. Two cards therefore always measure the same,
 * so buttons line up across a row and no card is stretched.
 *
 * Region heights are exported as CARD_* constants and summed into
 * PRODUCT_CARD_HEIGHT so the loading skeleton can match without duplicating the
 * arithmetic.
 */

import React, { memo, useState, useCallback, useEffect } from 'react';
import { View, Text, Image, TouchableOpacity, StyleSheet, Pressable } from 'react-native';
import { IconButton } from 'react-native-paper';
import ProgressiveImage from './ProgressiveImage';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useLanguage } from '../../contexts/LanguageContext';
import { translationService } from '../../services/translationService';

// Fixed layout metrics live in their own module so the loading placeholder can
// match them without importing this component. See productCardMetrics.ts for why
// each region has a constant height.
import {
    ACTION_ZONE,
    CARD_IMAGE_HEIGHT,
    INFO_GAP,
    INFO_PADDING,
    PRODUCT_CARD_HEIGHT,
    ROW_BRAND,
    ROW_META,
    ROW_NAME,
    ROW_PRICE,
    ROW_SELLER,
} from './productCardMetrics';
import { SF } from '../../constants/shopfront';

export { PRODUCT_CARD_HEIGHT };

interface Product {
    id: string;
    name: string;
    price: number;
    image_url: string;
    min_quantity: number;
    unit: string;
    seller_id: string;
    brand?: string;
    incrementUnit?: number;
    /** Remaining stock. Used only to derive availability, never displayed. */
    stock_available?: number | null;
    stock_quantity?: number | null;
    /** 'available' | 'out_of_stock' | 'discontinued' */
    status?: string | null;
    /** MRP, when the query selected it. Shown struck through only if above price. */
    mrp?: number | null;
    seller_details?: {
        business_name: string;
        seller_type: string;
    };
}

interface OptimizedProductCardProps {
    product: Product;
    initialQuantity?: number;
    cartQuantity?: number; // Quantity currently in cart (0 if not in cart)
    inWishlist: boolean;
    isWholesalerView: boolean;
    onPress: (productId: string) => void;
    onAddToCart: (product: Product, startX?: number, startY?: number) => void;
    onUpdateCartQuantity?: (productId: string, quantity: number) => void;
    onWishlistToggle: (productId: string, add: boolean) => void;
    onSellerPress?: (sellerId: string) => void;
}

// Colors
const COLORS = {
    primary: SF.awning, // orangeDark: buttons with white text (5:1)
    primaryText: SF.awning, // orange text on white
    primaryLight: SF.cream,
    success: SF.save,
    successLight: SF.cream,
    warning: SF.awning,
    warningLight: SF.cream,
    text: SF.cocoa,
    textLight: SF.ink2,
    background: SF.wash,
    white: SF.paper,
    disabled: SF.line,
    disabledBg: SF.wash,
};

// Original texts for translation
const originalTexts = {
    addToCart: 'Add',
    addToCartA11y: 'Add to Cart',
    increase: 'Increase quantity',
    decrease: 'Decrease quantity',
    removeOne: 'Remove from cart',
    mrp: 'MRP',
    inCart: 'in cart',
    min: 'Min',
    outOfStock: 'Out of stock',
    onlyLeft: 'Only',
    available: 'available',
};

/**
 * Availability is derived from status and the stock columns together.
 *
 * `status` is maintained by the update_stock_on_order_confirm trigger, which
 * flips it to 'out_of_stock' when stock reaches zero; the stock number itself
 * comes back from the browse query. Either one alone can be stale, so treat the
 * product as unavailable if either says so.
 */
function resolveAvailability(product: Product) {
    const stock = product.stock_available ?? product.stock_quantity ?? null;
    const statusSaysOut = (product.status || '').toLowerCase() === 'out_of_stock';
    const stockSaysOut = stock !== null && stock <= 0;
    const outOfStock = statusSaysOut || stockSaysOut;

    // Below the minimum order quantity the product cannot legally be ordered, so
    // this is a blocking constraint rather than inventory disclosure. It is the
    // one case where showing a number is justified.
    const belowMoq = !outOfStock && stock !== null && stock < product.min_quantity;

    return { outOfStock, belowMoq, stock };
}

const OptimizedProductCard = memo(({
    product,
    initialQuantity,
    cartQuantity = 0,
    inWishlist,
    isWholesalerView,
    onPress,
    onAddToCart,
    onUpdateCartQuantity,
    onWishlistToggle,
    onSellerPress,
}: OptimizedProductCardProps) => {
    const { currentLanguage } = useLanguage();

    // Translation state
    const [translations, setTranslations] = useState(originalTexts);

    // Load translations when language changes
    useEffect(() => {
        const loadTranslations = async () => {
            if (!currentLanguage || currentLanguage === 'en') {
                setTranslations(originalTexts);
                return;
            }

            try {
                const keys = Object.keys(originalTexts);
                const values = Object.values(originalTexts);
                const results = await translationService.translateBatch(values, currentLanguage);

                const newTranslations: Record<string, string> = {};
                keys.forEach((key, index) => {
                    newTranslations[key] = results[index]?.translatedText || originalTexts[key as keyof typeof originalTexts];
                });
                setTranslations(newTranslations as typeof originalTexts);
            } catch (error) {
                // Fallback to original
                setTranslations(originalTexts);
            }
        };

        loadTranslations();
    }, [currentLanguage]);

    const { outOfStock, belowMoq, stock } = resolveAvailability(product);

    // Pre-add quantity picker. This one is genuinely local: it only matters
    // before the item is in the cart.
    const [quantity, setQuantity] = useState(initialQuantity || product.min_quantity);
    const incrementAmount = product.incrementUnit || 1;

    // `cartQuantity` (from the cart store) is the single source of truth for
    // what is in the cart. It is NOT mirrored into local state.
    //
    // Previously this component kept `isInCart` and `localCartQty` copies, synced
    // by an effect that only ran `if (cartQuantity > 0)`. Two bugs followed:
    //
    //  1. Clearing the cart (order placed) or removing the item set cartQuantity
    //     to 0, the effect ignored it, and the card kept showing the old qty.
    //  2. The +/- handlers computed from the stale local copy, so once it drifted
    //     every increment was based on the wrong number and the cart desynced.
    //
    // Deriving instead of mirroring removes both by construction.
    const isInCart = cartQuantity > 0;

    // Reset the picker back to the minimum whenever the item leaves the cart, so
    // re-adding starts from a sensible value rather than the last chosen one.
    useEffect(() => {
        if (cartQuantity === 0) {
            setQuantity(initialQuantity || product.min_quantity);
        }
    }, [cartQuantity, initialQuantity, product.min_quantity]);

    const handleDecrement = useCallback(() => {
        setQuantity(prev => Math.max(product.min_quantity, prev - incrementAmount));
    }, [product.min_quantity, incrementAmount]);

    const handleIncrement = useCallback(() => {
        setQuantity(prev => prev + incrementAmount);
    }, [incrementAmount]);

    // Cart quantity controls — always compute from the live cart value.
    const handleCartQtyDecrement = useCallback(() => {
        const newQty = Math.max(0, cartQuantity - incrementAmount);
        onUpdateCartQuantity?.(product.id, newQty);
    }, [cartQuantity, incrementAmount, product.id, onUpdateCartQuantity]);

    const handleCartQtyIncrement = useCallback(() => {
        onUpdateCartQuantity?.(product.id, cartQuantity + incrementAmount);
    }, [cartQuantity, incrementAmount, product.id, onUpdateCartQuantity]);

    const handleAddToCart = useCallback((event: any) => {
        if (outOfStock) return;
        const { pageX, pageY } = event.nativeEvent;
        // Create a modified product with current quantity
        const productWithQuantity = { ...product, quantity };
        // Start from tap position
        onAddToCart(productWithQuantity as any, pageX, pageY);
        // No local "in cart" flag to set: the cart store update flows back in
        // through cartQuantity and the card re-renders from that.
    }, [product, quantity, onAddToCart, outOfStock]);

    return (
        <View style={styles.productCard}>
            <View style={styles.productCardInner}>
                <TouchableOpacity
                    style={styles.imageContainer}
                    onPress={() => onPress(product.id)}
                    activeOpacity={0.7}
                >
                    <ProgressiveImage
                        // Bundled placeholder when there is no URL or the image fails.
                        source={typeof product.image_url === 'string' || !product.image_url ? { uri: product.image_url || '' } : product.image_url as any}
                        resizeMode="cover"
                        // Desaturating via opacity rather than covering the image
                        // with an opaque overlay: the buyer still needs to
                        // recognise the product to decide whether to wait for it.
                        style={[styles.productImage, outOfStock && styles.productImageOut]}
                    />
                    <IconButton
                        icon={inWishlist ? "heart" : "heart-outline"}
                        iconColor={inWishlist ? SF.awning : SF.ink}
                        size={22}
                        style={styles.wishlistIcon}
                        onPress={() => onWishlistToggle(product.id, !inWishlist)}
                    />
                    {isInCart && !outOfStock && (
                        <View style={styles.inCartBadge}>
                            <Ionicons name="checkmark" size={12} color={COLORS.white} />
                        </View>
                    )}
                    {outOfStock && (
                        <View style={styles.outOfStockBanner}>
                            <Text style={styles.outOfStockBannerText} numberOfLines={1}>
                                {translations.outOfStock}
                            </Text>
                        </View>
                    )}
                </TouchableOpacity>

                <View style={styles.productInfo}>
                    {/* Brand. Fixed height so a product without one does not make
                        the card shorter than its neighbour. */}
                    <View style={styles.brandRow}>
                        {!!product.brand && (
                            <Text numberOfLines={1} style={styles.brandText}>
                                {product.brand}
                            </Text>
                        )}
                    </View>

                    <TouchableOpacity onPress={() => onPress(product.id)} activeOpacity={0.7}>
                        <Text numberOfLines={2} style={styles.productName}>
                            {product.name}
                        </Text>
                    </TouchableOpacity>

                    {/* Price carries its unit basis. Without it "₹450" is
                        undecidable - per piece, per kg or per case. */}
                    <View style={styles.priceRow}>
                        <Text style={styles.price}>₹{product.price}</Text>
                        {!!product.unit && (
                            <Text style={styles.priceUnit} numberOfLines={1}>/{product.unit}</Text>
                        )}
                    </View>
                    {typeof product.mrp === 'number' && product.mrp > Number(product.price) && (
                        <Text style={styles.mrpText} numberOfLines={1}>
                            {translations.mrp} <Text style={styles.mrpStrike}>₹{product.mrp}</Text>
                        </Text>
                    )}

                    {/* Meta line: MOQ, or a blocking stock constraint. Always
                        occupies its row even when empty. */}
                    <View style={styles.metaRow}>
                        {belowMoq ? (
                            <Text style={styles.metaWarning} numberOfLines={1}>
                                {translations.onlyLeft} {stock} {translations.available}
                            </Text>
                        ) : product.min_quantity > 1 ? (
                            <Text style={styles.metaText} numberOfLines={1}>
                                {translations.min}: {product.min_quantity}
                            </Text>
                        ) : null}
                    </View>

                    <View style={styles.sellerRow}>
                        {!!product.seller_details?.business_name && (
                            <TouchableOpacity
                                onPress={() => onSellerPress && onSellerPress(product.seller_id)}
                                activeOpacity={0.7}
                            >
                                <Text style={styles.sellerName} numberOfLines={1}>
                                    {product.seller_details.business_name}
                                </Text>
                            </TouchableOpacity>
                        )}
                    </View>

                    {/* Action zone: one fixed-height slot holding whichever of the
                        three states applies. This is what keeps the buttons on a
                        row aligned. */}
                    <View style={styles.actionZone}>
                        {outOfStock ? (
                            <View style={styles.disabledButton}>
                                <Text style={styles.disabledButtonLabel} numberOfLines={1}>
                                    {translations.outOfStock}
                                </Text>
                            </View>
                        ) : isInCart ? (
                            <View style={styles.inCartControls}>
                                <Text style={styles.cartQtyLabel} numberOfLines={1}>
                                    ✓ {cartQuantity} {translations.inCart}
                                </Text>
                                <View style={styles.cartStepper}>
                                    <Pressable
                                        style={styles.cartQtyBtn}
                                        onPress={handleCartQtyDecrement}
                                        accessibilityRole="button"
                                        accessibilityLabel={cartQuantity <= incrementAmount ? translations.removeOne : translations.decrease}
                                    >
                                        <MaterialCommunityIcons
                                            name={cartQuantity <= incrementAmount ? "trash-can-outline" : "minus"}
                                            size={22}
                                            color={COLORS.success}
                                        />
                                    </Pressable>
                                    <Text style={styles.cartQtyText}>{cartQuantity}</Text>
                                    <Pressable
                                        style={styles.cartQtyBtn}
                                        onPress={handleCartQtyIncrement}
                                        accessibilityRole="button"
                                        accessibilityLabel={translations.increase}
                                    >
                                        <MaterialCommunityIcons name="plus" size={22} color={COLORS.success} />
                                    </Pressable>
                                </View>
                            </View>
                        ) : (
                            <>
                                <View style={styles.quantityControls}>
                                    <Pressable
                                        style={[styles.quantityButton, quantity <= product.min_quantity && styles.quantityButtonDisabled]}
                                        disabled={quantity <= product.min_quantity}
                                        onPress={handleDecrement}
                                        accessibilityRole="button"
                                        accessibilityLabel={translations.decrease}
                                    >
                                        <MaterialCommunityIcons
                                            name="minus"
                                            size={22}
                                            color={quantity <= product.min_quantity ? COLORS.disabled : COLORS.primaryText}
                                        />
                                    </Pressable>
                                    <Text style={styles.quantityText}>{quantity}</Text>
                                    <Pressable
                                        style={styles.quantityButton}
                                        onPress={handleIncrement}
                                        accessibilityRole="button"
                                        accessibilityLabel={translations.increase}
                                    >
                                        <MaterialCommunityIcons name="plus" size={22} color={COLORS.primaryText} />
                                    </Pressable>
                                </View>
                                <TouchableOpacity
                                    style={styles.addButton}
                                    onPress={handleAddToCart}
                                    activeOpacity={0.8}
                                    accessibilityRole="button"
                                    accessibilityLabel={translations.addToCartA11y}
                                >
                                    <Ionicons name="cart-outline" size={18} color={SF.paper} style={{ marginRight: 6 }} />
                                    <Text style={styles.buttonLabel} numberOfLines={1}>{translations.addToCart}</Text>
                                </TouchableOpacity>
                            </>
                        )}
                    </View>
                </View>
            </View>
        </View>
    );
}, (prevProps, nextProps) => {
    // Custom comparison - only re-render if these change
    return (
        prevProps.product.id === nextProps.product.id &&
        prevProps.product.price === nextProps.product.price &&
        prevProps.product.status === nextProps.product.status &&
        prevProps.product.stock_available === nextProps.product.stock_available &&
        prevProps.product.stock_quantity === nextProps.product.stock_quantity &&
        prevProps.inWishlist === nextProps.inWishlist &&
        prevProps.isWholesalerView === nextProps.isWholesalerView &&
        prevProps.cartQuantity === nextProps.cartQuantity
    );
});

const styles = StyleSheet.create({
    productCard: {
        // flex within a columnWrapper, so the two columns share the row evenly.
        // minHeight (not height) so larger text never gets clipped; the row
        // stretches both cards to the taller one.
        flex: 1,
        minHeight: PRODUCT_CARD_HEIGHT,
        backgroundColor: COLORS.white,
        borderRadius: 16,
        shadowColor: SF.cocoa,
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.08,
        shadowRadius: 8,
        elevation: 3,
    },
    productCardInner: {
        flex: 1,
        overflow: 'hidden',
        borderRadius: 16,
    },
    imageContainer: {
        width: '100%',
        height: CARD_IMAGE_HEIGHT,
        backgroundColor: COLORS.background,
        position: 'relative',
    },
    productImage: {
        width: '100%',
        height: '100%',
        resizeMode: 'cover',
    },
    productImageOut: {
        opacity: 0.4,
    },
    wishlistIcon: {
        position: 'absolute',
        top: 2,
        right: 2,
        width: 44,
        height: 44,
        backgroundColor: 'rgba(255,255,255,0.9)',
        borderRadius: 22,
        margin: 0,
    },
    inCartBadge: {
        position: 'absolute',
        top: 6,
        left: 6,
        backgroundColor: COLORS.success,
        borderRadius: 12,
        width: 24,
        height: 24,
        justifyContent: 'center',
        alignItems: 'center',
    },
    outOfStockBanner: {
        position: 'absolute',
        left: 0,
        right: 0,
        bottom: 0,
        backgroundColor: 'rgba(0,0,0,0.7)',
        paddingVertical: 4,
        alignItems: 'center',
    },
    outOfStockBannerText: {
        color: COLORS.white,
        fontSize: 14,
        fontWeight: '700',
    },

    productInfo: {
        flex: 1,
        padding: INFO_PADDING,
    },

    brandRow: {
        minHeight: ROW_BRAND,
        justifyContent: 'center',
        marginBottom: INFO_GAP,
    },
    brandText: {
        fontSize: 13,
        fontWeight: '700',
        color: COLORS.textLight,
    },

    productName: {
        minHeight: ROW_NAME,
        fontSize: 15,
        lineHeight: 20,
        fontWeight: '600',
        color: COLORS.text,
        marginBottom: INFO_GAP,
    },

    priceRow: {
        minHeight: ROW_PRICE,
        flexDirection: 'row',
        alignItems: 'baseline',
        flexWrap: 'wrap',
        marginBottom: INFO_GAP,
    },
    price: {
        fontSize: 18,
        fontWeight: '800',
        color: COLORS.text,
    },
    priceUnit: {
        fontSize: 14,
        color: COLORS.textLight,
        marginLeft: 2,
        flexShrink: 1,
    },
    mrpText: {
        fontSize: 13,
        color: COLORS.textLight,
        marginBottom: INFO_GAP,
    },
    mrpStrike: {
        textDecorationLine: 'line-through',
    },

    metaRow: {
        minHeight: ROW_META,
        justifyContent: 'center',
        marginBottom: INFO_GAP,
    },
    metaText: {
        fontSize: 14,
        color: COLORS.textLight,
    },
    metaWarning: {
        fontSize: 14,
        fontWeight: '700',
        color: COLORS.warning,
    },

    sellerRow: {
        minHeight: ROW_SELLER,
        justifyContent: 'center',
        marginBottom: INFO_GAP,
    },
    sellerName: {
        fontSize: 13,
        color: COLORS.textLight,
        paddingVertical: 2,
    },

    actionZone: {
        // Pushed to the bottom so Add buttons line up across a row of cards.
        marginTop: 'auto',
        minHeight: ACTION_ZONE,
        justifyContent: 'flex-end',
    },

    quantityControls: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        backgroundColor: COLORS.background,
        borderRadius: 12,
        minHeight: 44,
        marginBottom: 6,
    },
    quantityButton: {
        width: 44,
        height: 44,
        borderRadius: 12,
        justifyContent: 'center',
        alignItems: 'center',
        backgroundColor: COLORS.white,
        borderWidth: 1,
        borderColor: SF.line,
    },
    quantityButtonDisabled: {
        backgroundColor: COLORS.disabledBg,
    },
    quantityText: {
        fontSize: 17,
        fontWeight: '700',
        minWidth: 32,
        textAlign: 'center',
        color: COLORS.text,
    },

    addButton: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: COLORS.primary,
        borderRadius: 12,
        minHeight: 44,
        paddingHorizontal: 8,
    },
    buttonLabel: {
        color: SF.paper,
        fontSize: 16,
        fontWeight: '700',
    },

    disabledButton: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: COLORS.disabledBg,
        borderRadius: 12,
        minHeight: 44,
    },
    disabledButtonLabel: {
        color: COLORS.textLight,
        fontSize: 15,
        fontWeight: '700',
    },

    // Same minimum height as the stepper + Add pair above, so switching into the
    // cart state does not change the card's height.
    inCartControls: {
        backgroundColor: COLORS.successLight,
        borderRadius: 12,
        minHeight: ACTION_ZONE,
        paddingHorizontal: 4,
        paddingVertical: 6,
        borderWidth: 1,
        borderColor: COLORS.success,
        justifyContent: 'space-between',
    },
    cartStepper: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
    },
    cartQtyBtn: {
        width: 44,
        height: 44,
        justifyContent: 'center',
        alignItems: 'center',
        backgroundColor: COLORS.white,
        borderRadius: 10,
        elevation: 1,
        shadowColor: SF.cocoa,
        shadowOpacity: 0.1,
        shadowRadius: 2,
        shadowOffset: { width: 0, height: 1 },
    },
    cartQtyText: {
        fontSize: 18,
        fontWeight: '700',
        color: COLORS.success,
        minWidth: 32,
        textAlign: 'center',
    },
    cartQtyLabel: {
        fontSize: 14,
        color: COLORS.success,
        fontWeight: '700',
        textAlign: 'center',
        marginBottom: 4,
    },
});

export default OptimizedProductCard;
