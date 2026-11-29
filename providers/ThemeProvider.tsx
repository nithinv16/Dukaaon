import React, { ReactNode } from 'react';
import { Provider as PaperProvider, MD3LightTheme } from 'react-native-paper';
import { COLORS } from '../constants/theme';

/**
 * Light theme only.
 *
 * Dark mode was removed: screens hardcode light backgrounds and dark text, so a
 * dark Paper theme only produced unreadable mixed screens. (It also crashed on
 * every launch: it used `DarkTheme`, which react-native-paper 5 no longer
 * exports, and the persisted setting re-triggered the crash.)
 *
 * `primary` is the darker brand orange so white button labels and orange text on
 * white meet the 4.5:1 contrast minimum (the bright brand orange is ~2.6:1).
 */
const theme = {
  ...MD3LightTheme,
  colors: {
    ...MD3LightTheme.colors,
    primary: COLORS.orangeDark,
    onPrimary: COLORS.white,
    primaryContainer: COLORS.orangeTint,
    onPrimaryContainer: COLORS.orangeText,
    background: COLORS.white,
    surface: COLORS.white,
    onSurface: COLORS.text,
    onSurfaceVariant: COLORS.textSecondary,
    error: COLORS.errorText,
  },
};

interface ThemeProviderProps {
  children: ReactNode;
}

export function ThemeProvider({ children }: ThemeProviderProps) {
  return <PaperProvider theme={theme}>{children}</PaperProvider>;
}
