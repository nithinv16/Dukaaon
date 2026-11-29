import React, { useState, useEffect, useRef } from 'react';
import { View, Text, StyleSheet, Pressable, Image } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { ActivityIndicator } from 'react-native-paper';
import { MIN_TOUCH, RADIUS, SF, SHADOW } from '../../constants/shopfront';
import { DisplayText } from '../shopfront/DisplayText';
import { Awning } from '../shopfront/Awning';
import type { Profile } from '../../types/auth';
import { useInstantTranslation } from '../../hooks/useInstantTranslation';
import { useRouter } from 'expo-router';
import { useLocationStore } from '../../store/location';
import { supabase } from '../../services/supabase/supabase';
import { useAuthStore } from '../../store/auth';
import { useCartStore } from '../../store/cart';
import { useWholesalersStore } from '../../store/wholesalers';
import { useLanguage } from '../../contexts/LanguageContext';
import { translationService } from '../../services/translationService';
// Temporarily disabled to fix blank screen issue
import EnhancedVoiceSearch from '../common/EnhancedVoiceSearch';
import OCRScanner from '../common/OCRScanner';
import { ScaledTextInput } from '../common/ScaledTextInput';

// Module-level so the translation hook gets a stable object.
const HEADER_TEXTS = {
  searchPlaceholder: 'Search atta, chawal, oil',
  search: 'Search',
  detectingLocation: 'Detecting location...',
  locationDetected: 'Location detected',
  loading: 'Loading...',
  shopName: 'Shop Name',
  profile: 'Profile',
  cart: 'Cart',
  refreshLocation: 'Tap to refresh your location',
  locationNotFound: 'Location not found. Tap to try again',
};

interface HeaderProps {
  user: Profile;
  onVoiceSearchResult?: (query: string, detectedLanguage: string, intent?: string, entities?: any) => void;
  onVoiceOrderResult?: (productName: string, quantity?: number, detectedLanguage?: string) => void;
  onOCRSearchResult?: (query: string, language: string, translatedQuery?: string, originalText?: string) => void;
  /** Status bar height: the saffron ground starts at the very top of the screen. */
  topInset?: number;
}

