import React, { useState, useEffect, useRef, useCallback } from 'react';
import { View, StyleSheet, ScrollView, BackHandler, Alert, AppState, AppStateStatus } from 'react-native';
import { Text, Button } from 'react-native-paper';
import { SystemStatusBar } from '../../../components/SystemStatusBar';
import { useRouter } from 'expo-router';
import { useFocusEffect } from '@react-navigation/native';
import { useEdgeToEdge, getSafeAreaStyles } from '../../../utils/android15EdgeToEdge';
import { Header } from '../../../components/home/Header';
import { DynamicHomeSections } from '../../../components/home/DynamicHomeSections';
import { HomeComponentErrorBoundary } from '../../../components/home/HomeComponentErrorBoundary';
import { useAuthStore } from '../../../store/auth';
import { useLocationStore } from '../../../store/location';
import { supabase, refreshTokenInBackground } from '../../../services/supabase/supabase';
import { safeReverseGeocode } from '../../../utils/location';
import { useInstantTranslation } from '../../../hooks/useInstantTranslation';
import { SimpleAuthLoader } from '../../../services/auth/SimpleAuthLoader';
import { useBottomNav } from '../../../contexts/BottomNavContext';
import { PendingPaymentBanner } from '../../../components/payment/PendingPaymentBanner';
import { SF } from '../../../constants/shopfront';

// Content clears the awning (13dp) with the mockup's 28dp top gap, and clears the
// floating cart bar + bottom nav at the end.
const CONTENT_TOP = 16; // 13dp awning + a small gap; the first section adds the rest
const CONTENT_BOTTOM = 190;

// Declare global variable for revalidation cooldown tracking
// This persists across component remounts to prevent rapid revalidation loops
declare global {
  var __homeLastRevalidationTime: number | undefined;
}

// Original texts for translation - defined outside component for stability
const ORIGINAL_TEXTS = {
  loading: "Loading...",
  exitApp: "Exit App",
  exitConfirm: "Are you sure you want to exit?",
  exit: "Exit",
  cancel: "Cancel",
  profileLoadFailed: "Unable to load user profile",
  signInAgain: "Please sign in again",
  signIn: "Sign In",
  sectionsFailed: "Unable to load this part of the home screen. Please try again.",
};

/**
 * Home Screen - Simplified to use cached profile synchronously
 * 
 * Requirements: 2.1, 2.2
 * - Profile data is available synchronously from auth store
 * - No async profile loading on mount - SimpleAuthLoader handles this
 * - Profile should already be in store before this component mounts
 */
