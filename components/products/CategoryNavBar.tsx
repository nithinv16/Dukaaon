/**
 * CategoryNavBar - two-tier horizontal category navigation for product browsing.
 *
 * Replaces the vertical accordion sidebar that used to occupy 25% of the screen
 * width on the product list. That sidebar had a few problems this component is
 * built to avoid:
 *
 *   - At 25% width, category labels rendered at 12px with numberOfLines={2} and
 *     still truncated ("Snacks & Packaged Foods"). Pills size to their content,
 *     so labels stay readable.
 *   - Expanding a category pushed the rest of the list down, so the product grid
 *     jumped under the user's thumb. The two rows here have fixed heights, so
 *     nothing below them ever moves.
 *   - Every category could be expanded at once inside a narrow scrolling column.
 *     Here only the selected category's children are shown, always in the same
 *     place.
 *   - Tapping a parent both selected it and toggled expansion, so peeking at
 *     children triggered a refetch. Selection is now a single explicit action per
 *     row.
 *
 * Layout is two independently scrollable rows:
 *
 *   [ All | Groceries | Beverages | Snacks & Packaged Foods | ... ]   <- tier 1
 *   [ All Groceries | Rice & Grains | Pulses & Beans | ... ]          <- tier 2
 *
 * Tier 1 is a filled pill (primary emphasis), tier 2 a tinted outline chip
 * (secondary). Keeping the two tiers visually distinct is what lets someone tell
 * at a glance which level they are filtering at.
 */

import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  LayoutChangeEvent,
  NativeScrollEvent,
  NativeSyntheticEvent,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';

// Layout constants live in their own module so the loading skeleton and the host
// screen can use them without importing this component. See categoryNavMetrics.ts.
import {
  ALL_CATEGORIES_KEY,
  CATEGORY_ROW_HEIGHT,
  SUBCATEGORY_ROW_HEIGHT,
  getCategoryNavHeight,
} from './categoryNavMetrics';
import { SF } from '../../constants/shopfront';

export {
  ALL_CATEGORIES_KEY,
  CATEGORY_ROW_HEIGHT,
  SUBCATEGORY_ROW_HEIGHT,
  getCategoryNavHeight,
};

const COLORS = {
  primary: SF.awning,
  primaryTint: SF.cream,
  surface: SF.paper,
  border: SF.line,
  text: SF.ink,
  textMuted: SF.ink2,
  countBg: SF.wash,
  countBgSelected: 'rgba(255,255,255,0.25)',
};

/** Distance in px over which the edge fade ramps in. */
const FADE_RAMP = 12;
const FADE_WIDTH = 28;

export interface NavCategory {
  id: string;
  name: string;
  /**
   * Subcategory *names*, not ids. The product query filters on the free-text
   * `products.subcategory` column, so names are what the caller needs back.
   */
  subcategories?: string[];
  /** Optional product count, rendered as a badge when `showCounts` is set. */
  count?: number;
}

export interface CategoryNavBarProps {
  categories: NavCategory[];
  /** Selected category id, or ALL_CATEGORIES_KEY. */
  selectedCategoryId: string | null;
  /** Selected subcategory name, or null for "all of this category". */
  selectedSubcategory: string | null;
  onSelectCategory: (categoryId: string) => void;
  onSelectSubcategory: (subcategory: string | null) => void;
  /** Localisation hook from the host screen. Identity by default. */
  translateLabel?: (text: string, isCategory: boolean) => string;
  showCounts?: boolean;
  /** Per-subcategory counts, keyed by subcategory name. */
  subcategoryCounts?: Record<string, number>;
  allLabel?: string;
}

// ---------------------------------------------------------------------------
// PillRow - one scrollable row, shared by both tiers.
// ---------------------------------------------------------------------------

interface PillItem {
  key: string;
  label: string;
  count?: number;
}

interface PillRowProps {
  items: PillItem[];
  selectedKey: string;
  onSelect: (key: string) => void;
  variant: 'category' | 'subcategory';
  height: number;
  showCounts: boolean;
  /**
   * When this value changes the row scrolls back to the start. Used so that
   * switching category resets the subcategory row instead of leaving it parked
   * mid-scroll from the previous category.
   */
  resetSignal?: string;
  accessibilityLabel: string;
}

