import React from 'react';
import { TextInput, TextInputProps } from 'react-native';
import { scaleTextStyle, useFontScale } from '../../utils/fontScale';

/**
 * Drop-in for react-native TextInput that follows the app's Text Size setting.
 *
 * utils/fontScale only wraps Text globally, because react-native-paper inputs
 * (seller screens) position their labels from fixed metrics. Plain RN inputs on
 * retailer screens use this instead, so typed text grows with the rest of the
 * screen.
 */
export const ScaledTextInput = React.forwardRef<TextInput, TextInputProps>(function ScaledTextInput(
  { style, ...props },
  ref
) {
  const scale = useFontScale();
  return <TextInput ref={ref} {...props} style={scaleTextStyle(style, scale)} />;
});
