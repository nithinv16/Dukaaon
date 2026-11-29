import React, { useState } from 'react';
import {
    View,
    Text,
    StyleSheet,
    Pressable,
    TextInput,
    ScrollView,
    Image,
    ActivityIndicator,
    Alert,
} from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { MIN_TOUCH, RADIUS, SF, SPACE, TYPE } from '../../constants/shopfront';
import { DisplayText } from '../shopfront/DisplayText';
import { Pictogram, pictogramFor } from '../shopfront/Pictogram';
import { tapHaptic } from '../../utils/haptics';
import { useInstantTranslation } from '../../hooks/useInstantTranslation';

// Types
export interface OrderReviewItem {
    id: string;
    product_id: string;
    name: string;
    quantity: number;
    unit_price: number;
    image_url?: string;
    unit?: string;
    min_quantity?: number;
    seller_name?: string;
}
type OrderItem = OrderReviewItem;

interface OrderReviewCardProps {
    items: OrderItem[];
    unavailableItems?: string[];
    onConfirmOrder: (items: OrderItem[]) => void;
    onCancel: () => void;
    isLoading?: boolean;
}

const TEXTS = {
    reviewYourOrder: 'Review Your Order',
    noItemsInOrder: 'No items in order',
    unavailableItems: 'Unavailable Items',
    items: 'Items',
    subtotal: 'Subtotal',
    cancel: 'Cancel',
    confirmOrder: 'Confirm Order',
    min: 'Min',
    removeItem: 'Remove item',
    removeQuestion: 'Remove this item from your order?',
    remove: 'Remove',
    keep: 'Keep',
    decrease: 'Decrease quantity',
    increase: 'Increase quantity',
    tapToConfirm: 'Check the items, then tap Confirm Order.',
};

