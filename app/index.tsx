/**
 * App Entry Point - Simplified Auth Loading
 * 
 * This component handles the initial app loading and navigation.
 * It uses SimpleAuthLoader for a cache-first approach:
 * 1. Check AsyncStorage for cached auth (fast)
 * 2. Navigate immediately based on cache
 * 3. Validate session in background (non-blocking)
 * 
 * Requirements: 1.1, 1.2, 1.3, 4.1, 4.2, 5.1, 5.2, 5.3
 */

import { useRouter } from 'expo-router';
import React, { useEffect, useState, useRef } from 'react';
import { View, Text, StyleSheet, Image, Animated, Dimensions, SafeAreaView, Pressable, ActivityIndicator } from 'react-native';
import { useAuthStore } from '../store/auth';
import { SimpleAuthLoader, type CachedAuthResult } from '../services/auth/SimpleAuthLoader';
import { supabase, setCachedAccessToken, initializeSupabaseSession } from '../services/supabase/supabase';
import { supabaseConfig, supabaseAuthStorageKey } from '../config/secrets';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useInstantTranslation } from '../hooks/useInstantTranslation';
import { withTimeout } from '../utils/userFacingError';
import { RADIUS, SF, SPACE, TYPE } from '../constants/shopfront';
import { DisplayText } from '../components/shopfront/DisplayText';

// Get screen dimensions
const { width, height } = Dimensions.get('window');

// Maximum splash duration
const MAX_SPLASH_DURATION_MS = 10000;

// Supabase configuration — single source of truth is config/secrets.ts.
// These were previously hardcoded here, which meant the project could not be
// changed without editing app code and kept a copy of the anon key in a second
// place.
const SUPABASE_URL = supabaseConfig.url;
const SUPABASE_ANON_KEY = supabaseConfig.anonKey;
const SUPABASE_AUTH_KEY = supabaseAuthStorageKey;

// Splash network calls must finish well inside MAX_SPLASH_DURATION_MS.
const SESSION_INIT_TIMEOUT_MS = 6000;
const REFRESH_TIMEOUT_MS = 7000;
const PROFILE_FETCH_TIMEOUT_MS = 6000;
// Background retries of a token refresh that failed for a transient reason.
const BACKGROUND_REFRESH_RETRY_DELAYS_MS = [15000, 45000, 120000];

// Bundled in constants/translations (auth.ts / common.ts).
const TEXTS = {
  tagline: 'Your One-Stop B2B Marketplace',
  loading: 'Loading...',
  somethingWrong: 'Something went wrong',
  retry: 'Retry',
  chooseLanguage: 'Choose Language',
  welcome: 'Welcome to Dukaaon',
  goToHome: 'Go to Home',
};

type RefreshOutcome =
  | { kind: 'ok'; session: any }
  | { kind: 'invalid'; status: number }   // 400/401: refresh token is definitively bad
  | { kind: 'transient'; reason: string }; // 5xx, 429, network, timeout

/** POST the refresh token. Only 400/401 count as "log the user out". */
async function refreshSessionToken(refreshToken: string): Promise<RefreshOutcome> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REFRESH_TIMEOUT_MS);
  try {
    const response = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, {
      method: 'POST',
      headers: {
        'apikey': SUPABASE_ANON_KEY,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ refresh_token: refreshToken }),
      signal: controller.signal,
    });
    if (response.ok) {
      return { kind: 'ok', session: await response.json() };
    }
    const errorText = await response.text().catch(() => '');
    console.warn('Index: Token refresh failed:', response.status, errorText);
    if (response.status === 400 || response.status === 401) {
      return { kind: 'invalid', status: response.status };
    }
    return { kind: 'transient', reason: `HTTP ${response.status}` };
  } catch (err: any) {
    return { kind: 'transient', reason: err?.name === 'AbortError' ? 'timeout' : (err?.message || 'network') };
  } finally {
    clearTimeout(timer);
  }
}

/** Store a refreshed session everywhere the app reads it from. */
async function applyRefreshedSession(newSessionData: any) {
  await AsyncStorage.setItem(SUPABASE_AUTH_KEY, JSON.stringify(newSessionData));
  // CRITICAL: Update the in-memory token cache for immediate use by customFetch
  setCachedAccessToken(newSessionData.access_token);
  useAuthStore.setState({ session: newSessionData as any });
  // NOTE: We do NOT call setSession - it hangs on React Native!
}

