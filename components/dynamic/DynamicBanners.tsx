/**
 * Dynamic Banners Component
 * 
 * Displays banners fetched from database in a carousel
 * Can be updated without app updates!
 */

import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  View,
  Image,
  Dimensions,
  Pressable,
  StyleSheet,
  ScrollView,
  NativeSyntheticEvent,
  NativeScrollEvent,
  AppState,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { withTimeout } from '../../utils/userFacingError';
import { Text } from 'react-native-paper';
import { useRouter } from 'expo-router';
import { supabase } from '../../services/supabase/supabase';
import { translationService } from '../../services/translationService';
import { useLanguage } from '../../contexts/LanguageContext';
import { RADIUS, SF, SPACE } from '../../constants/shopfront';
import { useLanguageStore } from '../../store/language';

interface Banner {
  id: string;
  title: string;
  subtitle?: string;
  image_url: string;
  action_type?: string;
  action_value?: string;
  display_order: number;
}

interface TranslatedBanner extends Banner {
  translatedTitle?: string;
  translatedSubtitle?: string;
}

// Owner's request (Nov 2026): taller than the first 140dp version, and the
// WHOLE image visible. The real banner art is square or portrait (1024x1024,
// 1536x1724), so a wide, cropped strip cut off faces and text. Images are now
// shown uncropped (contain) over a blurred copy of themselves, in a box that is
// 230dp by default. home_sections.config.height changes it from the database.
const DEFAULT_BANNER_HEIGHT = 230;
const MIN_BANNER_HEIGHT = 96;
const MAX_BANNER_HEIGHT = 360;

interface DynamicBannersProps {
  config?: {
    auto_scroll?: boolean;
    interval?: number;
    height?: number;
    show_indicators?: boolean;
  };
  userType?: string; // 'retailer', 'wholesaler', 'manufacturer'
}

