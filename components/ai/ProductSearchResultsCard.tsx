import React, { useState, useRef, useEffect } from 'react';
import {
    View,
    Text,
    StyleSheet,
    TouchableOpacity,
    TextInput,
    ScrollView,
    Image,
    Animated,
    Easing,
    Alert,
    ActivityIndicator,
} from 'react-native';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useInstantTranslation } from '../../hooks/useInstantTranslation';
import { MIN_TOUCH, RADIUS, SF, SPACE, TYPE } from '../../constants/shopfront';
import { DisplayText } from '../shopfront/DisplayText';
import { successHaptic } from '../../utils/haptics';

// Original texts for translation
const ORIGINAL_TEXTS = {
    searchResults: 'Search Results',
    options: 'Options',
    noProductsFound: 'No products found',
    noItemsSelected: 'No items selected',
    min: 'Min',
    inStock: 'in stock',
    items: 'Items',
    subtotal: 'Subtotal',
    addToCart: 'Add to Cart',
    placeOrder: 'Place Order',
    orderPlaced: '✓ Order Placed Successfully!',
    addedToCart: '✓ Added to Cart!',
    viewMoreOptions: 'View More Options',
    hideItem: 'Hide this item',
    decrease: 'Decrease quantity',
    increase: 'Increase quantity',
    addFailed: 'Could not add to cart. Please try again.',
    orderFailed: 'Could not place your order. Please try again.',
    placeOrderQuestion: 'Place this order?',
    placeOrderDetails: 'Items: {count}. Total: ₹{total}.',
    cancel: 'Cancel',
};

// Types
export interface ProductSearchResult {
    id: string;
    product_id: string;
    name: string;
    price: number;
    unit?: string;
    min_quantity?: number;
    stock_available?: number;
    seller_name?: string;
    seller_id?: string;
    distance_km?: number;
    image_url?: string;
    category?: string;
    subcategory?: string;
    brand?: string;
}

interface ProductSearchResultsCardProps {
    products: ProductSearchResult[];
    searchQuery?: string;
    /** Resolve false (or throw) when adding failed, so the card can say so. */
    onSelectProduct: (product: ProductSearchResult, quantity: number) => Promise<boolean | void> | boolean | void;
    /** Resolve false (or throw) when the order was not placed. */
    onPlaceOrder?: (items: Array<{ product: ProductSearchResult; quantity: number }>) => Promise<boolean | void> | boolean | void;
    onViewMore?: () => void;
    isLoading?: boolean;
}

// Runs the parent's async handler; false or a throw means it failed.
async function runHandler(fn: () => Promise<boolean | void> | boolean | void): Promise<boolean> {
    try {
        const result = await fn();
        return result !== false;
    } catch (error) {
        console.error('[ProductSearchResultsCard] Action failed:', error);
        return false;
    }
}

