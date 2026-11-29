/**
 * CategoryRail: the left rail of the category screen (DESIGN.md, mockup
 * "Category, in Hindi"). An 84dp column of sub-categories, each an image well
 * with its label underneath. The active item has an awning label, a cream well
 * and a 4dp awning bar on the rail's right edge.
 *
 * On narrow phones or at large text sizes the screen passes `layout="strip"`:
 * the same items become one horizontal row of chips above the product grid, so
 * the two product columns get the full screen width.
 *
 * Presentational only: the screen decides what the items are and what a tap does.
 */
import React, { memo, useEffect, useRef } from 'react';
import {
  Image,
  ImageSourcePropType,
  LayoutChangeEvent,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { MIN_TOUCH, RADIUS, SF } from '../../constants/shopfront';
import { useReducedMotion } from '../../hooks/useReducedMotion';

export const CATEGORY_RAIL_WIDTH = 84;

export interface CategoryRailItem {
  key: string;
  label: string;
  image: ImageSourcePropType;
  /** Child rows (e.g. a seller category's sub-categories) get a smaller well. */
  nested?: boolean;
}

interface CategoryRailProps {
  items: CategoryRailItem[];
  selectedKey: string | null;
  onSelect: (key: string) => void;
  /** Space kept free at the bottom for the floating nav and cart bar. */
  bottomInset?: number;
  accessibilityLabel?: string;
  /** 'rail' (default): 84dp left column. 'strip': horizontal chips above the grid. */
  layout?: 'rail' | 'strip';
}

function CategoryRailBase({ items, selectedKey, onSelect, bottomInset = 190, accessibilityLabel, layout = 'rail' }: CategoryRailProps) {
  const isStrip = layout === 'strip';
  const scrollRef = useRef<ScrollView>(null);
  const offsets = useRef<Record<string, number>>({});
  const scrolledTo = useRef<string | null>(null);
  const reducedMotion = useReducedMotion();

  // Keep the active item in view when it changes (e.g. arriving on a sub-category).
  const reveal = (key: string | null) => {
    if (!key || scrolledTo.current === key) return;
    const y = offsets.current[key];
    if (y === undefined) return;
    scrolledTo.current = key;
    scrollRef.current?.scrollTo(
      isStrip
        ? { x: Math.max(0, y - 24), animated: !reducedMotion }
        : { y: Math.max(0, y - 96), animated: !reducedMotion }
    );
  };

  useEffect(() => {
    reveal(selectedKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedKey]);

  const onItemLayout = (key: string) => (e: LayoutChangeEvent) => {
    offsets.current[key] = isStrip ? e.nativeEvent.layout.x : e.nativeEvent.layout.y;
    if (key === selectedKey) reveal(key);
  };

  if (isStrip) {
    return (
      <View style={styles.strip} accessibilityLabel={accessibilityLabel}>
        <ScrollView
          ref={scrollRef}
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.stripContent}
        >
          {items.map((item) => {
            const active = item.key === selectedKey;
            return (
              <Pressable
                key={item.key}
                onLayout={onItemLayout(item.key)}
                onPress={() => onSelect(item.key)}
                android_ripple={{ color: SF.cream2 }}
                style={[styles.chip, active ? styles.chipActive : styles.chipIdle]}
                accessibilityRole="button"
                accessibilityLabel={item.label}
                accessibilityState={{ selected: active }}
              >
                <Image source={item.image} style={styles.chipImage} resizeMode="contain" accessible={false} />
                <Text style={[styles.chipLabel, active && styles.labelActive]} numberOfLines={1}>
                  {item.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>
    );
  }

  return (
    <View style={styles.rail} accessibilityLabel={accessibilityLabel}>
      <ScrollView
        ref={scrollRef}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[styles.content, { paddingBottom: bottomInset }]}
      >
        {items.map((item) => {
          const active = item.key === selectedKey;
          return (
            <Pressable
              key={item.key}
              onLayout={onItemLayout(item.key)}
              onPress={() => onSelect(item.key)}
              android_ripple={{ color: SF.cream2 }}
              style={styles.item}
              accessibilityRole="button"
              accessibilityLabel={item.label}
              accessibilityState={{ selected: active }}
            >
              <View
                style={[
                  styles.well,
                  item.nested && styles.wellNested,
                  active ? styles.wellActive : styles.wellIdle,
                ]}
              >
                <Image
                  source={item.image}
                  style={item.nested ? styles.imageNested : styles.image}
                  resizeMode="contain"
                  accessible={false}
                />
              </View>
              <Text style={[styles.label, active && styles.labelActive]} numberOfLines={3}>
                {item.label}
              </Text>
              {active && <View style={styles.activeBar} pointerEvents="none" />}
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

export const CategoryRail = memo(CategoryRailBase);
export default CategoryRail;

const WELL = 52;

const styles = StyleSheet.create({
  rail: {
    width: CATEGORY_RAIL_WIDTH,
    borderRightWidth: 1,
    borderRightColor: SF.line,
    backgroundColor: SF.paper,
  },
  content: {
    paddingTop: 18,
  },
  item: {
    minHeight: MIN_TOUCH,
    alignItems: 'center',
    paddingTop: 8,
    paddingBottom: 10,
    paddingHorizontal: 4,
  },
  well: {
    width: WELL,
    height: WELL,
    borderRadius: RADIUS.lg,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    marginBottom: 5,
  },
  wellNested: {
    width: 40,
    height: 40,
    borderRadius: RADIUS.md,
  },
  wellIdle: {
    backgroundColor: SF.wash,
  },
  wellActive: {
    backgroundColor: SF.cream,
  },
  image: {
    width: 42,
    height: 42,
    borderRadius: RADIUS.sm,
  },
  imageNested: {
    width: 32,
    height: 32,
    borderRadius: 8,
  },
  label: {
    fontSize: 14,
    lineHeight: 19,
    fontWeight: '600',
    color: SF.ink,
    textAlign: 'center',
  },
  labelActive: {
    color: SF.awning,
  },
  strip: {
    borderBottomWidth: 1,
    borderBottomColor: SF.line,
    backgroundColor: SF.paper,
  },
  stripContent: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 8,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: MIN_TOUCH,
    maxWidth: 220,
    paddingLeft: 6,
    paddingRight: 14,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
    borderWidth: 1.5,
    overflow: 'hidden',
  },
  chipIdle: {
    backgroundColor: SF.wash,
    borderColor: SF.wash,
  },
  chipActive: {
    backgroundColor: SF.cream,
    borderColor: SF.awning,
  },
  chipImage: {
    width: 32,
    height: 32,
    borderRadius: 16,
    marginRight: 8,
  },
  chipLabel: {
    flexShrink: 1,
    fontSize: 14,
    lineHeight: 19,
    fontWeight: '600',
    color: SF.ink,
  },
  activeBar: {
    position: 'absolute',
    right: -1,
    top: 14,
    bottom: 14,
    width: 4,
    borderTopLeftRadius: 4,
    borderBottomLeftRadius: 4,
    backgroundColor: SF.awning,
  },
});
