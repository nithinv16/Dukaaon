import React, { useState, useEffect, useRef } from 'react';
import { View, StyleSheet, Pressable, ScrollView, Text, TextInput, ActivityIndicator } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { SystemStatusBar } from '../../components/SystemStatusBar';
import { supabase } from '../../services/supabase/supabase';
import { sendPhoneOtp, verifyPhoneOtp, resendPhoneOtpVia, type OtpError } from '../../services/auth/phoneOtp';
import { WHATSAPP_OTP_ENABLED } from '../../constants/featureFlags';
import { useLanguage } from '../../contexts/LanguageContext';
import { useAuthStore } from '../../store/auth';
import AsyncStorage from '@react-native-async-storage/async-storage';
import envConfig from '../../config/environment';
import { useInstantTranslation } from '../../hooks/useInstantTranslation';
import { userFacingError, withTimeout } from '../../utils/userFacingError';
import { MIN_TOUCH, RADIUS, SF, SPACE, TYPE } from '../../constants/shopfront';
import { DisplayText } from '../../components/shopfront/DisplayText';
import { useDisplayFont } from '../../utils/displayFont';
import { successHaptic, warningHaptic } from '../../utils/haptics';
import { callSupport, whatsappSupport } from '../../constants/support';

// Original English text (never changes). Bundled in constants/translations/auth.ts
// so the screen is translated before login (ai-translate needs a signed-in user).
const TEXTS = {
  title: 'Enter Verification Code',
  // Delivery is SMS (MSG91). The number is shown on its own line below.
  subtitle: 'We have sent a 6-digit code by SMS to',
  otpLabel: 'Enter 6-digit code',
  verifyButton: 'Verify Code',
  tryAgain: 'Try Again',
  resendButton: 'Resend Code',
  whatsappCode: 'Get the code on WhatsApp',
  resendCountdown: 'Resend in',
  loading: 'Loading...',
  codeSent: 'A new code has been sent by SMS.',
  wrongNumber: 'Wrong number?',
  change: 'Change',
  invalidPhone: 'Invalid phone number. Please go back and try again.',
  enterCode: 'Please enter the 6-digit code',
  expired: 'Verification code has expired. Please request a new one.',
  invalidCode: 'Invalid verification code. Please try again.',
  tooManyAttempts: 'Too many attempts. Please try again later.',
  tooManyRequests: 'Too many requests. Please try again later.',
  roleNotFound: 'User role not found. Please try logging in again.',
  setupFailed: 'Could not set up your account. Please try again.',
  loginFailed: 'Login failed. Please try again.',
  expiredNewSent: 'Code expired. We have sent a new code by SMS.',
  goBack: 'Go back',
  smsNotArriving: 'SMS not arriving?',
  callUs: 'Call us',
  whatsapp: 'WhatsApp',
  helpMessage: 'Hello, I need help logging in to Dukaaon.',
};

/** Countdown as m:ss ("0:28"): reads the same in every language, no unit word. */
const formatCountdown = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

// Fallbacks passed to userFacingError (bundled too).
const VERIFY_FAILED = 'Could not verify the code. Please try again.';
const RESEND_FAILED = 'Could not send a new code. Please try again.';
const SETUP_FAILED = 'Could not set up your account. Please try again.';

/** Profile reads/writes after login must not hang the spinner. */
const PROFILE_STEP_TIMEOUT_MS = 15000;

