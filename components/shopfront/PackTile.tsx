import React, { ReactNode, useEffect, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View, ViewStyle } from 'react-native';
import { DisplayText } from './DisplayText';
import { AddStepper } from './AddStepper';
import { Pictogram, PictogramName, pictogramFor } from './Pictogram';
import { RADIUS, SF } from '../../constants/shopfront';
import { useLanguage } from '../../contexts/LanguageContext';
import { translationService, SupportedLanguage } from '../../services/translationService';
import { parsePackSize, pricePerBaseUnit, PackSize, singularUnit } from '../../utils/packSize';
import { thumbUrl } from '../../utils/imageThumb';

/**
 * Product card (DESIGN.md "Product card"): large image well on the left
 * (seller photo, else category pictogram), details on the right: name, pack
 * size and per-kg price on one small line, seller, minimum, price with MRP
 * struck through and "Save ₹X". Add / stepper sits at the bottom right.
 *
 * Presentational only: the caller owns the cart wiring and passes the
 * quantity currently in the cart.
 */

export interface PackTileProps {
  name: string;
  /** English product name for reading the pack size, when `name` is translated. */
  packSizeFrom?: string | null;
  price: number;
  mrp?: number | null;
  unit?: string | null;
  /** e.g. "Gupta Traders, 1.2 km" (already formatted and translated). */
  sellerLine?: string | null;
  /** Minimum order quantity; shown as "Min. N unit" when above 1. */
  minQuantity?: number | null;
  /** Seller photo. Optional: the tile is complete without it. */
  imageUrl?: string | null;
  /** Category pictogram; defaults to one guessed from the name. */
  pictogram?: PictogramName;
  /** @deprecated The image well is always shown; kept for callers. */
  showPictogram?: boolean;
  /** Quantity of this product in the cart (0 = show Add). */
  quantity: number;
  onAdd: () => void;
  onIncrement: () => void;
  onDecrement: () => void;
  /** Open the product detail. */
  onPress?: () => void;
  /** Out of stock / not orderable: Add is disabled and says so. */
  unavailable?: boolean;
  width?: number;
  style?: ViewStyle;
  /** Tap on the seller line (e.g. open that seller's products). */
  onSellerPress?: () => void;
  /** Small control over the image well's top-right corner (e.g. a wishlist heart). */
  accessory?: ReactNode;
  /**
   * 'horizontal' (default): image left, details right, one per row.
   * 'vertical': image on top, details below, full-width Add; for two per row.
   */
  layout?: 'horizontal' | 'vertical';
}

/** Below this width the card switches to a smaller image and puts Add under the price. */
const COMPACT_BELOW = 290;

const UNIT_LABEL: Record<PackSize['unit'], string> = { kg: 'kg', g: 'g', l: 'L', ml: 'ml', pcs: 'pcs' };

const TEXTS = {
  add: 'Add',
  increase: 'Increase quantity',
  decrease: 'Decrease quantity',
  inCart: 'in cart',
  per: 'per',
  min: 'Min. {count}',
  save: 'Save ₹{amount}',
  outOfStock: 'Out of stock',
};

