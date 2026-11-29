import React, { useState, useEffect, useRef } from 'react';
import { View, StyleSheet, Text, Pressable, Platform, Animated, Easing, LayoutChangeEvent } from 'react-native';
import { useRouter, usePathname } from 'expo-router';
import { Surface } from 'react-native-paper';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useInstantTranslation } from '../../hooks/useInstantTranslation';
import * as Haptics from 'expo-haptics';
import { Video, AVPlaybackStatus } from 'expo-av';
import { supabase } from '../../services/supabase/supabase';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ActiveOrderTracker } from './ActiveOrderTracker';
import { useCartStore } from '../../store/cart';
import { useAuthStore } from '../../store/auth';
import { BlurView } from 'expo-blur';
import { SF } from '../../constants/shopfront';
import { CartBar, CART_BAR_HEIGHT } from '../shopfront/CartBar';
import { useBottomNav } from '../../contexts/BottomNavContext';
import { useReducedMotion } from '../../hooks/useReducedMotion';

// No hardcoded fallback video URL.
//
// This module previously carried a Supabase Storage *signed* URL whose token was
// valid until 2030-12-05. A signed URL is a bearer credential: anyone who pulled
// it out of the APK could read that private bucket object for five years. The
// transition video is cosmetic, so the correct degradation when the lookup fails
// is no video rather than a committed credential.
//
// `videoUrl` is therefore nullable and starts null, matching what the
// phone-order screen already does. The preload <Video> only mounts once a URL
// has actually been resolved from the `ai_transition_video` table.

// Safe router hook with validation
const useSafeRouter = () => {
  let router;

  try {
    router = useRouter();
  } catch (error) {
    console.error('[BottomNav] Error initializing router:', error);
    router = null;
  }

  // Create safe router wrapper
  const safeRouter = {
    push: (path: string) => {
      if (router && typeof router.push === 'function') {
        router.push(path);
      } else {
        console.warn('[BottomNav] router.push not available for path:', path);
      }
    },
    replace: (path: string) => {
      if (router && typeof router.replace === 'function') {
        router.replace(path);
      } else {
        console.warn('[BottomNav] router.replace not available for path:', path);
      }
    },
    // Tab switch: return to the start of the stack (Home), then open the tab on
    // top of it. Back from any tab then goes to Home, and Home's own Back exits,
    // instead of retracing every tab visited.
    switchTab: (path: string, isHome: boolean) => {
      if (!router) return;
      try {
        // dismissTo pops back to Home when it is in the history, otherwise
        // replaces the current screen with Home.
        // (The project's TS typings for expo-router are stale; 5.1 has dismissTo.)
        (router as any).dismissTo('/(main)/home');
        if (!isHome) router.push(path);
      } catch (error) {
        console.warn('[BottomNav] tab switch failed, falling back to push:', error);
        router.push(path);
      }
    },
    back: () => {
      if (router && typeof router.back === 'function') {
        router.back();
      } else {
        console.warn('[BottomNav] router.back not available');
      }
    },
    canGoBack: () => {
      if (router && typeof router.canGoBack === 'function') {
        return router.canGoBack();
      }
      return false;
    }
  };

  return safeRouter;
};

