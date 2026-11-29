/**
 * Best image for a category, from images Dukaaon already has.
 *
 * Order: the category's own `image_url` in the database, then the closest
 * match among the bundled category images and the photos in the
 * `category-images` storage bucket, then the generic "more" image.
 *
 * Most top-level categories (Rice & Grains, Dal & Pulses, Oil & Ghee, ...)
 * have no `image_url` in the database (checked Nov 2026), which is why they
 * all used to fall back to the same "more" picture. Uploading an image_url
 * for a category in the database overrides this mapping.
 */
import type { ImageSourcePropType } from 'react-native';
import { supabase } from '../services/supabase/supabase';

const LOCAL = {
  beverages: require('../assets/images/categories/beverages.png'),
  flour: require('../assets/images/categories/flour.png'),
  groceries: require('../assets/images/categories/groceries.png'),
  household: require('../assets/images/categories/household.png'),
  more: require('../assets/images/categories/more.png'),
  personalCare: require('../assets/images/categories/personal-care.png'),
  snacks: require('../assets/images/categories/snacks.png'),
  grains: require('../assets/images/products/wheat.jpg'),
};

/** Paths inside the public `category-images` bucket. */
const REMOTE = {
  babyCare: 'categories-icon/baby_care_mir4c99i13mb2.png',
  dairy: 'categories-icon/Dairy Products.webp',
  electronics: 'categories-icon/Electronics.png',
  gifts: 'categories-icon/gift items.png',
  staples: 'categories-icon/groceries.png',
  homeCare: 'categories-icon/Home Care.png',
  packaged: 'categories-icon/packaged foods.png',
  personalCare: 'categories-icon/Personal care.png',
  snacksDrinks: 'categories-icon/Snacks & Beverages.png',
  stationery: 'categories-icon/Stationery.png',
  shampoo: 'sub-categories/Shampoo.png',
  spices: 'sub-categories/Vegetable Pickle.png',
};

type Source = { local: keyof typeof LOCAL } | { remote: keyof typeof REMOTE };

// First match wins, so specific rules come before broad ones.
const RULES: [RegExp, Source][] = [
  [/baby/i, { remote: 'babyCare' }],
  [/dairy|milk|paneer|curd|butter|cheese/i, { remote: 'dairy' }],
  [/electronic|mobile|battery|bulb|electrical/i, { remote: 'electronics' }],
  [/gift|toy/i, { remote: 'gifts' }],
  [/station|book|pen|school/i, { remote: 'stationery' }],
  [/shampoo|hair/i, { remote: 'shampoo' }],
  [/masala|spice|pickle|achar/i, { remote: 'spices' }],
  [/atta|wheat|flour|maida|sooji|rava|besan/i, { local: 'flour' }],
  [/rice|grain|millet|poha|aval/i, { local: 'grains' }],
  [/dal|pulse|chana|gram|rajma|sugar|salt|jaggery|\bgur\b|\boil\b|ghee|staple|kirana|groceries|grocery/i, { remote: 'staples' }],
  [/tea|coffee|drink|beverage|juice|water|soda/i, { local: 'beverages' }],
  [/biscuit|cookie|snack|namkeen|chips|chocolate|sweet|confection/i, { remote: 'snacksDrinks' }],
  [/packet|packaged|instant|noodle|ready|breakfast|food/i, { remote: 'packaged' }],
  [/home.?care|household|clean|wash|detergent|kitchen|pooja/i, { local: 'household' }],
  [/soap|personal|beauty|cosmetic|health|hygiene|care/i, { local: 'personalCare' }],
];

const remoteUrlCache = new Map<string, string>();
function remoteUrl(path: string): string {
  let url = remoteUrlCache.get(path);
  if (!url) {
    url = supabase.storage.from('category-images').getPublicUrl(path).data.publicUrl;
    remoteUrlCache.set(path, url);
  }
  return url;
}

export interface CategoryLike {
  name?: string | null;
  slug?: string | null;
  image_url?: string | null;
}

/** Image source for a category (never null: falls back to the "more" image). */
export function categoryImageSource(category: CategoryLike, englishName?: string | null): ImageSourcePropType {
  const own = (category.image_url ?? '').trim();
  if (/^https?:\/\//.test(own)) return { uri: own };
  const text = `${category.slug ?? ''} ${englishName ?? ''} ${category.name ?? ''}`;
  for (const [pattern, source] of RULES) {
    if (pattern.test(text)) {
      return 'local' in source ? LOCAL[source.local] : { uri: remoteUrl(REMOTE[source.remote]) };
    }
  }
  return LOCAL.more;
}

/** The "All categories" tile. */
export const ALL_CATEGORIES_IMAGE = LOCAL.more;
