import React, { useState, useEffect, useRef } from 'react';
import { View, StyleSheet, Platform, Image, Pressable, ScrollView, KeyboardAvoidingView, Keyboard, Text, ActivityIndicator } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { SystemStatusBar } from '../../components/SystemStatusBar';
import { PhoneInput } from '../../components/forms/PhoneInput';
import { RoleSelector } from '../../components/forms/RoleSelector';
import { supabase } from '../../services/supabase/supabase';
import { sendPhoneOtp, type OtpError } from '../../services/auth/phoneOtp';
import { useLanguage } from '../../contexts/LanguageContext';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useInstantTranslation } from '../../hooks/useInstantTranslation';
import { userFacingError } from '../../utils/userFacingError';
import { MIN_TOUCH, RADIUS, SF, SPACE, TYPE } from '../../constants/shopfront';
import { DisplayText } from '../../components/shopfront/DisplayText';
import { Awning } from '../../components/shopfront/Awning';
import { warningHaptic } from '../../utils/haptics';
import { callSupport, whatsappSupport } from '../../constants/support';

const VALID_LOGIN_ROLES = ['retailer', 'seller'];

// Original English text (never changes). Bundled in constants/translations/auth.ts.
const TEXTS = {
  title: 'Welcome to Dukaaon',
  subtitle: 'Enter your mobile number to continue',
  continue: 'Continue',
  loading: 'Loading...',
  termsPolicy: 'By continuing, you agree to our Terms & Privacy Policy',
  invalidPhone: 'Please enter your 10-digit mobile number',
  startsWithZero: 'Mobile number should not start with 0',
  tooManyRequests: 'Too many requests. Please try again later.',
  numberNotValid: 'This mobile number is not valid. Please check and try again.',
  goBack: 'Go back',
  needHelp: 'Need help?',
  callUs: 'Call us',
  whatsapp: 'WhatsApp',
  helpMessage: 'Hello, I need help logging in to Dukaaon.',
};

const SEND_FAILED = 'Could not send the code. Please try again.';