export default function Index() {
  const router = useRouter();
  const { t } = useInstantTranslation(TEXTS);
  const [loading, setLoading] = useState(true);
  const [navigating, setNavigating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Exactly one splash navigation (auth flow or safety timer, whichever is first).
  const navigatedRef = useRef(false);
  // Cached auth, read first so the safety timer can send a signed-in user to the app.
  const cachedAuthRef = useRef<CachedAuthResult | null>(null);

  // The splash fades in once (400ms, opacity only). The spinner is the only
  // thing that loops, and only while this screen is shown.
  const fadeAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.timing(fadeAnim, {
      toValue: 1,
      duration: 400,
      useNativeDriver: true,
    }).start();
  }, []);

  /** Navigate away from the splash once. Returns false if already navigated. */
  const leaveSplash = (target: string) => {
    if (navigatedRef.current) return false;
    navigatedRef.current = true;
    setNavigating(true);
    setLoading(false);
    console.log('Index: Navigating to', target);
    router.replace(target as any);
    return true;
  };

  /** The refresh token is definitively invalid: clear auth and start again. */
  const logoutToLanguage = async () => {
    await SimpleAuthLoader.clearCachedAuth();
    await useAuthStore.getState().clearAuth();
    navigatedRef.current = true;
    setNavigating(true);
    setLoading(false);
    router.replace('/(auth)/language');
  };

  /**
   * Retry a refresh that failed for a transient reason (offline, 5xx, 429,
   * timeout) without blocking the user. Stops once some other path has
   * refreshed the token, and only logs out on a definitive 400/401.
   */
  const scheduleBackgroundRefresh = (attempt: number = 0) => {
    if (attempt >= BACKGROUND_REFRESH_RETRY_DELAYS_MS.length) return;
    setTimeout(async () => {
      try {
        const sessionStr = await AsyncStorage.getItem(SUPABASE_AUTH_KEY);
        const sessionData = sessionStr ? JSON.parse(sessionStr) : null;
        const refreshToken: string | undefined = sessionData?.refresh_token;
        if (!refreshToken) return;
        const now = Math.floor(Date.now() / 1000);
        if (attempt > 0 && sessionData?.expires_at && sessionData.expires_at - now > 5 * 60) {
          // Someone else (supabase-js auto refresh) already got a fresh token.
          return;
        }
        const outcome = await refreshSessionToken(refreshToken);
        if (outcome.kind === 'ok') {
          console.log('Index: Background token refresh succeeded');
          await applyRefreshedSession(outcome.session);
          return;
        }
        if (outcome.kind === 'invalid') {
          // Only log out if the token we used is still the stored one (it was
          // not rotated by another refresh in the meantime).
          const latest = await AsyncStorage.getItem(SUPABASE_AUTH_KEY);
          const latestToken = latest ? JSON.parse(latest)?.refresh_token : undefined;
          if (latestToken === refreshToken) {
            console.warn('Index: Background refresh says session is invalid, logging out');
            await logoutToLanguage();
          }
          return;
        }
        console.warn('Index: Background refresh still failing:', outcome.reason);
        scheduleBackgroundRefresh(attempt + 1);
      } catch (err) {
        console.warn('Index: Background refresh error:', err);
        scheduleBackgroundRefresh(attempt + 1);
      }
    }, BACKGROUND_REFRESH_RETRY_DELAYS_MS[attempt]);
  };

  /**
   * Main auth check and navigation effect
   */
  useEffect(() => {
    let isMounted = true;

    const checkAuthAndNavigate = async () => {
      console.log('Index: Starting simplified auth check');
      const startTime = Date.now();

      try {
        // Step 1: Check cached auth first (AsyncStorage only, fast). The safety
        // timer below relies on this to keep signed-in users signed in.
        const result = await SimpleAuthLoader.checkCachedAuth();
        cachedAuthRef.current = result;
        console.log('Index: Cache check completed', {
          checkTime: Date.now() - startTime,
          isAuthenticated: result.isAuthenticated,
          navigateTo: result.navigateTo
        });

        if (result.isAuthenticated && result.profile) {
          console.log('Index: Setting user in auth store');
          useAuthStore.getState().setUser(result.profile);
        }

        // Step 2: Initialize Supabase session (bounded; it may refresh over the network)
        try {
          await withTimeout(initializeSupabaseSession(), SESSION_INIT_TIMEOUT_MS);
          console.log('Index: Supabase session initialized');
        } catch (initErr) {
          console.warn('Index: Supabase session init slow/failed, continuing with cache:', initErr);
        }

        if (!isMounted) return;

        // Step 3: Refresh the token for signed-in users. Don't trust local
        // expires_at - the server may have invalidated the token.
        if (result.isAuthenticated && result.profile) {
          let sessionData: any = null;
          try {
            const sessionStr = await AsyncStorage.getItem(SUPABASE_AUTH_KEY);
            sessionData = sessionStr ? JSON.parse(sessionStr) : null;
          } catch (parseErr) {
            console.warn('Index: Could not read stored session:', parseErr);
          }

          if (!sessionData?.refresh_token) {
            console.log('Index: No stored session/refresh_token, redirecting to language');
            leaveSplash('/(auth)/language');
            return;
          }

          const outcome = await refreshSessionToken(sessionData.refresh_token);

          if (outcome.kind === 'ok') {
            const newSessionData = outcome.session;
            console.log('Index: Token refreshed successfully, user:', newSessionData.user?.id);
            await applyRefreshedSession(newSessionData);

            // Fetch fresh profile with seller_details using direct fetch (bounded)
            try {
              const controller = new AbortController();
              const timer = setTimeout(() => controller.abort(), PROFILE_FETCH_TIMEOUT_MS);
              try {
                const profileResponse = await fetch(
                  `${SUPABASE_URL}/rest/v1/profiles?id=eq.${newSessionData.user.id}&select=*,seller_details:seller_details(*)`,
                  {
                    method: 'GET',
                    headers: {
                      'apikey': SUPABASE_ANON_KEY,
                      'Authorization': `Bearer ${newSessionData.access_token}`,
                      'Content-Type': 'application/json'
                    },
                    signal: controller.signal,
                  }
                );
                if (profileResponse.ok) {
                  const profileArr = await profileResponse.json();
                  if (profileArr && profileArr[0]) {
                    console.log('Index: Fresh profile fetched successfully');
                    useAuthStore.getState().setUser(profileArr[0]);
                    await SimpleAuthLoader.cacheAuthData(profileArr[0], newSessionData);
                  }
                } else {
                  console.warn('Index: Profile fetch failed, using cached data');
                }
              } finally {
                clearTimeout(timer);
              }
            } catch (profileErr) {
              console.warn('Index: Failed to fetch fresh profile, using cached data:', profileErr);
            }
          } else if (outcome.kind === 'invalid') {
            // HTTP 400/401 (invalid_grant / invalid refresh token): start fresh.
            // This also applies if the safety timer already sent the user into the app.
            console.warn('Index: Refresh token invalid (HTTP ' + outcome.status + '), logging out');
            await logoutToLanguage();
            return;
          } else {
            // Offline, 5xx, 429 or timeout: keep the cached session and profile,
            // continue to the app and retry the refresh in the background.
            console.warn('Index: Token refresh failed transiently (' + outcome.reason + '), continuing with cached session');
            scheduleBackgroundRefresh(0);
          }
        }

        if (!isMounted) return;

        // Step 4: Navigate to appropriate screen
        leaveSplash(result.navigateTo);

        // Step 5: Set logout callback
        if (result.isAuthenticated) {
          SimpleAuthLoader.setLogoutCallback(() => {
            console.log('Index: Background validation triggered logout');
            useAuthStore.getState().clearAuth();
            router.replace('/(auth)/language');
          });
        }

      } catch (err) {
        console.error('Index: Error during auth check', err);
        if (!isMounted) return;

        // Keep a signed-in user signed in; otherwise start at language selection.
        const cached = cachedAuthRef.current;
        leaveSplash(cached?.isAuthenticated ? cached.navigateTo : '/(auth)/language');
      }
    };

    checkAuthAndNavigate();

    return () => {
      isMounted = false;
    };
  }, []);

  /**
   * Safety timeout - ensures splash screen never shows indefinitely. It must not
   * log anyone out: a user with cached auth goes to the app (the refresh keeps
   * running and only a definitive 400/401 logs them out).
   */
  useEffect(() => {
    const timer = setTimeout(() => {
      if (navigatedRef.current) return;
      const cached = cachedAuthRef.current;
      if (cached?.isAuthenticated) {
        console.log('Index: Safety timeout reached, continuing with cached session');
        if (cached.profile) useAuthStore.getState().setUser(cached.profile);
        leaveSplash(cached.navigateTo);
      } else {
        console.log('Index: Safety timeout reached, navigating to language screen');
        leaveSplash('/(auth)/language');
      }
    }, MAX_SPLASH_DURATION_MS);

    return () => clearTimeout(timer);
  }, []);

  // Show splash screen during loading OR navigating
  if (loading || navigating) {
    return (
      <View style={styles.container}>
        <SafeAreaView style={styles.safeArea}>
          <Animated.View style={[styles.contentContainer, { opacity: fadeAnim }]}>
            {/* The logo's own saffron ground blends into the screen. */}
            <Image
              source={require('../assets/images/logo.png')}
              style={styles.logo}
              resizeMode="contain"
              accessibilityRole="image"
              accessibilityLabel="dukaaOn"
            />

            <Text style={styles.tagline}>{t.tagline}</Text>

            <ActivityIndicator
              size="large"
              color={SF.cocoa}
              style={styles.spinner}
              accessibilityLabel={t.loading}
            />

            <Text style={styles.loadingText}>{t.loading}</Text>
          </Animated.View>
        </SafeAreaView>
      </View>
    );
  }

  // Error state view
  if (error) {
    return (
      <View style={styles.container}>
        <SafeAreaView style={styles.safeArea}>
          <Image
            source={require('../assets/images/logo.png')}
            style={styles.logo}
            resizeMode="contain"
            accessibilityRole="image"
            accessibilityLabel="dukaaOn"
          />

          <DisplayText style={styles.errorText}>{t.somethingWrong}</DisplayText>

          <SplashButton
            label={t.retry}
            onPress={() => {
              setLoading(true);
              setError(null);
              router.replace('/');
            }}
          />

          <SplashButton
            label={t.chooseLanguage}
            onPress={() => router.replace('/(auth)/language')}
          />
        </SafeAreaView>
      </View>
    );
  }

  // Fallback view
  return (
    <View style={styles.container}>
      <SafeAreaView style={styles.safeArea}>
        <Image
          source={require('../assets/images/logo.png')}
          style={styles.logo}
          resizeMode="contain"
          accessibilityRole="image"
          accessibilityLabel="dukaaOn"
        />

        <DisplayText style={styles.welcomeText}>{t.welcome}</DisplayText>

        <SplashButton label={t.goToHome} onPress={() => router.replace('/(main)/home/')} />

        <SplashButton label={t.chooseLanguage} onPress={() => router.replace('/(auth)/language')} />
      </SafeAreaView>
    </View>
  );
}

