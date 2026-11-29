import React from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable } from 'react-native';
import { useRouter } from 'expo-router';
import { useSettingsStore } from '../../../store/settings';
import { useInstantTranslation } from '../../../hooks/useInstantTranslation';
import { RADIUS, SF, SPACE, TYPE } from '../../../constants/shopfront';
import { DisplayText } from '../../../components/shopfront/DisplayText';
import { tapHaptic } from '../../../utils/haptics';
import { AwningRadio, NAV_CLEARANCE, ROW_RIPPLE, RowDivider, TaskHeader } from '../../../components/settings/AccountUI';
import { FONT_SCALE, type FontSizeSetting } from '../../../utils/fontScale';

const TEXTS = {
  title: 'Text Size',
  description: 'Choose a text size that is easy for you to read. It changes right away on every screen.',
  small: 'Small',
  medium: 'Normal',
  large: 'Large',
  xlarge: 'Extra Large',
  preview: 'Preview',
  previewText: 'Basmati Rice 5 kg  ₹450',
  goBack: 'Go back',
};

const SIZE_OPTIONS: { value: FontSizeSetting; labelKey: keyof typeof TEXTS }[] = [
  { value: 'small', labelKey: 'small' },
  { value: 'medium', labelKey: 'medium' },
  { value: 'large', labelKey: 'large' },
  { value: 'xlarge', labelKey: 'xlarge' },
];

/**
 * Text size setting. Sizes are applied app-wide and live by utils/fontScale (the
 * sample sizes below are scaled too, so each row previews its own size relative
 * to the current one). Font family options were removed: no custom fonts are
 * bundled, so they did nothing.
 */
export default function FontSettings() {
  const router = useRouter();
  const { fontSize, setFontSize } = useSettingsStore();
  const { t } = useInstantTranslation(TEXTS);

  return (
    <View style={styles.safeArea}>
      <TaskHeader title={t.title} onBack={() => router.back()} backLabel={t.goBack} />
      <ScrollView style={styles.container} contentContainerStyle={styles.content}>
        <Text style={styles.description}>{t.description}</Text>

        <View accessibilityRole="radiogroup">
          {SIZE_OPTIONS.map((option, index) => {
            const selected = fontSize === option.value;
            return (
              <View key={option.value}>
                <Pressable
                  onPress={() => {
                    tapHaptic();
                    setFontSize(option.value);
                  }}
                  style={[styles.option, selected && styles.optionSelected]}
                  android_ripple={ROW_RIPPLE}
                  accessibilityRole="radio"
                  accessibilityLabel={t[option.labelKey]}
                  accessibilityState={{ selected, checked: selected }}
                >
                  <View style={styles.sampleWell}>
                    {/* "Aa" grows with each option, relative to the current size. */}
                    <DisplayText
                      style={{
                        fontSize: Math.round(17 * FONT_SCALE[option.value]),
                        lineHeight: Math.round(23 * FONT_SCALE[option.value]),
                        color: SF.awning,
                      }}
                    >
                      Aa
                    </DisplayText>
                  </View>
                  <Text style={[styles.optionLabel, selected && styles.optionLabelSelected]}>
                    {t[option.labelKey]}
                  </Text>
                  <AwningRadio selected={selected} />
                </Pressable>
                {index < SIZE_OPTIONS.length - 1 && <RowDivider />}
              </View>
            );
          })}
        </View>

        <View style={styles.band} />

        <View style={styles.preview}>
          <DisplayText style={styles.previewTitle}>{t.preview}</DisplayText>
          <Text style={styles.previewText}>{t.previewText}</Text>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: SF.paper,
  },
  container: {
    flex: 1,
    backgroundColor: SF.paper,
  },
  content: {
    paddingBottom: NAV_CLEARANCE,
  },
  description: {
    ...TYPE.body,
    color: SF.ink2,
    paddingHorizontal: SPACE.lg,
    paddingTop: SPACE.lg,
    paddingBottom: SPACE.md,
  },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 64,
    paddingHorizontal: SPACE.lg,
    paddingVertical: SPACE.sm,
    gap: SPACE.md,
    backgroundColor: SF.paper,
  },
  optionSelected: {
    backgroundColor: SF.cream,
  },
  sampleWell: {
    minWidth: 48,
    minHeight: 40,
    paddingHorizontal: 4,
    borderRadius: RADIUS.md,
    backgroundColor: SF.cream,
    alignItems: 'center',
    justifyContent: 'center',
  },
  optionLabel: {
    flex: 1,
    fontSize: 17,
    lineHeight: 23,
    color: SF.cocoa,
  },
  optionLabelSelected: {
    fontWeight: '700',
  },
  band: {
    height: 6,
    backgroundColor: SF.wash,
    marginTop: SPACE.sm,
  },
  preview: {
    paddingHorizontal: SPACE.lg,
    paddingVertical: SPACE.lg,
  },
  previewTitle: {
    fontSize: 18,
    lineHeight: 24,
    color: SF.cocoa,
    marginBottom: SPACE.sm,
  },
  previewText: {
    fontSize: 18,
    lineHeight: 26,
    color: SF.ink,
  },
});
