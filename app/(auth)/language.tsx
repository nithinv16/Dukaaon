import React, { useCallback, useEffect, useState, useRef } from 'react';
import { View, StyleSheet, Pressable, Image, ScrollView, Animated, BackHandler, Text, ActivityIndicator } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SystemStatusBar } from '../../components/SystemStatusBar';
import { useRouter } from 'expo-router';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { useLanguage as useLanguageContext } from '../../contexts/LanguageContext';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { translationService } from '../../services/translationService';
import { useSettingsStore } from '../../store/settings';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { RADIUS, SF, SPACE, TYPE } from '../../constants/shopfront';
import { DisplayText } from '../../components/shopfront/DisplayText';
import { Awning } from '../../components/shopfront/Awning';
import { displayFontFor, useDisplayFont } from '../../utils/displayFont';

// Language options with their native names and English subtitles
const LANGUAGES = [
  { code: 'en', name: 'English', nativeName: 'English' },
  { code: 'ml', name: 'Malayalam', nativeName: 'മലയാളം' },
  { code: 'hi', name: 'Hindi', nativeName: 'हिंदी' },
  { code: 'ta', name: 'Tamil', nativeName: 'தமிழ்' },
  { code: 'te', name: 'Telugu', nativeName: 'తెలుగు' },
  { code: 'kn', name: 'Kannada', nativeName: 'ಕನ್ನಡ' },
  { code: 'mr', name: 'Marathi', nativeName: 'मराठी' },
  { code: 'bn', name: 'Bengali', nativeName: 'বাংলা' },
];

/** Device language (e.g. 'hi' from 'hi-IN') if we support it, else null. */
const getDeviceLanguage = (): string | null => {
  try {
    const locale = Intl.DateTimeFormat().resolvedOptions().locale || '';
    const code = locale.split(/[-_]/)[0]?.toLowerCase();
    return LANGUAGES.some(l => l.code === code) ? code : null;
  } catch {
    return null;
  }
};

// Original English text (never changes) - defined outside component.
// Bundled in constants/translations/auth.ts so the preview works before login.
const ORIGINAL_TEXTS = {
  title: 'Choose Your Language',
  subtitle: 'Select your preferred language to continue',
  continue: 'Continue',
  loading: 'Setting up your experience...'
};

