/**
 * Shopfront design tokens (see DESIGN.md).
 *
 * Every colour comes from the dukaaOn logo. Text colours are checked against
 * WCAG AA on the backgrounds they are allowed on (ratios in comments).
 */
import type { TextStyle } from 'react-native';

export const SF = {
  // Logo colours
  saffron: '#F86E12', // logo ground. Header/awning fill, call button. Text on it: cocoa only (5.35:1).
  awning: '#C43A00', // logo shop, darkened. Actions: white text on it 5.3:1; as text on white 5.3:1.
  cream: '#FFF0D9', // logo "dukaa". Tile/pack panels, chips, icon wells.
  cream2: '#FBE6C8', // pressed/selected cream.
  cocoa: '#2E211D', // logo "On", deepened. Headings, prices (15.5:1 on white).
  ink: '#4E3C38', // logo "On". Body text (10.4:1 on white, 8.8:1 on cream).
  ink2: '#6E5A52', // secondary text, tinted from cocoa (6.5:1 on white). Lightest allowed text.
  // Neutrals
  paper: '#FFFFFF',
  wash: '#F7F1EA', // section separators, inactive wells
  line: '#EFE4D8', // hairlines and borders
  // Meaning
  save: '#1E7A3A', // savings / paid (5.4:1 on white)
  danger: '#B3261E',
  // Text on dark (cocoa) surfaces
  onCocoa: '#FFF0D9',
  onCocoa2: '#E9D9C6',
} as const;

export const RADIUS = {
  sm: 10,
  md: 12,
  lg: 16,
  xl: 20,
  pill: 999,
} as const;

export const SPACE = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
} as const;

/** Minimum touch target for these users. */
export const MIN_TOUCH = 48;

/**
 * Type scale. Display styles must be combined with a display fontFamily from
 * useDisplayFont() (Baloo, matched to the language's script). Body styles use
 * the system font (Roboto + Noto on Android, which covers every Indic script).
 * Never add fontWeight to a custom fontFamily: Android would fake-bold it.
 */
export const TYPE: Record<string, TextStyle> = {
  title: { fontSize: 22, lineHeight: 28 },
  section: { fontSize: 20, lineHeight: 26 },
  price: { fontSize: 20, lineHeight: 24 },
  priceSm: { fontSize: 18, lineHeight: 22 },
  packSize: { fontSize: 28, lineHeight: 30 },
  button: { fontSize: 17, lineHeight: 22 },
  body: { fontSize: 16, lineHeight: 22 },
  bodyStrong: { fontSize: 16, lineHeight: 22, fontWeight: '600' },
  label: { fontSize: 15, lineHeight: 20, fontWeight: '600' },
  meta: { fontSize: 14, lineHeight: 19 },
  navLabel: { fontSize: 13, lineHeight: 16, fontWeight: '600' },
};

/**
 * Motion (DESIGN.md "Motion"). Short, decelerating, never bouncing. Nothing
 * loops except loading indicators. All durations collapse under Reduce Motion.
 */
export const MOTION = {
  feedback: 120, // press, toggle, stepper tick
  state: 200, // Add -> stepper, badge, colour change
  enter: 260, // sheets, cart bar, screen slide
  signature: 360, // awning unroll, once per app start
  exitFactor: 0.75, // exits run faster than entrances
} as const;

/** Soft, offset shadows (never a zero-offset halo). */
export const SHADOW = {
  raised: {
    elevation: 4,
    shadowColor: SF.cocoa,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.14,
    shadowRadius: 8,
  },
  floating: {
    elevation: 14,
    shadowColor: SF.cocoa,
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.22,
    shadowRadius: 22,
  },
} as const;
