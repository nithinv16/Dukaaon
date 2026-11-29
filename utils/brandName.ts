/**
 * One spelling of the brand per language in translated text.
 *
 * Machine translation spells "Dukaaon" differently each time (for Malayalam it
 * produced "ഡുകാവോൺ" on Home while the login screen says "ദുക്കാഓൺ"), and
 * some bundled strings kept the Latin word. The owner chose "ദുക്കാഓൺ" for
 * Malayalam, so translated Malayalam text is normalised to it here.
 */
const ML_BRAND = 'ദുക്കാഓൺ';
const ML_STEM = 'ദുക്കാഓ'; // before a suffix: ദുക്കാഓണിൽ, ദുക്കാഓണിന്

// Malayalam-script variants of the stem, followed by ൺ / ണ (the suffix keeps its form).
const ML_VARIANT_STEM = /[ഡദ]ു(?:ക്ക|ക)ാ(?:വോ|ഓ|ഒ)(?=[ണൺ])/g;
// Latin brand with a Malayalam case suffix after a hyphen: "Dukaaon-ൽ" -> "ദുക്കാഓണിൽ",
// "Dukaaon-ന്" -> "ദുക്കാഓണിന്", "Dukaaon-ലെ" -> "ദുക്കാഓണിലെ".
const LATIN_WITH_SUFFIX = /dukaa\s?on-([\u0D00-\u0D7F]+)/gi;
// Latin brand on its own.
const LATIN_ALONE = /dukaa\s?on(?![A-Za-z-])/gi;

export function normalizeBrandSpelling(text: string, language: string): string {
  if (language !== 'ml' || !text) return text;
  return text
    .replace(ML_VARIANT_STEM, ML_STEM)
    .replace(LATIN_WITH_SUFFIX, (_m, suffix: string) => `${ML_STEM}ണി${suffix}`)
    .replace(LATIN_ALONE, ML_BRAND);
}
