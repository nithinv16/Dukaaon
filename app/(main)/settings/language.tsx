import React, { useState, useEffect, useLayoutEffect, useRef, useCallback } from 'react';
import { View, Text, StyleSheet, Pressable, Alert, ScrollView, ActivityIndicator } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { useRouter } from 'expo-router';
import { useSettingsStore } from '../../../store/settings';
import { useLanguage } from '../../../contexts/LanguageContext';
import { useInstantTranslation } from '../../../hooks/useInstantTranslation';
import { classifyError, translateNow, withTimeout } from '../../../utils/userFacingError';
import { SF, SPACE, TYPE } from '../../../constants/shopfront';
import { DisplayText } from '../../../components/shopfront/DisplayText';
import { tapHaptic } from '../../../utils/haptics';
import { AwningRadio, NAV_CLEARANCE, ROW_RIPPLE, RowDivider, TaskHeader } from '../../../components/settings/AccountUI';
import { ScaledTextInput } from '../../../components/common/ScaledTextInput';

// Native name shown large; the English name below it for helpers who read English.
const LANGUAGES = [
  { code: 'en', native: 'English', english: 'English', name: 'English' },
  { code: 'ml', native: 'മലയാളം', english: 'Malayalam', name: 'മലയാളം (Malayalam)' },
  { code: 'hi', native: 'हिंदी', english: 'Hindi', name: 'हिंदी (Hindi)' },
  { code: 'ta', native: 'தமிழ்', english: 'Tamil', name: 'தமிழ் (Tamil)' },
  { code: 'te', native: 'తెలుగు', english: 'Telugu', name: 'తెలుగు (Telugu)' },
  { code: 'kn', native: 'ಕನ್ನಡ', english: 'Kannada', name: 'ಕನ್ನಡ (Kannada)' },
  { code: 'mr', native: 'मराठी', english: 'Marathi', name: 'मराठी (Marathi)' },
  { code: 'bn', native: 'বাংলা', english: 'Bengali', name: 'বাংলা (Bengali)' },
];

// Original English text (never changes) - defined outside component to prevent recreation
const ORIGINAL_TEXTS = {
  title: 'Language',
  heading: 'Choose your language',
  hint: 'The app changes to the new language right away.',
  searchPlaceholder: 'Search languages...',
  error: 'Could not change the language. Please try again.',
  loading: 'Changing language...',
  goBack: 'Go back',
};