export default function Login() {
  const router = useRouter();
  const params = useLocalSearchParams<{ phone?: string; role?: string }>();
  const { isLoading: languageLoading } = useLanguage();
  const { t: translations } = useInstantTranslation(TEXTS);

  // Prefill from params when coming back from the OTP screen ("Wrong number? Change").
  const initialPhone = typeof params.phone === 'string' && /^\d{0,10}$/.test(params.phone) ? params.phone : '';
  const initialRole = typeof params.role === 'string' && VALID_LOGIN_ROLES.includes(params.role) ? params.role : 'retailer';

  const [phone, setPhone] = useState(initialPhone);
  // Most users are retailers, so default to it; the selector still lets sellers switch.
  const [role, setRole] = useState<string>(initialRole);
  // Field validation error (shown under the phone field) and send error (shown in
  // the box above Continue) are kept apart so each message appears only once.
  const [phoneError, setPhoneError] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const insets = useSafeAreaInsets();

  // ScrollView ref for keyboard handling
  const scrollViewRef = useRef<ScrollView>(null);

  // Handle Supabase auth state changes
  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (session?.user) {
        console.log('User is signed in:', session.user.id);
      } else {
        console.log('User is signed out');
      }
    });

    return () => subscription.unsubscribe();
  }, []);

  // Scroll to bottom when keyboard shows
  useEffect(() => {
    const keyboardDidShowListener = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow',
      () => {
        // Scroll to bottom after a small delay to ensure layout is updated
        setTimeout(() => {
          scrollViewRef.current?.scrollToEnd({ animated: true });
        }, 100);
      }
    );

    return () => {
      keyboardDidShowListener.remove();
    };
  }, []);

  // A short warning buzz whenever an error message appears.
  useEffect(() => {
    if (phoneError || error) warningHaptic();
  }, [phoneError, error]);

  // Show loading state while language is being loaded (placed after all hooks)
  if (languageLoading) {
    return (
      <View style={[styles.container, styles.loadingContainer]}>
        <SystemStatusBar style="dark" />
        <ActivityIndicator size="large" color={SF.awning} />
        <Text style={styles.loadingText}>{translations.loading}</Text>
      </View>
    );
  }


  const handleRoleChange = (newRole: string) => {
    console.log('Role changed to:', newRole);
    setRole(newRole);
    setError('');
    // Keep the typed number: switching role should not make the user retype it.
  };

  const handlePhoneChange = (value: string) => {
    setPhone(value);
    if (phoneError) setPhoneError('');
    if (error) setError('');
  };

  const validatePhone = () => {
    if (!/^\d{10}$/.test(phone)) {
      setPhoneError(translations.invalidPhone);
      return false;
    }
    if (phone.startsWith('0')) {
      setPhoneError(translations.startsWithZero);
      return false;
    }
    setPhoneError('');
    return true;
  };

  /** Map an otp-send failure to one short, translated message. */
  const sendErrorMessage = (err: OtpError | null | undefined): string => {
    const code = err?.code;
    if (code === 'rate_limited' || err?.status === 429) {
      return translations.tooManyRequests;
    }
    if (code === 'invalid_phone') {
      return translations.numberNotValid;
    }
    // Offline / timeout get their standard wording; anything else the fallback.
    return userFacingError(err, SEND_FAILED);
  };

  const handleLogin = async () => {
    if (loading) return;
    setError('');

    if (!validatePhone()) {
      return;
    }

    setLoading(true);
    try {
      // Store role and phone in local storage for later use
      await AsyncStorage.setItem('user_role', role);
      await AsyncStorage.setItem('user_phone', phone);

      console.log('Sending OTP via otp-send to phone:', phone);
      const { error: sendError } = await sendPhoneOtp(phone);

      if (sendError) {
        console.error('OTP send error:', sendError);
        setError(sendErrorMessage(sendError));
        return;
      }

      console.log('OTP sent successfully');
      router.replace(`/(auth)/otp?phone=${phone}&role=${role}&isNewUser=true`);
    } catch (err: any) {
      console.error('Login error:', err);
      setError(userFacingError(err, SEND_FAILED));
    } finally {
      setLoading(false);
    }
  };

  return (
    <View style={styles.container}>
      <SystemStatusBar style="dark" />

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 0 : 20}
      >
        <ScrollView
          ref={scrollViewRef}
          contentContainerStyle={[styles.scrollContent, { paddingBottom: insets.bottom + SPACE.lg }]}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          bounces={false}
        >
          {/* Saffron shopfront header with the logo; the awning hangs over the form. */}
          <View style={[styles.header, { paddingTop: insets.top + SPACE.sm }]}>
            <Pressable
              style={styles.backButton}
              android_ripple={{ color: SF.cream2, borderless: true }}
              onPress={() => router.push('/(auth)/language')}
              accessibilityRole="button"
              accessibilityLabel={translations.goBack}
            >
              <MaterialCommunityIcons name="arrow-left" size={26} color={SF.cocoa} />
            </Pressable>
            <Image
              source={require('../../assets/images/logo.png')}
              style={styles.logo}
              resizeMode="contain"
              accessibilityRole="image"
              accessibilityLabel="dukaaOn"
            />
            <DisplayText style={styles.headerTitle} accessibilityRole="header">
              {translations.title}
            </DisplayText>
            <Text style={styles.headerSubtitle}>{translations.subtitle}</Text>
            <View style={styles.awning} pointerEvents="none">
              <Awning />
            </View>
          </View>

          <View style={styles.formContent}>
            <RoleSelector
              value={role}
              onChange={handleRoleChange}
            />

            <PhoneInput
              value={phone}
              onChange={handlePhoneChange}
              error={phoneError}
            />

            {error ? (
              <View style={styles.errorContainer} accessibilityLiveRegion="polite">
                <MaterialCommunityIcons name="alert-circle-outline" size={20} color={SF.danger} style={styles.errorIcon} />
                <Text style={styles.errorText}>{error}</Text>
              </View>
            ) : null}

            <Pressable
              style={[styles.loginButton, loading && styles.loginButtonBusy]}
              android_ripple={{ color: 'rgba(255,255,255,0.25)' }}
              onPress={handleLogin}
              disabled={loading}
              accessibilityRole="button"
              accessibilityLabel={translations.continue}
              accessibilityState={{ busy: loading, disabled: loading }}
            >
              {loading ? (
                <ActivityIndicator color={SF.paper} size="small" />
              ) : (
                <>
                  <DisplayText style={styles.loginButtonText}>{translations.continue}</DisplayText>
                  <MaterialCommunityIcons name="arrow-right" size={22} color={SF.paper} />
                </>
              )}
            </Pressable>

            {/* A person is always one tap away (PRODUCT.md), even before login. */}
            <View style={styles.helpRow}>
              <Text style={styles.helpLabel}>{translations.needHelp}</Text>
              <Pressable
                onPress={callSupport}
                style={styles.helpLink}
                android_ripple={{ color: SF.cream2 }}
                accessibilityRole="button"
                accessibilityLabel={`${translations.needHelp} ${translations.callUs}`}
              >
                <MaterialCommunityIcons name="phone-outline" size={20} color={SF.awning} />
                <Text style={styles.helpLinkText}>{translations.callUs}</Text>
              </Pressable>
              <Pressable
                onPress={() => whatsappSupport(translations.helpMessage)}
                style={styles.helpLink}
                android_ripple={{ color: SF.cream2 }}
                accessibilityRole="button"
                accessibilityLabel={`${translations.needHelp} ${translations.whatsapp}`}
              >
                <MaterialCommunityIcons name="whatsapp" size={20} color={SF.awning} />
                <Text style={styles.helpLinkText}>{translations.whatsapp}</Text>
              </Pressable>
            </View>

            <Text style={styles.footerText}>
              {translations.termsPolicy}
            </Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

