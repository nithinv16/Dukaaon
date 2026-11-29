/**
 * CategoryScreenSkeleton - loading placeholder for the product browse screen.
 *
 * Mirrors the real layout: a horizontal category pill row, a subcategory chip
 * row, the filter row, then a two-column product grid. Keeping the shapes and
 * heights aligned with the live screen is what stops the content visibly
 * jumping when the skeleton is swapped out.
 *
 * The previous version rendered a 25% vertical sidebar. That sidebar no longer
 * exists (it was replaced by CategoryNavBar), and the branch that selected it was
 * unreachable anyway: the only call site passed `showSidebar`, which is not a
 * prop this component accepts, so `shouldShowWholesalerView` always fell back to
 * its default.
 */

import React from 'react';
import { View, StyleSheet, Dimensions } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import {
  CATEGORY_ROW_HEIGHT,
  SUBCATEGORY_ROW_HEIGHT,
} from '../products/categoryNavMetrics';
import { CARD_IMAGE_HEIGHT } from '../products/productCardMetrics';

const { width } = Dimensions.get('window');

const GRID_PADDING = 8;
const CARD_GAP = 10;
const CARD_WIDTH = (width - GRID_PADDING * 2 - CARD_GAP) / 2;

const SkeletonItem = ({
  width: itemWidth,
  height,
  radius = 4,
}: {
  width: number | `${number}%`;
  height: number;
  radius?: number;
}) => (
  <View style={[styles.skeletonItem, { width: itemWidth, height, borderRadius: radius }]}>
    <LinearGradient
      colors={['#f0f0f0', '#e4e4e4', '#f0f0f0']}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 0 }}
      style={styles.gradient}
    />
  </View>
);

const CategoryScreenSkeleton: React.FC = () => (
  <View style={styles.container}>
    {/* Category pill row */}
    <View style={[styles.pillRow, { height: CATEGORY_ROW_HEIGHT }]}>
      {[72, 96, 84, 110].map((w, i) => (
        <SkeletonItem key={i} width={w} height={36} radius={18} />
      ))}
    </View>

    {/* Subcategory chip row */}
    <View style={[styles.pillRow, { height: SUBCATEGORY_ROW_HEIGHT }]}>
      {[88, 70, 92, 64].map((w, i) => (
        <SkeletonItem key={i} width={w} height={30} radius={15} />
      ))}
    </View>

    {/* Filter / Sort / Brand row */}
    <View style={styles.filterBar}>
      <SkeletonItem width={80} height={28} radius={14} />
      <SkeletonItem width={64} height={28} radius={14} />
      <SkeletonItem width={72} height={28} radius={14} />
    </View>

    {/* Two-column product grid */}
    <View style={styles.productsGrid}>
      {Array.from({ length: 6 }, (_, i) => (
        <View key={i} style={[styles.productCard, { width: CARD_WIDTH }]}>
          <SkeletonItem width={CARD_WIDTH} height={CARD_IMAGE_HEIGHT} radius={0} />
          <View style={styles.productInfo}>
            <SkeletonItem width="40%" height={10} />
            <SkeletonItem width="90%" height={13} />
            <SkeletonItem width="65%" height={13} />
            <SkeletonItem width="45%" height={18} />
            <SkeletonItem width="55%" height={11} />
            <SkeletonItem width="100%" height={40} radius={12} />
          </View>
        </View>
      ))}
    </View>
  </View>
);

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#fff',
  },
  pillRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    gap: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#E5E7EB',
  },
  filterBar: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 44,
    paddingHorizontal: 12,
    gap: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#E5E7EB',
  },
  productsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    padding: GRID_PADDING,
    gap: CARD_GAP,
  },
  productCard: {
    backgroundColor: '#fff',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#EEEEEE',
    overflow: 'hidden',
  },
  productInfo: {
    padding: 10,
    gap: 5,
  },
  skeletonItem: {
    overflow: 'hidden',
    backgroundColor: '#f0f0f0',
  },
  gradient: {
    flex: 1,
  },
});

export default CategoryScreenSkeleton;