export default function LanguageSettings() {
  const { setLanguage } = useSettingsStore();
  const { currentLanguage, changeLanguage } = useLanguage();
  const [searchQuery, setSearchQuery] = useState('');
  const [isChangingLanguage, setIsChangingLanguage] = useState(false);
  const { t: translations } = useInstantTranslation(ORIGINAL_TEXTS);
  const navigation = useNavigation();
  const router = useRouter();

  // The screen draws its own white task header (title follows the selected
  // language), so the navigator's header stays hidden.
  useLayoutEffect(() => {
    navigation.setOptions({ title: translations.title, headerShown: false });
  }, [navigation, translations.title]);

  // Track if component is mounted to prevent state updates after unmount
  const isMountedRef = useRef(true);

  // Cleanup on unmount
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // changeLanguage (contexts/LanguageContext) switches the UI language
  // immediately and then saves it in the background, so no "changed" alert is
  // needed: the screen itself re-renders in the new language.
  const handleLanguageChange = useCallback(async (selectedLanguage: string) => {
    if (selectedLanguage === currentLanguage) return;

    setIsChangingLanguage(true);

    try {
      // The save step also updates the profile online; don't let a slow
      // network keep the buttons disabled. The language has already switched.
      await withTimeout(changeLanguage(selectedLanguage as any), 8000);
      setLanguage(selectedLanguage as any);
    } catch (error) {
      console.error('Error changing language:', error);
      if (isMountedRef.current && classifyError(error) === 'other') {
        Alert.alert('', translateNow(ORIGINAL_TEXTS.error));
      }
    } finally {
      if (isMountedRef.current) {
        setIsChangingLanguage(false);
      }
    }
  }, [currentLanguage, changeLanguage, setLanguage]);

  // Filter languages based on search query
  const filteredLanguages = LANGUAGES.filter(lang =>
    lang.name.toLowerCase().includes(searchQuery.toLowerCase())
  );

  return (
    <View style={styles.container}>
      <TaskHeader title={translations.title} onBack={() => router.back()} backLabel={translations.goBack} />

      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={styles.intro}>
          <DisplayText style={styles.title}>{translations.heading}</DisplayText>
          <Text style={styles.hint}>{translations.hint}</Text>

          <View style={styles.search}>
            <MaterialCommunityIcons name="magnify" size={22} color={SF.ink2} style={styles.searchIcon} />
            <ScaledTextInput
              placeholder={translations.searchPlaceholder}
              onChangeText={setSearchQuery}
              value={searchQuery}
              style={styles.searchInput}
              placeholderTextColor={SF.ink2}
              selectionColor={SF.awning}
              editable={!isChangingLanguage}
              accessibilityLabel={translations.searchPlaceholder}
            />
          </View>
        </View>

        {isChangingLanguage && (
          <View style={styles.loadingContainer} accessibilityLiveRegion="polite">
            <ActivityIndicator size="small" color={SF.awning} />
            <Text style={styles.loadingText}>{translations.loading}</Text>
          </View>
        )}

        <View accessibilityRole="radiogroup">
          {filteredLanguages.map((lang, index) => {
            const selected = currentLanguage === lang.code;
            return (
              <View key={lang.code}>
                <Pressable
                  style={[styles.languageRow, selected && styles.activeLanguage]}
                  android_ripple={ROW_RIPPLE}
                  onPress={() => {
                    tapHaptic();
                    handleLanguageChange(lang.code);
                  }}
                  disabled={isChangingLanguage}
                  accessibilityRole="radio"
                  accessibilityLabel={lang.name}
                  accessibilityState={{ selected, checked: selected, disabled: isChangingLanguage }}
                >
                  <View style={styles.languageText}>
                    <DisplayText style={styles.nativeName}>{lang.native}</DisplayText>
                    {lang.english !== lang.native ? (
                      <Text style={styles.englishName}>{lang.english}</Text>
                    ) : null}
                  </View>
                  <AwningRadio selected={selected} />
                </Pressable>
                {index < filteredLanguages.length - 1 && <RowDivider inset={SPACE.lg} />}
              </View>
            );
          })}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: SF.paper,
  },
  content: {
    paddingBottom: NAV_CLEARANCE,
  },
  intro: {
    paddingHorizontal: SPACE.lg,
    paddingTop: SPACE.lg,
    paddingBottom: SPACE.md,
  },
  title: {
    fontSize: 20,
    lineHeight: 26,
    color: SF.cocoa,
  },
  hint: {
    ...TYPE.body,
    color: SF.ink2,
    marginTop: 2,
    marginBottom: SPACE.md,
  },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 56,
    borderWidth: 1.5,
    borderColor: SF.line,
    borderRadius: 14,
    backgroundColor: SF.paper,
    paddingHorizontal: 14,
  },
  searchIcon: {
    marginRight: 8,
  },
  searchInput: {
    flex: 1,
    ...TYPE.body,
    color: SF.cocoa,
    minHeight: 48,
    paddingVertical: 8,
  },
  languageRow: {
    minHeight: 64,
    paddingHorizontal: SPACE.lg,
    paddingVertical: SPACE.sm,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: SF.paper,
  },
  activeLanguage: {
    backgroundColor: SF.cream,
  },
  languageText: {
    flex: 1,
    marginRight: SPACE.md,
  },
  nativeName: {
    fontSize: 20,
    lineHeight: 28,
    color: SF.cocoa,
  },
  englishName: {
    ...TYPE.meta,
    color: SF.ink2,
  },
  loadingContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: SPACE.lg,
    paddingBottom: SPACE.md,
  },
  loadingText: {
    ...TYPE.body,
    marginLeft: SPACE.sm,
    color: SF.ink2,
  },
});