/** White button with a cocoa label: readable on the saffron ground. */
function SplashButton({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable
      style={styles.button}
      android_ripple={{ color: SF.cream2 }}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      <DisplayText style={styles.buttonText}>{label}</DisplayText>
    </Pressable>
  );
}

// The logo is 402 x 226; shown large and centred.
const LOGO_WIDTH = Math.min(width * 0.8, 360);

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: SF.saffron,
  },
  safeArea: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: SPACE.xl,
  },
  contentContainer: {
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  logo: {
    width: LOGO_WIDTH,
    height: Math.round((LOGO_WIDTH * 226) / 402),
    marginBottom: SPACE.md,
  },
  tagline: {
    ...TYPE.bodyStrong,
    color: SF.cocoa,
    textAlign: 'center',
    marginBottom: height * 0.04,
  },
  spinner: {
    marginBottom: SPACE.md,
  },
  loadingText: {
    ...TYPE.body,
    color: SF.cocoa,
  },
  errorText: {
    ...TYPE.title,
    color: SF.cocoa,
    textAlign: 'center',
    marginVertical: SPACE.xl,
  },
  welcomeText: {
    ...TYPE.title,
    color: SF.cocoa,
    textAlign: 'center',
    marginVertical: SPACE.lg,
  },
  button: {
    marginTop: SPACE.md,
    width: '80%',
    minHeight: 52,
    borderRadius: RADIUS.lg,
    backgroundColor: SF.paper,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACE.lg,
    paddingVertical: SPACE.sm,
    overflow: 'hidden',
  },
  buttonText: {
    ...TYPE.button,
    color: SF.cocoa,
    textAlign: 'center',
  },
});