const OrderReviewCard: React.FC<OrderReviewCardProps> = ({
    items: initialItems,
    unavailableItems = [],
    onConfirmOrder,
    onCancel,
    isLoading = false,
}) => {
    const [items, setItems] = useState<OrderItem[]>(initialItems);
    const { t } = useInstantTranslation(TEXTS);

    // Calculate totals
    const subtotal = items.reduce((sum, item) => sum + item.quantity * item.unit_price, 0);

    // Handle quantity change (never below the seller's minimum)
    const handleQuantityChange = (id: string, newQuantity: number) => {
        setItems(prev =>
            prev.map(item => {
                if (item.id !== id) return item;
                const minQty = Math.max(1, item.min_quantity || 1);
                return { ...item, quantity: Math.max(minQty, newQuantity) };
            })
        );
    };

    // Removing an item asks first (the button sits next to the quantity controls).
    const handleRemoveItem = (item: OrderItem) => {
        Alert.alert(
            t.removeItem,
            `${item.name}\n\n${t.removeQuestion}`,
            [
                { text: t.keep, style: 'cancel' },
                {
                    text: t.remove,
                    style: 'destructive',
                    onPress: () => setItems(prev => prev.filter(i => i.id !== item.id)),
                },
            ]
        );
    };

    // Handle confirm
    const handleConfirm = () => {
        if (items.length === 0 || isLoading) return;
        onConfirmOrder(items);
    };

    return (
        <View style={styles.container}>
            {/* Header */}
            <View style={styles.header}>
                <View style={styles.headerWell}>
                    <MaterialCommunityIcons name="clipboard-check-outline" size={22} color={SF.awning} />
                </View>
                <DisplayText style={styles.headerTitle} accessibilityRole="header">{t.reviewYourOrder}</DisplayText>
            </View>

            {/* Items List: lines like the cart */}
            <ScrollView style={styles.itemsList} nestedScrollEnabled>
                {items.map((item, index) => {
                    const minQty = Math.max(1, item.min_quantity || 1);
                    const atMinimum = item.quantity <= minQty;
                    return (
                        <View key={item.id} style={[styles.itemRow, index < items.length - 1 && styles.itemRowDivider]}>
                            <LineThumb name={item.name} unit={item.unit} imageUrl={item.image_url} />
                            <View style={styles.itemDetails}>
                                <Text style={styles.itemName} numberOfLines={2}>{item.name}</Text>
                                <Text style={styles.itemPrice}>
                                    ₹{item.unit_price.toFixed(2)}{item.unit ? ` / ${item.unit}` : ''}
                                </Text>
                                {(!!item.seller_name || minQty > 1) && (
                                    <Text style={styles.sellerName} numberOfLines={2}>
                                        {[item.seller_name, minQty > 1 ? `${t.min}: ${item.min_quantity}` : null]
                                            .filter(Boolean)
                                            .join(' · ')}
                                    </Text>
                                )}
                                <Pressable
                                    style={styles.removeLink}
                                    onPress={() => handleRemoveItem(item)}
                                    disabled={isLoading}
                                    hitSlop={{ top: 8, bottom: 8, left: 4, right: 12 }}
                                    accessibilityRole="button"
                                    accessibilityLabel={`${t.removeItem}: ${item.name}`}
                                >
                                    <Text style={styles.removeLinkText}>{t.remove}</Text>
                                </Pressable>
                            </View>

                            <View style={styles.itemRight}>
                                <DisplayText style={styles.itemTotal}>₹{(item.quantity * item.unit_price).toFixed(2)}</DisplayText>
                                <View style={styles.quantityContainer}>
                                    <Pressable
                                        style={[styles.quantityButton, atMinimum && styles.quantityButtonInactive]}
                                        onPress={() => {
                                            tapHaptic();
                                            handleQuantityChange(item.id, item.quantity - 1);
                                        }}
                                        disabled={isLoading || atMinimum}
                                        hitSlop={STEP_SLOP}
                                        android_ripple={{ color: SF.cream2, borderless: true }}
                                        accessibilityRole="button"
                                        accessibilityLabel={t.decrease}
                                        accessibilityState={{ disabled: isLoading || atMinimum }}
                                    >
                                        <Text style={styles.stepSign}>−</Text>
                                    </Pressable>
                                    <TextInput
                                        style={styles.quantityInput}
                                        value={item.quantity.toString()}
                                        onChangeText={(text) => {
                                            const qty = parseInt(text.replace(/[^0-9]/g, ''), 10) || 1;
                                            handleQuantityChange(item.id, qty);
                                        }}
                                        keyboardType="number-pad"
                                        selectTextOnFocus
                                        textAlign="center"
                                        editable={!isLoading}
                                    />
                                    <Pressable
                                        style={styles.quantityButton}
                                        onPress={() => {
                                            tapHaptic();
                                            handleQuantityChange(item.id, item.quantity + 1);
                                        }}
                                        disabled={isLoading}
                                        hitSlop={STEP_SLOP}
                                        android_ripple={{ color: SF.cream2, borderless: true }}
                                        accessibilityRole="button"
                                        accessibilityLabel={t.increase}
                                    >
                                        <Text style={styles.stepSign}>+</Text>
                                    </Pressable>
                                </View>
                            </View>
                        </View>
                    );
                })}

                {items.length === 0 && (
                    <View style={styles.emptyState}>
                        <MaterialCommunityIcons name="cart-outline" size={40} color={SF.ink2} />
                        <Text style={styles.emptyText}>{t.noItemsInOrder}</Text>
                    </View>
                )}
            </ScrollView>

            {/* Unavailable Items */}
            {unavailableItems.length > 0 && (
                <View style={styles.unavailableSection}>
                    <View style={styles.unavailableHeader}>
                        <MaterialCommunityIcons name="alert-circle-outline" size={20} color={SF.danger} />
                        <Text style={styles.unavailableTitle}>{t.unavailableItems} ({unavailableItems.length})</Text>
                    </View>
                    <Text style={styles.unavailableList}>
                        {unavailableItems.join(', ')}
                    </Text>
                </View>
            )}

            {/* Summary */}
            <View style={styles.summarySection}>
                <View style={styles.summaryRow}>
                    <Text style={styles.summaryLabel}>{t.items}</Text>
                    <Text style={styles.summaryValue}>{items.length}</Text>
                </View>
                <View style={styles.summaryRow}>
                    <DisplayText style={styles.subtotalLabel}>{t.subtotal}</DisplayText>
                    <DisplayText style={styles.subtotalValue}>₹{subtotal.toFixed(2)}</DisplayText>
                </View>
                {items.length > 0 && <Text style={styles.hintText}>{t.tapToConfirm}</Text>}
            </View>

            {/* Action Buttons: nothing is ordered until the user taps Confirm Order. */}
            <View style={styles.actionButtons}>
                <Pressable
                    style={styles.cancelButton}
                    onPress={onCancel}
                    disabled={isLoading}
                    android_ripple={{ color: SF.cream2 }}
                    accessibilityRole="button"
                >
                    <Text style={styles.cancelButtonText}>{t.cancel}</Text>
                </Pressable>

                <Pressable
                    style={[styles.confirmButton, (items.length === 0 || isLoading) && styles.buttonDisabled]}
                    onPress={handleConfirm}
                    disabled={items.length === 0 || isLoading}
                    android_ripple={{ color: 'rgba(255,255,255,0.25)' }}
                    accessibilityRole="button"
                    accessibilityLabel={t.confirmOrder}
                    accessibilityState={{ disabled: items.length === 0 || isLoading, busy: isLoading }}
                >
                    {isLoading ? (
                        <ActivityIndicator color={SF.paper} size="small" />
                    ) : (
                        <DisplayText style={styles.confirmButtonText}>{t.confirmOrder}</DisplayText>
                    )}
                </Pressable>
            </View>
        </View>
    );
};