const ProductSearchResultsCard: React.FC<ProductSearchResultsCardProps> = ({
    products,
    searchQuery,
    onSelectProduct,
    onPlaceOrder,
    onViewMore,
    isLoading = false,
}) => {
    const { t } = useInstantTranslation(ORIGINAL_TEXTS);
    const [quantities, setQuantities] = useState<{ [key: string]: number }>({});
    const [visibleProducts, setVisibleProducts] = useState<ProductSearchResult[]>(products);
    const [actionCompleted, setActionCompleted] = useState<'cart' | 'order' | null>(null);
    const [translatedNames, setTranslatedNames] = useState<{ [key: string]: string }>({});
    const [busy, setBusy] = useState<string | null>(null); // product id, 'all' or 'order'
    const [addedIds, setAddedIds] = useState<{ [key: string]: boolean }>({});
    const [errorText, setErrorText] = useState<string | null>(null);

    // Animation values
    const buttonOpacity = useRef(new Animated.Value(1)).current;
    const successOpacity = useRef(new Animated.Value(0)).current;
    const successScale = useRef(new Animated.Value(0.5)).current;

    // Product names should NOT be translated - they are brand names/proper nouns
    // Keep product names in their original form
    useEffect(() => {
        const names: { [key: string]: string } = {};
        products.forEach(p => { names[p.id] = p.name; });
        setTranslatedNames(names);
    }, [products]);

    // Initialize quantities with min_quantity
    React.useEffect(() => {
        const initialQuantities: { [key: string]: number } = {};
        products.forEach(product => {
            initialQuantities[product.id] = product.min_quantity || 1;
        });
        setQuantities(initialQuantities);
        setVisibleProducts(products);
        // Reset action state when products change
        setActionCompleted(null);
        setAddedIds({});
        setErrorText(null);
        buttonOpacity.setValue(1);
        successOpacity.setValue(0);
        successScale.setValue(0.5);
    }, [products]);

    // Animate success state
    const animateSuccess = (type: 'cart' | 'order') => {
        setActionCompleted(type);
        successHaptic();

        // Fade out buttons
        Animated.timing(buttonOpacity, {
            toValue: 0,
            duration: 300,
            useNativeDriver: true,
        }).start();

        // Show success message with scale and fade
        Animated.parallel([
            Animated.timing(successOpacity, {
                toValue: 1,
                duration: 400,
                useNativeDriver: true,
            }),
            Animated.timing(successScale, {
                toValue: 1,
                duration: 200,
                easing: Easing.out(Easing.cubic),
                useNativeDriver: true,
            }),
        ]).start();
    };

    // Handle quantity change (for +/- buttons)
    const handleQuantityChange = (id: string, newQuantity: number) => {
        const product = visibleProducts.find(p => p.id === id);
        const minQty = product?.min_quantity || 1;
        // Enforce min quantity for button clicks
        const finalQty = Math.max(minQty, newQuantity);
        setQuantities(prev => ({
            ...prev,
            [id]: finalQty
        }));
    };

    // Handle quantity input change (allow typing freely)
    const handleQuantityInputChange = (id: string, text: string) => {
        // Allow empty string while typing
        if (text === '') {
            setQuantities(prev => ({
                ...prev,
                [id]: 0 // Temporary value, will be corrected on blur
            }));
            return;
        }
        // Remove any non-numeric characters
        const numericText = text.replace(/[^0-9]/g, '');
        if (numericText === '') {
            setQuantities(prev => ({
                ...prev,
                [id]: 0
            }));
            return;
        }
        const qty = parseInt(numericText);
        if (!isNaN(qty) && qty >= 0) {
            setQuantities(prev => ({
                ...prev,
                [id]: qty
            }));
        }
    };

    // Handle quantity input blur (enforce min quantity)
    const handleQuantityBlur = (id: string) => {
        const product = visibleProducts.find(p => p.id === id);
        const minQty = product?.min_quantity || 1;
        const currentQty = quantities[id] || 0;

        if (currentQty < minQty) {
            setQuantities(prev => ({
                ...prev,
                [id]: minQty
            }));
        }
    };

    // Handle remove item
    const handleRemoveItem = (id: string) => {
        setVisibleProducts(prev => prev.filter(item => item.id !== id));
    };

    const quantityFor = (product: ProductSearchResult) =>
        Math.max(product.min_quantity || 1, quantities[product.id] || 0);

    // Handle add to cart (single product). Success is shown only after it really worked.
    const handleAddToCart = async (product: ProductSearchResult) => {
        if (actionCompleted || busy) return; // Prevent multiple actions
        setErrorText(null);
        setBusy(product.id);
        const ok = await runHandler(() => onSelectProduct(product, quantityFor(product)));
        setBusy(null);
        if (ok) {
            setAddedIds(prev => ({ ...prev, [product.id]: true }));
        } else {
            setErrorText(t.addFailed);
        }
    };

    // Handle confirm - add all visible products to cart, one after another
    const handleConfirm = async () => {
        if (actionCompleted || busy) return; // Prevent multiple actions
        setErrorText(null);
        setBusy('all');
        let allOk = true;
        for (const product of visibleProducts) {
            if (addedIds[product.id]) continue;
            const ok = await runHandler(() => onSelectProduct(product, quantityFor(product)));
            if (ok) {
                setAddedIds(prev => ({ ...prev, [product.id]: true }));
            } else {
                allOk = false;
            }
        }
        setBusy(null);
        if (allOk) {
            animateSuccess('cart');
        } else {
            setErrorText(t.addFailed);
        }
    };

    // Handle place order - asks first, then places the order with all visible products
    const handlePlaceOrder = () => {
        if (!onPlaceOrder || visibleProducts.length === 0 || actionCompleted || busy) return;
        const items = visibleProducts.map(product => ({
            product,
            quantity: quantityFor(product)
        }));
        const total = items.reduce((sum, item) => sum + item.quantity * item.product.price, 0);
        Alert.alert(
            t.placeOrderQuestion,
            t.placeOrderDetails.replace('{count}', String(items.length)).replace('{total}', total.toFixed(2)),
            [
                { text: t.cancel, style: 'cancel' },
                {
                    text: t.placeOrder,
                    onPress: async () => {
                        setErrorText(null);
                        setBusy('order');
                        const ok = await runHandler(() => onPlaceOrder(items));
                        setBusy(null);
                        if (ok) {
                            animateSuccess('order');
                        } else {
                            setErrorText(t.orderFailed);
                        }
                    },
                },
            ]
        );
    };

    // Calculate totals
    const subtotal = visibleProducts.reduce((sum, product) => {
        const quantity = quantities[product.id] || product.min_quantity || 1;
        return sum + quantity * product.price;
    }, 0);

    if (products.length === 0) {
        return (
            <View style={styles.container}>
                <View style={styles.emptyState}>
                    <Ionicons name="search-outline" size={40} color={SF.ink2} />
                    <Text style={styles.emptyText}>{t.noProductsFound}</Text>
                </View>
            </View>
        );
    }

    if (visibleProducts.length === 0) {
        return (
            <View style={styles.container}>
                <View style={styles.header}
                >
                    <View style={styles.headerWell}>
                    <MaterialCommunityIcons name="magnify" size={22} color={SF.awning} />
                </View>
                    <DisplayText style={styles.headerTitle} accessibilityRole="header">
                        {searchQuery ? `${searchQuery} ${t.options}` : t.searchResults}
                    </DisplayText>
                </View>
                <View style={styles.emptyState}>
                    <Ionicons name="cart-outline" size={40} color={SF.ink2} />
                    <Text style={styles.emptyText}>{t.noItemsSelected}</Text>
                </View>
            </View>
        );
    }

    return (
        <View style={styles.container}>
            {/* Header - Similar to OrderReviewCard */}
            <View style={styles.header}
            >
                <View style={styles.headerWell}>
                    <MaterialCommunityIcons name="magnify" size={22} color={SF.awning} />
                </View>
                <DisplayText style={styles.headerTitle} accessibilityRole="header">
                    {searchQuery ? `${searchQuery} ${t.options}` : t.searchResults}
                </DisplayText>
                <View style={styles.headerBadge}>
                    <Text style={styles.headerBadgeText}>{products.length}</Text>
                </View>
            </View>

            {/* Items List - Same layout as OrderReviewCard */}
            <ScrollView
                style={styles.itemsList}
                nestedScrollEnabled={true}
                showsVerticalScrollIndicator={true}
            >
                {visibleProducts.map((product, index) => (
                    <View key={product.id} style={styles.itemRow}>
                        {/* Top Row: Index, Image, Name, Seller, Delete */}
                        <View style={styles.itemTopRow}>
                            <Text style={styles.itemIndex}>{index + 1}</Text>
                            {product.image_url ? (
                                <Image source={{ uri: product.image_url }} style={styles.itemImage} />
                            ) : (
                                <View style={styles.imagePlaceholder}>
                                    <Ionicons name="cube-outline" size={18} color={SF.ink2} />
                                </View>
                            )}
                            <View style={styles.itemDetails}>
                                <Text style={styles.itemName} numberOfLines={3}>{translatedNames[product.id] || product.name}</Text>
                                <View style={styles.itemMetaRow}>
                                    {product.min_quantity && product.min_quantity > 1 && (
                                        <View style={styles.minQtyBadge}>
                                            <Text style={styles.minQtyText}>{t.min}: {product.min_quantity}</Text>
                                        </View>
                                    )}
                                    {product.seller_name && (
                                        <Text style={styles.sellerName} numberOfLines={2}>
                                            <Ionicons name="storefront-outline" size={14} color={SF.ink2} /> {product.seller_name}
                                        </Text>
                                    )}
                                    {product.stock_available !== undefined && (
                                        <Text style={styles.stockText}>
                                            {product.stock_available} {t.inStock}
                                        </Text>
                                    )}
                                </View>
                            </View>
                            <TouchableOpacity
                                style={styles.removeButton}
                                onPress={() => handleRemoveItem(product.id)}
                                accessibilityRole="button"
                                accessibilityLabel={`${t.hideItem}: ${product.name}`}
                            >
                                <Ionicons name="close-circle-outline" size={26} color={SF.ink2} />
                            </TouchableOpacity>
                        </View>

                        {/* Bottom Row: Price, Quantity, Total, Add to Cart */}
                        <View style={styles.itemBottomRow}>
                            <Text style={styles.itemPrice}>₹{product.price.toFixed(2)}</Text>

                            <View style={styles.quantityContainer}>
                                <TouchableOpacity
                                    style={styles.quantityButton}
                                    onPress={() => handleQuantityChange(product.id, (quantities[product.id] || product.min_quantity || 1) - 1)}
                                    accessibilityRole="button"
                                    accessibilityLabel={t.decrease}
                                >
                                    <Ionicons name="remove" size={24} color={SF.awning} />
                                </TouchableOpacity>
                                <TextInput
                                    style={styles.quantityInput}
                                    value={quantities[product.id] !== undefined ? quantities[product.id].toString() : (product.min_quantity || 1).toString()}
                                    onChangeText={(text) => handleQuantityInputChange(product.id, text)}
                                    onBlur={() => handleQuantityBlur(product.id)}
                                    keyboardType="number-pad"
                                    selectTextOnFocus
                                    editable={true}
                                />
                                <TouchableOpacity
                                    style={styles.quantityButton}
                                    onPress={() => handleQuantityChange(product.id, (quantities[product.id] || product.min_quantity || 1) + 1)}
                                    accessibilityRole="button"
                                    accessibilityLabel={t.increase}
                                >
                                    <Ionicons name="add" size={24} color={SF.awning} />
                                </TouchableOpacity>
                            </View>

                            <DisplayText style={styles.itemTotal}>
                                ₹{((quantities[product.id] || product.min_quantity || 1) * product.price).toFixed(2)}
                            </DisplayText>

                            {/* Add to Cart Button */}
                            <TouchableOpacity
                                style={[styles.addToCartButtonSmall, (!!busy || !!actionCompleted) && styles.buttonDisabled]}
                                onPress={() => handleAddToCart(product)}
                                disabled={!!busy || !!actionCompleted}
                                accessibilityRole="button"
                                accessibilityLabel={`${t.addToCart}: ${product.name}`}
                            >
                                {busy === product.id ? (
                                    <ActivityIndicator size="small" color={SF.awning} />
                                ) : (
                                    <Ionicons name={addedIds[product.id] ? 'checkmark' : 'cart-outline'} size={22} color={addedIds[product.id] ? SF.save : SF.awning} />
                                )}
                            </TouchableOpacity>
                        </View>
                    </View>
                ))}

                {visibleProducts.length === 0 && (
                    <View style={styles.emptyState}>
                        <Ionicons name="cart-outline" size={40} color={SF.ink2} />
                        <Text style={styles.emptyText}>{t.noItemsSelected}</Text>
                    </View>
                )}
            </ScrollView>

            {/* Summary */}
            <View style={styles.summarySection}>
                <View style={styles.summaryRow}>
                    <Text style={styles.summaryLabel}>{t.items}</Text>
                    <Text style={styles.summaryValue}>{visibleProducts.length}</Text>
                </View>
                <View style={styles.summaryRow}>
                    <Text style={styles.summaryLabel}>{t.subtotal}</Text>
                    <DisplayText style={styles.subtotalValue}>₹{subtotal.toFixed(2)}</DisplayText>
                </View>
            </View>

            {!!errorText && (
                <Text style={styles.errorText} accessibilityLiveRegion="polite">{errorText}</Text>
            )}

            {/* Action Buttons */}
            <View style={styles.actionButtonsContainer}>
                {/* Animated Buttons */}
                <Animated.View style={[styles.actionButtons, { opacity: buttonOpacity }]}>
                    <TouchableOpacity
                        style={[
                            styles.addToCartButton,
                            (visibleProducts.length === 0 || isLoading || actionCompleted || busy) && styles.buttonDisabled
                        ]}
                        onPress={handleConfirm}
                        disabled={visibleProducts.length === 0 || isLoading || !!actionCompleted || !!busy}
                        accessibilityRole="button"
                    >
                        {busy === 'all' ? <ActivityIndicator size="small" color={SF.awning} /> : <Ionicons name="cart-outline" size={20} color={SF.awning} />}
                        <Text style={styles.addToCartButtonText}>{t.addToCart}</Text>
                    </TouchableOpacity>

                    {onPlaceOrder && (
                        <TouchableOpacity
                            style={[
                                styles.placeOrderButton,
                                (visibleProducts.length === 0 || isLoading || actionCompleted || busy) && styles.buttonDisabled
                            ]}
                            onPress={handlePlaceOrder}
                            disabled={visibleProducts.length === 0 || isLoading || !!actionCompleted || !!busy}
                            accessibilityRole="button"
                        >
                            {busy === 'order' ? <ActivityIndicator size="small" color={SF.paper} /> : null}
                            <DisplayText style={styles.placeOrderButtonText}>{t.placeOrder}</DisplayText>
                        </TouchableOpacity>
                    )}
                </Animated.View>

                {/* Success Message - Shows after action */}
                {actionCompleted && (
                    <Animated.View
                        style={[
                            styles.successMessage,
                            {
                                opacity: successOpacity,
                                transform: [{ scale: successScale }]
                            }
                        ]}
                    >
                        <View style={[styles.successGradient, { backgroundColor: actionCompleted === 'order' ? SF.save : SF.awning }]}
                        >
                            <Ionicons
                                name={actionCompleted === 'order' ? 'checkmark-circle' : 'cart'}
                                size={24}
                                color={SF.paper}
                            />
                            <Text style={styles.successText}>
                                {actionCompleted === 'order'
                                    ? t.orderPlaced
                                    : t.addedToCart}
                            </Text>
                        </View>
                    </Animated.View>
                )}
            </View>

            {/* View More Button */}
            {onViewMore && products.length >= 3 && (
                <TouchableOpacity style={styles.viewMoreButton} onPress={onViewMore} accessibilityRole="button">
                    <Text style={styles.viewMoreText}>{t.viewMoreOptions}</Text>
                    <Ionicons name="chevron-forward" size={20} color={SF.awning} />
                </TouchableOpacity>
            )}
        </View>
    );
};

