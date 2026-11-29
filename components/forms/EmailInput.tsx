import React, { useState } from 'react';
import { View, StyleSheet, Text, TextInput } from 'react-native';
import { useInstantTranslation } from '../../hooks/useInstantTranslation';
import { RADIUS, SF, SPACE, TYPE } from '../../constants/shopfront';

interface EmailInputProps {
  value: string;
  onChange: (value: string) => void;
  error?: string;
}

// Bundled in constants/translations/auth.ts.
const TEXTS = {
  emailAddress: 'Email Address',
};

export function EmailInput({ value, onChange, error }: EmailInputProps) {
  const { t } = useInstantTranslation(TEXTS);
  const [focused, setFocused] = useState(false);

  return (
    <View style={styles.container}>
      <Text style={styles.label}>{t.emailAddress}</Text>
      <TextInput
        value={value}
        onChangeText={onChange}
        keyboardType="email-address"
        autoCapitalize="none"
        style={[styles.input, focused && styles.inputFocused, !!error && styles.inputError]}
        selectionColor={SF.awning}
        cursorColor={SF.awning}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        accessibilityLabel={t.emailAddress}
      />
      {error ? <Text style={styles.helper} accessibilityLiveRegion="polite">{error}</Text> : null}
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
  input: {
    minHeight: 56,
    borderRadius: RADIUS.md,
    borderWidth: 1.5,
    borderColor: SF.line,
    backgroundColor: SF.paper,
    paddingHorizontal: SPACE.md,
    paddingVertical: SPACE.sm,
    fontSize: 17,
    lineHeight: 22,
    color: SF.cocoa,
  },
  inputFocused: {
    borderWidth: 2,
    borderColor: SF.awning,
  },
  inputError: {
    borderWidth: 2,
    borderColor: SF.danger,
  },
  helper: {
    fontSize: 14,
    lineHeight: 19,
    color: SF.danger,
    marginTop: 6,
  },
});
