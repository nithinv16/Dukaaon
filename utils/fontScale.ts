/**
 * App-wide text size setting.
 *
 * React Native has no API for an app-level font scale (it only applies the
 * phone's system font size). This module wraps the `Text` component exported by
 * react-native so every explicit `fontSize`/`lineHeight` is multiplied by the
 * user's chosen scale. That covers plain RN Text and react-native-paper Text
 * (which renders RN Text) without touching each of the app's screens.
 *
 * - The scale lives here (not in the zustand store) so this module stays tiny and
 *   can be installed before any screen module is evaluated.
 * - Text components subscribe via useSyncExternalStore, so changing the setting
 *   re-renders text immediately; no restart is needed.
 * - TextInput is deliberately not wrapped: react-native-paper inputs position
 *   their labels from fixed metrics and would misalign.
 * - Text without an explicit fontSize is left alone. Nested text inherits the
 *   scaled size from its parent, so scaling it again would double-scale.
 */
import React from 'react';
import { StyleSheet } from 'react-native';

export type FontSizeSetting = 'small' | 'medium' | 'large' | 'xlarge';

export const FONT_SCALE: Record<FontSizeSetting, number> = {
  small: 0.9,
  medium: 1,
  large: 1.15,
  xlarge: 1.3,
};

let currentScale = 1;
const listeners = new Set<() => void>();

export function getFontScale(): number {
  return currentScale;
}

export function setFontScaleSetting(setting: FontSizeSetting | string | undefined | null): void {
  const next = FONT_SCALE[(setting as FontSizeSetting) ?? 'medium'] ?? 1;
  if (next === currentScale) return;
  currentScale = next;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useFontScale(): number {
  return React.useSyncExternalStore(subscribe, getFontScale, getFontScale);
}

const round = (value: number) => Math.round(value * 10) / 10;

/** Returns `style` with explicit fontSize/lineHeight multiplied by `scale`. */
export function scaleTextStyle(style: any, scale: number): any {
  if (scale === 1 || style == null) return style;
  const flat = StyleSheet.flatten(style) as { fontSize?: unknown; lineHeight?: unknown } | undefined;
  if (!flat) return style;
  const overrides: { fontSize?: number; lineHeight?: number } = {};
  if (typeof flat.fontSize === 'number') overrides.fontSize = round(flat.fontSize * scale);
  if (typeof flat.lineHeight === 'number') overrides.lineHeight = round(flat.lineHeight * scale);
  if (overrides.fontSize === undefined && overrides.lineHeight === undefined) return style;
  return [style, overrides];
}

// Keys that make a forwardRef object a React element type. They must not be
// copied from the original component onto the wrapper.
const REACT_INTERNAL_KEYS = new Set(['$$typeof', 'render', 'displayName', 'defaultProps', 'propTypes']);

function wrapComponent(mod: { default?: any } | undefined, displayName: string): boolean {
  const Original = mod?.default;
  if (!Original || Original.__dukaaonFontScaled) return false;

  const Scaled: any = React.forwardRef((props: any, ref) => {
    const scale = useFontScale();
    const style = scale === 1 ? props.style : scaleTextStyle(props.style, scale);
    return React.createElement(Original, { ...props, style, ref });
  });

  for (const key of Object.keys(Original)) {
    if (!REACT_INTERNAL_KEYS.has(key)) Scaled[key] = Original[key];
  }
  Scaled.displayName = displayName;
  Scaled.__dukaaonFontScaled = true;

  try {
    mod!.default = Scaled;
    return mod!.default === Scaled;
  } catch {
    return false;
  }
}

let installed = false;

/**
 * Replace react-native's Text export with the scaling wrapper. Call once, as
 * early as possible (before screen modules are evaluated). Safe to call again.
 * Fails soft: if the module shape changes in a future RN version, text simply
 * stays at its normal size.
 */
export function installFontScaling(): boolean {
  if (installed) return true;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    installed = wrapComponent(require('react-native/Libraries/Text/Text'), 'Text');
  } catch (error) {
    console.warn('[fontScale] Could not install text scaling:', error);
    installed = false;
  }
  return installed;
}