/** Cream well: the product photo when it loads, else its pack size or pictogram. */
function LineThumb({ name, unit, imageUrl }: { name?: string; unit?: string; imageUrl?: string }) {
    const [photo, setPhoto] = useState<'loading' | 'ok' | 'failed'>('loading');
    const hasPhoto = !!imageUrl && /^https?:\/\//.test(imageUrl) && photo !== 'failed';
    return (
        <View style={styles.thumb} accessible={false} importantForAccessibility="no-hide-descendants">
            {(!hasPhoto || photo !== 'ok') && <Pictogram name={pictogramFor(name)} size={30} />}
            {hasPhoto && (
                <Image
                    source={{ uri: imageUrl as string }}
                    style={[styles.thumbPhoto, photo !== 'ok' && styles.hidden]}
                    resizeMode="contain"
                    onLoad={() => setPhoto('ok')}
                    onError={() => setPhoto('failed')}
                />
            )}
        </View>
    );
}

const STEP_HEIGHT = 42;
const STEP_SLOP = { top: (MIN_TOUCH - STEP_HEIGHT) / 2, bottom: (MIN_TOUCH - STEP_HEIGHT) / 2, left: 2, right: 2 };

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
        flexShrink: 1,
    },
    itemsList: {
        maxHeight: 380,
        paddingHorizontal: SPACE.md,
    },
    itemRow: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        paddingVertical: SPACE.md,
    },
    itemRowDivider: {
        borderBottomWidth: 1,
        borderBottomColor: SF.line,
    },
    thumb: {
        width: 52,
        height: 52,
        borderRadius: RADIUS.md,
        backgroundColor: SF.cream,
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
        marginRight: 10,
    },
    thumbPhoto: {
        position: 'absolute',
        top: 2,
        left: 2,
        right: 2,
        bottom: 2,
    },
    hidden: {
        opacity: 0,
    },
    itemDetails: {
        flex: 1,
        minWidth: 0,
        marginRight: 10,
    },
    itemName: {
        fontSize: 15.5,
        lineHeight: 21,
        fontWeight: '600',
        color: SF.cocoa,
    },
    itemPrice: {
        ...TYPE.meta,
        color: SF.ink2,
        marginTop: 2,
    },
    sellerName: {
        ...TYPE.meta,
        color: SF.ink2,
        marginTop: 2,
    },
    removeLink: {
        alignSelf: 'flex-start',
        marginTop: 4,
    },
    removeLinkText: {
        ...TYPE.meta,
        color: SF.ink2,
        textDecorationLine: 'underline',
    },
    itemRight: {
        alignItems: 'flex-end',
        gap: SPACE.sm,
    },
    itemTotal: {
        ...TYPE.priceSm,
        color: SF.cocoa,
        textAlign: 'right',
    },
    quantityContainer: {
        flexDirection: 'row',
        alignItems: 'center',
        height: STEP_HEIGHT,
        borderWidth: 1.5,
        borderColor: SF.awning,
        borderRadius: RADIUS.md,
        backgroundColor: SF.paper,
    },
    quantityButton: {
        width: 38,
        height: STEP_HEIGHT - 3,
        justifyContent: 'center',
        alignItems: 'center',
    },
    quantityButtonInactive: {
        opacity: 0.4,
    },
    stepSign: {
        fontSize: 22,
        lineHeight: 26,
        fontWeight: '700',
        color: SF.awning,
    },
    quantityInput: {
        minWidth: 34,
        paddingHorizontal: 2,
        paddingVertical: 0,
        fontSize: 17,
        fontWeight: '700',
        color: SF.cocoa,
        textAlign: 'center',
    },
    emptyState: {
        alignItems: 'center',
        paddingVertical: 40,
    },
    emptyText: {
        ...TYPE.body,
        marginTop: 8,
        color: SF.ink2,
    },
    unavailableSection: {
        paddingHorizontal: SPACE.md,
        paddingVertical: SPACE.md,
        borderTopWidth: 1,
        borderTopColor: SF.line,
    },
    unavailableHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        marginBottom: 4,
    },
    unavailableTitle: {
        ...TYPE.label,
        fontSize: 16,
        color: SF.danger,
    },
    unavailableList: {
        ...TYPE.meta,
        color: SF.ink,
    },
    summarySection: {
        backgroundColor: SF.wash,
        paddingHorizontal: SPACE.md,
        paddingVertical: SPACE.md,
    },
    summaryRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: 6,
    },
    summaryLabel: {
        ...TYPE.body,
        color: SF.ink,
    },
    summaryValue: {
        ...TYPE.bodyStrong,
        color: SF.cocoa,
    },
    subtotalLabel: {
        fontSize: 18,
        lineHeight: 24,
        color: SF.cocoa,
    },
    subtotalValue: {
        fontSize: 22,
        lineHeight: 28,
        color: SF.cocoa,
    },
    hintText: {
        ...TYPE.meta,
        color: SF.ink2,
        marginTop: 2,
    },
    actionButtons: {
        flexDirection: 'row',
        padding: SPACE.md,
        gap: SPACE.md,
    },
    cancelButton: {
        flex: 1,
        minHeight: 52,
        justifyContent: 'center',
        alignItems: 'center',
        paddingHorizontal: SPACE.sm,
        borderRadius: RADIUS.lg,
        borderWidth: 1.5,
        borderColor: SF.line,
        backgroundColor: SF.paper,
        overflow: 'hidden',
    },
    cancelButtonText: {
        ...TYPE.label,
        fontSize: 16,
        color: SF.cocoa,
    },
    confirmButton: {
        flex: 2,
        minHeight: 52,
        paddingHorizontal: SPACE.sm,
        borderRadius: RADIUS.lg,
        backgroundColor: SF.awning,
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
    },
    confirmButtonText: {
        ...TYPE.button,
        color: SF.paper,
        textAlign: 'center',
        flexShrink: 1,
    },
    buttonDisabled: {
        opacity: 0.5,
    },
});

export default OrderReviewCard;