// Helper function to check if we're on the home screen
// Browsing screens where the floating cart total belongs (not cart, checkout,
// orders, profile, loans or forms).
const CART_BAR_PREFIXES = ['home', 'screens/categories', 'screens/category', 'screens/search', 'screens/sellers', 'screens/wholesaler', 'screens/manufacturer'];
// (Product detail has its own bottom bar with Add to cart, so no cart bar there.)
const isBrowsingScreen = (path: string): boolean => {
  const p = (path || '').replace(/^\/+/, '').replace(/^\(main\)\//, '');
  return p === '' || CART_BAR_PREFIXES.some((prefix) => p === prefix || p.startsWith(prefix + '/'));
};
const isHomeScreen = (path: string): boolean => {
  if (!path || path === '') return false; // Don't show tracker if path is unknown

  // Normalize the path for comparison (remove leading/trailing slashes)
  const normalizedPath = path.toLowerCase().replace(/^\/+/, '').replace(/\/+$/, '');

  // Match home screen paths (more lenient matching)
  const homePathPatterns = [
    '(main)/home',
    'home',
    '(main)/home/index',
    'home/index',
    '/(main)/home', // With leading slash
    '/home', // With leading slash
  ];

  // Check exact match after normalization
  const matchesPattern = homePathPatterns.some(pattern => {
    const normalizedPattern = pattern.toLowerCase().replace(/^\/+/, '').replace(/\/+$/, '');
    return normalizedPath === normalizedPattern;
  });

  // Also check if path contains 'home' (but not in orders/home context)
  const containsHome = normalizedPath.includes('home') && !normalizedPath.includes('orders');

  const result = matchesPattern || containsHome;

  return result;
};

// Define a type for the storage interface
interface StorageInterface {
  getProfileImageUrl?: (userId: string, fileName: string) => string | null;
  getShopImageUrl?: (userId: string, fileName: string) => string | null;
  buildAvatarPath?: (userId: string) => string;
  buildShopPath?: (userId: string) => string;
}

// Declare a global interface to augment the global object
declare global {
  var storage: StorageInterface | undefined;
}

// Color constants are imported from '../../constants/colors'

// Create a safe storage accessor to prevent undefined errors
const safeStorage: StorageInterface = {
  // Fallback helper for any missing storage functions
  getProfileImageUrl: (userId: string, fileName: string) => {
    try {
      // Access the actual storage function if it exists
      if (global.storage?.getProfileImageUrl) {
        return global.storage.getProfileImageUrl(userId, fileName);
      }
      console.warn('storage.getProfileImageUrl is not available');
      return null;
    } catch (error) {
      console.error('Error in getProfileImageUrl:', error);
      return null;
    }
  },
  getShopImageUrl: (userId: string, fileName: string) => {
    try {
      if (global.storage?.getShopImageUrl) {
        return global.storage.getShopImageUrl(userId, fileName);
      }
      console.warn('storage.getShopImageUrl is not available');
      return null;
    } catch (error) {
      console.error('Error in getShopImageUrl:', error);
      return null;
    }
  },
  buildAvatarPath: (userId: string) => {
    try {
      if (global.storage?.buildAvatarPath) {
        return global.storage.buildAvatarPath(userId);
      }
      console.warn('storage.buildAvatarPath is not available');
      return '';
    } catch (error) {
      console.error('Error in buildAvatarPath:', error);
      return '';
    }
  },
  buildShopPath: (userId: string) => {
    try {
      if (global.storage?.buildShopPath) {
        return global.storage.buildShopPath(userId);
      }
      console.warn('storage.buildShopPath is not available');
      return '';
    } catch (error) {
      console.error('Error in buildShopPath:', error);
      return '';
    }
  }
};

// Labels for the retailer bottom bar. Module-level so the translation hook gets
// a stable object.
const ORIGINAL_TEXTS = {
  home: 'Home',
  stockSharing: 'Stock Sharing',
  loans: 'Loans',
  profile: 'Profile',
  callToOrder: 'Call to Order',
  aiMode: 'AI Mode',
};

type NavTranslations = typeof ORIGINAL_TEXTS;
type SafeRouter = ReturnType<typeof useSafeRouter>;

// Normalised path matching: "/(main)/screens/categories" and "/screens/categories"
// are the same tab. `extraPrefixes` lets one tab own related screens.
function matchesPath(currentPath: string | null | undefined, path: string, extraPrefixes: string[] = []): boolean {
  if (!currentPath) return false;
  const norm = (p: string) => p.replace(/^\/+/, '').replace(/\/+$/, '').replace(/^\(main\)\//, '');
  const current = norm(currentPath);
  return [path, ...extraPrefixes].some((candidate) => {
    const key = norm(candidate);
    return current === key || current.startsWith(key + '/');
  });
}

const INACTIVE_COLOR = SF.ink;

/**
 * One bottom-bar tab. Defined at module scope (not inside BottomNav's render)
 * so it is not remounted on every BottomNav render.
 */
function NavItem({
  label,
  icon,
  activeIcon,
  active,
  onPress,
  badgeCount = 0,
  badgeLabel,
}: {
  label: string;
  icon: string;
  activeIcon: string;
  active: boolean;
  onPress: () => void;
  badgeCount?: number;
  badgeLabel?: string;
}) {
  const a11yLabel = badgeCount > 0 && badgeLabel ? `${label}, ${badgeCount} ${badgeLabel}` : label;
  return (
    <Pressable
      style={styles.navItem}
      onPress={onPress}
      accessibilityRole="tab"
      accessibilityState={{ selected: active }}
      accessibilityLabel={a11yLabel}
      android_ripple={{ color: SF.cream2, borderless: true }}
    >
      <View style={[styles.iconPill, active && styles.iconPillActive]}>
        <MaterialCommunityIcons
          name={(active ? activeIcon : icon) as any}
          size={26}
          color={active ? SF.awning : INACTIVE_COLOR}
        />
        {badgeCount > 0 && (
          <View style={styles.badge}>
            <Text style={styles.badgeText} numberOfLines={1}>
              {badgeCount > 99 ? '99+' : String(badgeCount)}
            </Text>
          </View>
        )}
      </View>
      {/* A one-word label (e.g. Malayalam "പ്രൊഫൈൽ") stays on one line and shrinks a
          little instead of breaking mid-word; two-word labels may use two lines. */}
      <Text
        style={[styles.label, active && styles.activeNavText]}
        numberOfLines={/\s/.test(label.trim()) ? 2 : 1}
        adjustsFontSizeToFit
        minimumFontScale={0.75}
      >
        {label}
      </Text>
    </Pressable>
  );
}

/**
 * Centre "Call to Order" button.
 * - Tap: opens the phone-order screen (main action).
 * - Press and hold for 1 second: opens AI mode (kept from the earlier design).
 * The icon and label are static; the previous 3-second icon/label flip was removed.
 * Module scope so its hooks/timers are not recreated on every BottomNav render.
 */
function PhoneOrderButton({
  isActive,
  videoUrl,
  router,
  bottomOffset,
  label,
}: {
  label: string;
  isActive: boolean;
  videoUrl: string | null;
  router: SafeRouter;
  bottomOffset: number;
}) {
  const [isLongPressing, setIsLongPressing] = useState(false);
  const [isPreloadingVideo, setIsPreloadingVideo] = useState(false);
  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const progressAnim = useRef(new Animated.Value(0)).current;
  const pulseAnim = useRef(new Animated.Value(1)).current;
  const preloadVideoRef = useRef<Video>(null);
  const hasLongPressed = useRef(false); // long press completed
  const reduceMotion = useReducedMotion();
  const wasQuickTap = useRef(false); // tap already navigated; stop the timer path

  useEffect(() => () => {
    if (longPressTimer.current) clearTimeout(longPressTimer.current);
  }, []);

  // Pulse only while the user is holding the button (feedback for their own action).
  // Under Reduce Motion the button stays still; the colour change and haptics remain.
  useEffect(() => {
    if (isLongPressing && !reduceMotion) {
      const loop = Animated.loop(
        Animated.sequence([
          Animated.timing(pulseAnim, { toValue: 1.15, duration: 300, useNativeDriver: true }),
          Animated.timing(pulseAnim, { toValue: 1, duration: 300, useNativeDriver: true }),
        ])
      );
      loop.start();
      return () => loop.stop();
    }
    pulseAnim.setValue(1);
    return undefined;
  }, [isLongPressing, reduceMotion, pulseAnim]);

  const triggerAITransition = () => {
    if (wasQuickTap.current) {
      wasQuickTap.current = false;
      return;
    }
    router.push('/(main)/phone-order?aiMode=true');
    setTimeout(() => setIsPreloadingVideo(false), 500);
  };

  const handlePhonePress = () => {
    if (hasLongPressed.current) {
      hasLongPressed.current = false;
      wasQuickTap.current = false;
      return;
    }
    wasQuickTap.current = true;
    if (longPressTimer.current) {
      clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
    setIsLongPressing(false);
    setIsPreloadingVideo(false);
    progressAnim.setValue(0);
    try {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    } catch (e) {
      // Haptics not available
    }
    router.push('/(main)/phone-order?aiMode=false');
  };

  const handleLongPressStart = async () => {
    hasLongPressed.current = false;
    wasQuickTap.current = false;
    setIsLongPressing(true);
    setIsPreloadingVideo(true);
    progressAnim.setValue(0);

    try {
      // Only cache a URL that actually came from the database.
      if (videoUrl) {
        await AsyncStorage.setItem('ai_transition_video_url', videoUrl);
        await AsyncStorage.setItem('ai_transition_video_preloaded', 'false');
      }
    } catch (err) {
      console.log('[BottomNav] Failed to store video URL:', err);
    }

    Animated.timing(progressAnim, {
      toValue: 1,
      duration: 1000,
      useNativeDriver: false,
      easing: Easing.linear,
    }).start();

    try {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    } catch (e) { }

    longPressTimer.current = setTimeout(async () => {
      try {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      } catch (e) { }
      hasLongPressed.current = true;
      setIsLongPressing(false);

      const preloaded = await AsyncStorage.getItem('ai_transition_video_preloaded');
      if (preloaded !== 'true' && preloadVideoRef.current) {
        let attempts = 0;
        const checkPreload = setInterval(async () => {
          attempts++;
          const status = await AsyncStorage.getItem('ai_transition_video_preloaded');
          if (status === 'true' || attempts >= 10) {
            clearInterval(checkPreload);
            triggerAITransition();
          }
        }, 50);
      } else {
        triggerAITransition();
      }
    }, 1000);
  };

  const handleLongPressEnd = () => {
    setIsLongPressing(false);
    setIsPreloadingVideo(false);
    progressAnim.setValue(0);
    if (longPressTimer.current) {
      clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
  };

  const progressRotate = progressAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '360deg'],
  });

  return (
    <>
      <View style={[styles.callButtonContainer, { bottom: bottomOffset }]} pointerEvents="box-none">
        <Pressable
          onPress={handlePhonePress}
          onPressIn={handleLongPressStart}
          onPressOut={handleLongPressEnd}
          accessibilityRole="button"
          accessibilityLabel={label}
          hitSlop={6}
        >
          <Surface style={[styles.callButtonSurface, isActive && styles.callButtonSurfaceActive]}>
            {isLongPressing && (
              <Animated.View style={[styles.progressRing, { transform: [{ rotate: progressRotate }] }]}>
                <View style={styles.progressArc} />
              </Animated.View>
            )}
            <Animated.View
              style={[
                styles.callButtonInner,
                { backgroundColor: isLongPressing ? SF.save : SF.saffron },
                { transform: [{ scale: pulseAnim }] },
              ]}
            >
              <MaterialCommunityIcons name={isLongPressing ? 'robot' : 'phone'} size={30} color={isLongPressing ? SF.paper : SF.cocoa} />
            </Animated.View>
          </Surface>
        </Pressable>
      </View>

      {/* Hidden Video for preloading the AI transition while the user holds the button.
          Guarded on videoUrl: it is null until the ai_transition_video lookup resolves. */}
      {isPreloadingVideo && videoUrl && (
        <Video
          ref={preloadVideoRef}
          source={{ uri: videoUrl }}
          style={{ width: 0, height: 0, opacity: 0 }}
          shouldPlay={false}
          isMuted={true}
          onPlaybackStatusUpdate={async (status: AVPlaybackStatus) => {
            if (status.isLoaded && !status.isBuffering) {
              try {
                await AsyncStorage.setItem('ai_transition_video_preloaded', 'true');
              } catch (err) { }
            }
          }}
          onReadyForDisplay={async () => {
            try {
              await AsyncStorage.setItem('ai_transition_video_preloaded', 'true');
            } catch (err) { }
          }}
          onLoad={(status) => {
            if (status.isLoaded) {
              AsyncStorage.setItem('ai_transition_video_preloaded', 'true').catch(() => { });
            }
          }}
        />
      )}
    </>
  );
}

const DEFAULT_BAR_HEIGHT = 68;
// Gap between the floating bar and the screen's bottom/side edges.
const BAR_FLOAT_GAP = 8;
const BAR_SIDE_GAP = 12;
// Outer size of the raised call button (callButtonSurface).
const CALL_BUTTON_SIZE = 64;
// Transparent gap between the call button and the cart bar's notch.
const CALL_NOTCH_GAP = 4;

export function BottomNav({ isVisible = true }: { isVisible?: boolean }) {
  const pathname = usePathname();
  const currentPath = pathname;
  const router = useSafeRouter();
  const translateY = useRef(new Animated.Value(0)).current;
  const opacity = useRef(new Animated.Value(1)).current;
  const viewOtherOrdersRef = useRef<(() => void) | null>(null);
  const trackerVisibilityRef = useRef<((isVisible: boolean) => void) | null>(null);
  const [barHeight, setBarHeight] = useState(DEFAULT_BAR_HEIGHT);
  const userId = useAuthStore((state) => state.user?.id);

  // Load the cart once per user so the header cart badge is right on every screen.
  useEffect(() => {
    if (!userId) return;
    const cart = useCartStore.getState();
    if ((cart as any).subscribedUserId !== userId) {
      cart.loadCart().catch((err) => console.log('[BottomNav] loadCart failed:', err));
    }
  }, [userId]);

  // Video URL for the AI-mode transition, fetched once.
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const videoUrlFetchedRef = useRef(false);

  useEffect(() => {
    if (videoUrlFetchedRef.current) return;
    videoUrlFetchedRef.current = true;

    const fetchVideoUrl = async () => {
      try {
        const { data, error } = await supabase
          .from('ai_transition_video')
          .select('video_url')
          .limit(1);
        if (error) {
          console.log('[BottomNav] Error fetching video URL:', error.message);
          return;
        }
        const videoData = Array.isArray(data) && data.length > 0 ? data[0] : null;
        if (videoData?.video_url && typeof videoData.video_url === 'string' && videoData.video_url.trim() !== '') {
          setVideoUrl(videoData.video_url);
        }
      } catch (err) {
        console.log('[BottomNav] Failed to fetch video URL:', err);
      }
    };
    fetchVideoUrl();
  }, []);

  // Tracker visibility is still reported for any listener that wants it.
  useEffect(() => {
    trackerVisibilityRef.current = (visible: boolean) => {
      if ((global as any).__homeTrackerVisibilityCallback) {
        (global as any).__homeTrackerVisibilityCallback(visible);
      }
    };
  }, []);

  const { t: translations } = useInstantTranslation(ORIGINAL_TEXTS);

  // The bar is no longer hidden on scroll; this only reacts to an explicit hide().
  useEffect(() => {
    Animated.parallel([
      Animated.timing(translateY, {
        toValue: isVisible ? 0 : 140,
        duration: 120,
        useNativeDriver: true,
        easing: Easing.out(Easing.cubic),
      }),
      Animated.timing(opacity, {
        toValue: isVisible ? 1 : 0,
        duration: 100,
        useNativeDriver: true,
        easing: Easing.out(Easing.ease),
      }),
    ]).start();
  }, [isVisible, translateY, opacity]);

  const go = (path: string) => {
    if (matchesPath(currentPath, path)) return; // already here
    router.switchTab(path, matchesPath(path, '/(main)/home'));
  };

  const onBarLayout = (e: LayoutChangeEvent) => {
    const h = Math.round(e.nativeEvent.layout.height);
    if (h > 0 && h !== barHeight) setBarHeight(h);
  };

  const isPhoneOrderActive = matchesPath(currentPath, '/(main)/phone-order');
  // The call button rises above the floating bar; its label sits in the bar's middle slot.
  const callButtonBottom = barHeight - 26 + BAR_FLOAT_GAP;
  // Floating cart total sits just above the bar on browsing screens; the order
  // tracker (Home only) stacks above it when both show.
  const showCartBar = isBrowsingScreen(currentPath);
  const cartCountForLayout = useCartStore((state) => state.items.length);
  // The cart bar sits right on the nav: its bottom edge runs through the call
  // button's centre, so the button's top half sits in the bar's notch with a
  // thin transparent gap (CALL_NOTCH_GAP) around it.
  const cartBarBottom = callButtonBottom + CALL_BUTTON_SIZE / 2;
  // Order tracker (Home) sits 10dp above the cart bar when both show, or just
  // above the call button otherwise.
  const TRACKER_GAP = 10;
  // Measured, because both grow with the text size setting (up to 1.3x).
  const [cartBarHeight, setCartBarHeight] = useState(0);
  const [trackerHeight, setTrackerHeight] = useState(0);
  const cartBarShown = showCartBar && cartCountForLayout > 0 && isVisible;
  const trackerBottom = cartBarShown
    ? cartBarBottom + (cartBarHeight || CART_BAR_HEIGHT) + TRACKER_GAP
    : callButtonBottom + CALL_BUTTON_SIZE + TRACKER_GAP;
  // How far up the floating stack reaches, so screens can leave room for it.
  const { setOverlayHeight } = useBottomNav();
  const stackTop = isHomeScreen(currentPath) && trackerHeight > 0
    ? trackerBottom + trackerHeight
    : cartBarShown
      ? cartBarBottom + (cartBarHeight || CART_BAR_HEIGHT)
      : callButtonBottom + CALL_BUTTON_SIZE;
  useEffect(() => {
    setOverlayHeight?.(isVisible ? stackTop : 0);
  }, [stackTop, isVisible, setOverlayHeight]);

  return (
    <View style={styles.outerContainer} pointerEvents="box-none">
      {isHomeScreen(currentPath) && (
        <Animated.View
          style={[
            styles.activeOrderTrackerWrapper,
            { bottom: trackerBottom, transform: [{ translateY }], opacity },
          ]}
          pointerEvents={isVisible ? 'box-none' : 'none'}
          onLayout={(e) => setTrackerHeight(Math.round(e.nativeEvent.layout.height))}
        >
          <ActiveOrderTracker
            onViewOtherOrdersRef={viewOtherOrdersRef}
            onVisibilityChangeRef={trackerVisibilityRef}
          />
        </Animated.View>
      )}

      <CartBar
        visible={showCartBar && isVisible}
        bottom={cartBarBottom}
        notchRadius={CALL_BUTTON_SIZE / 2 + CALL_NOTCH_GAP}
        onHeight={setCartBarHeight}
      />
      <Animated.View
        style={[styles.navBarContainer, { transform: [{ translateY }], opacity }]}
        pointerEvents={isVisible ? 'auto' : 'none'}
      >
        {/* Glass on iOS (real blur); budget Android gets the near-opaque fill instead. */}
        {Platform.OS === 'ios' && <BlurView intensity={40} tint="light" style={StyleSheet.absoluteFill} />}
        <View style={styles.container} onLayout={onBarLayout} accessibilityRole="tablist">
          <NavItem
            label={translations.home}
            icon="home-outline"
            activeIcon="home"
            active={matchesPath(currentPath, '/(main)/home')}
            onPress={() => go('/(main)/home')}
          />
          <NavItem
            label={translations.stockSharing}
            icon="share-variant-outline"
            activeIcon="share-variant"
            active={matchesPath(currentPath, '/(main)/stock')}
            onPress={() => go('/(main)/stock')}
          />

          {/* Middle slot: label for the floating call button; tapping it does the same as the button */}
          <Pressable
            style={styles.middleSpace}
            onPress={() => router.push('/(main)/phone-order?aiMode=false')}
            accessibilityRole="button"
            accessibilityLabel={translations.callToOrder}
          >
            <Text
              style={[styles.callButtonLabel, isPhoneOrderActive && styles.activeNavText]}
              numberOfLines={2}
            >
              {translations.callToOrder}
            </Text>
          </Pressable>

          <NavItem
            label={translations.loans}
            icon="cash-multiple"
            activeIcon="cash-multiple"
            active={matchesPath(currentPath, '/(main)/loans')}
            onPress={() => go('/(main)/loans')}
          />
          <NavItem
            label={translations.profile}
            icon="account-outline"
            activeIcon="account"
            active={matchesPath(currentPath, '/(main)/profile', ['/(main)/settings'])}
            onPress={() => go('/(main)/profile')}
          />
        </View>
      </Animated.View>

      <Animated.View
        style={[StyleSheet.absoluteFill, { transform: [{ translateY }], opacity }]}
        pointerEvents={isVisible ? 'box-none' : 'none'}
      >
        <PhoneOrderButton
          isActive={isPhoneOrderActive}
          videoUrl={videoUrl}
          router={router}
          bottomOffset={callButtonBottom}
          label={translations.callToOrder}
        />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  outerContainer: {
    position: 'relative',
  },
  activeOrderTrackerWrapper: {
    position: 'absolute',
    left: 0,
    right: 0,
    zIndex: 50,
  },
  container: {
    flexDirection: 'row',
    alignItems: 'stretch',
    paddingHorizontal: 2,
    paddingTop: 6,
    paddingBottom: 6,
    minHeight: DEFAULT_BAR_HEIGHT,
  },
  // Floating, fully rounded pill (the original look the team prefers), kept
  // near-opaque so labels stay readable over any content scrolling behind it.
  navBarContainer: {
    marginHorizontal: BAR_SIDE_GAP,
    marginBottom: BAR_FLOAT_GAP,
    borderRadius: 34,
    backgroundColor: Platform.OS === 'ios' ? 'rgba(255, 255, 255, 0.78)' : 'rgba(255, 255, 255, 0.96)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(46, 33, 29, 0.08)',
    overflow: 'hidden',
    elevation: 16,
    shadowColor: SF.cocoa,
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.2,
    shadowRadius: 22,
  },
  navItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'flex-start',
    minHeight: 56,
    paddingHorizontal: 1,
  },
  iconPill: {
    width: 56,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconPillActive: {
    backgroundColor: SF.cream,
  },
  badge: {
    position: 'absolute',
    top: -4,
    right: 6,
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    paddingHorizontal: 4,
    backgroundColor: SF.danger,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: SF.paper,
  },
  badgeText: {
    color: SF.paper,
    fontSize: 12,
    fontWeight: '700',
    lineHeight: 14,
  },
  label: {
    fontSize: 13,
    lineHeight: 16,
    color: INACTIVE_COLOR,
    marginTop: 2,
    textAlign: 'center',
    fontWeight: '500',
  },
  activeNavText: {
    color: SF.awning,
    fontWeight: '700',
  },
  middleSpace: {
    width: 80,
    alignItems: 'center',
    justifyContent: 'flex-end',
    minHeight: 56,
  },
  callButtonLabel: {
    textAlign: 'center',
    color: SF.cocoa,
    fontSize: 13,
    lineHeight: 16,
    fontWeight: '700',
  },
  callButtonContainer: {
    position: 'absolute',
    alignSelf: 'center',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 100,
    elevation: 25,
  },
  callButtonSurface: {
    width: 64,
    height: 64,
    borderRadius: 32,
    elevation: 12,
    backgroundColor: SF.paper,
    justifyContent: 'center',
    alignItems: 'center',
    overflow: 'visible',
    borderWidth: 3,
    borderColor: SF.paper,
    shadowColor: SF.awning,
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.35,
    shadowRadius: 12,
  },
  callButtonSurfaceActive: {
    borderColor: SF.cream,
  },
  callButtonInner: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  progressRing: {
    position: 'absolute',
    width: 74,
    height: 74,
    borderRadius: 37,
    borderWidth: 3,
    borderColor: 'transparent',
    borderTopColor: SF.save,
    borderRightColor: SF.save,
    top: -8,
    left: -8,
  },
  progressArc: {
    width: '100%',
    height: '100%',
  },
});