export default function OTP() {
  const router = useRouter();
  const { phone, role, isNewUser } = useLocalSearchParams<{
    phone: string;
    role: string;
    isNewUser: string;
  }>();
  const { isLoading: languageLoading, currentLanguage } = useLanguage();
  const displayFont = useDisplayFont(currentLanguage);
  const insets = useSafeAreaInsets();
  const [otpFocused, setOtpFocused] = useState(false);
  const { t: translations } = useInstantTranslation(TEXTS);

  const VALID_ROLES = ['retailer', 'seller', 'wholesaler', 'manufacturer'] as const;
  type ValidRole = typeof VALID_ROLES[number];

  const [otp, setOtp] = useState('');
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [loading, setLoading] = useState(false);
  const [resendLoading, setResendLoading] = useState(false);
  const [countdown, setCountdown] = useState(30);
  // True once the code was accepted but the profile step failed: the code is
  // used up, so a retry must only redo the profile step (L4).
  const [needsProfileRetry, setNeedsProfileRetry] = useState(false);

  // Guards against double submit (auto-verify + button tap).
  const verifyingRef = useRef(false);
  // Last code we auto-submitted, so a wrong code is not re-sent on every render.
  const autoSubmittedRef = useRef<string | null>(null);
  // Session from a successful verification, kept for profile-step retries.
  const verifiedRef = useRef<{ user: any; session: any } | null>(null);

  // Countdown timer for resend OTP
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (countdown > 0) {
      timer = setTimeout(() => setCountdown(countdown - 1), 1000);
    }
    return () => {
      if (timer) clearTimeout(timer);
    };
  }, [countdown]);

  /** Map an otp-verify failure to one short, translated message. */
  const verifyErrorMessage = (err: OtpError | null | undefined): string => {
    const code = err?.code;
    if (code === 'expired' || code === 'already_used' || code === 'invalid_request') {
      return translations.expired;
    }
    if (code === 'invalid_otp') {
      return translations.invalidCode;
    }
    if (code === 'too_many_attempts' || err?.status === 429) {
      return translations.tooManyAttempts;
    }
    return userFacingError(err, VERIFY_FAILED);
  };

  /** Map an otp-send failure (resend) to one short, translated message. */
  const sendErrorMessage = (err: OtpError | null | undefined): string => {
    if (err?.code === 'rate_limited' || err?.status === 429) {
      return translations.tooManyRequests;
    }
    return userFacingError(err, RESEND_FAILED);
  };

  // Handle successful authentication with Supabase user
  const handleSuccessfulAuth = async (supabaseUser: any, isNewUser: boolean) => {
    try {
      console.log('Processing successful authentication for user:', supabaseUser.id);

      // Store user data in AsyncStorage
      await AsyncStorage.setItem('user_id', supabaseUser.id);
      await AsyncStorage.setItem('user_phone', supabaseUser.phone || phone);

      // Get user role from AsyncStorage
      const userRole = await AsyncStorage.getItem('user_role');

      if (!userRole || !VALID_ROLES.includes(userRole as ValidRole)) {
        console.error('Invalid or missing user role in storage:', userRole);
        setError(translations.roleNotFound);
        return;
      }

      const validatedRole: ValidRole = userRole as ValidRole;
      console.log('User role from storage:', validatedRole);

      // Update auth store with user data
      useAuthStore.getState().setUser({
        id: supabaseUser.id,
        phone_number: supabaseUser.phone || phone,
        email: supabaseUser.email,
        role: validatedRole,
        business_details: {}
      });

      // Check if user profile exists in Supabase (using 'profiles' table)
      const { data: existingProfile, error: profileError } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', supabaseUser.id)
        .single();

      if (profileError && profileError.code !== 'PGRST116') {
        console.error('Error checking existing profile:', profileError);
      }

      if (existingProfile) {
        console.log('Existing user profile found:', existingProfile);
        await handleProfileSuccess();
      } else {
        // Profile should have been created in handleVerifyOTP
        console.log('Profile not found - this should not happen with the new flow');
        setError(translations.setupFailed);
      }

    } catch (error: any) {
      console.error('Error in handleSuccessfulAuth:', error);
      setError(userFacingError(error, SETUP_FAILED));
    }
  };

  useEffect(() => {
    // Load phone number from AsyncStorage for Supabase OTP
    const loadPhoneNumber = async () => {
      try {
        const savedPhone = await AsyncStorage.getItem('user_phone');
        if (savedPhone) {
          console.log('Retrieved phone number from storage for OTP verification:', savedPhone);
        } else {
          console.error('No phone number found in storage');
        }
      } catch (error) {
        console.error('Error loading phone number:', error);
      }
    };

    loadPhoneNumber();
  }, []);

  /**
   * Everything after the code is accepted: profile lookup/creation, role
   * handling and session setup. Throws on failure so the caller can offer a
   * retry of just this step (the code itself is single use).
   */
  const completeProfileStep = async (verifiedUser: any, verifiedSession: any) => {
    // Store user data in AsyncStorage
    await AsyncStorage.setItem('user_id', verifiedUser.id);
    await AsyncStorage.setItem('user_phone', phone as string);
    await AsyncStorage.setItem('user_role', role as string);

    // Check if profile exists, if not create it manually
    const { data: existingProfile, error: profileCheckError } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', verifiedUser.id)
      .single();

    if (profileCheckError && profileCheckError.code === 'PGRST116') {
      // Profile doesn't exist, create it manually
      console.log('Creating profile manually for user:', verifiedUser.id);

      const { data: newProfile, error: profileCreateError } = await supabase
        .from('profiles')
        .insert({
          id: verifiedUser.id,
          phone_number: phone as string,
          role: role as string,
          language: 'en',
          status: 'active',
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString()
        })
        .select()
        .single();

      if (profileCreateError) {
        console.error('Error creating profile manually:', profileCreateError);
        throw profileCreateError;
      }

      console.log('Profile created successfully:', newProfile);
    } else if (profileCheckError) {
      console.error('Error checking existing profile:', profileCheckError);
      throw profileCheckError;
    } else {
      console.log('Profile already exists:', existingProfile);

      // CHECK IF USER CHANGED ROLE AND IF KYC IS INCOMPLETE
      // Allow role change only if KYC is not completed
      const existingRole = existingProfile.role;
      const selectedRole = role as string;

      if (existingRole !== selectedRole) {
        console.log(`User changed role from ${existingRole} to ${selectedRole}. Checking KYC status...`);

        // Check if KYC is completed for the existing role
        let isKycCompleted = false;

        if (existingRole === 'seller' || existingRole === 'wholesaler') {
          // Check seller_details table
          const { data: sellerData, error: sellerError } = await supabase
            .from('seller_details')
            .select('business_name, owner_name, gst_number')
            .eq('user_id', verifiedUser.id)
            .single();

          // KYC is complete if seller_details exists with all required fields
          isKycCompleted = !sellerError && sellerData &&
            sellerData.business_name &&
            sellerData.owner_name &&
            sellerData.gst_number;

          console.log('Seller KYC completion status:', isKycCompleted);
        } else if (existingRole === 'retailer') {
          // Check business_details in profile
          const hasBusinessDetails = existingProfile.business_details &&
            typeof existingProfile.business_details === 'object' &&
            Object.keys(existingProfile.business_details).length > 0 &&
            existingProfile.business_details.shopName &&
            existingProfile.business_details.shopName !== 'My Shop' &&
            existingProfile.business_details.ownerName &&
            existingProfile.business_details.address &&
            existingProfile.business_details.address !== 'Address pending';

          isKycCompleted = hasBusinessDetails;
          console.log('Retailer KYC completion status:', isKycCompleted);
        }

        if (!isKycCompleted) {
          // KYC not completed, allow role change
          console.log('KYC not completed. Updating role to:', selectedRole);

          const { error: updateError } = await supabase
            .from('profiles')
            .update({
              role: selectedRole,
              updated_at: new Date().toISOString()
            })
            .eq('id', verifiedUser.id);

          if (updateError) {
            console.error('Error updating role:', updateError);
          } else {
            console.log('Role updated successfully to:', selectedRole);
          }
        } else {
          // KYC completed, ignore role change
          console.log('KYC already completed. Keeping existing role:', existingRole);
          console.log('User cannot change role after completing KYC');
          // Update AsyncStorage to reflect the existing role
          await AsyncStorage.setItem('user_role', existingRole);
        }
      }
    }

    // CRITICAL FIX: Set the session in auth store to properly initialize auth state
    // This ensures the user and session are properly set before navigation
    if (verifiedSession) {
      console.log('Setting session in auth store after OTP verification');

      // Add a small delay to ensure database has committed the profile
      // This is important in production where there might be replication delay
      await new Promise(resolve => setTimeout(resolve, 300));

      await useAuthStore.getState().setSession(verifiedSession);
      console.log('Session set successfully, user state initialized');
    } else {
      console.error('No session available after OTP verification');
      throw new Error('No session available after OTP verification');
    }

    // Set auth_verified flag for persistent login
    await AsyncStorage.setItem('auth_verified', 'true');

    // Set auth_verified flag for persistent login
    await AsyncStorage.setItem('auth_verified', 'true');
  };

  const handleVerifyOTP = async () => {
    if (verifyingRef.current) return;

    if (!phone || !/^\d{10}$/.test(phone)) {
      setError(translations.invalidPhone);
      return;
    }

    const alreadyVerified = verifiedRef.current;
    if (!alreadyVerified && otp.length !== 6) {
      setError(translations.enterCode);
      return;
    }

    verifyingRef.current = true;
    setLoading(true);
    setError('');
    setInfo('');

    try {
      let verified = alreadyVerified;

      if (!verified) {
        console.log('Verifying OTP for phone:', phone);
        const { data, error } = await verifyPhoneOtp(phone as string, otp);

        if (error) {
          console.error('OTP verification error:', error);
          setError(verifyErrorMessage(error));
          return;
        }

        if (!data.user || !data.session) {
          console.error('OTP verification returned no user/session');
          setError(translations.loginFailed);
          return;
        }

        console.log('OTP verified successfully for user:', data.user.id);
        verified = { user: data.user, session: data.session };
        verifiedRef.current = verified;
        successHaptic();
      } else {
        console.log('Code already accepted; retrying only the profile step');
      }

      try {
        await withTimeout(completeProfileStep(verified.user, verified.session), PROFILE_STEP_TIMEOUT_MS);
      } catch (profileStepError) {
        console.error('Profile step after OTP failed:', profileStepError);
        setNeedsProfileRetry(true);
        setError(userFacingError(profileStepError, SETUP_FAILED));
        return;
      }

      setNeedsProfileRetry(false);
      // Navigate based on user profile and role
      await handleProfileSuccess();
    } catch (error: any) {
      console.error('Verification error:', error);
      setError(userFacingError(error, VERIFY_FAILED));
    } finally {
      verifyingRef.current = false;
      setLoading(false);
    }
  };

  // Auto-verify as soon as 6 digits are entered (typed or SMS autofill).
  useEffect(() => {
    if (otp.length !== 6 || verifiedRef.current || verifyingRef.current) return;
    if (autoSubmittedRef.current === otp) return;
    autoSubmittedRef.current = otp;
    handleVerifyOTP();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [otp]);

  const handleChangeNumber = () => {
    router.replace(`/(auth)/login?phone=${encodeURIComponent(String(phone ?? ''))}&role=${encodeURIComponent(String(role ?? ''))}`);
  };



  // Function to handle successful profile creation/authentication
  const handleProfileSuccess = async () => {
    try {
      console.log('Handling profile success...');

      // Get the current user from auth store
      const currentUser = useAuthStore.getState().user;

      if (!currentUser) {
        console.error('No current user found in handleProfileSuccess');
        router.replace('/(auth)/login');
        return;
      }

      console.log('Current user from auth store:', currentUser);

      // Fetch profile with retry logic to handle database replication delay
      // This is especially important in production where there might be slight delays
      let profile = null;
      let retryCount = 0;
      const maxRetries = 3;
      const retryDelays = [500, 1000, 2000]; // Exponential backoff

      while (!profile && retryCount < maxRetries) {
        const { data: profileData, error: profileError } = await supabase
          .from('profiles')
          .select('*')
          .eq('id', currentUser.id)
          .single();

        if (!profileError && profileData) {
          profile = profileData;
          console.log('Profile fetched successfully on attempt', retryCount + 1);
        } else if (profileError && profileError.code === 'PGRST116') {
          // Profile not found - might be replication delay
          retryCount++;
          if (retryCount < maxRetries) {
            console.log(`Profile not found, retrying in ${retryDelays[retryCount - 1]}ms (attempt ${retryCount}/${maxRetries})...`);
            await new Promise(resolve => setTimeout(resolve, retryDelays[retryCount - 1]));
          }
        } else if (profileError) {
          console.error('Error getting profile:', profileError);
          break;
        }
      }

      if (!profile) {
        // If we still can't find the profile after retries, use the currentUser from auth store
        // This is the minimal profile we created in setSession for new users
        console.log('Could not fetch profile from DB, using auth store user');
        profile = currentUser;
      }

      console.log('Current user profile:', profile);
      console.log('Current user role:', profile.role);

      if (profile.role === 'seller' || profile.role === 'wholesaler') {
        // For all sellers (including wholesalers and manufacturers), check seller details
        console.log('User is a seller/wholesaler, checking seller details...');

        try {
          // Check for seller details - all required columns
          const { data: sellerData, error: sellerError } = await supabase
            .from('seller_details')
            .select('business_name, owner_name, seller_type, registration_number, gst_number, address')
            .eq('user_id', currentUser.id)
            .single();

          if (sellerError && sellerError.code !== 'PGRST116') {
            console.log('Error fetching seller details:', sellerError);
          }

          console.log('Seller details:', sellerData);

          // Check if all required seller details are complete
          const hasCompleteDetails = sellerData &&
            sellerData.business_name &&
            sellerData.owner_name &&
            sellerData.seller_type &&
            sellerData.registration_number &&
            sellerData.gst_number &&
            sellerData.address;

          if (hasCompleteDetails) {
            console.log('Seller has complete details, redirecting to wholesaler home');
            router.replace('/(main)/wholesaler');
          } else {
            // Otherwise redirect to seller KYC
            console.log('Seller missing details, redirecting to seller KYC');
            router.replace('/(auth)/seller-kyc');
          }
        } catch (error) {
          console.error('Error in seller details check:', error);
          router.replace('/(auth)/seller-kyc');
        }
      } else if (profile.role === 'retailer') {
        // For retailers, check if they have business details
        console.log('User is a retailer, checking business details...');
        console.log('Business details from profile:', profile.business_details);

        // Check if business_details exists and has all required fields
        const hasBusinessDetails = profile.business_details &&
          typeof profile.business_details === 'object' &&
          Object.keys(profile.business_details).length > 0 &&
          profile.business_details.shopName &&
          profile.business_details.shopName !== 'My Shop' &&
          profile.business_details.ownerName &&
          profile.business_details.address &&
          profile.business_details.address !== 'Address pending';

        console.log('Has complete business details:', hasBusinessDetails);

        if (hasBusinessDetails) {
          // Retailer has business details, redirect to home
          console.log('Retailer has complete business details, redirecting to home');
          router.replace('/(main)/home/');
        } else {
          // Retailer doesn't have business details or business_details is empty, redirect to KYC
          console.log('Retailer missing or empty business details, redirecting to retailer KYC');
          router.replace('/(auth)/retailer-kyc');
        }
      } else {
        // For any other roles, redirect to login
        console.log('Unknown role, redirecting to login');
        router.replace('/(auth)/login');
      }
    } catch (error) {
      console.error('Error in handleProfileSuccess:', error);
      router.replace('/(auth)/login');
    }
  };

  // Helper function to check if this is a new phone number
  const isNewPhoneNumber = async (phoneNumber: string): Promise<boolean> => {
    try {
      const formattedPhone = phoneNumber;

      // Check if profile exists in Supabase
      const { data: existingProfile, error } = await supabase
        .from('profiles')
        .select('id')
        .eq('phone_number', formattedPhone)
        .limit(1);

      if (error) {
        console.error('Error checking for existing profile:', error);
        return true; // Assume new user if we can't check
      }

      const isNew = !existingProfile || existingProfile.length === 0;
      console.log(`Phone ${formattedPhone} is ${isNew ? 'new' : 'existing'} user`);
      return isNew;
    } catch (error) {
      console.error('Error in isNewPhoneNumber check:', error);
      return true; // Assume new user if error occurs
    }
  };

  // Helper function to create profile using the unified function
  const createProfileSafely = async (
    userId: string,
    phoneNumber: string,
    userRole: string,
    supabaseUser: any
  ) => {
    try {
      console.log('--------------------------------');
      console.log('PROFILE CREATION STARTED');
      console.log('User ID:', userId);
      console.log('Phone:', phoneNumber);
      console.log('Role:', userRole);
      console.log('--------------------------------');

      console.log('Attempting to create profile safely for phone:', phoneNumber);

      // Format phone number consistently
      const formattedPhone = phoneNumber;

      // Use the unified profile creation function
      console.log('Using create_profile_unified RPC function...');

      const { data: result, error } = await supabase.rpc(
        'create_profile_unified',
        {
          phone_number: formattedPhone,
          user_role: userRole
        }
      );

      if (error) {
        console.error('Error using create_profile_unified:', error);
        throw new Error(`Profile creation failed: ${error.message}`);
      }

      if (result && result.success) {
        console.log('Successfully created profile with create_profile_unified:', result);
        return result.profile;
      } else {
        console.error('Profile creation returned unsuccessful result:', result);
        throw new Error('Profile creation was not successful');
      }

    } catch (error) {
      console.error('Unhandled error in createProfileSafely:', error);
      throw new Error('Profile creation failed');
    }
  };

  // Validate if a string is a valid UUID
  const isValidUuid = (str: string): boolean => {
    const regex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    return regex.test(str);
  };

  // Firebase verification function removed - using Supabase auth only



  // Helper function to handle expired OTP
  const handleExpiredOTP = async () => {
    console.log('OTP expired, requesting a new one...');
    console.log('Environment:', envConfig.environment, 'Production:', envConfig.isProduction);

    // Clear the expired code from the input
    setOtp('');
    autoSubmittedRef.current = null;

    try {
      const { error } = await sendPhoneOtp(phone as string);

      if (error) {
        console.error('Failed to send new OTP:', error);
        setError(sendErrorMessage(error));
      } else {
        console.log('Successfully requested new OTP');
        setError('');
        setInfo(translations.expiredNewSent);
        setCountdown(30);
      }
    } catch (error: any) {
      console.error('Error requesting new OTP after expiration:', error);
      setError(userFacingError(error, RESEND_FAILED));
    }
  };

  const handleResendOTP = async () => {
    if (countdown > 0 || resendLoading) return;

    setResendLoading(true);
    setError('');
    setInfo('');

    try {
      console.log('Resending OTP to:', phone);
      const { error } = await sendPhoneOtp(phone as string);

      if (error) {
        console.error('Resend OTP error:', error);
        setError(sendErrorMessage(error));
        return;
      }

      console.log('OTP resent successfully');
      setOtp('');
      autoSubmittedRef.current = null;
      setCountdown(30); // Reset countdown
      setInfo(translations.codeSent);
    } catch (error: any) {
      console.error('Resend error:', error);
      setError(userFacingError(error, RESEND_FAILED));
    } finally {
      setResendLoading(false);
    }
  };

  const handleWhatsAppCode = async () => {
    if (resendLoading || loading) return;
    setResendLoading(true);
    setError('');
    setInfo('');
    try {
      const { error } = await resendPhoneOtpVia(phone as string, 'whatsapp');
      if (error) {
        setError(sendErrorMessage(error));
        return;
      }
      setOtp('');
      autoSubmittedRef.current = null;
      setCountdown(30);
      setInfo(translations.codeSent);
    } catch (error: any) {
      setError(userFacingError(error, RESEND_FAILED));
    } finally {
      setResendLoading(false);
    }
  };
  // A short warning buzz whenever an error message appears.
  useEffect(() => {
    if (error) warningHaptic();
  }, [error]);

  const verifyDisabled = loading || (!needsProfileRetry && otp.length !== 6);
  const resendDisabled = resendLoading || countdown > 0 || loading;

  // Show loading state while language is being loaded (after all hooks, L3)
  if (languageLoading) {
    return (
      <View style={[styles.container, styles.loadingContainer]}>
        <SystemStatusBar style="dark" />
        <Text style={styles.loadingText}>{translations.loading}</Text>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <SystemStatusBar style="dark" />

      {/* Task header: back goes to the login screen with the number kept. */}
      <View style={[styles.header, { paddingTop: insets.top + SPACE.xs }]}>
        <Pressable
          onPress={handleChangeNumber}
          style={styles.backButton}
          android_ripple={{ color: SF.cream2, borderless: true }}
          accessibilityRole="button"
          accessibilityLabel={translations.goBack}
          disabled={loading}
        >
          <MaterialCommunityIcons name="arrow-left" size={26} color={SF.cocoa} />
        </Pressable>
      </View>

      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + SPACE.xl }]}
        keyboardShouldPersistTaps="handled"
      >
        <DisplayText style={styles.title} accessibilityRole="header">{translations.title}</DisplayText>
        <Text style={styles.subtitle}>{translations.subtitle}</Text>
        {phone ? <DisplayText style={styles.phoneText}>+91 {phone}</DisplayText> : null}

        <Pressable
          onPress={handleChangeNumber}
          style={styles.textButton}
          android_ripple={{ color: SF.cream2 }}
          accessibilityRole="button"
          accessibilityLabel={`${translations.wrongNumber} ${translations.change}`}
          disabled={loading}
        >
          <Text style={styles.changeNumberText}>
            {translations.wrongNumber} <Text style={styles.textButtonLabel}>{translations.change}</Text>
          </Text>
        </Pressable>

        <Text style={styles.otpLabel}>{translations.otpLabel}</Text>
        <TextInput
          value={otp}
          onChangeText={(text) => {
            // Only allow numeric input and limit to 6 digits
            const numericText = text.replace(/[^0-9]/g, '').slice(0, 6);
            setOtp(numericText);
            if (error && !needsProfileRetry) setError('');
          }}
          keyboardType="number-pad"
          autoComplete="sms-otp"
          textContentType="oneTimeCode"
          maxLength={6}
          style={[
            styles.otpInput,
            displayFont ? { fontFamily: displayFont } : styles.otpInputFallback,
            otpFocused && styles.otpInputFocused,
            !!error && styles.otpInputError,
          ]}
          autoFocus
          textAlign="center"
          editable={!loading && !needsProfileRetry}
          onFocus={() => setOtpFocused(true)}
          onBlur={() => setOtpFocused(false)}
          selectionColor={SF.awning}
          cursorColor={SF.awning}
          accessibilityLabel={translations.otpLabel}
          accessibilityHint={error || undefined}
        />

        {error ? (
          <Text style={styles.errorText} accessibilityLiveRegion="polite">{error}</Text>
        ) : null}
        {info && !error ? (
          <Text style={styles.infoText} accessibilityLiveRegion="polite">{info}</Text>
        ) : null}

        <Pressable
          onPress={handleVerifyOTP}
          disabled={verifyDisabled}
          style={[styles.verifyButton, verifyDisabled && !loading && styles.verifyButtonDisabled]}
          android_ripple={{ color: 'rgba(255,255,255,0.25)' }}
          accessibilityRole="button"
          accessibilityLabel={needsProfileRetry ? translations.tryAgain : translations.verifyButton}
          accessibilityState={{ disabled: verifyDisabled, busy: loading }}
        >
          {loading ? (
            <ActivityIndicator color={SF.paper} size="small" />
          ) : (
            <DisplayText style={styles.verifyLabel}>
              {needsProfileRetry ? translations.tryAgain : translations.verifyButton}
            </DisplayText>
          )}
        </Pressable>

        {!needsProfileRetry && (
          <Pressable
            onPress={handleResendOTP}
            disabled={resendDisabled}
            style={styles.textButton}
            android_ripple={{ color: SF.cream2 }}
            accessibilityRole="button"
            accessibilityState={{ disabled: resendDisabled, busy: resendLoading }}
          >
            {resendLoading ? (
              <ActivityIndicator color={SF.awning} size="small" />
            ) : (
              <Text style={[styles.textButtonLabel, countdown > 0 && styles.textButtonWaiting]}>
                {countdown > 0
                  ? `${translations.resendCountdown} ${formatCountdown(countdown)}`
                  : translations.resendButton
                }
              </Text>
            )}
          </Pressable>
        )}
        {WHATSAPP_OTP_ENABLED && !needsProfileRetry && (
          <Pressable
            onPress={handleWhatsAppCode}
            disabled={resendLoading || loading}
            style={styles.textButton}
            android_ripple={{ color: SF.cream2 }}
            accessibilityRole="button"
          >
            <Text style={styles.textButtonLabel}>{translations.whatsappCode}</Text>
          </Pressable>
        )}
        {/* A person is always one tap away (PRODUCT.md), before login too. */}
        <View style={styles.helpRow}>
          <Text style={styles.helpLabel}>{translations.smsNotArriving}</Text>
          <View style={styles.helpLinks}>
            <Pressable
              onPress={callSupport}
              style={styles.helpLink}
              android_ripple={{ color: SF.cream2 }}
              accessibilityRole="button"
              accessibilityLabel={`${translations.smsNotArriving} ${translations.callUs}`}
            >
              <MaterialCommunityIcons name="phone-outline" size={20} color={SF.awning} />
              <Text style={styles.helpLinkText}>{translations.callUs}</Text>
            </Pressable>
            <Pressable
              onPress={() => whatsappSupport(phone ? `${translations.helpMessage} +91 ${phone}` : translations.helpMessage)}
              style={styles.helpLink}
              android_ripple={{ color: SF.cream2 }}
              accessibilityRole="button"
              accessibilityLabel={`${translations.smsNotArriving} ${translations.whatsapp}`}
            >
              <MaterialCommunityIcons name="whatsapp" size={20} color={SF.awning} />
              <Text style={styles.helpLinkText}>{translations.whatsapp}</Text>
            </Pressable>
          </View>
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
  loadingContainer: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  loadingText: {
    ...TYPE.body,
    color: SF.ink2,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: SPACE.xs,
    paddingBottom: SPACE.xs,
    backgroundColor: SF.paper,
  },
  backButton: {
    width: MIN_TOUCH,
    height: MIN_TOUCH,
    borderRadius: MIN_TOUCH / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  content: {
    flexGrow: 1,
    alignItems: 'center',
    paddingHorizontal: SPACE.xl,
    paddingTop: SPACE.lg,
  },
  title: {
    ...TYPE.title,
    fontSize: 24,
    lineHeight: 30,
    textAlign: 'center',
    marginBottom: SPACE.sm,
    color: SF.cocoa,
  },
  subtitle: {
    ...TYPE.body,
    textAlign: 'center',
    color: SF.ink,
    marginBottom: SPACE.xs,
  },
  phoneText: {
    fontSize: 20,
    lineHeight: 26,
    textAlign: 'center',
    color: SF.cocoa,
  },
  textButton: {
    minHeight: MIN_TOUCH,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: SPACE.md,
    borderRadius: RADIUS.md,
    overflow: 'hidden',
  },
  changeNumberText: {
    ...TYPE.body,
    color: SF.ink2,
    textAlign: 'center',
  },
  textButtonLabel: {
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '700',
    color: SF.awning,
    textAlign: 'center',
  },
  helpRow: {
    alignItems: 'center',
    marginTop: SPACE.lg,
  },
  helpLabel: {
    ...TYPE.meta,
    color: SF.ink2,
    textAlign: 'center',
  },
  helpLinks: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
  },
  helpLink: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: MIN_TOUCH,
    paddingHorizontal: SPACE.md,
    borderRadius: RADIUS.md,
    gap: 6,
  },
  helpLinkText: {
    ...TYPE.label,
    color: SF.awning,
  },
  textButtonWaiting: {
    color: SF.ink2,
    fontWeight: '600',
  },
  otpLabel: {
    ...TYPE.label,
    color: SF.cocoa,
    alignSelf: 'stretch',
    marginTop: SPACE.lg,
    marginBottom: 6,
  },
  otpInput: {
    alignSelf: 'stretch',
    minHeight: 72,
    fontSize: 28,
    lineHeight: 36,
    letterSpacing: 12,
    color: SF.cocoa,
    backgroundColor: SF.cream,
    borderRadius: RADIUS.lg,
    borderWidth: 2,
    borderColor: SF.cream2,
    paddingHorizontal: SPACE.lg,
    paddingVertical: SPACE.sm,
    marginBottom: SPACE.lg,
  },
  otpInputFallback: {
    fontWeight: '700',
  },
  otpInputFocused: {
    borderColor: SF.awning,
  },
  otpInputError: {
    borderColor: SF.danger,
  },
  errorText: {
    color: SF.danger,
    fontSize: 14,
    lineHeight: 19,
    textAlign: 'center',
    marginBottom: SPACE.lg,
  },
  infoText: {
    color: SF.save,
    ...TYPE.body,
    textAlign: 'center',
    marginBottom: SPACE.lg,
  },
  verifyButton: {
    alignSelf: 'stretch',
    minHeight: 56,
    borderRadius: RADIUS.lg,
    backgroundColor: SF.awning,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACE.lg,
    marginBottom: SPACE.sm,
    overflow: 'hidden',
  },
  verifyButtonDisabled: {
    opacity: 0.5,
  },
  verifyLabel: {
    ...TYPE.button,
    color: SF.paper,
  },
});
