import React, { useState } from 'react';
import { View, StyleSheet, Text } from 'react-native';
import { useInstantTranslation } from '../../hooks/useInstantTranslation';
import { RADIUS, SF, SPACE, TYPE } from '../../constants/shopfront';
import { DisplayText } from '../shopfront/DisplayText';
import { ScaledTextInput } from '../common/ScaledTextInput';

interface PhoneInputProps {
  value: string;
  onChange: (value: string) => void;
  error?: string;
}

// Bundled in constants/translations/auth.ts so it shows before login.
const TEXTS = {
  phoneNumber: 'Mobile Number',
};

/**
 * 10-digit Indian mobile number: label above, a "+91" block, then the digits.
 * 56dp field, line border, awning border while focused, danger border on error.
 */
export function PhoneInput({ value, onChange, error }: PhoneInputProps) {
  const { t } = useInstantTranslation(TEXTS);
  const [focused, setFocused] = useState(false);

  const handleChange = (text: string) => {
    // Only allow numbers
    const cleaned = text.replace(/[^0-9]/g, '');
    if (cleaned.length <= 10) {
      onChange(cleaned);
    }
  };

  return (
    <View style={styles.container}>
      <Text style={styles.label}>{t.phoneNumber}</Text>
      <View
        style={[
          styles.field,
          focused && styles.fieldFocused,
          !!error && styles.fieldError,
        ]}
      >
        <View style={styles.prefix} accessible={false} importantForAccessibility="no">
          <DisplayText style={styles.prefixText}>+91</DisplayText>
        </View>
        <ScaledTextInput
          value={value}
          onChangeText={handleChange}
          keyboardType="number-pad"
          maxLength={10}
          style={styles.input}
          placeholderTextColor={SF.ink2}
          selectionColor={SF.awning}
          cursorColor={SF.awning}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          autoComplete="tel"
          textContentType="telephoneNumber"
          accessibilityLabel={t.phoneNumber}
          accessibilityHint={error ? String(error) : undefined}
        />
      </View>
      {error ? (
        <Text style={styles.helper} accessibilityLiveRegion="polite">
          {String(error)}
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
  field: {
    flexDirection: 'row',
    alignItems: 'stretch',
    minHeight: 56,
    borderRadius: RADIUS.md,
    borderWidth: 1.5,
    borderColor: SF.line,
    backgroundColor: SF.paper,
    overflow: 'hidden',
  },
  fieldFocused: {
    borderWidth: 2,
    borderColor: SF.awning,
  },
  fieldError: {
    borderWidth: 2,
    borderColor: SF.danger,
  },
  prefix: {
    justifyContent: 'center',
    paddingHorizontal: SPACE.md,
    backgroundColor: SF.cream,
    borderRightWidth: 1.5,
    borderRightColor: SF.line,
  },
  prefixText: {
    fontSize: 19,
    lineHeight: 24,
    color: SF.cocoa,
  },
  input: {
    flex: 1,
    fontSize: 19,
    lineHeight: 24,
    letterSpacing: 1,
    color: SF.cocoa,
    paddingHorizontal: SPACE.md,
    paddingVertical: SPACE.sm,
  },
  helper: {
    fontSize: 14,
    lineHeight: 19,
    color: SF.danger,
    marginTop: 6,
  },
});