export function Header({ user, onVoiceSearchResult, onVoiceOrderResult, onOCRSearchResult, topInset = 0 }: HeaderProps) {
  const router = useRouter();

  // Use the centralized location store instead of local state
  const { userLocation, locationAddress, isLocationLoading, getCurrentLocation } = useLocationStore();
  const distanceFilter = useLocationStore((state) => state.distanceFilter);
  const { currentLanguage } = useLanguage();

  // Get loading state from auth store
  const { loading: authLoading } = useAuthStore();

  const [searchQuery, setSearchQuery] = useState('');
  const cartItems = useCartStore(state => state.items);
  const setNearbyWholesalers = useWholesalersStore(state => state.setNearbyWholesalers);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [isLoadingBusinessDetails, setIsLoadingBusinessDetails] = useState(false);

  const { t: translations } = useInstantTranslation(HEADER_TEXTS);
  const [translatedLocationAddress, setTranslatedLocationAddress] = useState<string | null>(null);
  const [translatedShopName, setTranslatedShopName] = useState<string | null>(null);

  // Load business details if not available
  useEffect(() => {
    const loadBusinessDetails = async () => {
      if (user?.id && !user.business_details?.shopName && !isLoadingBusinessDetails) {
        setIsLoadingBusinessDetails(true);
        try {
          const { data, error } = await supabase
            .from('profiles')
            .select('business_details, profile_image_url')
            .eq('id', user.id)
            .single();

          if (!error && data) {
            // Update the user in auth store with business details
            const updatedUser = { ...user, ...data };
            useAuthStore.getState().setUser(updatedUser);
          }
        } catch (error) {
          console.warn('Error loading business details in Header:', error);
        } finally {
          setIsLoadingBusinessDetails(false);
        }
      }
    };

    loadBusinessDetails();
  }, [user?.id, user?.business_details?.shopName]);

  // Optimized location request - uses the centralized store
  const requestLocationPermission = async () => {
    try {
      // Use the optimized location store method
      const coords = await getCurrentLocation();

      // Fetch nearby wholesalers if location is available
      const loc = coords || useLocationStore.getState().userLocation;
      if (loc) {
        await fetchNearbyWholesalers(loc.latitude, loc.longitude);
      }
    } catch (error) {
      console.error('Error getting location:', error);
    }
  };

  // Separate function to fetch nearby wholesalers
  const fetchNearbyWholesalers = async (latitude: number, longitude: number) => {
    try {
      const { data: wholesalers, error } = await supabase
        .rpc('find_nearby_wholesalers', {
          user_lat: latitude,
          user_lng: longitude,
          // Same distance setting the user chose everywhere else (1-100 km)
          radius_km: useLocationStore.getState().distanceFilter || distanceFilter
        });

      if (error) throw error;
      setNearbyWholesalers(wholesalers);
    } catch (error) {
      console.error('Error fetching nearby wholesalers:', error);
    }
  };

  // Initialize location on component mount
  // Retailers: Home sets the location from the saved shop location (GPS only as a
  // fallback), so don't race it with a GPS request that would replace the shop.
  useEffect(() => {
    if (user?.role === 'retailer') return;
    if (!userLocation && !isLocationLoading) {
      requestLocationPermission();
    }
  }, []);

  // Translate location address when it changes or language changes
  useEffect(() => {
    if (!locationAddress) {
      setTranslatedLocationAddress(null);
      return;
    }

    if (currentLanguage === 'en') {
      setTranslatedLocationAddress(locationAddress);
      return;
    }

    // Check cache first for instant display
    const cached = translationService.getCachedTranslationSync(locationAddress, currentLanguage);
    if (cached) {
      setTranslatedLocationAddress(cached);
    } else {
      setTranslatedLocationAddress(locationAddress); // Show original while translating
    }

    // Translate in background
    translationService.translateText(locationAddress, currentLanguage)
      .then(result => {
        if (result?.translatedText) {
          setTranslatedLocationAddress(result.translatedText);
        }
      })
      .catch(() => {
        // Keep original on error
      });
  }, [locationAddress, currentLanguage]);

  // The shop name is what the owner typed (a proper noun), so it is shown as
  // typed in every language. Machine translation turned "N Stores" into a
  // different name the owner would not recognise.
  useEffect(() => {
    setTranslatedShopName(user?.business_details?.shopName || user?.displayName || null);
  }, [user?.business_details?.shopName, user?.displayName]);

  // Go straight to the search screen with only the query; the search screen does
  // the (bounded, synonym-aware) searching and shows its own loading state.
  const handleSearch = () => {
    const query = searchQuery.trim();
    if (!query) return;
    const searchParams = new URLSearchParams({ query });
    router.push(`/(main)/screens/search?${searchParams.toString()}`);
    // The search screen carries the query from here on; clear Home's box so it
    // isn't still showing the old word when the user comes back.
    setSearchQuery('');
  };

  const handleCartPress = () => {
    router.push('/(main)/cart');
  };

  // Fetch user avatar from Supabase
  useEffect(() => {
    if (user?.id) {
      fetchUserAvatar();
    }
  }, [user?.id, user?.profile_image_url]);

  // Also refresh avatar when component mounts or user changes
  // OPTIMIZED: Skip fetch if avatar already set and user hasn't changed
  const lastUserIdRef = useRef<string | null>(null);
  useEffect(() => {
    const refreshAvatar = () => {
      if (!user?.id) return;

      // Skip if same user and avatar already set
      if (lastUserIdRef.current === user.id && avatarUrl) {
        return;
      }

      lastUserIdRef.current = user.id;

      // Check user object first - no need to fetch if already available
      if (user?.profile_image_url) {
        setAvatarUrl(user.profile_image_url);
        return;
      }

      // Only fetch if avatar not in user object
      fetchUserAvatar();
    };

    refreshAvatar();
  }, [user?.id]); // Only depend on user ID, not entire user object

  // Set up real-time subscription for profile updates
  useEffect(() => {
    if (!user?.id) return;

    const subscription = supabase
      .channel('profile-changes')
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'profiles',
          filter: `id=eq.${user.id}`,
        },
        (payload) => {
          console.log('Profile updated via real-time:', payload);
          if (payload.new?.profile_image_url) {
            setAvatarUrl(payload.new.profile_image_url);
          }
        }
      )
      .subscribe();

    return () => {
      subscription.unsubscribe();
    };
  }, [user?.id]);

  const fetchUserAvatar = async () => {
    try {
      if (!user?.id) return;

      // First check if user object already has profile_image_url
      if (user?.profile_image_url) {
        setAvatarUrl(user.profile_image_url);
        return;
      }

      // If not in user object, fetch from database (only log in dev mode)
      const { data, error } = await supabase
        .from('profiles')
        .select('profile_image_url')
        .eq('id', user.id)
        .single();

      if (error) {
        if (__DEV__) {
          console.error('Error fetching avatar from database:', error);
        }
        setAvatarUrl(null);
        return;
      }

      if (data?.profile_image_url) {
        setAvatarUrl(data.profile_image_url);
      } else {
        setAvatarUrl(null);
      }
    } catch (error) {
      if (__DEV__) {
        console.error('Error fetching avatar:', error);
      }
      setAvatarUrl(null);
    }
  };

  const shopTitle = !user
    ? translations.loading
    : (authLoading || isLoadingBusinessDetails) && !user.business_details?.shopName
      ? translations.loading
      : translatedShopName || translations.shopName;

  const locationFailed = useLocationStore((state) => state.locationFailed);
  const address =
    translatedLocationAddress ||
    (isLocationLoading
      ? translations.detectingLocation
      : userLocation
        ? translations.locationDetected
        : locationFailed
          ? translations.locationNotFound
          : translations.detectingLocation);
  const cartCount = cartItems.length;
  const hasQuery = searchQuery.trim().length > 0;

  // Shopfront header (DESIGN.md): saffron from the top of the screen, cocoa text
  // only, ending in the awning that hangs over the content. It never hides.
  return (
    <View style={[styles.container, { paddingTop: topInset + 6 }]}>
      <View style={styles.topRow}>
        <Image
          source={require('../../assets/images/logo.png')}
          style={styles.logo}
          resizeMode="contain"
          accessibilityRole="image"
          accessibilityLabel="dukaaOn"
        />

        <Pressable
          style={styles.roundButton}
          android_ripple={{ color: SF.cream2 }}
          onPress={() => {
            fetchUserAvatar();
            router.push('/(main)/profile');
          }}
          accessibilityRole="button"
          accessibilityLabel={translations.profile}
        >
          {avatarUrl ? (
            <Image source={{ uri: avatarUrl }} style={styles.avatar} onError={() => setAvatarUrl(null)} />
          ) : (
            <MaterialCommunityIcons name="account-outline" size={26} color={SF.cocoa} />
          )}
        </Pressable>

        <View style={styles.cartWrap}>
          <Pressable
            style={styles.roundButton}
            android_ripple={{ color: SF.cream2 }}
            onPress={handleCartPress}
            accessibilityRole="button"
            accessibilityLabel={`${translations.cart}${cartCount > 0 ? `, ${cartCount}` : ''}`}
          >
            <MaterialCommunityIcons name="cart-outline" size={26} color={SF.cocoa} />
          </Pressable>
          {cartCount > 0 && (
            <View style={styles.badge} pointerEvents="none">
              <Text style={styles.badgeText} numberOfLines={1}>{cartCount > 99 ? '99+' : cartCount}</Text>
            </View>
          )}
        </View>
      </View>

      {/* Shop name and address in one row; tapping it refreshes the location. */}
      <Pressable
        style={styles.shopRow}
        android_ripple={{ color: 'rgba(46,33,29,0.08)' }}
        onPress={requestLocationPermission}
        disabled={isLocationLoading}
        accessibilityRole="button"
        accessibilityLabel={`${shopTitle}, ${address}`}
        accessibilityHint={translations.refreshLocation}
        accessibilityState={{ busy: isLocationLoading, disabled: isLocationLoading }}
      >
        {isLocationLoading ? (
          <ActivityIndicator size={18} color={SF.cocoa} style={styles.pin} />
        ) : (
          <MaterialCommunityIcons name="map-marker-outline" size={22} color={SF.cocoa} style={styles.pin} />
        )}
        <View style={styles.shopText}>
          <DisplayText
            style={[styles.shopName, shopTitle === translations.loading && styles.shopNameLoading]}
            numberOfLines={1}
          >
            {shopTitle}
          </DisplayText>
          <Text style={styles.address} numberOfLines={2}>
            {address}
          </Text>
        </View>
      </Pressable>

      <View style={styles.search}>
        <MaterialCommunityIcons name="magnify" size={24} color={SF.ink2} style={styles.searchIcon} />
        <ScaledTextInput
          placeholder={translations.searchPlaceholder}
          value={searchQuery}
          onChangeText={setSearchQuery}
          onSubmitEditing={handleSearch}
          returnKeyType="search"
          style={styles.searchInput}
          placeholderTextColor={SF.ink2}
          accessibilityLabel={translations.searchPlaceholder}
        />
        {hasQuery ? (
          // Once something is typed, the visible submit takes the wells' place.
          <Pressable
            style={styles.submit}
            android_ripple={{ color: 'rgba(255,255,255,0.25)' }}
            onPress={handleSearch}
            accessibilityRole="button"
            accessibilityLabel={translations.search}
          >
            <DisplayText style={styles.submitText} numberOfLines={1}>
              {translations.search}
            </DisplayText>
          </Pressable>
        ) : (
          <>
            <EnhancedVoiceSearch
              onSearchResult={onVoiceSearchResult || (() => { })}
              onOrderResult={onVoiceOrderResult}
              placeholder="Voice"
              compact={true}
              iconColor={SF.awning}
              hitSlop={4}
              style={styles.well}
            />
            <OCRScanner
              onSearchResult={onOCRSearchResult || (() => { })}
              buttonText="Scan"
              showModal={true}
              compact={true}
              enableTranslation={true}
              autoTranslate={true}
              iconColor={SF.awning}
              hitSlop={4}
              style={[styles.well, styles.wellGap]}
            />
          </>
        )}
      </View>

      {/* The signature: the awning drops in once per app start. */}
      <View style={styles.awning} pointerEvents="none">
        <Awning unroll />
      </View>
    </View>
  );
}