export default function LanguageSelection() {
  const router = useRouter();
  const { currentLanguage, changeLanguage, isLanguageReady } = useLanguageContext();
  // Pre-select the saved language, else the phone's language, else English.
  const [selectedLanguage, setSelectedLanguage] = useState<string | null>(
    currentLanguage && currentLanguage !== 'en' ? currentLanguage : (getDeviceLanguage() ?? 'en')
  );
  // Once the user taps a language, stop auto-selecting.
  const userPickedRef = useRef(false);
  const [isLoading, setIsLoading] = useState(false);
  const insets = useSafeAreaInsets();
  // Each native name is shown in the display face made for its own script.
  const fontsLoaded = !!useDisplayFont('en');

  // Track mounted state and request cancellation
  const isMountedRef = useRef(true);
  const requestIdRef = useRef(0);

  // Dynamic translations state
  const [translations, setTranslations] = useState(ORIGINAL_TEXTS);

  // Screen opacity (reset when the screen comes back into focus)
  const screenFadeAnim = useRef(new Animated.Value(1)).current;

  // Cleanup on unmount
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Reset animations when screen comes into focus (e.g., navigating back)
  const navigation = useNavigation();
  useEffect(() => {
    const unsubscribe = navigation.addListener('focus', () => {
      // Reset screen opacity when returning to this screen
      screenFadeAnim.setValue(1);
      setIsLoading(false);
    });
    return unsubscribe;
  }, [navigation]);

  // Back on this screen exits the app. Only while it is showing: with a plain
  // useEffect the listener stayed on under the login screen, so Back on login
  // closed the app instead of returning here.
  useFocusEffect(
    useCallback(() => {
      const backHandler = BackHandler.addEventListener('hardwareBackPress', () => {
        BackHandler.exitApp();
        return true;
      });
      return () => backHandler.remove();
    }, [])
  );

  // The title and subtitle follow the language the user taps (bundled
  // translations), so nothing on this screen moves on its own.

  // Helper function to load translations for a given language code.
  // Uses the bundled (offline) translations synchronously: this screen is shown
  // before login, when the online translator is not available.
  const loadTranslationsForLanguage = (langCode: string | null, requestId: number) => {
    if (!isMountedRef.current || requestId !== requestIdRef.current) return;
    if (!langCode || langCode === 'en') {
      setTranslations(ORIGINAL_TEXTS);
      return;
    }
    const translated = Object.fromEntries(
      Object.entries(ORIGINAL_TEXTS).map(([key, value]) => [
        key,
        translationService.getCachedTranslationSync(value, langCode as any) ?? value,
      ])
    ) as typeof ORIGINAL_TEXTS;
    setTranslations(translated);
  };

  // When the saved language finishes loading, pre-select it (unless the user already picked).
  useEffect(() => {
    if (!isLanguageReady || userPickedRef.current) return;
    if (currentLanguage && currentLanguage !== 'en') {
      setSelectedLanguage(currentLanguage);
    }
  }, [isLanguageReady, currentLanguage]);

  // Load translations when selectedLanguage changes (for immediate preview when user clicks a language)
  useEffect(() => {
    if (isLoading) return;

    const currentRequestId = ++requestIdRef.current;
    loadTranslationsForLanguage(selectedLanguage, currentRequestId);
  }, [selectedLanguage, isLoading]);

  // NOTE: this screen used to sign out and wipe ALL AsyncStorage on every mount,
  // which logged users out (and lost their language) whenever they landed here.
  // Logout is handled explicitly by the logout flows, so nothing is cleared here.

  // Screen transition animation
  const animateTransition = () => {
    Animated.timing(screenFadeAnim, {
      toValue: 0,
      duration: 200,
      useNativeDriver: true,
    }).start();
  };

  const handleLanguageSelect = (langCode: string) => {
    console.log(`Language selected: ${langCode}`);
    userPickedRef.current = true;
    setSelectedLanguage(langCode);
  };

  const handleContinue = async () => {
    if (!selectedLanguage) return;

    const langCode = selectedLanguage as 'en' | 'hi' | 'ml' | 'ta' | 'te' | 'kn' | 'mr' | 'bn';

    try {
      await changeLanguage(langCode);
    } catch (error) {
      console.error('Error during language selection:', error);
    }

    // changeLanguage returns early when the language equals the current one, so
    // always persist the choice here as well.
    try {
      useSettingsStore.getState().setLanguage(langCode);
      await AsyncStorage.multiSet([
        ['app_current_language', langCode],
        ['hasCompletedLanguageSelection', 'true'],
      ]);
    } catch (error) {
      console.error('Error saving language selection:', error);
    }

    console.log('Language saved, navigating to login screen');
    router.push('/(auth)/login');
  };

  // One 64dp row per language: native name in the display face, English below.
  const renderLanguageRow = (lang: typeof LANGUAGES[0], index: number) => {
    const isSelected = selectedLanguage === lang.code || (!selectedLanguage && currentLanguage === lang.code);

    return (
      <Pressable
        key={lang.code}
        style={[
          styles.languageRow,
          index > 0 && styles.languageRowDivider,
          isSelected && styles.languageRowSelected,
        ]}
        android_ripple={{ color: SF.cream2 }}
        onPress={() => handleLanguageSelect(lang.code)}
        disabled={isLoading}
        accessibilityRole="radio"
        accessibilityState={{ selected: isSelected, checked: isSelected }}
        accessibilityLabel={`${lang.nativeName}, ${lang.name}`}
      >
        <View style={styles.languageInfo}>
          <Text
            style={[
              styles.nativeLanguageName,
              fontsLoaded ? { fontFamily: displayFontFor(lang.code, true) } : styles.nativeFallback,
            ]}
          >
            {lang.nativeName}
          </Text>
          <Text style={styles.englishLanguageName}>{lang.name}</Text>
        </View>
        <MaterialCommunityIcons
          name={isSelected ? 'radiobox-marked' : 'radiobox-blank'}
          size={28}
          color={isSelected ? SF.awning : SF.ink2}
        />
      </Pressable>
    );
  };

  const continueDisabled = isLoading || (!selectedLanguage && !currentLanguage);

  return (
    <Animated.View style={[styles.container, { opacity: screenFadeAnim }]}>
      <SystemStatusBar style="dark" />

      {/* Saffron shopfront top with the logo; the awning hangs over the list. */}
      <View style={[styles.header, { paddingTop: insets.top + SPACE.md }]}>
        <Image
          source={require('../../assets/images/logo.png')}
          style={styles.logo}
          resizeMode="contain"
          accessibilityRole="image"
          accessibilityLabel="dukaaOn"
        />
        <DisplayText style={styles.title} accessibilityRole="header">
          {translations.title}
        </DisplayText>
        <Text style={styles.subtitle}>{translations.subtitle}</Text>
        <View style={styles.awning} pointerEvents="none">
          <Awning />
        </View>
      </View>

      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        accessibilityRole="radiogroup"
      >
        {LANGUAGES.map((lang, index) => renderLanguageRow(lang, index))}
      </ScrollView>

      {/* Continue, pinned at the bottom */}
      <View style={[styles.bottomBar, { paddingBottom: insets.bottom + SPACE.md }]}>
        <Pressable
          style={[styles.continueButton, continueDisabled && styles.disabledButton]}
          android_ripple={{ color: 'rgba(255,255,255,0.25)' }}
          onPress={handleContinue}
          disabled={continueDisabled}
          accessibilityRole="button"
          accessibilityLabel={translations.continue}
          accessibilityState={{ disabled: continueDisabled }}
        >
          <DisplayText style={styles.continueButtonText}>{translations.continue}</DisplayText>
          <MaterialCommunityIcons name="arrow-right" size={22} color={SF.paper} />
        </Pressable>
      </View>

      {/* Loading Overlay */}
      {isLoading && (
        <View style={styles.loadingOverlay}>
          <ActivityIndicator size="large" color={SF.awning} />
          <Text style={styles.loadingText}>{translations.loading}</Text>
          {selectedLanguage && (
            <DisplayText style={styles.loadingLanguage}>
              {LANGUAGES.find(l => l.code === selectedLanguage)?.nativeName}
            </DisplayText>
          )}
        </View>
      )}
    </Animated.View>
  );
}