export default function Home() {
  const router = useRouter();
  // Profile is available synchronously from auth store (Requirements 2.1, 2.2)
  // SimpleAuthLoader loads profile into store before navigating to main screen
  const user = useAuthStore((state) => state.user);
  const { show: showBottomNav, overlayHeight } = useBottomNav();
  // Room for the floating nav, cart bar and order tracker (measured), plus a gap.
  const contentBottom = Math.max(CONTENT_BOTTOM, (overlayHeight || 0) + 24);

  // No auto-hiding UI: make sure the bottom bar is visible whenever Home is shown.
  useFocusEffect(
    useCallback(() => {
      showBottomNav();
    }, [showBottomNav])
  );

  const { insets } = useEdgeToEdge({ statusBarStyle: 'dark' });

  // Track app state for background revalidation (Requirements 4.5)
  const appState = useRef(AppState.currentState);
  const [isRevalidating, setIsRevalidating] = useState(false);

  // Use instant translation hook - provides cached translations immediately
  // No blocking on API calls during startup
  const { t: translations } = useInstantTranslation(ORIGINAL_TEXTS);

  // Voice search: go straight to the search screen, which runs the (synonym-aware,
  // distance-filtered) search and shows loading / error / results.
  const handleEnhancedVoiceSearchResult = (query: string, detectedLanguage: string, intent?: string, entities?: any) => {
    if (intent === 'navigate' && entities?.target) {
      const target = String(entities.target).toLowerCase();
      if (target.includes('cart')) {
        router.push('/(main)/cart');
        return;
      } else if (target.includes('profile')) {
        router.push('/(main)/profile');
        return;
      } else if (target.includes('orders')) {
        router.push('/(main)/orders');
        return;
      } else if (target.includes('categories') || target.includes('category')) {
        router.push('/(main)/screens/categories');
        return;
      }
    }
    if (!query?.trim()) return;
    const searchParams = new URLSearchParams({
      query: query.trim(),
      language: detectedLanguage || 'en',
      intent: intent || 'search',
      source: 'voice',
    });
    router.push(`/(main)/screens/search?${searchParams.toString()}`);
  };

  // Voice "order": never writes to the cart by itself. It opens search results for
  // the spoken product; the user picks the product/seller and taps Add, which goes
  // through the cart store (so seller-distance checks apply).
  const handleEnhancedVoiceOrderResult = (productName: string, quantity?: number, detectedLanguage?: string) => {
    if (!productName?.trim()) return;
    const orderParams = new URLSearchParams({
      query: productName.trim(),
      intent: 'order',
      quantity: String(quantity && quantity > 0 ? quantity : 1),
      language: detectedLanguage || 'en',
      source: 'voice',
    });
    router.push(`/(main)/screens/search?${orderParams.toString()}`);
  };

  const handleOCRSearchResult = (query: string, language: string, translatedQuery?: string, originalText?: string) => {
    const searchQuery = translatedQuery && language !== 'en' ? translatedQuery : query;
    if (!searchQuery?.trim()) return;
    const ocrParams = new URLSearchParams({
      query: searchQuery.trim(),
      originalQuery: originalText || query,
      translatedQuery: translatedQuery || '',
      language: language,
      source: 'ocr',
    });
    router.push(`/(main)/screens/search?${ocrParams.toString()}`);
  };

  // Simple initialization: Just fetch location in background
  // Profile is already available synchronously from SimpleAuthLoader (Requirements 2.1, 2.2)
  useEffect(() => {
    // Start location fetch in background (non-blocking)
    // Profile is already in store - no need to load it
    console.log('[Home] Starting location fetch (profile already available)');
    getUserLocation().catch(err => {
      console.warn('[Home] Location loading failed (non-critical):', err);
    });
  }, []); // Only run once on mount

  // Handle back button navigation on home screen
  useEffect(() => {
    const backHandler = BackHandler.addEventListener('hardwareBackPress', () => {
      // Only show exit dialog if this is the root screen
      // Check if we can go back in the navigation stack
      if (router.canGoBack && router.canGoBack()) {
        // If we can go back, let the default navigation handle it
        return false;
      } else {
        // If we can't go back (this is the root), show exit confirmation
        Alert.alert(
          translations.exitApp,
          translations.exitConfirm,
          [
            { text: translations.cancel, style: 'cancel', onPress: () => { } },
            { text: translations.exit, style: 'destructive', onPress: () => BackHandler.exitApp() }
          ],
          { cancelable: true }
        );
        return true;
      }
    });

    return () => backHandler.remove();
  }, [router, translations]);

  /**
   * Background revalidation on app resume (Requirements 4.5)
   * Property 11: Background revalidation on app resume
   * 
   * When the app resumes from background, trigger a background revalidation
   * of cached data without showing loading states to the user.
   */
  // Use a module-level variable to persist across component remounts
  // This fixes the bug where cooldown was reset on remount
  const REVALIDATION_COOLDOWN = 60000; // 1 minute cooldown between revalidations

  useEffect(() => {
    // Initialize lastRevalidationTime from module-level storage
    // This persists across component remounts
    if (!globalThis.__homeLastRevalidationTime) {
      globalThis.__homeLastRevalidationTime = 0;
    }

    const handleAppStateChange = async (nextAppState: AppStateStatus) => {
      // Detect transition from background/inactive to active (app resume)
      if (
        appState.current.match(/inactive|background/) &&
        nextAppState === 'active'
      ) {
        // Check cooldown to prevent rapid revalidation loops
        const now = Date.now();
        const lastRevalidation = globalThis.__homeLastRevalidationTime || 0;
        const timeSinceLastRevalidation = now - lastRevalidation;

        if (timeSinceLastRevalidation < REVALIDATION_COOLDOWN) {
          console.log(`[Home] Skipping revalidation - cooldown active (${Math.round(timeSinceLastRevalidation / 1000)}s since last)`);
          appState.current = nextAppState;
          return;
        }

        // Only revalidate if we have a user and not already revalidating
        const currentUser = useAuthStore.getState().user;
        if (currentUser?.id && !isRevalidating) {
          console.log('[Home] App resumed from background, triggering background revalidation');
          globalThis.__homeLastRevalidationTime = now;
          setIsRevalidating(true);

          try {
            // Trigger background revalidation without showing loading states
            await revalidateDataInBackground(currentUser.id);
          } catch (error) {
            console.warn('[Home] Background revalidation failed (non-critical):', error);
          } finally {
            setIsRevalidating(false);
          }
        }
      }

      appState.current = nextAppState;
    };

    // Subscribe to app state changes
    const subscription = AppState.addEventListener('change', handleAppStateChange);

    return () => {
      subscription.remove();
    };
  }, [isRevalidating]); // Removed user?.id from dependencies to prevent re-subscription on user updates

  /**
   * Revalidate cached data in background without showing loading states
   * This function is called when the app resumes from background
   * Uses SimpleAuthLoader for background validation (Requirements 3.1, 3.3)
   */
  const revalidateDataInBackground = async (userId: string): Promise<void> => {
    console.log('[Home] Starting background revalidation for user:', userId);

    try {
      // CRITICAL: Refresh the token in background to ensure Supabase queries work
      // This prevents auth failures when the app has been in background for a while
      const tokenRefreshed = await refreshTokenInBackground();
      console.log('[Home] Token refresh result:', tokenRefreshed);

      // Use SimpleAuthLoader's background validation
      // This validates session and refreshes profile without blocking UI
      SimpleAuthLoader.validateSessionInBackground();
      console.log('[Home] Background revalidation triggered');

      // Note: Don't call getUserLocation() here to avoid triggering re-renders
      // Location is already fetched on initial mount

    } catch (error) {
      console.warn('[Home] Background revalidation error:', error);
      // Don't throw - background revalidation failures are non-critical
    }
  };

  // Location for "nearby" lists.
  // Retailers buy for their shop, and the cart delivers to the shop location saved
  // at KYC (profiles.latitude/longitude). So when a shop location exists we use it
  // and NEVER overwrite it with wherever the phone happens to be (home, market...).
  // GPS is only used when no shop location is saved, or for non-retailers, and it
  // is written to the profile only when the profile has no location yet.
  const getUserLocation = async () => {
    try {
      const { setUserLocation, setLocationAddress } = useLocationStore.getState();
      let shop: { latitude: unknown; longitude: unknown; location_address?: string | null } | null =
        user ? { latitude: user.latitude, longitude: user.longitude, location_address: user.location_address } : null;
      // An older cached profile may not include the location columns: read them.
      let shopKnown = shop?.latitude != null && shop?.longitude != null;
      if (user?.id && !shopKnown) {
        const { data, error } = await supabase
          .from('profiles')
          .select('latitude, longitude, location_address')
          .eq('id', user.id)
          .maybeSingle();
        if (error) {
          // Could not check: use GPS for the lists below but don't touch the profile.
          console.warn('[Home] Could not read saved shop location:', error.message);
        } else {
          shop = data ?? null;
          shopKnown = true;
        }
      }
      const shopLat = Number(shop?.latitude);
      const shopLng = Number(shop?.longitude);
      const hasShopLocation =
        shop?.latitude != null && shop?.longitude != null &&
        Number.isFinite(shopLat) && Number.isFinite(shopLng) && !(shopLat === 0 && shopLng === 0);
      const applyShopLocation = () => {
        setUserLocation({ latitude: shopLat, longitude: shopLng });
        setLocationAddress(shop?.location_address || null);
      };
      if (user?.role === 'retailer' && hasShopLocation) {
        applyShopLocation();
        return;
      }
      const location = await useLocationStore.getState().getCurrentLocation();
      if (!location) {
        console.log('[Home] Could not obtain current location.');
        // GPS off or no fix (indoors, budget phone): fall back to the saved location.
        if (hasShopLocation) applyShopLocation();
        return;
      }
      // Save GPS to the profile only when we know it has no location yet.
      if (user?.id && shopKnown && !hasShopLocation) {
        const formattedAddress = await safeReverseGeocode(location.latitude, location.longitude);
        const { data: directResult, error: directError } = await supabase
          .from('profiles')
          .update({
            latitude: location.latitude,
            longitude: location.longitude,
            location_address: formattedAddress
          })
          .eq('id', user.id)
          .select();
        if (directError) {
          console.error('[Home] Error updating location in database:', directError);
        } else if (directResult && directResult.length > 0) {
          useAuthStore.getState().setUser(directResult[0]);
        }
      }
    } catch (error) {
      console.error('[Home] Error getting or updating location:', error);
      // Don't throw - location is optional, app should still work
    }
  };
  // Handle retry - redirect to language screen for re-authentication
  const handleRetry = () => {
    router.replace('/(auth)/language');
  };

  // Profile should be available synchronously from SimpleAuthLoader (Requirements 2.1, 2.2)
  // If no user, show error with option to re-authenticate
  // This should rarely happen since SimpleAuthLoader ensures profile is loaded before navigation
  if (!user) {
    console.warn('[Home] No user in store - this should not happen with SimpleAuthLoader');
    return (
      <View style={[styles.safeAreaContainer, getSafeAreaStyles(insets)]}>
        <View style={styles.loadingContainer}>
          <Text style={styles.errorText}>{translations.profileLoadFailed}</Text>
          <Text style={styles.errorSubtext}>{translations.signInAgain}</Text>
          <Button
            mode="contained"
            onPress={handleRetry}
            style={styles.retryButton}
            contentStyle={styles.retryButtonContent}
            labelStyle={styles.retryButtonLabel}
          >
            {translations.signIn}
          </Button>
        </View>
      </View>
    );
  }

  // User is available synchronously - render the home screen.
  // The saffron header (search, profile, cart) is fixed at the top and never hides on scroll.
  return (
    <View
      style={[
        styles.safeAreaContainer,
        {
          // The parent (main)/_layout.tsx pads this screen by the status bar
          // height (getSafeAreaStyles). Pull back up into that padding so the
          // saffron header fills the status bar area; Header pads it back.
          marginTop: -insets.top,
          paddingLeft: insets.left,
          paddingRight: insets.right,
        }
      ]}
    >
      {/* Dark status bar content on saffron */}
      <SystemStatusBar style="dark" />

      <View style={styles.headerContainer}>
        <Header
          user={user}
          topInset={insets.top}
          onVoiceSearchResult={handleEnhancedVoiceSearchResult}
          onVoiceOrderResult={handleEnhancedVoiceOrderResult}
          onOCRSearchResult={handleOCRSearchResult}
        />
      </View>

      <ScrollView
        style={styles.scrollSection}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[styles.scrollContent, { paddingBottom: contentBottom }]}
        keyboardShouldPersistTaps="handled"
      >
        {/* Online payment not yet confirmed: shown first so the user re-checks instead of paying twice. */}
        <PendingPaymentBanner />
        {/* Home sections: Order again, category grid, banner, products near you, nearby sellers.
            NearbyWholesalers/NearbyManufacturers are rendered inside DynamicHomeSections. */}
        <HomeComponentErrorBoundary
          componentName="Dynamic Sections"
          fallbackMessage={translations.sectionsFailed}
        >
          <DynamicHomeSections userId={user.id} />
        </HomeComponentErrorBoundary>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  safeAreaContainer: {
    flex: 1,
    backgroundColor: SF.paper,
  },
  scrollSection: {
    flex: 1,
  },
  scrollContent: {
    paddingTop: CONTENT_TOP,
    // Space so the last section is not hidden behind the cart bar / bottom nav
    paddingBottom: CONTENT_BOTTOM,
  },
  headerContainer: {
    // Above the scroll content so the awning hangs over it.
    zIndex: 10,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  errorText: {
    fontSize: 18,
    fontWeight: 'bold',
    color: SF.cocoa,
    marginBottom: 8,
  },
  errorSubtext: {
    fontSize: 16,
    color: SF.ink,
    marginBottom: 24,
    textAlign: 'center',
    paddingHorizontal: 32,
  },
  retryButton: {
    backgroundColor: SF.awning,
    borderRadius: 12,
  },
  retryButtonContent: {
    minHeight: 48,
    paddingHorizontal: 16,
  },
  retryButtonLabel: {
    fontSize: 16,
    fontWeight: '700',
    color: SF.paper,
  },
});
