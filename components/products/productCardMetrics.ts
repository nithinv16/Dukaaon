/**
 * Shared layout metrics for the product card and its loading placeholder.
 *
 * These live in their own module, with no React or native imports, so that the
 * skeleton can stay dimensionally in step with the real card without importing
 * it. Importing OptimizedProductCard directly would drag in LanguageContext and
 * therefore AsyncStorage, which pulls native dependencies into any test that only
 * wanted a placeholder.
 *
 * EQUAL CARD HEIGHTS
 *
 * The regions below are MINIMUM heights (the card uses minHeight, not height),
 * so text can grow with the app's text-size setting and longer translations
 * without being clipped. Two cards in a row still line up: a FlatList column
 * row stretches both items to the taller one, and the action zone is pushed to
 * the bottom of the card (marginTop: 'auto'), so the Add buttons stay level.
 * The category grid does not use getItemLayout, so variable heights are safe.
 */
export const CARD_IMAGE_HEIGHT = 120;

/** Brand line (min height). Empty for products with no brand, but still occupies its row. */
export const ROW_BRAND = 18;
/** Product name: two lines at lineHeight 20. */
export const ROW_NAME = 40;
/** Price plus its unit basis. */
export const ROW_PRICE = 26;
/** MOQ, or a blocking stock constraint. */
export const ROW_META = 19;
/** Seller business name. */
export const ROW_SELLER = 19;
/** Stepper (44dp) + Add (44dp), or the in-cart control, or the disabled out-of-stock button. */
export const ACTION_ZONE = 96;

export const INFO_PADDING = 10;
export const INFO_GAP = 3;

/** Number of INFO_GAP-sized gaps between the six info regions. */
const INFO_GAP_COUNT = 5;

export const PRODUCT_CARD_HEIGHT =
  CARD_IMAGE_HEIGHT +
  INFO_PADDING * 2 +
  ROW_BRAND +
  ROW_NAME +
  ROW_PRICE +
  ROW_META +
  ROW_SELLER +
  ACTION_ZONE +
  INFO_GAP * INFO_GAP_COUNT;