const PillRow = memo(function PillRow({
  items,
  selectedKey,
  onSelect,
  variant,
  height,
  showCounts,
  resetSignal,
  accessibilityLabel,
}: PillRowProps) {
  const scrollRef = useRef<ScrollView>(null);
  const scrollX = useRef(new Animated.Value(0)).current;

  // Measured geometry. Kept in refs because it must not trigger re-renders on
  // every layout pass; only `maxScroll` (which gates the fade interpolation) is
  // promoted to state, and it settles after the first layout.
  const pillLayouts = useRef<Record<string, { x: number; width: number }>>({});
  const contentWidth = useRef(0);
  const viewportWidth = useRef(0);
  const [maxScroll, setMaxScroll] = useState(0);

  const recomputeMaxScroll = useCallback(() => {
    const next = Math.max(0, contentWidth.current - viewportWidth.current);
    setMaxScroll(prev => (Math.abs(prev - next) > 1 ? next : prev));
  }, []);

  const handleContentSizeChange = useCallback(
    (w: number) => {
      contentWidth.current = w;
      recomputeMaxScroll();
    },
    [recomputeMaxScroll]
  );

  const handleLayout = useCallback(
    (e: LayoutChangeEvent) => {
      viewportWidth.current = e.nativeEvent.layout.width;
      recomputeMaxScroll();
    },
    [recomputeMaxScroll]
  );

  // Tracks which key the row has already scrolled to, so a re-measure does not
  // yank the row around while the user is scrolling it by hand.
  const centeredKeyRef = useRef<string | null>(null);

  const centerOnSelected = useCallback(() => {
    if (!viewportWidth.current) return;

    const layout = pillLayouts.current[selectedKey];
    if (!layout) return;

    if (centeredKeyRef.current === selectedKey) return;
    centeredKeyRef.current = selectedKey;

    const centered = layout.x + layout.width / 2 - viewportWidth.current / 2;
    const target = Math.max(0, Math.min(centered, maxScroll));
    scrollRef.current?.scrollTo({ x: target, animated: true });
  }, [selectedKey, maxScroll]);

  const handlePillLayout = useCallback(
    (key: string) => (e: LayoutChangeEvent) => {
      const { x, width } = e.nativeEvent.layout;
      pillLayouts.current[key] = { x, width };

      // Centering is driven from measured geometry, and the effect below can run
      // before the selected pill has been laid out. Re-attempting here closes
      // that race, which otherwise left the active pill off screen on a cold
      // mount - exactly the case where orientation matters most.
      if (key === selectedKey) centerOnSelected();
    },
    [selectedKey, centerOnSelected]
  );

  const handleScroll = useMemo(
    () =>
      Animated.event<NativeSyntheticEvent<NativeScrollEvent>>(
        [{ nativeEvent: { contentOffset: { x: scrollX } } }],
        { useNativeDriver: true }
      ),
    [scrollX]
  );

  // Bring the active pill into view.
  //
  // Without this, arriving on a category deep in the list leaves its pill off
  // screen: the row looks like it has no selection and the user cannot tell where
  // they are. Centering works from measured geometry rather than FlatList's
  // scrollToIndex because pill widths vary with label length, so there is no
  // fixed item layout to hand it.
  //
  // Selection changed, so allow one more scroll for the new key.
  useEffect(() => {
    centeredKeyRef.current = null;
    centerOnSelected();
  }, [selectedKey, centerOnSelected]);

  // Reset to the start when the parent selection changes.
  useEffect(() => {
    if (resetSignal === undefined) return;
    pillLayouts.current = {};
    centeredKeyRef.current = null;
    scrollRef.current?.scrollTo({ x: 0, animated: false });
  }, [resetSignal]);

  const leftFadeOpacity = useMemo(
    () =>
      scrollX.interpolate({
        inputRange: [0, FADE_RAMP],
        outputRange: [0, 1],
        extrapolate: 'clamp',
      }),
    [scrollX]
  );

  // Only meaningful once we know the row actually overflows; below that there is
  // nothing to scroll to and the fade would be a false affordance.
  const rightFadeOpacity = useMemo(() => {
    if (maxScroll <= 0) return null;
    return scrollX.interpolate({
      inputRange: [Math.max(0, maxScroll - FADE_RAMP), maxScroll],
      outputRange: [1, 0],
      extrapolate: 'clamp',
    });
  }, [scrollX, maxScroll]);

  const isCategory = variant === 'category';

  return (
    <View style={[styles.rowWrapper, { height }]}>
      {/* Animated.ScrollView (not plain ScrollView): handleScroll is an
          Animated.event with useNativeDriver: true, which must be attached to an
          animated component. On a plain ScrollView it is passed through as an
          object, and RN's scroll handler then throws
          "_this.props.onScroll is not a function (it is Object)". */}
      <Animated.ScrollView
        ref={scrollRef}
        horizontal
        showsHorizontalScrollIndicator={false}
        onScroll={handleScroll}
        scrollEventThrottle={16}
        onContentSizeChange={handleContentSizeChange}
        onLayout={handleLayout}
        contentContainerStyle={styles.rowContent}
        accessibilityRole="tablist"
        accessibilityLabel={accessibilityLabel}
        // Keeps a partially-visible pill from being left clipped at the edge.
        decelerationRate="fast"
      >
        {items.map(item => {
          const selected = item.key === selectedKey;
          return (
            <Pressable
              key={item.key}
              onLayout={handlePillLayout(item.key)}
              onPress={() => onSelect(item.key)}
              // Pills are 34-36px tall for visual density; hitSlop lifts the
              // real touch target to the 44px minimum.
              hitSlop={{ top: 6, bottom: 6, left: 2, right: 2 }}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              accessibilityLabel={
                item.count !== undefined && showCounts
                  ? `${item.label}, ${item.count} products`
                  : item.label
              }
              style={({ pressed }) => [
                isCategory ? styles.categoryPill : styles.subcategoryChip,
                selected &&
                  (isCategory ? styles.categoryPillSelected : styles.subcategoryChipSelected),
                pressed && styles.pillPressed,
              ]}
            >
              <Text
                numberOfLines={1}
                style={[
                  isCategory ? styles.categoryLabel : styles.subcategoryLabel,
                  selected &&
                    (isCategory ? styles.categoryLabelSelected : styles.subcategoryLabelSelected),
                ]}
              >
                {item.label}
              </Text>

              {showCounts && item.count !== undefined && (
                <View
                  style={[
                    styles.countBadge,
                    selected && isCategory && styles.countBadgeOnPrimary,
                  ]}
                >
                  <Text
                    style={[
                      styles.countText,
                      selected && isCategory && styles.countTextOnPrimary,
                    ]}
                  >
                    {item.count}
                  </Text>
                </View>
              )}
            </Pressable>
          );
        })}
      </Animated.ScrollView>

      {/* Edge fades: the only cue that a horizontal row continues past the
          viewport. pointerEvents none so they never intercept a tap. */}
      <Animated.View
        pointerEvents="none"
        style={[styles.fade, styles.fadeLeft, { opacity: leftFadeOpacity }]}
      >
        <LinearGradient
          colors={['rgba(255,255,255,1)', 'rgba(255,255,255,0)']}
          start={{ x: 0, y: 0.5 }}
          end={{ x: 1, y: 0.5 }}
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>

      {rightFadeOpacity !== null && (
        <Animated.View
          pointerEvents="none"
          style={[styles.fade, styles.fadeRight, { opacity: rightFadeOpacity }]}
        >
          <LinearGradient
            colors={['rgba(255,255,255,0)', 'rgba(255,255,255,1)']}
            start={{ x: 0, y: 0.5 }}
            end={{ x: 1, y: 0.5 }}
            style={StyleSheet.absoluteFill}
          />
        </Animated.View>
      )}
    </View>
  );
});