const LOGO_HEIGHT = 60;

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: SF.paper,
  },
  loadingContainer: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  loadingText: {
    ...TYPE.body,
    marginTop: 12,
    color: SF.ink2,
  },
  scrollContent: {
    flexGrow: 1,
  },
  header: {
    backgroundColor: SF.saffron,
    alignItems: 'center',
    paddingHorizontal: SPACE.xl,
    paddingBottom: SPACE.lg,
    zIndex: 2,
  },
  backButton: {
    alignSelf: 'flex-start',
    marginLeft: -SPACE.md,
    width: MIN_TOUCH,
    height: MIN_TOUCH,
    borderRadius: MIN_TOUCH / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logo: {
    // The logo's own saffron ground blends into the header.
    height: LOGO_HEIGHT,
    width: Math.round((LOGO_HEIGHT * 402) / 226),
    marginTop: -SPACE.sm,
  },
  headerTitle: {
    ...TYPE.title,
    color: SF.cocoa,
    textAlign: 'center',
  },
  headerSubtitle: {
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
  formContent: {
    flex: 1,
    paddingHorizontal: SPACE.lg + 4,
    paddingTop: SPACE.xl + 8,
  },
  errorContainer: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginBottom: SPACE.md,
  },
  errorIcon: {
    marginRight: 6,
  },
  errorText: {
    flex: 1,
    fontSize: 14,
    lineHeight: 19,
    color: SF.danger,
  },
  loginButtonBusy: {
    opacity: 0.85,
  },
  loginButton: {
    backgroundColor: SF.awning,
    borderRadius: RADIUS.lg,
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACE.sm,
    paddingHorizontal: SPACE.lg,
    marginTop: SPACE.xs,
    marginBottom: SPACE.xl,
    overflow: 'hidden',
  },
  loginButtonText: {
    ...TYPE.button,
    color: SF.paper,
  },
  helpRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 'auto', // sits quietly at the bottom, just above the terms line
    marginBottom: SPACE.xs,
  },
  helpLabel: {
    ...TYPE.meta,
    color: SF.ink2,
    marginRight: SPACE.xs,
  },
  helpLink: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: MIN_TOUCH,
    paddingHorizontal: SPACE.sm,
    borderRadius: RADIUS.md,
    gap: 6,
  },
  helpLinkText: {
    ...TYPE.label,
    color: SF.awning,
  },
  footerText: {
    ...TYPE.meta,
    textAlign: 'center',
    color: SF.ink2,
    marginBottom: SPACE.sm,
  },
});
