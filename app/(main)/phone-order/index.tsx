import React, { useEffect, useState, useRef } from 'react';
import { View, StyleSheet, Linking, Platform, Image, ScrollView, Pressable, TouchableOpacity, Alert, ActivityIndicator, TextInput, KeyboardAvoidingView, SafeAreaView, BackHandler, Modal, Animated, Easing, Dimensions } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Text, IconButton } from 'react-native-paper';
import { Link, useRouter } from 'expo-router';
import { useEdgeToEdge, getSafeAreaStyles } from '../../../utils/android15EdgeToEdge';
import { SystemStatusBar } from '../../../components/SystemStatusBar';
import { useLanguage } from '../../../contexts/LanguageContext';
import { useLocalSearchParams } from 'expo-router';
import AIChatInterface from '../../../components/ai/AIChatInterface';
import { Video, ResizeMode, AVPlaybackStatus } from 'expo-av';
import { supabase } from '../../../services/supabase/supabase';

import { translationService } from '../../../services/translationService';

import { getCurrentUser } from '../../../services/auth/authService';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useInstantTranslation } from '../../../hooks/useInstantTranslation';
import { callSupport, whatsappSupport } from '../../../constants/support';
import { withTimeout } from '../../../utils/userFacingError';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { MIN_TOUCH, RADIUS, SF, SPACE, TYPE } from '../../../constants/shopfront';
import { DisplayText } from '../../../components/shopfront/DisplayText';
import { Awning } from '../../../components/shopfront/Awning';

// No hardcoded fallback video URL.
//
// This module previously carried a Supabase Storage *signed* URL whose token was
// valid until 2030-12-05, which made it a long-lived bearer credential for a
// private bucket object, recoverable from any shipped APK. It was also dead code
// here — `videoUrl` initialises to null and every failure path sets null, so the
// constant was never read. The video is sourced from the `ai_transition_video`
// table at runtime, and its absence degrades to "no transition animation".

// Phone and WhatsApp numbers come from constants/support.ts (callSupport / whatsappSupport).

// Order desk hours, India time: Monday to Saturday, 9 AM to 6 PM (shown as text below).
const OFFICE_OPEN_DAYS = [1, 2, 3, 4, 5, 6]; // 0 = Sunday
const OFFICE_OPEN_MINUTE = 9 * 60;
const OFFICE_CLOSE_MINUTE = 18 * 60;
const IST_OFFSET_MINUTES = 5 * 60 + 30;

/** True when the order desk is open right now, computed in IST whatever the phone's time zone. */
function isOrderDeskOpen(now: Date = new Date()): boolean {
  const ist = new Date(now.getTime() + IST_OFFSET_MINUTES * 60 * 1000);
  const day = ist.getUTCDay();
  const minutes = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  return OFFICE_OPEN_DAYS.includes(day) && minutes >= OFFICE_OPEN_MINUTE && minutes < OFFICE_CLOSE_MINUTE;
}

const WHATSAPP_ORDER_MESSAGE = 'I want to place an order';
/** WhatsApp icon colour: the design's save-green (5.4:1 on white). */
const WHATSAPP_GREEN = SF.save;

// UI text (translated through useInstantTranslation; bundled in constants/translations/assist.ts)
const PHONE_ORDER_TEXTS = {
  orderByCall: 'Order by Call',
  quickAndConvenient: 'Quick and Convenient',
  placeYourOrderNow: 'Place Your Order Now',
  ourRepresentativesAvailable: 'Our representatives are available to help you place orders quickly and efficiently.',
  callNow: 'Call Now',
  whatsApp: 'WhatsApp',
  availableMonSat9to6: 'Available Mon-Sat 9 AM to 6 PM',
  openNow: 'Open now',
  closedNow: 'Closed now',
  closedHint: 'You can still send a WhatsApp message. We will reply when we open.',
  howToPlaceOrderByPhone: 'How to Place Order by Phone',
  callOurOrderDesk: 'Call Our Order Desk',
  dialOurNumberDuringHours: 'Dial our number during business hours and speak with our friendly staff.',
  provideYourDetails: 'Provide Your Details',
  shareNameBusinessAddress: 'Share your name, business address, and contact information.',
  specifyProducts: 'Specify Products',
  tellUsProductsQuantities: 'Tell us the products you need and their quantities.',
  confirmOrder: 'Confirm Order',
  reviewOrderConfirmPayment: 'Review your order details and confirm payment method.',
  needAssistance: 'Need Assistance?',
  customerSupportReady: 'Our customer support team is ready to help with any questions.',
  callCustomerSupport: 'Call Customer Support',
  // AI transition/loading texts
  daiIsWakingUp: 'Dai is waking up...',
  ready: 'Ready!',
  aiPowered: 'AI Powered',
  meetDai: 'Meet Dai - Your AI Assistant',
  chatWithDai: 'Chat with Dai',
  meetDaiDescription: 'Chat with our AI agent to place orders using voice, text or image. Get instant product recommendations and seamless ordering experience.',
  // AI mode states
  startingAssistant: 'Starting Dai...',
  pleaseSignInAgain: 'Please sign in again',
  signInToUseDai: 'Your login has expired. Please sign in again to order with Dai.',
  signIn: 'Sign In',
  goBack: 'Go back',
  toggleChat: 'Chat with Dai',
};

// How to order by phone: a real sequence, shown as numbered rows.
const STEPS: { title: keyof typeof PHONE_ORDER_TEXTS; description: keyof typeof PHONE_ORDER_TEXTS }[] = [
  { title: 'callOurOrderDesk', description: 'dialOurNumberDuringHours' },
  { title: 'provideYourDetails', description: 'shareNameBusinessAddress' },
  { title: 'specifyProducts', description: 'tellUsProductsQuantities' },
  { title: 'confirmOrder', description: 'reviewOrderConfirmPayment' },
];

// Interfaces
interface CartItem {
  id: string;
  name: string;
  quantity: number;
  unit: string;
  unitPrice: number;
}

interface OrderSession {
  id: string;
  items: CartItem[];
  total: number;
  timestamp: Date;
}