export function formatRupees(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return `₹${rounded.toLocaleString('en-IN', {
    minimumFractionDigits: Number.isInteger(rounded) ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

/** A unit field that is a plain word ("piece", "box"), not a size ("10 kg"). */
function unitWord(unit?: string | null): string {
  const value = (unit ?? '').trim();
  return value && !/\d/.test(value) ? value : '';
}

export function PackTile({
  name,
  packSizeFrom,
  price,
  mrp,
  unit,
  sellerLine,
  minQuantity,
  imageUrl,
  pictogram,
  showPictogram = true,
  quantity,
  onAdd,
  onIncrement,
  onDecrement,
  onPress,
  unavailable = false,
  width = 300,
  style,
  onSellerPress,
  accessory,
  layout = 'horizontal',
}: PackTileProps) {
  const compact = width < COMPACT_BELOW;
  const { currentLanguage } = useLanguage();
  const tr = (english: string) =>
    translationService.getCachedTranslationSync(english, currentLanguage as SupportedLanguage) ?? english;

  const [photo, setPhoto] = useState<'loading' | 'ok' | 'failed'>('loading');
  // Load a resized copy (about 2x the well) first; if that fails, try the original once.
  const [useOriginal, setUseOriginal] = useState(false);
  useEffect(() => {
    setPhoto('loading');
    setUseOriginal(false);
  }, [imageUrl]);
  const hasPhoto = !!imageUrl && /^https?:\/\//.test(imageUrl) && photo !== 'failed';
  const small = hasPhoto ? thumbUrl(imageUrl, layout === 'vertical' ? 240 : 208) : null;
  const photoUri = (useOriginal ? imageUrl : small) ?? imageUrl ?? '';
  const onPhotoError = () => {
    if (!useOriginal && small && small !== imageUrl) setUseOriginal(true);
    else setPhoto('failed');
  };

  const pack = parsePackSize(packSizeFrom || name, unit) ?? (packSizeFrom ? parsePackSize(name, null) : null);
  const packUnit = pack ? tr(UNIT_LABEL[pack.unit]) : '';
  const word = unitWord(unit);
  const perUnit = pricePerBaseUnit(price, pack);
  const hasMrp = typeof mrp === 'number' && isFinite(mrp) && mrp > price;
  const saving = hasMrp ? Math.round(((mrp as number) - price) * 100) / 100 : 0;
  const min = Math.max(1, Math.round(Number(minQuantity) || 1));
  const minLine = min > 1 ? tr(TEXTS.min).replace('{count}', word ? `${min} ${word}` : String(min)) : null;
  // A bare unit word ("pieces") is how the item is sold, not a size: "per piece".
  const sizeText = pack ? `${pack.value} ${packUnit}` : word ? `${tr(TEXTS.per)} ${singularUnit(word)}` : '';
  // The price shares its line with Add/stepper. When it would wrap there
  // ("₹4" / ".15"), it gets the full width and Add moves below it.
  const [stackBuy, setStackBuy] = useState(false);
  useEffect(() => {
    setStackBuy(false);
  }, [price, mrp, width]);
  const onPriceLayout = (e: { nativeEvent: { lines: unknown[] } }) => {
    if (!stackBuy && e.nativeEvent.lines.length > 1) setStackBuy(true);
  };

  const a11yLabel = [name, sizeText, formatRupees(price), sellerLine, minLine, unavailable ? tr(TEXTS.outOfStock) : null]
    .filter(Boolean)
    .join(', ');

  const thumb = (
    <View style={[styles.thumb, compact && styles.thumbCompact]} pointerEvents="none">
      {(!hasPhoto || photo !== 'ok') && (
        <Pictogram name={pictogram ?? pictogramFor(packSizeFrom || name)} size={compact ? 34 : 44} />
      )}
      {hasPhoto && (
        <Image
          source={{ uri: photoUri }}
          style={[styles.photo, photo !== 'ok' && styles.photoHidden]}
          resizeMode="contain"
          onLoad={() => setPhoto('ok')}
          onError={onPhotoError}
        />
      )}
    </View>
  );
  if (layout === 'vertical') {
    const perUnitText = perUnit ? `₹${perUnit.value}/${tr(perUnit.unit === 'l' ? 'L' : 'kg')}` : null;
    return (
      <View style={[styles.vTile, { width }, style]}>
        <Pressable
          onPress={onPress}
          android_ripple={{ color: SF.cream2 }}
          style={styles.vBody}
          accessibilityRole="button"
          accessibilityLabel={a11yLabel}
        >
          <View style={styles.vThumb} pointerEvents="none">
            {(!hasPhoto || photo !== 'ok') && (
              <Pictogram name={pictogram ?? pictogramFor(packSizeFrom || name)} size={44} />
            )}
            {hasPhoto && (
              <Image
                source={{ uri: photoUri }}
                style={[styles.photo, photo !== 'ok' && styles.photoHidden]}
                resizeMode="contain"
                onLoad={() => setPhoto('ok')}
                onError={onPhotoError}
              />
            )}
          </View>
          <Text style={styles.vName} numberOfLines={2}>
            {name}
          </Text>
          {(!!sizeText || !!perUnitText) && (
            <Text style={styles.vMeta} numberOfLines={2}>
              {!!sizeText && <Text style={styles.sizeStrong}>{sizeText}</Text>}
              {!!sizeText && !!perUnitText ? '  ' : ''}
              {perUnitText}
            </Text>
          )}
          {!!sellerLine &&
            (onSellerPress ? (
              <Pressable onPress={onSellerPress} hitSlop={LINK_SLOP} accessibilityRole="link" accessibilityLabel={sellerLine}>
                <Text style={[styles.vMeta, styles.sellerLink]} numberOfLines={2}>
                  {sellerLine}
                </Text>
              </Pressable>
            ) : (
              <Text style={styles.vMeta} numberOfLines={2}>
                {sellerLine}
              </Text>
            ))}
          {!!minLine && <Text style={styles.vMeta}>{minLine}</Text>}
          <View style={styles.vPriceRow}>
            <DisplayText style={styles.price}>{formatRupees(price)}</DisplayText>
            {hasMrp && <Text style={styles.mrp}>{formatRupees(mrp as number)}</Text>}
          </View>
          {hasMrp && saving > 0 && (
            <Text style={styles.save}>{tr(TEXTS.save).replace('{amount}', formatRupees(saving).slice(1))}</Text>
          )}
        </Pressable>
        {!!accessory && <View style={styles.vAccessory}>{accessory}</View>}
        <View style={styles.vAction}>
          <AddStepper
            fullWidth
            quantity={quantity}
            onAdd={onAdd}
            onIncrement={onIncrement}
            onDecrement={onDecrement}
            addLabel={tr(TEXTS.add)}
            increaseLabel={tr(TEXTS.increase)}
            decreaseLabel={tr(TEXTS.decrease)}
            quantityLabel={`${quantity} ${tr(TEXTS.inCart)}`}
            disabled={unavailable}
            unavailableLabel={tr(TEXTS.outOfStock)}
          />
        </View>
      </View>
    );
  }

  return (
    <View style={[styles.tile, { width }, style]}>
      <Pressable
        onPress={onPress}
        android_ripple={{ color: SF.cream2 }}
        style={styles.row}
        accessibilityRole="button"
        accessibilityLabel={a11yLabel}
      >
        {thumb}
        <View style={styles.body}>
          <Text style={styles.name} numberOfLines={2}>
            {name}
          </Text>
          {(!!sizeText || !!perUnit) && (
            <View style={styles.sizeRow}>
              {!!sizeText && <Text style={styles.sizeStrong}>{sizeText}</Text>}
              {!!perUnit && (
                <Text style={styles.sizeLine}>₹{perUnit.value}/{tr(perUnit.unit === 'l' ? 'L' : 'kg')}</Text>
              )}
            </View>
          )}
          {!!sellerLine &&
            (onSellerPress ? (
              <Pressable onPress={onSellerPress} hitSlop={LINK_SLOP} accessibilityRole="link" accessibilityLabel={sellerLine}>
                <Text style={[styles.meta, styles.sellerLink]} numberOfLines={1}>
                  {sellerLine}
                </Text>
              </Pressable>
            ) : (
              <Text style={styles.meta} numberOfLines={1}>
                {sellerLine}
              </Text>
            ))}
          {!!minLine && <Text style={styles.meta}>{minLine}</Text>}
          <View style={[styles.buyRow, (compact || stackBuy) && styles.buyRowCompact]}>
            <View style={styles.priceBox}>
              <View style={styles.priceRow}>
                <DisplayText style={styles.price} onTextLayout={onPriceLayout}>
                  {formatRupees(price)}
                </DisplayText>
                {hasMrp && <Text style={styles.mrp}>{formatRupees(mrp as number)}</Text>}
              </View>
              {hasMrp && saving > 0 && (
                <Text style={styles.save}>{tr(TEXTS.save).replace('{amount}', formatRupees(saving).slice(1))}</Text>
              )}
            </View>
          </View>
        </View>
      </Pressable>
      {!!accessory && <View style={[styles.accessory, compact && styles.accessoryCompact]}>{accessory}</View>}
      <AddStepper
        style={styles.stepper}
        quantity={quantity}
        onAdd={onAdd}
        onIncrement={onIncrement}
        onDecrement={onDecrement}
        addLabel={tr(TEXTS.add)}
        increaseLabel={tr(TEXTS.increase)}
        decreaseLabel={tr(TEXTS.decrease)}
        quantityLabel={`${quantity} ${tr(TEXTS.inCart)}`}
        disabled={unavailable}
        unavailableLabel={tr(TEXTS.outOfStock)}
      />
    </View>
  );
}

// Horizontal card (product owner's request): a large image well on the left,
// details on the right, Add / stepper at the bottom right. The well shows the
// seller's photo when it loads, otherwise the category pictogram.
const THUMB = 104;
const STEPPER_W = 124; // AddStepper: two 48dp buttons + the quantity
const THUMB_COMPACT = 76;
// Seller link: a 19dp text line; 15dp above and below makes a 48dp touch area
// inside the card without moving the layout.
const LINK_SLOP = { top: 15, bottom: 15, left: 4, right: 4 };
const styles = StyleSheet.create({
  tile: {},
  // Vertical card (two per row): image on top, details below, full-width Add at
  // the bottom. Cards in one row stretch to the same height; Add stays at the
  // bottom of each.
  vTile: {
    backgroundColor: SF.paper,
    borderWidth: 1,
    borderColor: SF.line,
    borderRadius: RADIUS.lg,
    overflow: 'hidden',
  },
  vBody: {
    flex: 1,
    padding: 8,
    paddingBottom: 4,
  },
  vThumb: {
    height: 96,
    borderRadius: RADIUS.md,
    backgroundColor: SF.cream,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    marginBottom: 8,
  },
  vName: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '600',
    color: SF.cocoa,
  },
  vMeta: {
    fontSize: 14,
    lineHeight: 19,
    color: SF.ink2,
    marginTop: 2,
  },
  vPriceRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    columnGap: 6,
    marginTop: 6,
  },
  vAccessory: {
    position: 'absolute',
    top: 12,
    right: 12,
  },
  vAction: {
    padding: 8,
    paddingTop: 4,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    padding: 10,
    paddingBottom: 12,
    borderRadius: RADIUS.lg,
    backgroundColor: SF.paper,
    borderWidth: 1,
    borderColor: SF.line,
    overflow: 'hidden',
  },
  thumb: {
    width: THUMB,
    height: THUMB,
    borderRadius: RADIUS.md,
    backgroundColor: SF.cream,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    marginRight: 12,
  },
  thumbCompact: {
    width: THUMB_COMPACT,
    height: THUMB_COMPACT,
    marginRight: 10,
  },
  // Compact: the price takes the full text width and Add sits on its own line below.
  buyRowCompact: {
    paddingRight: 0,
    minHeight: 0,
    marginBottom: 48,
  },
  accessory: {
    position: 'absolute',
    top: 12,
    left: 10 + THUMB - 40,
  },
  accessoryCompact: {
    left: 10 + THUMB_COMPACT - 40,
  },
  sellerLink: {
    color: SF.awning,
    textDecorationLine: 'underline',
  },
  photo: {
    position: 'absolute',
    top: 4,
    left: 4,
    right: 4,
    bottom: 4,
  },
  photoHidden: {
    opacity: 0,
  },
  body: {
    flex: 1,
    minWidth: 0,
  },
  name: {
    fontSize: 15.5,
    lineHeight: 21,
    fontWeight: '600',
    color: SF.cocoa,
  },
  // Pack size and per-kg price share one small line under the name.
  sizeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    columnGap: 8,
    marginTop: 3,
  },
  sizeStrong: {
    fontSize: 14,
    lineHeight: 19,
    fontWeight: '700',
    color: SF.awning,
  },
  sizeLine: {
    fontSize: 14,
    lineHeight: 19,
    color: SF.ink2,
  },
  meta: {
    fontSize: 14,
    lineHeight: 19,
    color: SF.ink2,
    marginTop: 2,
  },
  buyRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    marginTop: 6,
    paddingRight: STEPPER_W + 8, // the stepper sits at the row's right end
    minHeight: 40,
  },
  priceBox: {
    flex: 1,
  },
  priceRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
  },
  price: {
    fontSize: 20,
    lineHeight: 24,
    color: SF.cocoa,
    marginRight: 6,
  },
  mrp: {
    fontSize: 14,
    lineHeight: 18,
    color: SF.ink2,
    textDecorationLine: 'line-through',
  },
  save: {
    fontSize: 14,
    lineHeight: 19,
    fontWeight: '700',
    color: SF.save,
    marginTop: 2,
  },
  // Bottom-right of the card, level with the price line.
  stepper: {
    position: 'absolute',
    right: 10,
    bottom: 12,
  },
});

export default PackTile;
