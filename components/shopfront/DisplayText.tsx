import React from 'react';
import { Text, TextProps, StyleSheet } from 'react-native';
import { useLanguage } from '../../contexts/LanguageContext';
import { useDisplayFont } from '../../utils/displayFont';
import { SF } from '../../constants/shopfront';

/**
 * Text in the display face (Baloo, matched to the app language's script).
 * Use for headings, prices, pack sizes and primary button labels. Body copy
 * stays in the system font (plain <Text>).
 */
export function DisplayText({ style, ...rest }: TextProps) {
  const { currentLanguage } = useLanguage();
  const fontFamily = useDisplayFont(currentLanguage);
  // Before the font loads, fall back to a bold system font so hierarchy holds.
  const face = fontFamily ? { fontFamily, fontWeight: 'normal' as const } : styles.fallback;
  return <Text {...rest} style={[styles.base, style, face]} />;
}

const styles = StyleSheet.create({
  base: { color: SF.cocoa },
  fallback: { fontWeight: '700' },
});

export default DisplayText;