const styles = StyleSheet.create({
    container: {
        backgroundColor: SF.paper,
        borderRadius: RADIUS.lg,
        borderWidth: 1,
        borderColor: SF.line,
        overflow: 'hidden',
        marginVertical: 8,
    },
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: SPACE.md,
        paddingVertical: SPACE.md,
        gap: 10,
        borderBottomWidth: 1,
        borderBottomColor: SF.line,
    },
    headerWell: {
        width: 40,
        height: 40,
        borderRadius: 20,
        backgroundColor: SF.cream,
        alignItems: 'center',
        justifyContent: 'center',
    },
    headerTitle: {
        fontSize: 20,
        lineHeight: 26,
        color: SF.cocoa,
        flex: 1,
    },
    headerBadge: {
        backgroundColor: SF.cream,
        paddingHorizontal: 10,
        paddingVertical: 4,
        borderRadius: RADIUS.pill,
    },
    headerBadgeText: {
        ...TYPE.label,
        fontSize: 16,
        color: SF.cocoa,
    },
    itemsList: {
        maxHeight: 350,
        paddingHorizontal: 12,
    },
    itemRow: {
        paddingVertical: 12,
        borderBottomWidth: 1,
        borderBottomColor: SF.line,
    },
    itemTopRow: {
        flexDirection: 'row',
        alignItems: 'center',
        marginBottom: 10,
    },
    itemBottomRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: 8,
    },
    itemIndex: {
        width: 22,
        fontSize: 14,
        fontWeight: '600',
        color: SF.ink2,
        textAlign: 'center',
    },
    itemImage: {
        width: 36,
        height: 36,
        borderRadius: 8,
        backgroundColor: SF.wash,
        marginHorizontal: 8,
    },
    imagePlaceholder: {
        width: 36,
        height: 36,
        borderRadius: 8,
        backgroundColor: SF.wash,
        justifyContent: 'center',
        alignItems: 'center',
        marginHorizontal: 8,
    },
    itemDetails: {
        flex: 1,
        marginRight: 8,
    },
    itemName: {
        fontSize: 16,
        fontWeight: '600',
        color: SF.cocoa,
        lineHeight: 22,
    },
    itemMetaRow: {
        flexDirection: 'row',
        alignItems: 'center',
        marginTop: 4,
        flexWrap: 'wrap',
        gap: 6,
    },
    minQtyBadge: {
        backgroundColor: SF.cream,
        paddingHorizontal: 8,
        paddingVertical: 2,
        borderRadius: RADIUS.pill,
    },
    minQtyText: {
        ...TYPE.meta,
        fontWeight: '600',
        color: SF.cocoa,
    },
    sellerName: {
        fontSize: 14,
        color: SF.ink2,
        flexShrink: 1,
    },
    stockText: {
        fontSize: 14,
        color: SF.save,
        fontWeight: '500',
    },
    itemPrice: {
        fontSize: 16,
        fontWeight: '600',
        color: SF.cocoa,
        minWidth: 60,
    },
    quantityContainer: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: SF.paper,
        borderRadius: RADIUS.md,
        borderWidth: 1.5,
        borderColor: SF.awning,
    },
    quantityButton: {
        width: MIN_TOUCH,
        height: MIN_TOUCH,
        justifyContent: 'center',
        alignItems: 'center',
    },
    quantityInput: {
        textAlign: 'center',
        fontSize: 18,
        fontWeight: '700',
        color: SF.cocoa,
        minWidth: 44,
        minHeight: MIN_TOUCH,
        paddingVertical: 0,
    },
    itemTotal: {
        ...TYPE.priceSm,
        color: SF.cocoa,
        minWidth: 72,
        textAlign: 'right',
    },
    addToCartButtonSmall: {
        backgroundColor: SF.paper,
        width: MIN_TOUCH,
        height: MIN_TOUCH,
        borderRadius: RADIUS.md,
        borderWidth: 2,
        borderColor: SF.awning,
        justifyContent: 'center',
        alignItems: 'center',
        marginLeft: 0,
    },
    removeButton: {
        width: MIN_TOUCH,
        height: MIN_TOUCH,
        justifyContent: 'center',
        alignItems: 'center',
    },
    summarySection: {
        backgroundColor: SF.wash,
        padding: 16,
    },
    summaryRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        marginBottom: 8,
    },
    summaryLabel: {
        fontSize: 16,
        color: SF.ink2,
    },
    summaryValue: {
        fontSize: 16,
        fontWeight: '600',
        color: SF.cocoa,
    },
    subtotalValue: {
        fontSize: 22,
        lineHeight: 28,
        color: SF.cocoa,
    },
    actionButtonsContainer: {
        position: 'relative',
        minHeight: 70,
    },
    actionButtons: {
        flexDirection: 'row',
        padding: 12,
        gap: 12,
        flexWrap: 'wrap',
    },
    addToCartButton: {
        flex: 1.2,
        flexDirection: 'row',
        paddingVertical: 12,
        borderRadius: RADIUS.lg,
        backgroundColor: SF.paper,
        borderWidth: 1.5,
        borderColor: SF.line,
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        minHeight: 52,
        paddingHorizontal: 8,
    },
    addToCartButtonText: {
        ...TYPE.label,
        fontSize: 16,
        color: SF.cocoa,
        flexShrink: 1,
    },
    placeOrderButton: {
        flex: 1,
        flexDirection: 'row',
        paddingVertical: 12,
        borderRadius: RADIUS.lg,
        backgroundColor: SF.awning,
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        minHeight: 52,
        paddingHorizontal: 8,
    },
    placeOrderButtonText: {
        ...TYPE.button,
        color: SF.paper,
        flexShrink: 1,
        textAlign: 'center',
    },
    buttonDisabled: {
        opacity: 0.5,
    },
    successMessage: {
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        justifyContent: 'center',
        alignItems: 'center',
        padding: 12,
    },
    successGradient: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        paddingVertical: 14,
        paddingHorizontal: 20,
        borderRadius: RADIUS.lg,
        gap: 10,
        width: '100%',
    },
    successText: {
        fontSize: 18,
        fontWeight: '700',
        color: SF.paper,
        flexShrink: 1,
    },
    viewMoreButton: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        paddingVertical: 14,
        borderTopWidth: 1,
        borderTopColor: SF.line,
        gap: 6,
        minHeight: 48,
    },
    viewMoreText: {
        fontSize: 16,
        fontWeight: '600',
        color: SF.awning,
    },
    errorText: {
        fontSize: 16,
        color: SF.danger,
        fontWeight: '600',
        paddingHorizontal: 16,
        paddingTop: 8,
    },
    emptyState: {
        alignItems: 'center',
        paddingVertical: 40,
    },
    emptyText: {
        marginTop: 8,
        fontSize: 16,
        color: SF.ink2,
    },
});

export default ProductSearchResultsCard;