export function DynamicBanners({ config, userType }: DynamicBannersProps) {
  const [banners, setBanners] = useState<Banner[]>([]);
  const [translatedBanners, setTranslatedBanners] = useState<TranslatedBanner[]>([]);
  const [loading, setLoading] = useState(true);
  const [currentIndex, setCurrentIndex] = useState(0);
  const router = useRouter();
  const width = Dimensions.get('window').width;
  const { currentLanguage } = useLanguage();

  const defaultConfig = {
    interval: 4000,
    height: DEFAULT_BANNER_HEIGHT,
    show_indicators: true,
    auto_scroll: true,
    ...config,
  };
  // Product owner's choice: the top banner changes by itself. It waits at least
  // 4s per slide (time to read) and pauses while touched, off screen or in the
  // background. Under the phone's Reduce Motion / Remove animations setting it
  // still changes, but jumps to the next banner without sliding.
  const reducedMotion = useReducedMotion();
  const slideMs = Math.max(4000, Number(defaultConfig.interval) || 4000);
  const scrollRef = useRef<ScrollView>(null);
  const indexRef = useRef(0);
  const [focused, setFocused] = useState(true);
  const [appActive, setAppActive] = useState(true);
  const [touching, setTouching] = useState(false);
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, [])
  );
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => setAppActive(state === 'active'));
    return () => sub.remove();
  }, []);
  defaultConfig.height = Math.min(
    MAX_BANNER_HEIGHT,
    Math.max(MIN_BANNER_HEIGHT, Number(defaultConfig.height) || DEFAULT_BANNER_HEIGHT)
  );
  const bannerWidth = width - 2 * SPACE.lg; // same 16dp page edge as every Home section

  useEffect(() => {
    fetchBanners();
  }, [userType]);

  // Translate banners when language changes
  useEffect(() => {
    if (banners.length === 0) {
      setTranslatedBanners([]);
      return;
    }

    // Immediately set banners with original texts (fallback) for instant display
    const initialTranslated = banners.map(b => ({
      ...b,
      translatedTitle: b.title,
      translatedSubtitle: b.subtitle,
    }));
    setTranslatedBanners(initialTranslated);

    // Translate in background
    const translateBanners = async () => {
      try {
        // Get current language - try multiple sources for reliability
        // (static import above: dynamic import() failed at runtime with "Requiring unknown module")
        const storeLanguage = useLanguageStore.getState().language;
        const effectiveLanguage = currentLanguage || storeLanguage || 'en';

        console.log('[DynamicBanners] Translating - context lang:', currentLanguage, 'store lang:', storeLanguage, 'effective:', effectiveLanguage);

        // Skip translation for English
        if (effectiveLanguage === 'en') {
          console.log('[DynamicBanners] Using English - no translation needed');
          return;
        }

        // Collect texts to translate
        const textsToTranslate: string[] = [];
        banners.forEach(banner => {
          if (banner.title) textsToTranslate.push(banner.title);
          if (banner.subtitle) textsToTranslate.push(banner.subtitle);
        });

        if (textsToTranslate.length === 0) {
          console.log('[DynamicBanners] No texts to translate');
          return;
        }

        console.log('[DynamicBanners] Texts to translate:', textsToTranslate);

        // Batch translate all texts
        const results = await translationService.translateBatch(textsToTranslate, effectiveLanguage as any);

        console.log('[DynamicBanners] Translation results:', results);

        // Map translations back to banners
        let resultIndex = 0;
        const translated = banners.map(banner => {
          const translatedBanner: TranslatedBanner = { ...banner };

          if (banner.title) {
            translatedBanner.translatedTitle = results[resultIndex]?.translatedText || banner.title;
            resultIndex++;
          }
          if (banner.subtitle) {
            translatedBanner.translatedSubtitle = results[resultIndex]?.translatedText || banner.subtitle;
            resultIndex++;
          }

          return translatedBanner;
        });

        console.log('[DynamicBanners] Translated banners:', translated.map(b => ({ title: b.translatedTitle, subtitle: b.translatedSubtitle })));
        setTranslatedBanners(translated);
      } catch (error) {
        console.error('[DynamicBanners] Error translating banners:', error);
        // Keep original texts on error (already set above)
      }
    };

    translateBanners();
  }, [banners, currentLanguage]);

  const fetchBanners = async () => {
    try {
      setLoading(true);
      const now = new Date().toISOString();

      // First, try to get all active banners without date filtering
      let query = supabase
        .from('banners')
        .select('*')
        .eq('is_active', true)
        .order('display_order', { ascending: true });

      const { data, error } = await withTimeout(query, 15000);

      if (error) {
        console.error('Error fetching banners:', error);
        throw error;
      }

      console.log(`Fetched ${data?.length || 0} active banners`);

      // Filter by date range - show banners that are currently active
      let filteredBanners = (data || []).filter(banner => {
        const startDate = banner.start_date ? new Date(banner.start_date) : null;
        const endDate = banner.end_date ? new Date(banner.end_date) : null;
        const nowDate = new Date(now);

        // If no dates are set, show the banner
        if (!startDate && !endDate) {
          return true;
        }

        // If only start date is set, check if it has started
        if (startDate && !endDate) {
          return nowDate >= startDate;
        }

        // If only end date is set, check if it hasn't expired
        if (!startDate && endDate) {
          return nowDate <= endDate;
        }

        // If both dates are set, check if we're within the range
        return nowDate >= startDate! && nowDate <= endDate!;
      });

      console.log(`${filteredBanners.length} banners within date range`);

      // Filter by user type if provided
      if (userType) {
        filteredBanners = filteredBanners.filter(
          (banner) =>
            !banner.target_user_types ||
            banner.target_user_types.length === 0 ||
            banner.target_user_types.includes(userType) ||
            banner.target_user_types.includes('all')
        );
        console.log(`${filteredBanners.length} banners after user type filter`);
      }

      setBanners(filteredBanners);
    } catch (error) {
      console.error('Error fetching banners:', error);
      // Set an empty array to trigger the "no banners" view
      setBanners([]);
    } finally {
      setLoading(false);
    }
  };

  const handleBannerPress = (banner: Banner) => {
    if (!banner.action_type || banner.action_type === 'none') {
      return;
    }

    switch (banner.action_type) {
      case 'category':
        router.push(`/(main)/screens/category/${banner.action_value}`);
        break;
      case 'product':
        router.push(`/(main)/screens/product/${banner.action_value}`);
        break;
      case 'screen':
        router.push(banner.action_value as any);
        break;
      case 'url':
        // Open external URL
        // You can implement WebView or browser opening here
        break;
    }
  };

  // Get banners for display - use translated if available, otherwise use original
  const displayBanners: TranslatedBanner[] = translatedBanners.length > 0
    ? translatedBanners
    : banners.map(b => ({ ...b, translatedTitle: b.title, translatedSubtitle: b.subtitle }));

  const bannerCount = displayBanners.length;
  const autoplay = !!defaultConfig.auto_scroll && bannerCount > 1 && focused && appActive && !touching;
  useEffect(() => {
    if (!autoplay) return;
    const timer = setInterval(() => {
      const next = (indexRef.current + 1) % bannerCount;
      indexRef.current = next;
      setCurrentIndex(next);
      scrollRef.current?.scrollTo({ x: next * bannerWidth, animated: !reducedMotion });
    }, slideMs);
    return () => clearInterval(timer);
  }, [autoplay, bannerCount, bannerWidth, slideMs, reducedMotion]);
  // Nothing while loading, and nothing when there are no banners or the request
  // failed: banners are optional, so they never hold a spinner on Home.
  if (displayBanners.length === 0) {
    return null;
  }

  const onScrollEnd = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const index = Math.round(e.nativeEvent.contentOffset.x / bannerWidth);
    if (index >= 0 && index < displayBanners.length) {
      indexRef.current = index;
      if (index !== currentIndex) setCurrentIndex(index);
    }
  };

  return (
    <View style={styles.container}>
      <View style={[styles.carouselContainer, { height: defaultConfig.height }]}>
        <ScrollView
          ref={scrollRef}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          onMomentumScrollEnd={onScrollEnd}
          onScrollBeginDrag={() => setTouching(true)}
          onScrollEndDrag={() => setTouching(false)}
          scrollEnabled={displayBanners.length > 1}
        >
          {displayBanners.map((banner) => (
            <Pressable
              key={banner.id}
              onPress={() => handleBannerPress(banner)}
              style={{ width: bannerWidth, height: defaultConfig.height }}
              accessibilityRole={banner.action_type && banner.action_type !== 'none' ? 'button' : 'image'}
              accessibilityLabel={banner.translatedTitle || banner.title}
            >
              {/* Blurred copy fills the sides, the sharp image is shown whole on top. */}
              <Image
                source={{ uri: banner.image_url }}
                style={[StyleSheet.absoluteFill, styles.bannerImage]}
                resizeMode="cover"
                blurRadius={24}
                accessibilityElementsHidden
                importantForAccessibility="no"
              />
              <View style={[StyleSheet.absoluteFill, styles.bannerFill]} />
              <Image
                source={{ uri: banner.image_url }}
                style={[styles.bannerImage, { height: defaultConfig.height }]}
                resizeMode="contain"
              />
              {(banner.translatedTitle || banner.translatedSubtitle) && (
                <View style={styles.textOverlay}>
                  {banner.translatedTitle && (
                    <Text style={styles.bannerTitle} numberOfLines={2}>{banner.translatedTitle}</Text>
                  )}
                  {banner.translatedSubtitle && (
                    <Text style={styles.bannerSubtitle} numberOfLines={1}>{banner.translatedSubtitle}</Text>
                  )}
                </View>
              )}
            </Pressable>
          ))}
        </ScrollView>
      </View>

      {/* Indicators */}
      {defaultConfig.show_indicators && displayBanners.length > 1 && (
        <View style={styles.indicatorContainer}>
          {displayBanners.map((_, index) => (
            <View
              key={index}
              style={[
                styles.indicator,
                {
                  backgroundColor:
                    index === currentIndex ? SF.awning : SF.line,
                  width: index === currentIndex ? 20 : 8,
                },
              ]}
            />
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    marginTop: 22,
  },
  carouselContainer: {
    position: 'relative',
    marginHorizontal: SPACE.lg,
    borderRadius: RADIUS.lg,
    overflow: 'hidden',
    backgroundColor: SF.cream,
  },
  bannerImage: {
    width: '100%',
  },
  // Softens the blurred copy so the sharp image stands out.
  bannerFill: {
    backgroundColor: 'rgba(255, 248, 240, 0.35)',
  },
  textOverlay: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: 'rgba(46, 33, 29, 0.78)', // cocoa: cream text on it stays readable over any photo
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  bannerTitle: {
    color: SF.onCocoa,
    fontSize: 17,
    lineHeight: 22,
    fontWeight: '700',
  },
  bannerSubtitle: {
    color: SF.onCocoa,
    fontSize: 14,
    lineHeight: 19,
  },
  indicatorContainer: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: 8,
    gap: 6,
  },
  indicator: {
    height: 8,
    borderRadius: 4,
  },
});
