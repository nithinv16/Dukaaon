/**
 * Search text from a shopping list line.
 *
 * People type, say or photograph lines like "Sugar 5 kg" or "2 packet Maggi".
 * Product search matches every word, so the "5 kg" made it find nothing
 * ("Sugar 5 kg" gave no results, "Sugar" gave 22). This keeps only the product
 * words. If nothing would be left (the line was only "5 kg"), the original
 * text is returned so the search still runs.
 */
const UNIT =
  '(?:kgs?|kilos?|kilograms?|gms?|grams?|g|gr|ltrs?|litres?|liters?|l|mls?|' +
  'pcs?|pieces?|nos|units?|pkts?|packets?|packs?|bags?|box(?:es)?|bottles?|' +
  'dozens?|doz|cartons?|cases?|tins?|jars?|bundles?|sacks?|strips?)';

// "5 kg", "5kg", "1.5 ltr", "2 x 500 g", "x 2", "×2", "₹200", "rs 50", "50 rs".
const QUANTITY_PATTERNS: RegExp[] = [
  new RegExp(`\\b\\d+(?:[.,]\\d+)?\\s*${UNIT}\\b`, 'gi'),
  new RegExp(`\\b${UNIT}\\s*\\d+(?:[.,]\\d+)?\\b`, 'gi'),
  /(?:₹|\brs\.?)\s*\d+(?:[.,]\d+)?/gi,
  /\b\d+(?:[.,]\d+)?\s*(?:rs|rupees?)\b/gi,
  /(?:^|\s)[x×*]\s*\d+\b/gi,
  /\b\d+\s*[x×*](?=\s|$)/gi,
];

export function productTermsFromQuery(text: string): string {
  const original = (text ?? '').replace(/\s+/g, ' ').trim();
  let s = ` ${original} `;
  for (const re of QUANTITY_PATTERNS) s = s.replace(re, ' ');
  s = s
    .replace(/(?:^|\s)\d+(?:[.,]\d+)?(?=\s|$)/g, ' ') // bare numbers: "Sugar 5"
    .replace(/(?:^|\s)[-–:,;.@x×*]+(?=\s|$)/gi, ' ') // leftover separators
    .replace(/\s+/g, ' ')
    .trim();
  return s.length > 0 ? s : original;
}

/**
 * Item lines from scanned (OCR) text: one per line, quantity kept for display,
 * empty lines and repeats dropped. Lines with no letters ("1.", "----") are
 * skipped.
 */
export function itemLinesFromText(texts: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of texts) {
    for (const raw of (t ?? '').split(/\r?\n/)) {
      const line = raw.replace(/^\s*(?:\d+[.)]|[-•*])\s+/, '').replace(/\s+/g, ' ').trim();
      if (!/\p{L}/u.test(line)) continue;
      const key = line.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(line);
    }
  }
  return out;
}

/**
 * Several items in one search ("Sugar 5 kg, Atta 10 kg, Salt"): split on new
 * lines, semicolons and commas (not a comma inside a number like "1,000").
 * One item gives a one-element array.
 */
export function splitSearchItems(text: string): string[] {
  return itemLinesFromText((text ?? '').split(/[\n;]|,(?!\d)/));
}

/** Items joined for one search: commas inside an item are dropped so it stays one item. */
export function joinSearchItems(items: string[]): string {
  return items.map(i => i.replace(/,/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean).join(', ');
}
