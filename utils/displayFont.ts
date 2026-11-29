/**
 * Display font (Baloo family), matched to the script of the app language.
 *
 * Baloo comes as one design in a version per script; each version also
 * contains Latin, so English product names inside a Tamil heading still render
 * in the same face. Only the 700 weight is bundled (about 1.7 MB for all six).
 *
 * Fonts are required file-by-file: importing a package's index would pull in
 * every weight. Until loading finishes, useDisplayFont() returns undefined so
 * text falls back to the system font instead of warning about a missing font.
 */
import { useSyncExternalStore } from 'react';
import * as Font from 'expo-font';

export const DISPLAY_FONTS = {
  Baloo2_700Bold: require('@expo-google-fonts/baloo-2/700Bold/Baloo2_700Bold.ttf'),
  BalooChettan2_700Bold: require('@expo-google-fonts/baloo-chettan-2/700Bold/BalooChettan2_700Bold.ttf'),
  BalooThambi2_700Bold: require('@expo-google-fonts/baloo-thambi-2/700Bold/BalooThambi2_700Bold.ttf'),
  BalooTammudu2_700Bold: require('@expo-google-fonts/baloo-tammudu-2/700Bold/BalooTammudu2_700Bold.ttf'),
  BalooTamma2_700Bold: require('@expo-google-fonts/baloo-tamma-2/700Bold/BalooTamma2_700Bold.ttf'),
  BalooDa2_700Bold: require('@expo-google-fonts/baloo-da-2/700Bold/BalooDa2_700Bold.ttf'),
};

type DisplayFontName = keyof typeof DISPLAY_FONTS;

const FONT_BY_LANGUAGE: Record<string, DisplayFontName> = {
  en: 'Baloo2_700Bold',
  hi: 'Baloo2_700Bold', // Devanagari
  mr: 'Baloo2_700Bold', // Devanagari
  ml: 'BalooChettan2_700Bold',
  ta: 'BalooThambi2_700Bold',
  te: 'BalooTammudu2_700Bold',
  kn: 'BalooTamma2_700Bold',
  bn: 'BalooDa2_700Bold',
};

let loaded = false;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

/** Starts loading the display fonts once. Never throws; text falls back to the system font. */
export function loadDisplayFonts(): Promise<void> {
  if (loaded) return Promise.resolve();
  if (!loading) {
    loading = Font.loadAsync(DISPLAY_FONTS)
      .then(() => {
        loaded = true;
        listeners.forEach((l) => l());
      })
      .catch((error) => {
        console.warn('[displayFont] Could not load display fonts:', error);
        loading = null;
      });
  }
  return loading ?? Promise.resolve();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const isLoaded = () => loaded;

/** Font family for the given language, or undefined until fonts are loaded. */
export function displayFontFor(language: string | undefined, fontsLoaded = loaded): string | undefined {
  if (!fontsLoaded) return undefined;
  return FONT_BY_LANGUAGE[language ?? 'en'] ?? FONT_BY_LANGUAGE.en;
}

/**
 * Display fontFamily for the current app language. Use with TYPE.* display
 * styles and never with fontWeight.
 */
export function useDisplayFont(language: string | undefined): string | undefined {
  const fontsLoaded = useSyncExternalStore(subscribe, isLoaded, isLoaded);
  return displayFontFor(language, fontsLoaded);
}
