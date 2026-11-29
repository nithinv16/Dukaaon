/**
 * Pack size and price-per-unit for product tiles (DESIGN.md "Pack tile").
 *
 * Products store the pack size inconsistently: in the name ("Atta 10 kg"),
 * in `unit` ("10 kg", "kg", "piece") or not at all. This reads what is there
 * and never guesses: when no size is found, the tile shows the unit word only.
 */
export interface PackSize {
  amount: number;
  unit: 'kg' | 'g' | 'l' | 'ml' | 'pcs';
  /** Display text, e.g. { value: '10', unit: 'kg' }. */
  value: string;
}

const UNIT_ALIASES: [RegExp, PackSize['unit']][] = [
  [/^(kg|kgs|kilo|kilos|kilogram|kilograms)$/i, 'kg'],
  [/^(g|gm|gms|gram|grams|gr)$/i, 'g'],
  [/^(l|ltr|ltrs|litre|litres|liter|liters)$/i, 'l'],
  [/^(ml|mls)$/i, 'ml'],
  [/^(pc|pcs|piece|pieces|nos|no|units?)$/i, 'pcs'],
];

function normaliseUnit(raw: string): PackSize['unit'] | null {
  for (const [re, unit] of UNIT_ALIASES) if (re.test(raw.trim())) return unit;
  return null;
}

const SIZE_RE = /(\d+(?:\.\d+)?)\s*(kg|kgs|kilo|kilos|kilograms?|gms?|grams?|g|gr|ltrs?|litres?|liters?|l|mls?|pcs?|pieces?|nos)\b/i;

function trimNumber(n: number): string {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
}

/** Pack size from a product's name and/or unit field, or null when none is stated. */
export function parsePackSize(name?: string | null, unit?: string | null): PackSize | null {
  for (const source of [unit, name]) {
    const m = (source ?? '').match(SIZE_RE);
    if (m) {
      const amount = parseFloat(m[1]);
      const u = normaliseUnit(m[2]);
      if (u && amount > 0) return { amount, unit: u, value: trimNumber(amount) };
    }
  }
  return null;
}

/** "per pieces" reads wrong: use the singular after "per" (pieces -> piece, boxes -> box). */
export function singularUnit(unit: string): string {
  const u = unit.trim();
  if (/^boxes$/i.test(u)) return u.slice(0, -2);
  if (/^(pieces|packets|packs|bags|bottles|cartons|cases|dozens|tins|jars|units)$/i.test(u)) return u.slice(0, -1);
  return u;
}

/**
 * "₹45.5 / kg" style comparison price, only for weight and volume packs bigger
 * than one base unit's worth of rounding. Returns null when not meaningful.
 */
export function pricePerBaseUnit(price: number, pack: PackSize | null): { value: string; unit: 'kg' | 'l' } | null {
  if (!pack || !(price > 0)) return null;
  let base: number;
  let unit: 'kg' | 'l';
  switch (pack.unit) {
    case 'kg': base = pack.amount; unit = 'kg'; break;
    case 'g': base = pack.amount / 1000; unit = 'kg'; break;
    case 'l': base = pack.amount; unit = 'l'; break;
    case 'ml': base = pack.amount / 1000; unit = 'l'; break;
    default: return null;
  }
  if (base <= 0 || base === 1) return null; // a 1 kg pack's price is already per kg
  const per = price / base;
  const rounded = per >= 100 ? Math.round(per) : Math.round(per * 10) / 10;
  // Under 10 paise per kg/L would show "₹0/kg": say nothing rather than something wrong.
  if (!(rounded > 0)) return null;
  return { value: per >= 100 ? String(rounded) : trimNumber(rounded), unit };
}
