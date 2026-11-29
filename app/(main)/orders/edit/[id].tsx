/**
 * Edit an order (cash orders, before the delivery partner picks it up).
 *
 * The retailer changes quantities or removes items; Save sends only product
 * ids and quantities to retailer_edit_order(), which re-reads prices from the
 * products table, updates the order and master order totals, and tells the
 * seller. Removing every item is not an edit: the screen points to Cancel.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, Alert, ActivityIndicator, Image } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useFocusEffect } from '@react-navigation/native';
import { useHideBottomNavWhileFocused } from '../../../../contexts/BottomNavContext';
import { supabase } from '../../../../services/supabase/supabase';
import { useAuthStore } from '../../../../store/auth';
import { useInstantTranslation } from '../../../../hooks/useInstantTranslation';
import { userFacingError, withTimeout } from '../../../../utils/userFacingError';
import { tapHaptic, successHaptic, warningHaptic } from '../../../../utils/haptics';
import { SF, RADIUS, SPACE } from '../../../../constants/shopfront';
import { DisplayText } from '../../../../components/shopfront/DisplayText';
import { TaskHeader, PrimaryButton, SecondaryButton, StateMessage } from '../../../../components/settings/AccountUI';
import { canEditOrder } from '../../../../components/orders/CancelOrderDialog';
import { parsePackSize } from '../../../../utils/packSize';

const TEXTS = {
  title: 'Edit order',
  goBack: 'Go back',
  intro: 'Change quantities or remove items. Prices are updated to today\u2019s price when you save.',
  each: 'each',
  minimum: 'Minimum {count}',
  remove: 'Remove',
  undo: 'Undo',
  removed: 'Removed',
  newTotal: 'New total',
  save: 'Save changes',
  saved: 'Order updated. The seller has been told.',
  noChanges: 'No changes to save.',
  allRemoved: 'To remove every item, cancel the order instead.',
  notEditable: 'This order can no longer be changed. It may have been picked up, or it was paid online.',
  loadFailed: 'Could not load this order. Please try again.',
  saveFailed: 'Could not save your changes. Please try again.',
  unavailable: 'One of these products is no longer available. Remove it and save again.',
  tryAgain: 'Try again',
  ok: 'OK',
};

interface EditLine {
  product_id: string;
  variant_id?: string;
  name: string;
  unit?: string;
  price: number;
  quantity: number;
  originalQuantity: number;
  min: number;
  image?: string | null;
  removed: boolean;
}

function rupees(value: number): string {
  const v = Math.round(value * 100) / 100;
  return `\u20B9${v.toLocaleString('en-IN', { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 })}`;
}

function serverMessage(error: unknown, t: typeof TEXTS): string {
  const message = String((error as any)?.message || '');
  if (message.includes('ORDER_PICKED_UP') || message.includes('ORDER_NOT_CASH')) return t.notEditable;
  if (message.includes('ORDER_EMPTY')) return t.allRemoved;
  if (message.includes('ITEM_UNAVAILABLE') || message.includes('ITEM_NOT_FROM_SELLER') || message.includes('ITEM_VARIANT_INVALID')) {
    return t.unavailable;
  }
  return userFacingError(error, TEXTS.saveFailed);
}

export default function EditOrderScreen() {
  const router = useRouter();
  // (main)/_layout already pads this route by the safe area, so the screen
  // adds none of its own. It has its own bottom bar (total, Save), so the
  // floating nav steps aside while it is open, as on the cart.
  useHideBottomNavWhileFocused();
  const { id } = useLocalSearchParams<{ id: string }>();
  const userId = useAuthStore((s) => s.user?.id);
  const { t } = useInstantTranslation(TEXTS);
  const [lines, setLines] = useState<EditLine[]>([]);
  const [deliveryFee, setDeliveryFee] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [blocked, setBlocked] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    if (!id || !userId) return;
    setLoading(true);
    setLoadError(null);
    try {
      const { data: order, error } = await withTimeout(
        supabase
          .from('orders')
          .select('id, user_id, status, payment_method, payment_status, items, delivery_fee')
          .eq('id', id)
          .eq('user_id', userId)
          .single(),
        15000
      );
      if (error) throw error;
      if (!canEditOrder(order as any)) {
        setBlocked(true);
        return;
      }
      // Lines the seller marked out of stock are no longer part of the order;
      // sending them back on save would re-add them at today's price.
      const items: any[] = (Array.isArray(order.items) ? order.items : []).filter((i: any) => i?.outOfStock !== true);
      const productIds = [...new Set(items.map((i) => i.product_id).filter(Boolean))];
      // Current minimum quantity and photo; price shown is the current price too,
      // since that is what the server will charge on save.
      const { data: products } = productIds.length
        ? await withTimeout(
            supabase.from('products').select('id, price, min_quantity, min_order_quantity, image_url').in('id', productIds),
            15000
          )
        : { data: [] as any[] };
      const byId = new Map((products || []).map((p: any) => [p.id, p]));
      setLines(
        items
          .filter((i) => i.product_id)
          .map((i) => {
            const p: any = byId.get(i.product_id);
            const min = Math.max(1, Number(p?.min_quantity) || 1, Number(p?.min_order_quantity) || 1);
            const qty = Math.max(1, Number(i.quantity) || 1);
            return {
              product_id: i.product_id,
              variant_id: i.variant_id || undefined,
              name: i.name || '',
              unit: i.unit,
              price: Number(i.variant_id ? i.price : p?.price ?? i.price) || 0,
              quantity: qty,
              originalQuantity: qty,
              min,
              image: p?.image_url || i.image_url || null,
              removed: false,
            };
          })
      );
      setDeliveryFee(Number(order.delivery_fee) || 0);
    } catch (error) {
      console.error('[EditOrder] load failed:', error);
      setLoadError(userFacingError(error, TEXTS.loadFailed));
    } finally {
      setLoading(false);
    }
  }, [id, userId]);

  useEffect(() => {
    load();
  }, [load]);

  const kept = useMemo(() => lines.filter((l) => !l.removed), [lines]);
  const goods = useMemo(() => kept.reduce((sum, l) => sum + l.price * l.quantity, 0), [kept]);
  const changed = useMemo(
    () => lines.some((l) => l.removed || l.quantity !== l.originalQuantity),
    [lines]
  );

  const update = (index: number, patch: Partial<EditLine>) => {
    tapHaptic();
    setLines((prev) => prev.map((l, i) => (i === index ? { ...l, ...patch } : l)));
  };

  const save = async () => {
    if (saving) return;
    if (!changed) {
      Alert.alert('', t.noChanges, [{ text: t.ok }]);
      return;
    }
    if (kept.length === 0) {
      warningHaptic();
      Alert.alert('', t.allRemoved, [{ text: t.ok }]);
      return;
    }
    setSaving(true);
    try {
      const payload = kept.map((l) => ({
        product_id: l.product_id,
        quantity: l.quantity,
        ...(l.variant_id ? { variant_id: l.variant_id } : {}),
      }));
      const { error } = await withTimeout(
        supabase.rpc('retailer_edit_order', { p_order_id: id, p_items: payload }),
        20000
      );
      if (error) throw error;
      successHaptic();
      Alert.alert('', t.saved, [{ text: t.ok, onPress: () => router.back() }]);
    } catch (error) {
      console.error('[EditOrder] save failed:', error);
      warningHaptic();
      Alert.alert('', serverMessage(error, t), [{ text: t.ok }]);
    } finally {
      setSaving(false);
    }
  };

  const header = <TaskHeader title={t.title} onBack={() => router.back()} backLabel={t.goBack} />;

  if (loading) {
    return (
      <View style={styles.screen}>
        {header}
        <View style={styles.center}>
          <ActivityIndicator size="large" color={SF.awning} />
        </View>
      </View>
    );
  }
  if (blocked || loadError) {
    return (
      <View style={styles.screen}>
        {header}
        <StateMessage
          icon={blocked ? 'lock-outline' : 'wifi-off'}
          message={blocked ? t.notEditable : loadError || t.loadFailed}
          actionLabel={blocked ? t.goBack : t.tryAgain}
          onAction={blocked ? () => router.back() : load}
        />
      </View>
    );
  }

  return (
    <View style={styles.screen}>
      {header}
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.intro}>{t.intro}</Text>
        {lines.map((line, index) => {
          const pack = parsePackSize(line.name, line.unit);
          return (
            <View key={`${line.product_id}-${line.variant_id || ''}`} style={[styles.line, index > 0 && styles.lineBorder]}>
              <View style={styles.well}>
                {line.image ? (
                  <Image source={{ uri: line.image }} style={styles.photo} resizeMode="contain" />
                ) : (
                  <DisplayText style={styles.wellText}>{pack ? `${pack.value}\n${pack.unit}` : ''}</DisplayText>
                )}
              </View>
              <View style={styles.lineBody}>
                <Text style={[styles.name, line.removed && styles.struck]} numberOfLines={2}>
                  {line.name}
                </Text>
                <Text style={styles.meta}>
                  {rupees(line.price)} {t.each}
                  {line.min > 1 ? `  \u00B7  ${t.minimum.replace('{count}', String(line.min))}` : ''}
                </Text>
                {line.removed ? (
                  <Pressable onPress={() => update(index, { removed: false })} hitSlop={8} style={styles.linkButton} accessibilityRole="button">
                    <Text style={styles.removedText}>{`${t.removed} \u00B7 `}</Text>
                    <Text style={styles.link}>{t.undo}</Text>
                  </Pressable>
                ) : (
                  <View style={styles.controls}>
                    <View style={styles.stepper}>
                      <Pressable
                        onPress={() =>
                          line.quantity - 1 < line.min ? update(index, { removed: true }) : update(index, { quantity: line.quantity - 1 })
                        }
                        style={styles.stepButton}
                        hitSlop={4}
                        accessibilityRole="button"
                        accessibilityLabel={`${line.name} \u2212`}
                      >
                        <Text style={styles.stepSign}>{'\u2212'}</Text>
                      </Pressable>
                      <DisplayText style={styles.qty}>{line.quantity}</DisplayText>
                      <Pressable
                        onPress={() => update(index, { quantity: line.quantity + 1 })}
                        style={styles.stepButton}
                        hitSlop={4}
                        accessibilityRole="button"
                        accessibilityLabel={`${line.name} +`}
                      >
                        <Text style={styles.stepSign}>+</Text>
                      </Pressable>
                    </View>
                    <Pressable onPress={() => update(index, { removed: true })} hitSlop={8} style={styles.linkButton} accessibilityRole="button">
                      <Text style={styles.link}>{t.remove}</Text>
                    </Pressable>
                  </View>
                )}
              </View>
            </View>
          );
        })}
      </ScrollView>
      <View style={[styles.bar, { paddingBottom: SPACE.lg }]}>
        <View style={styles.totalRow}>
          <Text style={styles.totalLabel}>{t.newTotal}</Text>
          <DisplayText style={styles.totalValue}>{rupees(goods + deliveryFee)}</DisplayText>
        </View>
        <PrimaryButton label={t.save} onPress={save} loading={saving} disabled={saving || !changed} />
        <SecondaryButton label={t.goBack} onPress={() => router.back()} disabled={saving} style={styles.secondary} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: SF.paper },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  content: { padding: SPACE.lg, paddingBottom: 40 },
  intro: { fontSize: 15, lineHeight: 21, color: SF.ink2, marginBottom: SPACE.md },
  line: { flexDirection: 'row', paddingVertical: SPACE.md },
  lineBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: SF.line },
  well: {
    width: 52,
    height: 52,
    borderRadius: RADIUS.md,
    backgroundColor: SF.cream,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    marginRight: SPACE.md,
  },
  photo: { width: 46, height: 46 },
  wellText: { fontSize: 15, lineHeight: 16, color: SF.awning, textAlign: 'center' },
  lineBody: { flex: 1, minWidth: 0 },
  name: { fontSize: 16, lineHeight: 22, fontWeight: '600', color: SF.cocoa },
  struck: { textDecorationLine: 'line-through', color: SF.ink2 },
  meta: { fontSize: 14, lineHeight: 19, color: SF.ink2, marginTop: 2 },
  controls: { flexDirection: 'row', alignItems: 'center', marginTop: SPACE.sm, gap: SPACE.lg },
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1.5,
    borderColor: SF.awning,
    borderRadius: RADIUS.md,
    minHeight: 44,
  },
  stepButton: { width: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  stepSign: { fontSize: 22, fontWeight: '700', color: SF.awning },
  qty: { fontSize: 18, lineHeight: 22, minWidth: 28, textAlign: 'center', color: SF.cocoa },
  linkButton: { flexDirection: 'row', alignItems: 'center', minHeight: 44, marginTop: 2 },
  link: { fontSize: 15, fontWeight: '600', color: SF.awning, textDecorationLine: 'underline' },
  removedText: { fontSize: 15, color: SF.ink2 },
  bar: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: SF.line,
    paddingHorizontal: SPACE.lg,
    paddingTop: SPACE.md,
    backgroundColor: SF.paper,
  },
  totalRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: SPACE.md },
  totalLabel: { fontSize: 16, color: SF.ink },
  totalValue: { fontSize: 22, lineHeight: 28, color: SF.cocoa },
  secondary: { marginTop: SPACE.sm },
});