// ---------------------------------------------------------------------------
// CategoryNavBar
// ---------------------------------------------------------------------------

const identity = (text: string) => text;

const CategoryNavBar: React.FC<CategoryNavBarProps> = ({
  categories,
  selectedCategoryId,
  selectedSubcategory,
  onSelectCategory,
  onSelectSubcategory,
  translateLabel,
  showCounts = false,
  subcategoryCounts,
  allLabel = 'All',
}) => {
  const label = translateLabel ?? identity;

  const activeCategoryKey = selectedCategoryId ?? ALL_CATEGORIES_KEY;

  const activeCategory = useMemo(
    () => categories.find(c => c.id === activeCategoryKey) ?? null,
    [categories, activeCategoryKey]
  );

  const categoryItems = useMemo<PillItem[]>(() => {
    const items: PillItem[] = [
      { key: ALL_CATEGORIES_KEY, label: allLabel },
    ];
    categories.forEach(c => {
      // A category list built from live data can legitimately already contain an
      // "all" entry (the seller-inventory view synthesises one). Skip it rather
      // than render two.
      if (c.id === ALL_CATEGORIES_KEY) return;
      items.push({ key: c.id, label: label(c.name, true), count: c.count });
    });
    return items;
  }, [categories, label, allLabel]);

  // Memoised so the `?? []` fallback does not hand a fresh array to the
  // subcategoryItems memo on every render.
  const subcategoryNames = useMemo(
    () => activeCategory?.subcategories ?? [],
    [activeCategory]
  );
  const hasSubcategoryRow = activeCategoryKey !== ALL_CATEGORIES_KEY && subcategoryNames.length > 0;

  const subcategoryItems = useMemo<PillItem[]>(() => {
    if (!hasSubcategoryRow || !activeCategory) return [];
    return [
      // Explicit escape hatch back to the whole category. The old sidebar had no
      // equivalent, so once you drilled into a subcategory the only way back out
      // was the OS back button.
      { key: ALL_CATEGORIES_KEY, label: `${allLabel} ${label(activeCategory.name, true)}` },
      ...subcategoryNames.map(name => ({
        key: name,
        label: label(name, false),
        count: subcategoryCounts?.[name],
      })),
    ];
  }, [hasSubcategoryRow, activeCategory, subcategoryNames, label, allLabel, subcategoryCounts]);

  const handleCategorySelect = useCallback(
    (key: string) => {
      if (key === activeCategoryKey) return;
      onSelectCategory(key);
    },
    [activeCategoryKey, onSelectCategory]
  );

  const handleSubcategorySelect = useCallback(
    (key: string) => {
      const next = key === ALL_CATEGORIES_KEY ? null : key;
      if (next === selectedSubcategory) return;
      onSelectSubcategory(next);
    },
    [selectedSubcategory, onSelectSubcategory]
  );

  return (
    <View style={styles.container}>
      <PillRow
        items={categoryItems}
        selectedKey={activeCategoryKey}
        onSelect={handleCategorySelect}
        variant="category"
        height={CATEGORY_ROW_HEIGHT}
        showCounts={showCounts}
        accessibilityLabel="Product categories"
      />

      {hasSubcategoryRow && (
        <>
          <View style={styles.rowDivider} />
          <PillRow
            items={subcategoryItems}
            selectedKey={selectedSubcategory ?? ALL_CATEGORIES_KEY}
            onSelect={handleSubcategorySelect}
            variant="subcategory"
            height={SUBCATEGORY_ROW_HEIGHT}
            showCounts={showCounts}
            resetSignal={activeCategoryKey}
            accessibilityLabel={`Subcategories of ${activeCategory?.name ?? ''}`}
          />
        </>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    backgroundColor: COLORS.surface,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.border,
  },
  rowWrapper: {
    justifyContent: 'center',
    position: 'relative',
  },
  rowContent: {
    alignItems: 'center',
    paddingHorizontal: 12,
  },
  rowDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: COLORS.border,
    marginHorizontal: 12,
  },

  // Tier 1: filled pill.
  categoryPill: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 36,
    maxWidth: 200,
    paddingHorizontal: 14,
    marginRight: 8,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surface,
  },
  categoryPillSelected: {
    backgroundColor: COLORS.primary,
    borderColor: COLORS.primary,
  },
  categoryLabel: {
    fontSize: 14,
    fontWeight: '500',
    color: COLORS.text,
  },
  categoryLabelSelected: {
    color: COLORS.surface,
    fontWeight: '700',
  },

  // Tier 2: tinted outline chip, deliberately lighter than tier 1.
  subcategoryChip: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 30,
    maxWidth: 200,
    paddingHorizontal: 12,
    marginRight: 8,
    borderRadius: 15,
    borderWidth: 1,
    borderColor: 'transparent',
    backgroundColor: 'transparent',
  },
  subcategoryChipSelected: {
    backgroundColor: COLORS.primaryTint,
    borderColor: COLORS.primary,
  },
  subcategoryLabel: {
    fontSize: 13,
    fontWeight: '400',
    color: COLORS.textMuted,
  },
  subcategoryLabelSelected: {
    color: COLORS.primary,
    fontWeight: '600',
  },

  pillPressed: {
    opacity: 0.65,
  },

  countBadge: {
    marginLeft: 6,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 9,
    backgroundColor: COLORS.countBg,
    minWidth: 18,
    alignItems: 'center',
  },
  countBadgeOnPrimary: {
    backgroundColor: COLORS.countBgSelected,
  },
  countText: {
    fontSize: 10,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  countTextOnPrimary: {
    color: COLORS.surface,
  },

  fade: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: FADE_WIDTH,
  },
  fadeLeft: {
    left: 0,
  },
  fadeRight: {
    right: 0,
  },
});

export default memo(CategoryNavBar);
