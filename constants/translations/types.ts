/**
 * Bundled (offline) UI translations.
 *
 * Keys are the exact English source strings passed to useInstantTranslation /
 * translationService. A hit here is returned synchronously with no network call,
 * which matters for screens shown before login (the ai-translate edge function
 * requires a signed-in user) and for users on slow connections.
 *
 * Every entry must have all 8 languages. Translations were drafted for UI use and
 * should be reviewed by a native speaker before wide release.
 */
export type BundledLanguage = 'en' | 'hi' | 'ml' | 'ta' | 'te' | 'kn' | 'mr' | 'bn';
export type BundledTranslations = Record<string, Record<BundledLanguage, string>>;