export default function PhoneOrder() {
  let router;

  try {
    router = useRouter();
  } catch (error) {
    console.error('[PhoneOrder] Error initializing router:', error);
    router = null;
  }

  // Language hook with error handling
  const { currentLanguage } = useLanguage();

  const { t: translations } = useInstantTranslation(PHONE_ORDER_TEXTS);

  // Translation function
  const t = (key: keyof typeof PHONE_ORDER_TEXTS) => {
    return translations[key] || PHONE_ORDER_TEXTS[key];
  };
  const insets = useEdgeToEdge({ statusBarStyle: 'dark' });
  // prefill: items from a photo of a list (Home Scan, "Order all with Dai Agent").
  const { aiMode, skipIntro, prefill } = useLocalSearchParams<{ aiMode?: string; skipIntro?: string; prefill?: string }>();

  // Add validation to prevent ReferenceError
  if (!router || typeof router !== 'object') {
    console.error('[PhoneOrder] Router is not available or invalid');
    return null;
  }

  // Additional safety check for router methods
  const safeRouter = {
    push: router.push?.bind(router) || (() => console.warn('[PhoneOrder] router.push not available')),
    replace: router.replace?.bind(router) || (() => console.warn('[PhoneOrder] router.replace not available')),
    back: router.back?.bind(router) || (() => console.warn('[PhoneOrder] router.back not available')),
    canGoBack: router.canGoBack?.bind(router) || (() => false)
  };

  // Interface state
  const [isAIMode, setIsAIMode] = useState(false);
  const [cart, setCart] = useState<OrderSession>({ id: '', items: [], total: 0, timestamp: new Date() });
  const [userId, setUserId] = useState<string>('');
  const [isUserIdLoading, setIsUserIdLoading] = useState(true);
  // True when there is no signed-in user: show "Please sign in again" instead of chatting.
  const [authFailed, setAuthFailed] = useState(false);
  // Open/closed is recomputed every minute while the screen is open.
  const [deskOpen, setDeskOpen] = useState(() => isOrderDeskOpen());
  const [conversationId, setConversationId] = useState<string>(() => `phone-order-${Date.now()}`);

  // AI Transition video state
  const [showAITransition, setShowAITransition] = useState(false);
  const [videoPhase, setVideoPhase] = useState<'intro' | 'playing' | 'outro' | 'done'>('done');
  const [isVideoReady, setIsVideoReady] = useState(false);
  const [introAnimDone, setIntroAnimDone] = useState(false);
  const videoRef = useRef<Video>(null);
  const fadeAnim = useRef(new Animated.Value(0)).current;
  // Magical intro animation values
  const { width: screenWidth, height: screenHeight } = Dimensions.get('window');
  const robotPathAnim = useRef(new Animated.Value(0)).current; // 0-1 controls path around screen
  const robotScaleAnim = useRef(new Animated.Value(0)).current;
  const robotRotateAnim = useRef(new Animated.Value(0)).current;
  const burstScaleAnim = useRef(new Animated.Value(1)).current; // For burst out transition
  const introFadeAnim = useRef(new Animated.Value(1)).current; // Controls fade out of intro elements
  const videoFadeAnim = useRef(new Animated.Value(0)).current; // Controls fade in of video
  const [daiCardDimensions, setDaiCardDimensions] = useState({ width: 0, height: 0 }); // Store card dimensions

  // Particle trail animations (8 particles that follow robot)
  const particleAnims = useRef(
    Array.from({ length: 8 }, (_, i) => ({
      opacity: new Animated.Value(0),
      scale: new Animated.Value(0),
      offsetX: new Animated.Value(0),
      offsetY: new Animated.Value(0),
    }))
  ).current;

  // Video URL state - fetched from database (null means no video to play)
  const [videoUrl, setVideoUrl] = useState<string | null>(null);

  // Fetch video URL - first check AsyncStorage (preloaded by BottomNav), then database
  useEffect(() => {
    const fetchVideoUrl = async () => {
      try {
        // First, try to get from AsyncStorage (preloaded by BottomNav during long press)
        const cachedUrl = await AsyncStorage.getItem('ai_transition_video_url');
        const isPreloaded = await AsyncStorage.getItem('ai_transition_video_preloaded');

        if (cachedUrl && cachedUrl.trim() !== '') {
          console.log('[PhoneOrder] Using preloaded video URL from AsyncStorage:', cachedUrl);
          console.log('[PhoneOrder] Video preload status:', isPreloaded);
          setVideoUrl(cachedUrl);

          // If video was preloaded by BottomNav, mark it as ready immediately
          if (isPreloaded === 'true') {
            console.log('[PhoneOrder] Video was preloaded by BottomNav - marking as ready');
            setIsVideoReady(true);
          } else {
            setIsVideoReady(false);
          }
          return; // Use cached URL, no need to fetch from database
        }

        // If not in cache, fetch from database
        console.log('[PhoneOrder] Video URL not in cache, fetching from database...');
        const { data, error } = await supabase
          .from('ai_transition_video')
          .select('video_url')
          .limit(1);

        if (error) {
          console.log('[PhoneOrder] Error fetching video URL:', error.message);
          console.log('[PhoneOrder] Error details:', error);
          setVideoUrl(null); // No video to play
          return;
        }

        console.log('[PhoneOrder] Video URL query result:', { data, dataType: typeof data, isArray: Array.isArray(data) });

        // Get first row if array has items
        const videoData = Array.isArray(data) && data.length > 0 ? data[0] : (data || null);

        console.log('[PhoneOrder] Extracted video data:', videoData);

        if (videoData?.video_url && typeof videoData.video_url === 'string' && videoData.video_url.trim() !== '') {
          console.log('[PhoneOrder] Fetched video URL from database:', videoData.video_url);
          setVideoUrl(videoData.video_url);
          // Store in AsyncStorage for future use
          await AsyncStorage.setItem('ai_transition_video_url', videoData.video_url);
          // Reset video ready state when URL changes
          setIsVideoReady(false);

          // If we're already in intro phase and waiting, trigger re-check
          if (videoPhase === 'intro' && introAnimDone) {
            console.log('[PhoneOrder] Video URL loaded during intro - will transition to playing when ready');
          }
        } else {
          console.log('[PhoneOrder] No valid video URL found. videoData:', videoData);
          setVideoUrl(null);
        }
      } catch (err) {
        console.log('[PhoneOrder] Failed to fetch video URL - skipping video:', err);
        setVideoUrl(null);
      }
    };

    fetchVideoUrl();
  }, []);

  // Opened straight into the Dai chat (centre button, Home banner): Back
  // returns to where the person came from. Opened from "Order by Call" (the
  // Meet Dai card): Back returns to that screen, as before.
  const openedDirectlyInDai = aiMode === 'true' && skipIntro === 'true';
  const leaveDai = () => {
    if (openedDirectlyInDai) {
      if (router.canGoBack()) router.back();
      else router.replace('/(main)/home');
      return;
    }
    setIsAIMode(false);
  };

  // Handle Android hardware back button
  useEffect(() => {
    const backAction = () => {
      if (showAITransition) {
        return true; // Prevent back during transition
      }
      if (isAIMode) {
        leaveDai();
        return true; // Prevent default behavior
      }
      return false; // Allow default behavior (navigate back)
    };

    const backHandler = BackHandler.addEventListener('hardwareBackPress', backAction);

    return () => backHandler.remove();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAIMode, showAITransition, openedDirectlyInDai]);

  // (The infinite 'comet' animation around the Dai card was removed: it looped
  // forever on the JS thread and made budget phones stutter. See DESIGN.md.)
  // Handle aiMode URL parameter - start magical intro animation
  useEffect(() => {
    if (aiMode === 'true' && !isAIMode && skipIntro === 'true') {
      // One-tap Dai from the bottom bar: open the chat at once. The intro plays a
      // video that is not preloaded on a tap, which kept people waiting ~10 s.
      setIsAIMode(true);
      return;
    }
    if (aiMode === 'true' && !isAIMode) {
      console.log('[PhoneOrder] AI mode enabled - starting magical transition');
      console.log('[PhoneOrder] Current video URL state:', videoUrl);
      setIsAIMode(true);
      setShowAITransition(true);
      setVideoPhase('intro');
      setIsVideoReady(false);
      setIntroAnimDone(false);

      // Reset all animations
      fadeAnim.setValue(0);
      robotPathAnim.setValue(0);
      robotScaleAnim.setValue(0);
      robotRotateAnim.setValue(0);
      introFadeAnim.setValue(1); // Show intro elements
      videoFadeAnim.setValue(0); // Hide video initially
      particleAnims.forEach(p => {
        p.opacity.setValue(0);
        p.scale.setValue(0);
        p.offsetX.setValue(0);
        p.offsetY.setValue(0);
      });

      // ===== MAGICAL INTRO ANIMATION =====
      // Dai pops out from button, travels around screen edges with particle trails

      // Fade in dark overlay
      Animated.timing(fadeAnim, {
        toValue: 1,
        duration: 200,
        useNativeDriver: true,
      }).start();

      // Robot pops out from button with bounce
      Animated.sequence([
        Animated.delay(100),
        Animated.spring(robotScaleAnim, {
          toValue: 1,
          friction: 5,
          tension: 120,
          useNativeDriver: true,
        }),
      ]).start();

      // Robot travels around screen edges (0 to 1)
      // Path: bottom-center -> right -> top -> left -> center
      Animated.sequence([
        Animated.delay(300),
        Animated.timing(robotPathAnim, {
          toValue: 1,
          duration: 1500,
          useNativeDriver: true,
          easing: Easing.inOut(Easing.cubic),
        }),
      ]).start();

      // Robot rotates while moving
      Animated.sequence([
        Animated.delay(300),
        Animated.timing(robotRotateAnim, {
          toValue: 2, // 2 full rotations
          duration: 1500,
          useNativeDriver: true,
          easing: Easing.linear,
        }),
      ]).start();

      // Particle trail animations - particles spawn and drift away
      particleAnims.forEach((particle, index) => {
        const delay = 400 + index * 120; // Stagger particles
        const angle = (index / particleAnims.length) * Math.PI * 2;
        const driftX = Math.cos(angle) * 80;
        const driftY = Math.sin(angle) * 80;

        Animated.sequence([
          Animated.delay(delay),
          Animated.parallel([
            // Fade in
            Animated.timing(particle.opacity, {
              toValue: 1,
              duration: 200,
              useNativeDriver: true,
            }),
            // Scale up
            Animated.spring(particle.scale, {
              toValue: 1,
              friction: 6,
              useNativeDriver: true,
            }),
            // Drift away
            Animated.timing(particle.offsetX, {
              toValue: driftX,
              duration: 800,
              useNativeDriver: true,
              easing: Easing.out(Easing.cubic),
            }),
            Animated.timing(particle.offsetY, {
              toValue: driftY,
              duration: 800,
              useNativeDriver: true,
              easing: Easing.out(Easing.cubic),
            }),
          ]),
          // Fade out
          Animated.timing(particle.opacity, {
            toValue: 0,
            duration: 300,
            useNativeDriver: true,
          }),
        ]).start();
      });

      // Minimum animation time - wait for full robot animation (1.8 seconds total)
      // This ensures the animation completes before transitioning to video
      setTimeout(() => {
        console.log('[PhoneOrder] Intro animation time elapsed (1.8s)');
        setIntroAnimDone(true);
      }, 1800); // Match the robot animation duration (300ms delay + 1500ms animation)

      // SKIP VIDEO if it takes too long (5 seconds max - enough for animation + loading)
      // Go directly to AI chat instead of waiting
      setTimeout(() => {
        if (videoPhase === 'intro') {
          console.log('[PhoneOrder] Video taking too long - skipping to AI chat');
          setVideoPhase('done');
          setShowAITransition(false);
        }
      }, 5000);
    }
  }, [aiMode]);

  // Start playing video AS SOON AS IT'S READY, even during intro animation
  // This ensures smooth transition - video plays as soon as buffered
  useEffect(() => {
    if (videoUrl && isVideoReady) {
      // If we're in intro phase, transition to playing
      if (videoPhase === 'intro') {
        console.log('[PhoneOrder] Video is ready during intro - starting playback immediately!');

        // Fade out intro elements and fade in video smoothly
        Animated.parallel([
          Animated.timing(introFadeAnim, {
            toValue: 0,
            duration: 300,
            useNativeDriver: true,
          }),
          Animated.timing(videoFadeAnim, {
            toValue: 1,
            duration: 300,
            useNativeDriver: true,
          }),
        ]).start();

        setVideoPhase('playing');
      }
      // If we're already in playing phase but video just became ready, ensure it's playing
      else if (videoPhase === 'playing') {
        console.log('[PhoneOrder] Video became ready while in playing phase - ensuring playback');
        // Video should already be playing, but we can trigger a refresh if needed
      }
    }
  }, [videoPhase, isVideoReady, videoUrl]);

  // Fallback: If animation completes but video isn't ready yet, wait for it
  useEffect(() => {
    if (videoPhase === 'intro' && introAnimDone) {
      // Wait a bit for video URL to be fetched (it might still be loading asynchronously)
      if (videoUrl === null) {
        console.log('[PhoneOrder] Video URL not yet loaded - waiting for fetch to complete...');
        const waitForUrl = setTimeout(() => {
          // After 1.5 seconds, if still no URL, skip to AI chat
          if (videoUrl === null && videoPhase === 'intro') {
            console.log('[PhoneOrder] No video URL after waiting - skipping to AI chat');
            setVideoPhase('done');
            setShowAITransition(false);
          }
        }, 1500);

        return () => clearTimeout(waitForUrl);
      }

      // If video URL exists but not ready yet, wait for it to become ready
      // Don't start playing until video is actually ready
      if (!isVideoReady) {
        console.log('[PhoneOrder] Animation done but video not ready - waiting for video to load...');
        // Video will transition to playing when isVideoReady becomes true (handled by other useEffect)
      }
    }
  }, [videoPhase, introAnimDone, isVideoReady, videoUrl]);

  // Handle video playback status - wrap in setTimeout to run on main thread
  const handleVideoPlaybackStatus = (status: AVPlaybackStatus) => {
    if (status.isLoaded) {
      // Video is loaded and buffered
      if (!isVideoReady && status.isBuffering === false) {
        console.log('[PhoneOrder] Video is ready to play', {
          duration: status.durationMillis,
          position: status.positionMillis,
          isPlaying: status.isPlaying
        });
        setTimeout(() => {
          setIsVideoReady(true);

          // If we're in intro phase and video is ready, transition to playing immediately
          // Don't wait for animation to complete - play as soon as ready
          if (videoPhase === 'intro') {
            console.log('[PhoneOrder] Video ready during intro - transitioning to playing immediately');
            // Fade out intro and fade in video
            Animated.parallel([
              Animated.timing(introFadeAnim, {
                toValue: 0,
                duration: 300,
                useNativeDriver: true,
              }),
              Animated.timing(videoFadeAnim, {
                toValue: 1,
                duration: 300,
                useNativeDriver: true,
              }),
            ]).start();
            setVideoPhase('playing');
          }
        }, 0);
      }
      if (status.didJustFinish) {
        console.log('[PhoneOrder] Video finished, starting outro animation');
        setTimeout(() => startOutroAnimation(), 0);
      }

      // Log any errors in playback
      if (status.error) {
        console.log('[PhoneOrder] Video playback error:', status.error);
      }
    } else if (status.error) {
      console.log('[PhoneOrder] Video load error:', status.error);
    }
  };

  // Handle video ready to play - wrap in setTimeout to run on main thread
  const handleVideoReadyForDisplay = () => {
    console.log('[PhoneOrder] Video ready for display');
    setTimeout(() => {
      if (!isVideoReady) {
        setIsVideoReady(true);
        // If we're in intro phase, transition to playing immediately (don't wait for animation)
        if (videoPhase === 'intro') {
          console.log('[PhoneOrder] Video ready for display during intro - transitioning to playing immediately');
          // Fade out intro and fade in video
          Animated.parallel([
            Animated.timing(introFadeAnim, {
              toValue: 0,
              duration: 300,
              useNativeDriver: true,
            }),
            Animated.timing(videoFadeAnim, {
              toValue: 1,
              duration: 300,
              useNativeDriver: true,
            }),
          ]).start();
          setVideoPhase('playing');
        }
      }
    }, 0);
  };

  // Video component auto-loads when rendered
  // We track its loading status via onLoad, onReadyForDisplay, and onPlaybackStatusUpdate
  // No need to manually call prepareAsync - Video component handles it automatically

  // If video is already preloaded (from BottomNav), mark it as ready immediately
  useEffect(() => {
    if (showAITransition && videoUrl) {
      AsyncStorage.getItem('ai_transition_video_preloaded').then((preloaded) => {
        if (preloaded === 'true') {
          console.log('[PhoneOrder] Video was preloaded by BottomNav - marking as ready');
          setIsVideoReady(true);
        }
      }).catch(() => { });
    }
  }, [showAITransition, videoUrl]);

  // Outro animation - burst out transition
  const startOutroAnimation = () => {
    setVideoPhase('outro');
    // Reset burst scale
    burstScaleAnim.setValue(1);

    Animated.parallel([
      // Quick fade out
      Animated.timing(fadeAnim, {
        toValue: 0,
        duration: 300,
        useNativeDriver: true,
        easing: Easing.out(Easing.cubic),
      }),
      // Burst scale up (explode outward)
      Animated.timing(burstScaleAnim, {
        toValue: 3,
        duration: 300,
        useNativeDriver: true,
        easing: Easing.out(Easing.cubic),
      }),
    ]).start(() => {
      console.log('[PhoneOrder] Transition complete');
      setVideoPhase('done');
      setShowAITransition(false);
    });
  };

  // Fallback: dismiss after timeout if video doesn't load/finish
  useEffect(() => {
    if (showAITransition) {
      const fallbackTimer = setTimeout(() => {
        console.log('[PhoneOrder] Transition fallback timeout - dismissing');
        if (videoPhase !== 'outro' && videoPhase !== 'done') {
          startOutroAnimation();
        }
      }, 10000); // 10 second fallback for 6 second video + buffers

      return () => clearTimeout(fallbackTimer);
    }
  }, [showAITransition, videoPhase]);

  // Load this account's conversation ID. The key includes the user id: one
  // shared key made a second account on the same phone reuse the first
  // account's thread, and every message save failed on the unique thread_id.
  useEffect(() => {
    if (!userId) return;
    const storageKey = `phoneOrderConversationId:${userId}`;
    const loadConversationId = async () => {
      try {
        const storedConvId = await AsyncStorage.getItem(storageKey);
        if (storedConvId) {
          console.log('[PhoneOrder] Loaded conversation ID from storage:', storedConvId);
          setConversationId(storedConvId);
        } else {
          // Generate a new conversation ID if none exists
          const newConvId = `phone-order-${Date.now()}`;
          console.log('[PhoneOrder] Generated new conversation ID:', newConvId);
          setConversationId(newConvId);
          await AsyncStorage.setItem(storageKey, newConvId);
        }
      } catch (error) {
        console.error('[PhoneOrder] Error loading conversation ID:', error);
      }
    };
    loadConversationId();
  }, [userId]);

  // Save conversation ID when it changes
  useEffect(() => {
    if (conversationId && userId) {
      AsyncStorage.setItem(`phoneOrderConversationId:${userId}`, conversationId).catch(err =>
        console.error('[PhoneOrder] Error saving conversation ID:', err)
      );
    }
  }, [conversationId, userId]);

  useEffect(() => {
    const timer = setInterval(() => setDeskOpen(isOrderDeskOpen()), 60 * 1000);
    return () => clearInterval(timer);
  }, []);

  // Get user ID on component mount. The AI chat must run as the real signed-in user;
  // if there is none, ask the user to sign in again (no temporary/fake IDs).
  useEffect(() => {
    let cancelled = false;
    const getUserId = async () => {
      let id: string | null = null;
      try {
        const user = await withTimeout(getCurrentUser(), 10000);
        id = user?.id ?? null;
      } catch (error) {
        console.error('[PhoneOrder] Error getting current user:', error);
      }
      if (!id) {
        // getUser() needs the network; the locally stored session still proves who is signed in.
        try {
          const { data } = await supabase.auth.getSession();
          id = data.session?.user?.id ?? null;
        } catch (error) {
          console.error('[PhoneOrder] Error reading session:', error);
        }
      }
      if (cancelled) return;
      if (id) {
        setUserId(id);
        setAuthFailed(false);
      } else {
        setAuthFailed(true);
      }
      setIsUserIdLoading(false);
    };

    getUserId();
    return () => {
      cancelled = true;
    };
  }, []);

  // Direct text strings instead of translations
  const getTranslatedText = (text: string) => {
    const texts: Record<string, string> = {
      'AI Agent \'Dai\'': 'AI Agent \'Dai\'',
      'Clear Cart': 'Clear Cart',
      'Are you sure you want to clear your cart?': 'Are you sure you want to clear your cart?',
      'Cancel': 'Cancel',
      'Clear': 'Clear',
      'Error': 'Error',
      'Failed to process your message. Please try again.': 'Failed to process your message. Please try again.',
      'AI Agent Not Ready': 'AI Agent Not Ready',
      'Please wait for the AI agent to initialize.': 'Please wait for the AI agent to initialize.',
      'I would like to order some vegetables': 'I would like to order some vegetables',
      'Hi! I\'m Dai, your AI ordering assistant. How can I help you place an order today?': 'Hi! I\'m Dai, your AI ordering assistant. How can I help you place an order today?',
      'Listening...': 'Listening...',
      'Tap to speak': 'Tap to speak',
      'Type your message...': 'Type your message...',
      'Initializing AI Agent...': 'Initializing AI Agent...',
      'Speaking...': 'Speaking...',
      'Processing...': 'Processing...',
      'Your Order': 'Your Order',
      'Total:': 'Total:',
      'Meet Dai - Your AI Assistant': 'Meet Dai - Your AI Assistant',
      'Chat with our AI agent to place orders using voice or text. Get instant product recommendations and seamless ordering experience.': 'Chat with our AI agent to place orders using voice or text. Get instant product recommendations and seamless ordering experience.',
      'Chat with Dai': 'Chat with Dai'
    };
    return texts[text] || text;
  };



  const clearCart = () => {
    setCart({ id: '', items: [], total: 0, timestamp: new Date() });
  };

  const formatCurrency = (amount: number) => {
    return `₹${amount.toFixed(2)}`;
  };

  // Phone order handlers (numbers live in constants/support.ts)
  const handleCall = () => {
    callSupport();
  };

  const handleWhatsApp = () => {
    whatsappSupport(WHATSAPP_ORDER_MESSAGE);
  };

  // Render AI mode interface
  const renderAIInterface = () => {
    if (authFailed) {
      return (
        <View style={styles.aiContainer}>
          <View style={styles.loadingContainer}>
            <View style={styles.authIconWell}>
              <MaterialCommunityIcons name="account-alert-outline" size={40} color={SF.awning} />
            </View>
            <DisplayText style={styles.authTitle}>{t('pleaseSignInAgain')}</DisplayText>
            <Text style={styles.loadingText}>{t('signInToUseDai')}</Text>
            <Pressable
              style={styles.authButton}
              onPress={() => safeRouter.replace('/')}
              android_ripple={{ color: 'rgba(255,255,255,0.25)' }}
              accessibilityRole="button"
            >
              <DisplayText style={styles.authButtonText}>{t('signIn')}</DisplayText>
            </Pressable>
            <Pressable
              style={styles.authSecondaryButton}
              onPress={() => setIsAIMode(false)}
              android_ripple={{ color: SF.cream2 }}
              accessibilityRole="button"
            >
              <Text style={styles.authSecondaryButtonText}>{t('goBack')}</Text>
            </Pressable>
          </View>
        </View>
      );
    }

    if (!userId) {
      return (
        <View style={styles.aiContainer}>
          <View style={styles.loadingContainer}>
            <ActivityIndicator size="large" color={SF.awning} />
            <Text style={styles.loadingText}>{t('startingAssistant')}</Text>
          </View>
        </View>
      );
    }

    return (
      <KeyboardAvoidingView
        style={styles.aiContainer}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 100 : 0}
      >
        {/* AI Chat Interface */}
        <AIChatInterface
          userId={userId}
          conversationId={conversationId}
          initialInput={typeof prefill === 'string' ? prefill : undefined}
          onNewConversation={(newConvId) => {
            console.log('New conversation started:', newConvId);
            setConversationId(newConvId);
          }}
          onMessageSent={(message) => {
            console.log('Message sent:', message);
          }}
          onBack={leaveDai}
          style={{ flex: 1 }}
          showVoiceButton={true}
          compact={false}
        />
      </KeyboardAvoidingView>
    );
  };

  return (
    <SafeAreaView style={[styles.mainSafeArea, getSafeAreaStyles(insets), !isAIMode && { paddingTop: 0 }]}>
      <View style={styles.safeAreaContainer}>
        <SystemStatusBar style="dark" />

        {/* Saffron shopfront header with the awning - hidden in AI mode */}
        {!isAIMode && (
          <View style={[styles.header, { paddingTop: insets.paddingTop + SPACE.xs }]}>
            <View style={styles.headerRow}>
              <Link href="/(main)/home" asChild>
                <Pressable
                  style={styles.headerIconButton}
                  android_ripple={{ color: SF.cream2, borderless: true }}
                  accessibilityRole="button"
                  accessibilityLabel={t('goBack')}
                >
                  <MaterialCommunityIcons name="arrow-left" size={26} color={SF.cocoa} />
                </Pressable>
              </Link>
              <View style={styles.headerTitleBlock}>
                <DisplayText style={styles.headerTitle} numberOfLines={2} accessibilityRole="header">
                  {t('orderByCall')}
                </DisplayText>
                <Text style={styles.headerSubtitle} numberOfLines={2}>{t('quickAndConvenient')}</Text>
              </View>
              <Pressable
                onPress={() => setIsAIMode(!isAIMode)}
                style={styles.headerRoundButton}
                android_ripple={{ color: SF.cream2 }}
                accessibilityRole="button"
                accessibilityLabel={t('toggleChat')}
              >
                <MaterialCommunityIcons name="chat-outline" size={24} color={SF.cocoa} />
              </Pressable>
            </View>
            <View style={styles.awning} pointerEvents="none">
              <Awning />
            </View>
          </View>
        )}

        {isAIMode ? (
          renderAIInterface()
        ) : (
          <ScrollView
            style={styles.scrollView}
            contentContainerStyle={styles.scrollViewContent}
            bounces={false}
            showsVerticalScrollIndicator={false}
          >
            {/* A person is one tap away: Call (primary) and WhatsApp */}
            <View style={styles.contactSection}>
              <Pressable
                style={styles.callButton}
                onPress={handleCall}
                android_ripple={{ color: 'rgba(255,255,255,0.25)' }}
                accessibilityRole="button"
                accessibilityLabel={t('callNow')}
              >
                <MaterialCommunityIcons name="phone" size={26} color={SF.paper} />
                <DisplayText style={styles.callButtonText}>{t('callNow')}</DisplayText>
              </Pressable>

              <Pressable
                style={styles.whatsappOrderButton}
                onPress={handleWhatsApp}
                android_ripple={{ color: SF.cream2 }}
                accessibilityRole="button"
                accessibilityLabel={t('whatsApp')}
              >
                <MaterialCommunityIcons name="whatsapp" size={26} color={WHATSAPP_GREEN} />
                <DisplayText style={styles.whatsappButtonText}>{t('whatsApp')}</DisplayText>
              </Pressable>

              <View style={styles.hoursRow}>
                <View style={styles.openBadge}>
                  <MaterialCommunityIcons
                    name="clock-outline"
                    size={18}
                    color={deskOpen ? SF.save : SF.danger}
                  />
                  <Text style={[styles.openBadgeText, { color: deskOpen ? SF.save : SF.danger }]}>
                    {deskOpen ? t('openNow') : t('closedNow')}
                  </Text>
                </View>
                <Text style={styles.hoursTextSmall}>{t('availableMonSat9to6')}</Text>
              </View>
              {!deskOpen && (
                <Text style={styles.closedHintText}>{t('closedHint')}</Text>
              )}
            </View>

            <View style={styles.separator} />

            {/* AI entry: a white row with a cream icon well */}
            <Pressable
              style={styles.aiRow}
              onPress={() => setIsAIMode(true)}
              android_ripple={{ color: SF.cream2 }}
              accessibilityRole="button"
              accessibilityLabel={`${t('chatWithDai')}. ${t('meetDai')}`}
              accessibilityHint={t('meetDaiDescription')}
            >
              <View style={styles.iconWell}>
                <MaterialCommunityIcons name="robot-outline" size={28} color={SF.awning} />
              </View>
              <View style={styles.rowBody}>
                <Text style={styles.rowTitle}>{t('meetDai')}</Text>
                <Text style={styles.rowDescription}>{t('meetDaiDescription')}</Text>
                <View style={styles.aiRowFooter}>
                  <View style={styles.aiChip}>
                    <Text style={styles.aiChipText}>{t('aiPowered')}</Text>
                  </View>
                  <Text style={styles.aiRowLink}>{t('chatWithDai')}</Text>
                </View>
              </View>
              <MaterialCommunityIcons name="chevron-right" size={26} color={SF.awning} />
            </Pressable>

            <View style={styles.separator} />

            {/* How it works: a real sequence, so the rows are numbered */}
            <View style={styles.stepsSection}>
              <DisplayText style={styles.sectionTitle} accessibilityRole="header">
                {t('howToPlaceOrderByPhone')}
              </DisplayText>
              {STEPS.map((step, index) => (
                <View key={step.title} style={[styles.stepRow, index > 0 && styles.stepRowDivider]}>
                  <View style={styles.stepNumber}>
                    <DisplayText style={styles.stepNumberText}>{index + 1}</DisplayText>
                  </View>
                  <View style={styles.rowBody}>
                    <Text style={styles.stepTitle}>{t(step.title)}</Text>
                    <Text style={styles.rowDescription}>{t(step.description)}</Text>
                  </View>
                </View>
              ))}
            </View>

            <View style={styles.separator} />

            {/* Support */}
            <View style={styles.supportSection}>
              <View style={styles.supportHeader}>
                <View style={styles.iconWell}>
                  <MaterialCommunityIcons name="headphones" size={26} color={SF.awning} />
                </View>
                <View style={styles.rowBody}>
                  <Text style={styles.rowTitle}>{t('needAssistance')}</Text>
                  <Text style={styles.rowDescription}>{t('customerSupportReady')}</Text>
                </View>
              </View>
              <Pressable
                style={styles.supportButton}
                onPress={handleCall}
                android_ripple={{ color: SF.cream2 }}
                accessibilityRole="button"
                accessibilityLabel={t('callCustomerSupport')}
              >
                <MaterialCommunityIcons name="phone-outline" size={22} color={SF.awning} />
                <Text style={styles.supportButtonText}>{t('callCustomerSupport')}</Text>
              </Pressable>
            </View>

            <View style={[styles.bottomSpacer, { height: SPACE.xl + insets.paddingBottom }]} />
          </ScrollView>
        )}
      </View>

      {/* AI Transition Video Overlay */}
      <Modal
        visible={showAITransition}
        transparent={true}
        animationType="none"
        statusBarTranslucent
      >
        <Animated.View
          style={[
            styles.videoOverlay,
            {
              opacity: fadeAnim,
              // Transparent during intro, dark background when video is playing
              backgroundColor: (videoPhase === 'playing' && isVideoReady) ? '#000000' : 'rgba(0,0,0,0.85)',
            }
          ]}
        >
          {/* Robot and particles - fade out smoothly when video starts playing */}
          <Animated.View
            style={{
              opacity: introFadeAnim,
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
            }}
            pointerEvents={videoPhase === 'playing' ? 'none' : 'auto'}
          >
            {/* Particle trails */}
            {particleAnims.map((particle, index) => (
              <Animated.View
                key={`particle-${index}`}
                style={[
                  styles.particle,
                  {
                    opacity: Animated.multiply(particle.opacity, introFadeAnim),
                    transform: [
                      // Follow robot position
                      {
                        translateX: Animated.add(
                          robotPathAnim.interpolate({
                            inputRange: [0, 0.2, 0.4, 0.6, 0.8, 1],
                            outputRange: [0, screenWidth * 0.35, screenWidth * 0.35, -screenWidth * 0.35, -screenWidth * 0.35, 0],
                          }),
                          particle.offsetX
                        ),
                      },
                      {
                        translateY: Animated.add(
                          robotPathAnim.interpolate({
                            inputRange: [0, 0.2, 0.4, 0.6, 0.8, 1],
                            outputRange: [screenHeight * 0.35, screenHeight * 0.1, -screenHeight * 0.3, -screenHeight * 0.3, screenHeight * 0.1, 0],
                          }),
                          particle.offsetY
                        ),
                      },
                      { scale: particle.scale },
                    ],
                    backgroundColor: index % 3 === 0 ? '#4CAF50' : index % 3 === 1 ? '#00BCD4' : '#FF9800',
                    // Glow effect for particles
                    shadowColor: index % 3 === 0 ? '#4CAF50' : index % 3 === 1 ? '#00BCD4' : '#FF9800',
                    shadowOffset: { width: 0, height: 0 },
                    shadowOpacity: 0.8,
                    shadowRadius: 6,
                  }
                ]}
              />
            ))}

            {/* Robot that travels around screen edges */}
            <Animated.View
              style={[
                styles.movingRobot,
                {
                  transform: [
                    // Path around screen edges: bottom -> right -> top -> left -> center
                    {
                      translateX: robotPathAnim.interpolate({
                        inputRange: [0, 0.2, 0.4, 0.6, 0.8, 1],
                        outputRange: [0, screenWidth * 0.35, screenWidth * 0.35, -screenWidth * 0.35, -screenWidth * 0.35, 0],
                      }),
                    },
                    {
                      translateY: robotPathAnim.interpolate({
                        inputRange: [0, 0.2, 0.4, 0.6, 0.8, 1],
                        outputRange: [screenHeight * 0.35, screenHeight * 0.1, -screenHeight * 0.3, -screenHeight * 0.3, screenHeight * 0.1, 0],
                      }),
                    },
                    // Rotate while moving
                    {
                      rotate: robotRotateAnim.interpolate({
                        inputRange: [0, 2],
                        outputRange: ['0deg', '720deg'],
                      }),
                    },
                    { scale: robotScaleAnim },
                  ],
                }
              ]}
            >
              <LinearGradient
                colors={['#FF9800', '#F57C00']}
                style={styles.robotGlowContainer}
              >
                {/* Glowing ring */}
                <View style={styles.robotInnerGlow} />
                <IconButton icon="robot" iconColor="#FFF" size={28} style={{ margin: 0 }} />
              </LinearGradient>
            </Animated.View>

            {/* "Dai is waking up" Text - appears when robot reaches center */}
            <Animated.View
              style={[
                styles.introTextContainer,
                {
                  opacity: robotPathAnim.interpolate({
                    inputRange: [0, 0.8, 1],
                    outputRange: [0, 0, 1],
                  }),
                  transform: [{
                    translateY: robotPathAnim.interpolate({
                      inputRange: [0.8, 1],
                      outputRange: [20, 0],
                      extrapolate: 'clamp',
                    }),
                  }],
                }
              ]}
            >
              <Text style={styles.introSubtitle}>{t('daiIsWakingUp')}</Text>
              {isVideoReady && (
                <Text style={styles.introReady}>{t('ready')}</Text>
              )}
            </Animated.View>
          </Animated.View>

          {/* Video component - ALWAYS render when modal is open and URL exists, even if hidden */}
          {/* This ensures video starts loading immediately when transition begins */}
          {showAITransition && videoUrl && (
            <Animated.View
              style={[
                styles.transitionVideoContainer,
                {
                  transform: [{ scale: burstScaleAnim }],
                  opacity: videoFadeAnim,
                }
              ]}
            >
              <Video
                ref={videoRef}
                source={{ uri: videoUrl }}
                style={styles.transitionVideo}
                resizeMode={ResizeMode.COVER}
                shouldPlay={videoPhase === 'playing' && isVideoReady}
                isLooping={false}
                isMuted={false}
                useNativeControls={false}
                onPlaybackStatusUpdate={handleVideoPlaybackStatus}
                onReadyForDisplay={handleVideoReadyForDisplay}
                onLoadStart={() => {
                  console.log('[PhoneOrder] Video started loading - this happens during intro animation');
                }}
                onLoad={(status) => {
                  console.log('[PhoneOrder] Video loaded event fired:', {
                    isLoaded: status.isLoaded,
                    duration: status.isLoaded ? status.durationMillis : null
                  });
                  // Video is loaded, mark as ready and transition to playing if in intro
                  if (status.isLoaded) {
                    console.log('[PhoneOrder] Video loaded - marking as ready');
                    setIsVideoReady(true);

                    // If we're in intro phase, transition to playing immediately
                    if (videoPhase === 'intro') {
                      console.log('[PhoneOrder] Video loaded during intro - transitioning to playing');
                      setTimeout(() => {
                        // Fade out intro and fade in video
                        Animated.parallel([
                          Animated.timing(introFadeAnim, {
                            toValue: 0,
                            duration: 300,
                            useNativeDriver: true,
                          }),
                          Animated.timing(videoFadeAnim, {
                            toValue: 1,
                            duration: 300,
                            useNativeDriver: true,
                          }),
                        ]).start();
                        setVideoPhase('playing');
                      }, 100);
                    }
                  }
                }}
                onError={(error) => {
                  console.log('[PhoneOrder] Video error:', error);
                  startOutroAnimation();
                }}
              />
            </Animated.View>
          )}
        </Animated.View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  mainSafeArea: {
    flex: 1,
    backgroundColor: SF.paper,
  },
  safeAreaContainer: {
    flex: 1,
    backgroundColor: SF.paper,
  },
  header: {
    backgroundColor: SF.saffron,
    paddingHorizontal: SPACE.sm,
    paddingBottom: SPACE.md,
    zIndex: 2,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACE.xs,
  },
  headerIconButton: {
    width: MIN_TOUCH,
    height: MIN_TOUCH,
    borderRadius: MIN_TOUCH / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitleBlock: {
    flex: 1,
  },
  headerTitle: {
    ...TYPE.title,
    color: SF.cocoa,
  },
  headerSubtitle: {
    ...TYPE.meta,
    color: SF.cocoa,
  },
  headerRoundButton: {
    width: MIN_TOUCH,
    height: MIN_TOUCH,
    borderRadius: MIN_TOUCH / 2,
    backgroundColor: SF.paper,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    marginRight: SPACE.xs,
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
  scrollViewContent: {
    flexGrow: 1,
  },
  contactSection: {
    paddingHorizontal: SPACE.lg,
    paddingTop: SPACE.xl + 4,
    paddingBottom: SPACE.lg,
    gap: SPACE.md,
  },
  callButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACE.sm,
    minHeight: 60,
    borderRadius: RADIUS.lg,
    backgroundColor: SF.awning,
    paddingHorizontal: SPACE.lg,
    overflow: 'hidden',
  },
  callButtonText: {
    fontSize: 19,
    lineHeight: 24,
    color: SF.paper,
  },
  whatsappOrderButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACE.sm,
    minHeight: 60,
    borderRadius: RADIUS.lg,
    backgroundColor: SF.paper,
    borderWidth: 1.5,
    borderColor: SF.line,
    paddingHorizontal: SPACE.lg,
    overflow: 'hidden',
  },
  whatsappButtonText: {
    fontSize: 19,
    lineHeight: 24,
    color: SF.cocoa,
  },
  hoursRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: SPACE.sm,
  },
  openBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: SF.cream,
    borderRadius: RADIUS.pill,
    paddingHorizontal: SPACE.md,
    paddingVertical: SPACE.xs + 1,
  },
  openBadgeText: {
    ...TYPE.label,
  },
  hoursTextSmall: {
    ...TYPE.meta,
    color: SF.ink2,
    flexShrink: 1,
  },
  closedHintText: {
    ...TYPE.body,
    color: SF.ink,
  },
  separator: {
    height: 6,
    backgroundColor: SF.wash,
  },
  aiRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: SPACE.lg,
    paddingVertical: SPACE.lg,
    backgroundColor: SF.paper,
  },
  iconWell: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: SF.cream,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: SPACE.md,
  },
  rowBody: {
    flex: 1,
    marginRight: SPACE.sm,
  },
  rowTitle: {
    fontSize: 17,
    lineHeight: 22,
    fontWeight: '600',
    color: SF.cocoa,
  },
  rowDescription: {
    fontSize: 15,
    lineHeight: 21,
    color: SF.ink,
    marginTop: 2,
  },
  aiRowFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: SPACE.sm,
    marginTop: SPACE.sm,
  },
  aiChip: {
    backgroundColor: SF.cream,
    borderRadius: RADIUS.pill,
    paddingHorizontal: SPACE.sm + 2,
    paddingVertical: 2,
  },
  aiChipText: {
    ...TYPE.meta,
    color: SF.cocoa,
    fontWeight: '600',
  },
  aiRowLink: {
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '700',
    color: SF.awning,
  },
  stepsSection: {
    paddingHorizontal: SPACE.lg,
    paddingTop: SPACE.lg,
    paddingBottom: SPACE.sm,
  },
  sectionTitle: {
    ...TYPE.section,
    color: SF.cocoa,
    marginBottom: SPACE.sm,
  },
  stepRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingVertical: SPACE.md,
  },
  stepRowDivider: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: SF.line,
  },
  stepNumber: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: SF.cream,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: SPACE.md,
  },
  stepNumberText: {
    fontSize: 20,
    lineHeight: 26,
    color: SF.awning,
  },
  stepTitle: {
    ...TYPE.bodyStrong,
    color: SF.cocoa,
  },
  supportSection: {
    paddingHorizontal: SPACE.lg,
    paddingVertical: SPACE.lg,
  },
  supportHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: SPACE.md,
  },
  supportButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACE.sm,
    minHeight: 52,
    borderRadius: RADIUS.lg,
    backgroundColor: SF.paper,
    borderWidth: 1.5,
    borderColor: SF.line,
    paddingHorizontal: SPACE.lg,
    overflow: 'hidden',
  },
  supportButtonText: {
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '600',
    color: SF.cocoa,
  },
  bottomSpacer: {
    height: SPACE.xl,
  },
  // AI Interface Styles
  aiContainer: {
    flex: 1,
    backgroundColor: SF.paper,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 32,
  },
  loadingText: {
    ...TYPE.body,
    color: SF.ink,
    textAlign: 'center',
    marginTop: SPACE.md,
  },
  authIconWell: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: SF.cream,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: SPACE.md,
  },
  authTitle: {
    ...TYPE.title,
    color: SF.cocoa,
    textAlign: 'center',
  },
  authButton: {
    alignSelf: 'stretch',
    minHeight: 52,
    borderRadius: RADIUS.lg,
    backgroundColor: SF.awning,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACE.lg,
    marginTop: SPACE.xl,
    overflow: 'hidden',
  },
  authButtonText: {
    ...TYPE.button,
    color: SF.paper,
  },
  authSecondaryButton: {
    alignSelf: 'stretch',
    minHeight: 52,
    borderRadius: RADIUS.lg,
    backgroundColor: SF.paper,
    borderWidth: 1.5,
    borderColor: SF.line,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACE.lg,
    marginTop: SPACE.md,
    overflow: 'hidden',
  },
  authSecondaryButtonText: {
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '600',
    color: SF.cocoa,
  },
  videoOverlay: {
    flex: 1,
    backgroundColor: 'transparent', // Transparent during intro to show home screen
    justifyContent: 'center',
    alignItems: 'center',
  },
  transitionVideoContainer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  transitionVideo: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    width: '100%',
    height: '100%',
  },
  particle: {
    position: 'absolute',
    top: '50%',
    left: '50%',
    width: 12,
    height: 12,
    borderRadius: 6,
    shadowColor: '#4CAF50',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 1,
    shadowRadius: 10,
    elevation: 5,
  },
  movingRobot: {
    position: 'absolute',
    top: '50%',
    left: '50%',
    marginTop: -50,
    marginLeft: -50,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 10,
  },
  introTextContainer: {
    position: 'absolute',
    bottom: 120,
    left: 0,
    right: 0,
    alignItems: 'center',
    paddingHorizontal: 40,
  },
  introSubtitle: {
    color: '#00BCD4',
    fontSize: 18,
    fontWeight: '500',
    textAlign: 'center',
    textShadowColor: 'rgba(0, 188, 212, 0.6)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 10,
  },
  introReady: {
    color: '#4CAF50',
    fontSize: 20,
    fontWeight: '700',
    marginTop: 16,
    textShadowColor: 'rgba(76, 175, 80, 0.8)',
    textShadowOffset: { width: 0, height: 0 },
    textShadowRadius: 10,
  },
  robotGlowContainer: {
    width: 60,
    height: 60,
    borderRadius: 30,
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: '#FF9800',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.9,
    shadowRadius: 20,
    elevation: 20,
    borderWidth: 2,
    borderColor: '#FFF',
  },
  robotInnerGlow: {
    position: 'absolute',
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255, 255, 255, 0.3)',
    zIndex: 0,
  },
});