const LOGO_HEIGHT = 64;

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: SF.paper,
  },
  header: {
    backgroundColor: SF.saffron,
    alignItems: 'center',
    paddingHorizontal: SPACE.xl,
    paddingBottom: SPACE.lg,
    zIndex: 2,
  },
  logo: {
    // The logo's own saffron ground blends into the header.
    height: LOGO_HEIGHT,
    width: Math.round((LOGO_HEIGHT * 402) / 226),
    marginBottom: SPACE.xs,
  },
  title: {
    ...TYPE.title,
    color: SF.cocoa,
    textAlign: 'center',
  },
  subtitle: {
    ...TYPE.body,
    color: SF.cocoa,
    textAlign: 'center',
    marginTop: 2,
  },
  awning: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: -13,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingTop: SPACE.lg + 4,
    paddingBottom: SPACE.lg,
  },
  languageRow: {
    minHeight: 64,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: SPACE.xl,
    paddingVertical: SPACE.sm,
    backgroundColor: SF.paper,
  },
  languageRowDivider: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: SF.line,
  },
  languageRowSelected: {
    backgroundColor: SF.cream,
  },
  languageInfo: {
    flex: 1,
    marginRight: SPACE.md,
  },
  nativeLanguageName: {
    fontSize: 22,
    lineHeight: 30,
    color: SF.cocoa,
  },
  nativeFallback: {
    fontWeight: '700',
  },
  englishLanguageName: {
    fontSize: 15,
    lineHeight: 20,
    color: SF.ink2,
  },
  bottomBar: {
    paddingHorizontal: SPACE.lg,
    paddingTop: SPACE.md,
    backgroundColor: SF.paper,
    borderTopWidth: 1,
    borderTopColor: SF.line,
  },
  continueButton: {
    backgroundColor: SF.awning,
    borderRadius: RADIUS.lg,
    minHeight: 58,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACE.sm,
    paddingHorizontal: SPACE.lg,
    overflow: 'hidden',
  },
  disabledButton: {
    opacity: 0.5,
  },
  continueButtonText: {
    ...TYPE.button,
    color: SF.paper,
  },
  loadingOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(255, 255, 255, 0.96)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: SPACE.xl,
    zIndex: 3,
  },
  loadingText: {
    ...TYPE.body,
    color: SF.ink,
    textAlign: 'center',
    marginTop: SPACE.lg,
  },
  loadingLanguage: {
    ...TYPE.title,
    color: SF.cocoa,
    marginTop: SPACE.sm,
  },
});
