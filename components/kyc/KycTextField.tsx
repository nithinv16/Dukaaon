import React, { useState } from 'react';
import { View, Text, StyleSheet, TextInputProps, StyleProp, ViewStyle } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { RADIUS, SF, SPACE, TYPE } from '../../constants/shopfront';
import { ScaledTextInput } from '../common/ScaledTextInput';

/**
 * Shopfront form field for onboarding forms: label above, a 56dp white field
 * with a 1.5px line border, awning border while focused, danger border and a
 * message below on error. Text scales; the field only sets a minimum height.
 */
interface KycTextFieldProps extends Omit<TextInputProps, 'style'> {
  label: string;
  error?: string | null;
  /** MaterialCommunityIcons name shown inside the field on the left. */
  icon?: string;
  /** Extra text under the label (e.g. why we ask). */
  hint?: string;
  containerStyle?: StyleProp<ViewStyle>;
}

export function KycTextField({
  label,
  error,
  icon,
  hint,
  containerStyle,
  multiline,
  onFocus,
  onBlur,
  ...inputProps
}: KycTextFieldProps) {
  const [focused, setFocused] = useState(false);
  const hasError = !!error;

  return (
    <View style={[styles.container, containerStyle]}>
      <Text style={styles.label}>{label}</Text>
      {hint ? <Text style={styles.hint}>{hint}</Text> : null}
      <View
        style={[
          styles.field,
          multiline && styles.fieldMultiline,
          focused && styles.fieldFocused,
          hasError && styles.fieldError,
        ]}
      >
        {icon ? (
          <MaterialCommunityIcons
            name={icon as any}
            size={22}
            color={SF.ink2}
            style={[styles.icon, multiline && styles.iconMultiline]}
          />
        ) : null}
        <ScaledTextInput
          {...inputProps}
          multiline={multiline}
          textAlignVertical={multiline ? 'top' : 'center'}
          style={[styles.input, multiline && styles.inputMultiline]}
          placeholderTextColor={SF.ink2}
          selectionColor={SF.awning}
          cursorColor={SF.awning}
          onFocus={(e) => {
            setFocused(true);
            onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            onBlur?.(e);
          }}
          accessibilityLabel={inputProps.accessibilityLabel ?? label}
          accessibilityHint={hasError ? String(error) : inputProps.accessibilityHint}
        />
      </View>
      {hasError ? (
        <Text style={styles.error} accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    marginBottom: SPACE.lg,
  },
  label: {
    ...TYPE.label,
    color: SF.cocoa,
    marginBottom: 6,
  },
  hint: {
    ...TYPE.meta,
    color: SF.ink2,
    marginTop: -2,
    marginBottom: 6,
  },
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 56,
    borderRadius: RADIUS.md,
    borderWidth: 1.5,
    borderColor: SF.line,
    backgroundColor: SF.paper,
    paddingHorizontal: SPACE.md,
  },
  fieldMultiline: {
    alignItems: 'flex-start',
    minHeight: 96,
  },
  fieldFocused: {
    borderWidth: 2,
    borderColor: SF.awning,
  },
  fieldError: {
    borderWidth: 2,
    borderColor: SF.danger,
  },
  icon: {
    marginRight: SPACE.sm + 2,
  },
  iconMultiline: {
    marginTop: SPACE.md + 2,
  },
  input: {
    flex: 1,
    fontSize: 17,
    lineHeight: 22,
    color: SF.cocoa,
    paddingVertical: SPACE.sm + 2,
  },
  inputMultiline: {
    minHeight: 92,
    paddingTop: SPACE.md,
  },
  error: {
    fontSize: 14,
    lineHeight: 19,
    color: SF.danger,
    marginTop: 6,
  },
});

export default KycTextField;
