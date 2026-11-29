import type { BundledTranslations } from './types';
import { commonTranslations } from './common';
import { authTranslations } from './auth';
import { discoveryTranslations } from './discovery';
import { purchaseTranslations } from './purchase';
import { ordersTranslations } from './orders';
import { accountTranslations } from './account';
import { assistTranslations } from './assist';
import { stockTranslations } from './stock';
import { catalogTranslations } from './catalog';
import { sellerTranslations } from './seller';

export type { BundledLanguage, BundledTranslations } from './types';

/** All bundled translations, merged. Later areas win on duplicate keys. */
export const BUNDLED_TRANSLATIONS: BundledTranslations = {
  ...commonTranslations,
  ...authTranslations,
  ...discoveryTranslations,
  ...purchaseTranslations,
  ...ordersTranslations,
  ...accountTranslations,
  ...assistTranslations,
  ...stockTranslations,
  ...catalogTranslations,
  ...sellerTranslations,
};
