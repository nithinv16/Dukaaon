/**
 * Layout metrics for CategoryNavBar.
 *
 * Separated from the component (no React or native imports) for two reasons:
 *
 *  1. The browse screen positions its scrolling content directly below the bar
 *     and needs the exact height to compute paddingTop. Deriving it from these
 *     constants avoids an onLayout round-trip, which would land a frame late and
 *     visibly shift the product grid on mount.
 *
 *  2. The loading skeleton needs the same numbers. Importing the component to get
 *     them would drag expo-linear-gradient and friends into anything that only
 *     wanted a placeholder.
 */

export const CATEGORY_ROW_HEIGHT = 52;
export const SUBCATEGORY_ROW_HEIGHT = 44;

/** Sentinel key for the "no category filter" pill. */
export const ALL_CATEGORIES_KEY = 'all';

/**
 * Total height of the bar, so callers can offset content correctly whether or not
 * the subcategory row is present.
 */
export function getCategoryNavHeight(hasSubcategoryRow: boolean): number {
  return CATEGORY_ROW_HEIGHT + (hasSubcategoryRow ? SUBCATEGORY_ROW_HEIGHT : 0);
}