// 44dp wells inside the 54dp field; hitSlop brings each to the 48dp touch minimum.
const WELL = 44;

const styles = StyleSheet.create({
  container: {
    backgroundColor: SF.saffron,
    paddingHorizontal: 16,
    paddingBottom: 14,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  logo: {
    // The logo's own saffron ground blends into the header.
    height: 58,
    width: Math.round((58 * 402) / 226),
    marginVertical: -6,
    marginLeft: -14,
    marginRight: 'auto',
  },
  roundButton: {
    width: MIN_TOUCH,
    height: MIN_TOUCH,
    borderRadius: MIN_TOUCH / 2,
    backgroundColor: SF.paper,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  avatar: {
    width: MIN_TOUCH,
    height: MIN_TOUCH,
    borderRadius: MIN_TOUCH / 2,
  },
  cartWrap: {
    position: 'relative',
  },
  badge: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: 24,
    minHeight: 24, // grows with the text-size setting instead of clipping the count
    borderRadius: 12,
    paddingHorizontal: 5,
    paddingVertical: 1,
    backgroundColor: SF.cocoa,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: SF.saffron,
  },
  badgeText: {
    color: SF.onCocoa,
    fontSize: 13,
    lineHeight: 16,
    fontWeight: '700',
  },
  shopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: MIN_TOUCH,
    marginTop: 4,
    borderRadius: RADIUS.md,
  },
  pin: {
    marginRight: 6,
  },
  shopText: {
    flex: 1,
  },
  shopName: {
    fontSize: 19,
    lineHeight: 23,
    color: SF.cocoa,
  },
  shopNameLoading: {
    color: SF.ink,
  },
  address: {
    fontSize: 14,
    lineHeight: 19,
    fontWeight: '500',
    color: SF.cocoa,
  },
  search: {
    marginTop: 10,
    minHeight: 54,
    borderRadius: RADIUS.lg,
    backgroundColor: SF.paper,
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 14,
    paddingRight: 3,
    ...SHADOW.raised,
    shadowOffset: { width: 0, height: 6 },
    shadowRadius: 16,
    shadowOpacity: 0.2,
    elevation: 6,
  },
  searchIcon: {
    marginRight: 8,
  },
  searchInput: {
    flex: 1,
    minHeight: 48,
    fontSize: 16,
    paddingVertical: 8,
    paddingHorizontal: 0,
    color: SF.cocoa,
  },
  well: {
    width: WELL,
    height: WELL,
    borderRadius: RADIUS.md,
    backgroundColor: SF.cream,
    borderWidth: 0,
    elevation: 0,
    shadowOpacity: 0,
  },
  wellGap: {
    marginLeft: 4,
  },
  submit: {
    minHeight: WELL,
    paddingHorizontal: 16,
    borderRadius: RADIUS.md,
    backgroundColor: SF.awning,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  submitText: {
    fontSize: 16,
    lineHeight: 21,
    color: SF.paper,
  },
  awning: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: -13,
  },
});
