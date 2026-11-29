import React, { useState, useEffect, useCallback } from 'react';
import { View, Text, StyleSheet, ScrollView, Share, Linking, ActivityIndicator, Pressable, Image, Alert, Platform } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useEdgeToEdge } from '../../../utils/android15EdgeToEdge';
import { SystemStatusBar } from '../../../components/SystemStatusBar';
import { useRouter } from 'expo-router';
import { useFocusEffect } from '@react-navigation/native';
import { useAuthStore } from '../../../store/auth';
import { supabase, storage } from '../../../services/supabase/supabase';
import { useWishlistStore } from '../../../store/wishlist';
import * as ImagePicker from 'expo-image-picker';
import * as ImageManipulator from 'expo-image-manipulator';
import { decode } from 'base64-arraybuffer';
import { OrderTracking } from '../../../components/orders/OrderTracking';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useLanguage } from '../../../contexts/LanguageContext';
import { useInstantTranslation } from '../../../hooks/useInstantTranslation';
import { referralService, ReferralStats, ReferralSettings } from '../../../services/referralService';
import { callSupport, whatsappSupport } from '../../../constants/support';
import { userFacingError, translateNow, withTimeout } from '../../../utils/userFacingError';
import { orderStatusLabel, paymentLabel, isOnlinePaymentMethod } from '../../../constants/orderStatus';
import { MIN_TOUCH, RADIUS, SF, SPACE, TYPE } from '../../../constants/shopfront';
import { DisplayText } from '../../../components/shopfront/DisplayText';
import { Awning } from '../../../components/shopfront/Awning';
import {
  GroupTitle,
  NAV_CLEARANCE,
  ROW_RIPPLE,
  RowDivider,
  SectionBand,
  SettingsRow,
  StateMessage,
} from '../../../components/settings/AccountUI';
import { formatRupees } from '../../../components/orders/orderFormat';
import { shortOrderNumber, formatShortDate } from '../../../utils/orderDisplay';
import { filterVisibleOrders } from '../../../components/navigation/ActiveOrderTracker';
// Firebase import removed - using Supabase auth only

/**
 * Order total shown to the buyer = items subtotal + delivery fee.
 *
 * This mirrors the calculation in the orders list (app/(main)/orders/index.tsx)
 * and order details (app/(main)/orders/[id].tsx). The `total_amount` column
 * stores the items subtotal only (delivery fee is a separate column), so
 * rendering `order.total_amount` directly here showed a lower figure than the
 * details screen — the mismatch this fixes.
 */
function getOrderDisplayTotal(order: { items?: any[]; delivery_fee?: number | null }): number {
  const subtotal = (order.items || []).reduce(
    (sum, item) => sum + ((Number(item?.quantity) || 0) * (Number(item?.price) || 0)),
    0
  );

  let deliveryFee = 0;
  if (order.delivery_fee !== null && order.delivery_fee !== undefined) {
    const parsed = Number(order.delivery_fee);
    deliveryFee = isNaN(parsed) ? 0 : parsed;
  }

  return subtotal + deliveryFee;
}


interface KYCStatus {
  isSubmitted: boolean;
  isVerified: boolean;
  documents: {
    idProof: boolean;
    addressProof: boolean;
    businessProof: boolean;
  };
}

interface Order {
  id: string;
  order_number: string;
  created_at: string;
  status: string;
  total_amount: number;
  items: any[];
  payment_method?: string;
  payment_status?: string;
}

const ACTIVE_STATUSES = ['placed', 'pending', 'confirmed', 'accepted', 'processing', 'picked_up', 'in_transit', 'out_for_delivery', 'shipped'];

// Map an order status to a tracking step index (0 = placed ... 4 = delivered).
function getTrackingStepIndex(s: string): number {
  const status = s?.toLowerCase()?.trim();
  if (['placed', 'pending', 'draft'].includes(status)) return 0;
  if (['confirmed', 'accepted', 'preparing', 'ready'].includes(status)) return 1;
  if (['processing', 'picked_up'].includes(status)) return 2;
  if (['shipped', 'in_transit', 'out_for_delivery', 'intransit'].includes(status)) return 3;
  if (['delivered', 'completed'].includes(status)) return 4;
  return 0;
}

// Tracking Step Component
const TrackingStep = ({ status, currentStatus, isLast, icon }: { status: string, currentStatus: string, isLast: boolean, icon: string }) => {
  // Define granular milestones
  const steps = ['placed', 'confirmed', 'picked_up', 'in_transit', 'delivered'];

  const currentIndex = getTrackingStepIndex(currentStatus);
  const stepIndex = steps.indexOf(status);

  // A step is active if we passed it or are currently on it
  const isActive = stepIndex <= currentIndex;

  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', flex: isLast ? 0 : 1 }}>
      {/* Icon + Dot Container */}
      <View style={{ alignItems: 'center' }}>
        {isActive ? (
          <View style={{
            width: 26,
            height: 26,
            borderRadius: 13,
            backgroundColor: SF.awning,
            justifyContent: 'center',
            alignItems: 'center',
          }}>
            <MaterialCommunityIcons name={icon as any} size={15} color={SF.paper} />
          </View>
        ) : (
          <View style={{
            width: 12,
            height: 12,
            borderRadius: 6,
            backgroundColor: SF.line,
          }} />
        )}
      </View>

      {/* Line */}
      {!isLast && (
        <View style={{
          flex: 1,
          height: 3,
          borderRadius: 2,
          backgroundColor: stepIndex < currentIndex ? SF.awning : SF.line,
          marginHorizontal: 4,
        }} />
      )}
    </View>
  );
};


// Module-level so useInstantTranslation gets a stable object.
const PROFILE_TEXTS = {
  error: 'Error',
  userIdNotFound: 'Please log in again.',
  permissionsRequired: 'Permission needed',
  mediaPermissionsMessage: 'Please allow photo access to choose a picture. You can turn it on in your phone settings.',
  ok: 'OK',
  cancel: 'Cancel',
  orderHash: 'Order #',
  retry: 'Retry',
  unableToLoadProfile: 'Could not load your profile. Please try again.',
  addCoverPhoto: 'Add a photo of your shop front',
  takePhoto: 'Take photo',
  chooseFromGallery: 'Choose from gallery',
  cameraPermissionNeeded: 'Please allow camera access to take a photo of your shop.',
  yourShop: 'Your Shop',
  noPhoneNumber: 'No phone number',
  kycVerification: 'KYC Verification',
  kycVerified: 'KYC Verified',
  kycUnderReview: 'KYC Under Review',
  completeKycToVerify: 'Complete KYC to verify your account',
  viewStatus: 'View Status',
  completeKyc: 'Complete KYC',
  myOrders: 'My Orders',
  trackOrders: 'Track Orders',
  recentOrders: 'Recent Orders',
  noRecentOrders: 'No recent orders',
  viewAllOrders: 'View all orders',
  myWishlist: 'My Wishlist',
  helpSupport: 'Help & Support',
  aboutUs: 'About Us',
  settings: 'Settings',
  logout: 'Logout',
  logoutConfirmMessage: 'Are you sure you want to logout?',
  anErrorOccurred: 'Something went wrong',
  loadingProfile: 'Loading profile...',
  referAndEarn: 'Refer & Earn',
  referFriendReward: 'Get ₹{amount} when your friend places their first order',
  referralsEarned: '{count} referrals • ₹{amount} earned',
  specialOffer: 'Special offer available!',
  shareReferral: 'Share referral code',
  yourReferralCode: 'Your referral code',
  navigationError: 'Something went wrong',
  couldNotNavigateToKyc: 'Could not open this screen. Please try again.',
  couldNotNavigateToScreen: 'Could not open this screen. Please try again.',
  imageSelectionFailed: 'Could not open the photo. Please try again.',
  success: 'Success',
  imageUploadedSuccessfully: 'Photo uploaded',
  imageUploadFailed: 'Could not upload the photo. Please try again.',
  logoutFailed: 'Logout failed. Please try again.',
  callSupport: 'Call Support',
  whatsappSupport: 'WhatsApp Support',
  language: 'Language',
  textSize: 'Text Size',
  stepPlaced: 'Placed',
  stepConfirmed: 'Confirmed',
  stepPickedUp: 'Picked up',
  stepOnTheWay: 'On the way',
  stepDelivered: 'Delivered',
  changePhoto: 'Change photo',
  shopPhoto: 'Shop Photo',
};

export default React.memo(function Profile() {
  const router = useRouter();
  const user = useAuthStore(state => state.user);
  const setUser = useAuthStore(state => state.setUser);
  const { insets } = useEdgeToEdge({ statusBarStyle: 'dark' });
  const { currentLanguage } = useLanguage();

  // Bundled texts (constants/translations/account.ts) show instantly, offline too.
  const { t: translations } = useInstantTranslation(PROFILE_TEXTS);

  // Translation function
  const getTranslatedText = (key: string) => {
    return translations[key as keyof typeof translations] || key;
  };

  const [loading, setLoading] = useState(true);
  const [kycStatus, setKycStatus] = useState<KYCStatus>({
    isSubmitted: false,
    isVerified: false,
    documents: {
      idProof: false,
      addressProof: false,
      businessProof: false,
    }
  });
  const wishlistItems = useWishlistStore(state => state.items);
  const loadWishlist = useWishlistStore(state => state.loadWishlist);
  const clearAuth = useAuthStore(state => state.clearAuth);
  const [recentOrders, setRecentOrders] = useState<Order[]>([]);
  const [activeOrders, setActiveOrders] = useState<Order[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [imageUploadInProgress, setImageUploadInProgress] = useState(false);

  // Referral state
  const [referralStats, setReferralStats] = useState<ReferralStats | null>(null);
  const [referralSettings, setReferralSettings] = useState<ReferralSettings | null>(null);
  const [referralLoading, setReferralLoading] = useState(false);

  // Fetch referral data
  const fetchReferralData = async () => {
    if (!user?.id) return;
    try {
      setReferralLoading(true);
      const [stats, settings] = await Promise.all([
        referralService.getUserReferralStats(user.id),
        referralService.getReferralSettings(),
      ]);
      setReferralStats(stats);
      setReferralSettings(settings);
    } catch (error) {
      console.error('Error fetching referral data:', error);
    } finally {
      setReferralLoading(false);
    }
  };

  // Fetch user profile data
  useEffect(() => {
    const loadInitialData = async () => {
      try {
        await fetchUserProfile();
        await fetchActiveOrders();
        await fetchRecentOrders();
        await fetchReferralData();
        try {
          await loadWishlist();
        } catch (wishlistError) {
          console.error('Error loading wishlist:', wishlistError);
        }
      } catch (error) {
        console.error('Error loading initial profile data:', error);
      }
    };

    loadInitialData();
  }, []);

  const fetchUserProfile = async () => {
    try {
      if (!user?.id) {
        console.log('No user ID available when fetching profile');
        setLoading(false);
        return;
      }

      console.log('Fetching profile for user ID:', user.id);
      const { data: profile, error } = await withTimeout(
        supabase
          .from('profiles')
          .select('*')
          .eq('id', user.id)
          .single(),
        15000
      );

      if (error) {
        console.error('Error fetching profile:', error);
        return;
      }

      if (profile) {
        setUser(profile);
        // Update KYC status based on profile data
        // Check if all three documents are uploaded
        const hasIdProof = !!profile.id_proof;
        const hasAddressProof = !!profile.address_proof;
        const hasBusinessProof = !!profile.business_proof;
        const allDocumentsSubmitted = hasIdProof && hasAddressProof && hasBusinessProof;

        setKycStatus({
          isSubmitted: allDocumentsSubmitted,
          isVerified: profile.kyc_status === true,
          documents: {
            idProof: hasIdProof,
            addressProof: hasAddressProof,
            businessProof: hasBusinessProof,
          }
        });
      }
    } catch (error) {
      console.error('Error in fetchUserProfile:', error);
    } finally {
      setLoading(false);
    }
  };

  const fetchActiveOrders = async () => {
    try {
      if (!user?.id) return;

      const { data, error } = await supabase
        .from('orders')
        .select('*')
        .eq('user_id', user.id)
        .in('status', ACTIVE_STATUSES)
        .order('created_at', { ascending: false });

      if (error) {
        console.error('Error fetching active orders:', error);
        return;
      }

      // Same rule as the Orders list and the Home tracker (unpaid online orders older
      // than 15 minutes are hidden), so the three places agree.
      const filteredOrders = filterVisibleOrders(data || []);
      setActiveOrders(filteredOrders);
    } catch (error) {
      console.error('Error in fetchActiveOrders:', error);
    }
  };

  const fetchRecentOrders = async () => {
    try {
      if (!user?.id) {
        console.log('No user ID available when fetching recent orders');
        return;
      }

      console.log('Fetching recent orders for user ID:', user.id);
      const { data, error } = await supabase
        .from('orders')
        .select('*')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false })
        .limit(3);

      if (error) {
        console.error('Error fetching recent orders:', error);
        return;
      }

      setRecentOrders(data || []);
    } catch (error) {
      console.error('Error fetching recent orders:', error);
      setRecentOrders([]);
    }
  };

  // Use referral code from stats (fetched from DB) or generate fallback
  const referralCode = referralStats?.referral_code || (user?.id ? ('DUK' + user.id.substring(0, 6).toUpperCase()) : 'DUKAREF');

  // Get reward amount from settings
  const referralRewardAmount = referralSettings?.referrer_reward?.amount || 100;
  const refereeRewardAmount = referralSettings?.referee_reward?.amount || 50;

  // Get dynamic UI content from settings (with language support)
  const getBannerTitle = () => {
    // The settings only carry some languages; otherwise use the app's own translation.
    return referralSettings?.ui_banner_title?.[currentLanguage] ||
      (referralSettings?.ui_banner_title?.['en'] ? translateNow(referralSettings.ui_banner_title['en']) : translations.referAndEarn);
  };

  const getBannerSubtitle = () => {
    return referralSettings?.ui_banner_subtitle?.[currentLanguage] ||
      (referralSettings?.ui_banner_subtitle?.['en'] ? translateNow(referralSettings.ui_banner_subtitle['en']) : '') ||
      referralSettings?.referrer_reward?.description ||
      translations.referFriendReward.replace('{amount}', String(referralRewardAmount));
  };

  // referralSettings.ui_banner_colors is not applied: the banner uses the
  // Shopfront palette (DESIGN.md) so its text always has safe contrast.

  const handleShare = async () => {
    try {
      const { message } = await referralService.generateShareMessage(referralCode, currentLanguage);
      const result = await Share.share({
        message,
        title: 'Share dukaaOn App',
      });
    } catch (error) {
      console.error('Error sharing:', error);
    }
  };

  const handleCopyCode = async () => {
    try {
      // Use Share API as a fallback since it's more reliable
      await Share.share({
        message: referralCode,
      });
    } catch (error) {
      console.error('Error copying code:', error);
      Alert.alert(translations.yourReferralCode, referralCode);
    }
  };

  const handleKYCPress = () => {
    try {
      router.push('/kyc');
    } catch (error) {
      console.error('Error navigating to KYC:', error);
      Alert.alert(getTranslatedText('navigationError'), getTranslatedText('couldNotNavigateToKyc'));
    }
  };

  const handleNavigation = (route: string) => {
    try {
      // Add proper navigation paths for each route
      switch (route) {
        case 'settings':
          router.push('/(main)/settings');
          break;
        case 'help':
          router.push('/(main)/help');
          break;
        case 'about':
          router.push('/(main)/about');
          break;
        default:
          router.push(`/(main)/${route}`);
      }
    } catch (error) {
      console.error(`Error navigating to ${route}:`, error);
      Alert.alert(getTranslatedText('navigationError'), getTranslatedText('couldNotNavigateToScreen'));
    }
  };

  const requestPermissions = async (): Promise<boolean> => {
    try {
      const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
      return status === 'granted';
    } catch (err) {
      console.warn('Permission request error:', err);
      return false;
    }
  };

  const pickImage = async () => {
    try {
      console.log('Starting image upload process...');
      console.log('Current user ID:', user?.id);

      if (!user?.id) {
        Alert.alert(getTranslatedText('error'), getTranslatedText('userIdNotFound'));
        return;
      }

      // Request permissions first
      const hasPermissions = await requestPermissions();
      if (!hasPermissions) {
        Alert.alert(
          getTranslatedText('permissionsRequired'),
          getTranslatedText('mediaPermissionsMessage'),
          [{ text: getTranslatedText('ok') }]
        );
        return;
      }

      console.log('Launching image library...');
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.8,
      });

      if (!result.canceled && result.assets[0]) {
        console.log('Image selected successfully, processing...');
        const asset = result.assets[0];

        // Resize image using ImageManipulator
        const manipulatedImage = await ImageManipulator.manipulateAsync(
          asset.uri,
          [{ resize: { width: 2000, height: 2000 } }],
          { compress: 0.8, format: ImageManipulator.SaveFormat.JPEG }
        );

        // Convert to base64
        const response = await fetch(manipulatedImage.uri);
        const blob = await response.blob();
        const base64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => {
            const result = reader.result as string;
            const base64Data = result.split(',')[1];
            resolve(base64Data);
          };
          reader.onerror = reject;
          reader.readAsDataURL(blob);
        });

        handleImageUpload(base64);
      } else {
        console.log('Image selection was canceled');
      }
    } catch (error) {
      console.error('Error selecting image:', error);
      Alert.alert(getTranslatedText('error'), getTranslatedText('imageSelectionFailed'));
      setImageUploadInProgress(false);
    }
  };

  // Shop owners are usually standing in the shop: offer the camera first.
  const chooseShopPhotoSource = () => {
    Alert.alert(translations.shopPhoto, undefined, [
      { text: translations.takePhoto, onPress: () => pickCoverImage('camera') },
      { text: translations.chooseFromGallery, onPress: () => pickCoverImage('gallery') },
      { text: translations.cancel, style: 'cancel' },
    ]);
  };

  const pickCoverImage = async (source: 'camera' | 'gallery' = 'gallery') => {
    try {
      console.log('Starting cover image upload process...');
      console.log('Current user ID:', user?.id);

      if (!user?.id) {
        Alert.alert(getTranslatedText('error'), getTranslatedText('userIdNotFound'));
        return;
      }

      // Request permissions first
      if (source === 'camera') {
        // Check first and only ask when needed (same as the sign-up form).
        let camera = await ImagePicker.getCameraPermissionsAsync();
        if (!camera.granted && camera.canAskAgain !== false) {
          camera = await ImagePicker.requestCameraPermissionsAsync();
        }
        if (!camera.granted) {
          Alert.alert(getTranslatedText('permissionsRequired'), translations.cameraPermissionNeeded, [{ text: getTranslatedText('ok') }]);
          return;
        }
      } else {
        const hasPermissions = await requestPermissions();
        if (!hasPermissions) {
          Alert.alert(
            getTranslatedText('permissionsRequired'),
            getTranslatedText('mediaPermissionsMessage'),
            [{ text: getTranslatedText('ok') }]
          );
          return;
        }
      }

      const pickerOptions = {
        mediaTypes: ['images'] as ImagePicker.MediaType[],
        allowsEditing: true,
        aspect: [16, 9] as [number, number], // Shop-front photo is wide
        quality: 0.8,
      };
      const result = source === 'camera'
        ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], allowsEditing: false, quality: 0.8 })
        : await ImagePicker.launchImageLibraryAsync(pickerOptions);

      if (!result.canceled && result.assets[0]) {
        console.log('Cover image selected successfully, processing...');
        const asset = result.assets[0];

        // Resize image for cover photo (wider aspect ratio)
        const manipulatedImage = await ImageManipulator.manipulateAsync(
          asset.uri,
          // Width only, so the photo keeps its shape (camera photos are not cropped).
          [{ resize: { width: 1920 } }],
          { compress: 0.8, format: ImageManipulator.SaveFormat.JPEG }
        );

        // Convert to base64
        const response = await fetch(manipulatedImage.uri);
        const blob = await response.blob();
        const base64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => {
            const result = reader.result as string;
            const base64Data = result.split(',')[1];
            resolve(base64Data);
          };
          reader.onerror = reject;
          reader.readAsDataURL(blob);
        });

        handleCoverImageUpload(base64);
      } else {
        console.log('Cover image selection was canceled');
      }
    } catch (error) {
      console.error('Error selecting cover image:', error);
      Alert.alert(getTranslatedText('error'), getTranslatedText('imageSelectionFailed'));
      setImageUploadInProgress(false);
    }
  };

  const handleCoverImageUpload = async (base64Image: string) => {
    try {
      setImageUploadInProgress(true);
      console.log('Cover image selected, starting upload...');
      console.log('User ID:', user?.id);

      const fileName = `cover_${user?.id}_${Date.now()}.jpg`;
      const filePath = `profiles/${fileName}`;
      console.log('Upload file path:', filePath);

      console.log('=== STEP 1: UPLOADING COVER IMAGE TO STORAGE ===');
      const { error: uploadError } = await supabase.storage
        .from('profiles')
        .upload(filePath, decode(base64Image), {
          contentType: 'image/jpeg',
        });

      if (uploadError) {
        console.error('Storage upload error:', uploadError);
        throw uploadError;
      }

      console.log('✅ Cover image uploaded to storage successfully');

      console.log('=== STEP 2: GENERATING PUBLIC URL ===');
      const { data: { publicUrl } } = supabase.storage
        .from('profiles')
        .getPublicUrl(filePath);

      console.log('✅ Generated public URL:', publicUrl);

      console.log('=== STEP 3: UPDATING DATABASE ===');
      // Update shop_image in profiles table
      const { error: updateError } = await supabase
        .from('profiles')
        .update({ shop_image: publicUrl })
        .eq('id', user?.id);

      if (updateError) {
        console.error('❌ Database update error:', updateError);
        throw updateError;
      }

      console.log('✅ Database updated successfully');

      // Update local user state
      if (user && setUser) {
        setUser({
          ...user,
          shop_image: publicUrl,
        });
      }

      console.log('✅ Cover image upload complete');
      setImageUploadInProgress(false);
    } catch (error: any) {
      console.error('Error uploading cover image:', error);
      Alert.alert(
        getTranslatedText('error'),
        userFacingError(error, PROFILE_TEXTS.imageUploadFailed)
      );
      setImageUploadInProgress(false);
    }
  };

  const handleImageUpload = async (base64Image: string) => {
    if (!user) {
      Alert.alert(getTranslatedText('error'), getTranslatedText('userIdNotFound'));
      setImageUploadInProgress(false);
      return;
    }

    try {
      setImageUploadInProgress(true);
      console.log('=== PROFILE IMAGE UPLOAD DEBUG START ===');
      console.log('Image selected, starting upload...');
      console.log('User object:', JSON.stringify(user, null, 2));
      console.log('User ID:', user.id);
      console.log('Current profile_image_url:', user.profile_image_url);

      const fileName = `profile_${user.id}_${Date.now()}.jpg`;
      const filePath = `profiles/${fileName}`;
      console.log('Upload file path:', filePath);

      console.log('=== STEP 1: UPLOADING TO STORAGE ===');
      const { error: uploadError } = await supabase.storage
        .from('profiles')
        .upload(filePath, decode(base64Image), {
          contentType: 'image/jpeg',
        });

      if (uploadError) {
        console.error('Storage upload error:', uploadError);
        throw uploadError;
      }

      console.log('✅ Image uploaded to storage successfully');

      console.log('=== STEP 2: GENERATING PUBLIC URL ===');
      const { data: { publicUrl } } = supabase.storage
        .from('profiles')
        .getPublicUrl(filePath);

      console.log('✅ Generated public URL:', publicUrl);

      console.log('=== STEP 3: UPDATING DATABASE ===');
      // Update profile_image_url in database using RPC to bypass RLS
      console.log('Calling update_profile_image_url RPC function...');
      console.log('Parameters:', { p_user_id: user.id, p_image_url: publicUrl });

      const { data: updateResult, error: updateError } = await supabase
        .rpc('update_profile_image_url', {
          p_user_id: user.id,
          p_image_url: publicUrl
        });

      console.log('RPC call completed');
      console.log('Update result:', JSON.stringify(updateResult, null, 2));
      console.log('Update error:', updateError);

      if (updateError) {
        console.error('❌ Database update error:', updateError);
        console.error('Error details:', JSON.stringify(updateError, null, 2));
        throw updateError;
      }

      console.log('✅ Database RPC call successful');

      // Check if the update was actually successful
      if (updateResult && !updateResult.success) {
        console.error('❌ RPC function returned error:', updateResult);
        throw new Error(updateResult.message || 'Failed to update profile image URL');
      }

      console.log('=== STEP 4: VERIFYING DATABASE UPDATE ===');
      // Let's verify the update by fetching the profile again
      const { data: verifyProfile, error: verifyError } = await supabase
        .from('profiles')
        .select('profile_image_url')
        .eq('id', user.id)
        .single();

      console.log('Verification query result:', verifyProfile);
      console.log('Verification error:', verifyError);

      if (verifyProfile) {
        console.log('✅ Database verification - profile_image_url:', verifyProfile.profile_image_url);
        if (verifyProfile.profile_image_url === publicUrl) {
          console.log('✅ Database update CONFIRMED - URLs match!');
        } else {
          console.log('❌ Database update FAILED - URLs do not match!');
          console.log('Expected:', publicUrl);
          console.log('Actual:', verifyProfile.profile_image_url);
        }
      }

      console.log('=== STEP 5: UPDATING LOCAL STATE ===');
      // Update local state with new profile image URL
      if (user) {
        const updatedUser = {
          ...user,
          profile_image_url: publicUrl
        };
        console.log('Updating local user state with new profile image URL');
        console.log('Updated user object:', JSON.stringify(updatedUser, null, 2));
        setUser(updatedUser);
      }

      console.log('=== STEP 6: REFRESHING PROFILE DATA ===');
      // Refresh user profile to ensure all components get the updated data
      console.log('Refreshing user profile data...');
      await fetchUserProfile();

      console.log('=== STEP 7: FINAL VERIFICATION ===');
      // Check the user state after refresh
      console.log('User state after refresh:', JSON.stringify(user, null, 2));

      setImageUploadInProgress(false);
      Alert.alert(getTranslatedText('success'), getTranslatedText('imageUploadedSuccessfully'));
      console.log('✅ Image upload process completed successfully');
      console.log('=== PROFILE IMAGE UPLOAD DEBUG END ===');
    } catch (error) {
      console.error('❌ Error uploading image:', error);
      console.error('Error details:', JSON.stringify(error, null, 2));
      console.log('=== PROFILE IMAGE UPLOAD DEBUG END (WITH ERROR) ===');
      setImageUploadInProgress(false);
      Alert.alert(getTranslatedText('error'), userFacingError(error, PROFILE_TEXTS.imageUploadFailed));
    }
  };



  // Same confirmation as the Settings screen: logging out by accident means
  // going through OTP login again.
  const confirmLogout = () => {
    Alert.alert(
      getTranslatedText('logout'),
      getTranslatedText('logoutConfirmMessage'),
      [
        { text: getTranslatedText('cancel'), style: 'cancel' },
        { text: getTranslatedText('logout'), style: 'destructive', onPress: handleLogout },
      ]
    );
  };

  const handleLogout = async () => {
    try {
      setLoading(true);

      // Clear AsyncStorage auth data first
      await AsyncStorage.multiRemove([
        'auth_verified',
        'user_phone',
        'user_role',
        'user_id',
        'profile_id',
        'verificationId'
      ]);

      // Clear auth state in the store first (before signOut to prevent listener conflicts)
      await clearAuth();

      // Sign out from Supabase (this triggers onAuthStateChange)
      await supabase.auth.signOut();

      // Use setTimeout to ensure Root Layout is mounted before navigating
      // This prevents "Attempted to navigate before mounting the Root Layout" error
      setTimeout(() => {
        try {
          router.replace('/(auth)/language');
        } catch (navError) {
          console.warn('Navigation after logout delayed, retrying...', navError);
          // Retry navigation after a longer delay if first attempt fails
          setTimeout(() => {
            try {
              router.replace('/(auth)/language');
            } catch (retryError) {
              console.error('Navigation retry failed:', retryError);
            }
          }, 500);
        }
      }, 100);
    } catch (error) {
      console.error('Error logging out:', error);
      Alert.alert(getTranslatedText('error'), getTranslatedText('logoutFailed'));
      setLoading(false);
    }
  };

  // Removed hardwareBackPress handler to allow natural navigation flow

  // Add this at the top of the component, right after all the useState calls
  // This will handle safe rendering of all sections that depend on user data
  const isDataLoaded = !loading && user && user.id;

  // Add initialization for wishlist store
  // At the beginning of the component, after useState declarations
  useEffect(() => {
    // Initialize wishlist store to empty array if it's null or undefined
    if (!wishlistItems) {
      console.log('Initializing empty wishlist');
      useWishlistStore.setState({ items: [] });
    }

    // Also ensure the loadWishlist function handles errors gracefully
    const safeLoadWishlist = async () => {
      try {
        await loadWishlist();
      } catch (error) {
        console.error('Error loading wishlist:', error);
        // Ensure we always have a valid array even if loading fails
        if (!useWishlistStore.getState().items) {
          useWishlistStore.setState({ items: [] });
        }
      }
    };

    safeLoadWishlist();
  }, []);

  // Enhanced useFocusEffect with proper cleanup
  useFocusEffect(
    useCallback(() => {
      console.log('Profile screen focused - preparing to load wishlist');
      let isMounted = true;

      const safeLoadWishlist = async () => {
        try {
          console.log('Loading wishlist in profile screen');
          if (isMounted) {
            await loadWishlist();
            console.log('Wishlist loaded successfully');

            // Double check wishlist is valid after loading
            if (!useWishlistStore.getState().items) {
              console.log('Setting empty wishlist array - items was null after loading');
              useWishlistStore.setState({ items: [] });
            }
          }
        } catch (error) {
          console.error('Error in focus effect while loading wishlist:', error);
          // Ensure store has valid items array even if loading fails
          if (isMounted && !useWishlistStore.getState().items) {
            console.log('Setting empty wishlist array after error');
            useWishlistStore.setState({ items: [] });
          }
        }
      };

      // Start loading wishlist
      safeLoadWishlist();

      // Return cleanup function to prevent state updates on unmounted component
      return () => {
        console.log('Profile screen unfocused - cleaning up');
        isMounted = false;
      };
    }, [])
  );

  if (loading) {
    return (
      <View style={[styles.container, styles.loadingContainer]}>
        <ActivityIndicator size="large" color={SF.awning} />
        <Text style={styles.loadingText}>{translations.loadingProfile}</Text>
      </View>
    );
  }

  const shopName = user?.business_details?.shopName || getTranslatedText('yourShop');
  const ownerName = user?.business_details?.ownerName;
  const kycLabel = kycStatus.isVerified
    ? getTranslatedText('kycVerified')
    : kycStatus.isSubmitted
      ? getTranslatedText('kycUnderReview')
      : getTranslatedText('completeKycToVerify');

  // Big tiles for the things retailers look for most: help, language, text size, orders.
  const tiles: { key: string; icon: React.ComponentProps<typeof MaterialCommunityIcons>['name']; label: string; onPress: () => void }[] = [
    { key: 'call', icon: 'phone-outline', label: translations.callSupport, onPress: callSupport },
    { key: 'whatsapp', icon: 'whatsapp', label: translations.whatsappSupport, onPress: () => whatsappSupport() },
    { key: 'language', icon: 'translate', label: translations.language, onPress: () => router.push('/(main)/settings/language') },
    { key: 'textSize', icon: 'format-size', label: translations.textSize, onPress: () => router.push('/(main)/settings/font') },
    { key: 'orders', icon: 'package-variant', label: translations.myOrders, onPress: () => router.push('/(main)/orders') },
  ];

  // Render profile content safely
  try {
    return (
      <View
        style={[
          styles.safeArea,
          {
            // (main)/_layout pads this screen by the status bar height; pull the
            // saffron header up into it (it pads itself back), like Home.
            marginTop: -insets.top,
          },
        ]}
      >
        <SystemStatusBar style="dark" />

        {!user ? (
          <View style={[styles.errorContainer, { paddingTop: insets.top }]}>
            <StateMessage
              icon="account-alert-outline"
              message={translations.unableToLoadProfile}
              danger
              actionLabel={translations.retry}
              onAction={fetchUserProfile}
            />
          </View>
        ) : (
          <>
            {/* Shopfront header: saffron with the awning, cocoa text only. */}
            <View style={[styles.header, { paddingTop: insets.top + 12 }]}>
              <View style={styles.headerRow}>
                <Pressable
                  onPress={pickImage}
                  style={styles.avatarRing}
                  android_ripple={{ color: SF.cream2, borderless: true }}
                  accessibilityRole="button"
                  accessibilityLabel={translations.changePhoto}
                  disabled={imageUploadInProgress}
                  accessibilityState={{ busy: imageUploadInProgress, disabled: imageUploadInProgress }}
                >
                  <Image
                    source={
                      user?.profile_image_url
                        ? { uri: user.profile_image_url }
                        : require('../../../assets/images/avatar.png')
                    }
                    style={styles.avatar}
                  />
                  {imageUploadInProgress ? (
                    <View style={styles.avatarBusy}>
                      <ActivityIndicator size="small" color={SF.awning} />
                    </View>
                  ) : null}
                  <View style={styles.avatarBadge} pointerEvents="none">
                    <MaterialCommunityIcons name="camera" size={13} color={SF.paper} />
                  </View>
                </Pressable>

                <View style={styles.headerText}>
                  <DisplayText style={styles.shopName} numberOfLines={2}>
                    {shopName}
                  </DisplayText>
                  {ownerName ? (
                    <Text style={styles.ownerName} numberOfLines={1}>
                      {ownerName}
                    </Text>
                  ) : null}
                  <Text style={styles.phone} numberOfLines={1}>
                    {user?.phone_number || translations.noPhoneNumber}
                  </Text>
                  {user?.business_details?.address ? (
                    <Text style={styles.address} numberOfLines={1}>
                      {user.business_details.address}
                    </Text>
                  ) : null}
                </View>
              </View>
              <View style={styles.awning} pointerEvents="none">
                <Awning />
              </View>
            </View>

            <ScrollView style={styles.container} showsVerticalScrollIndicator={false} contentContainerStyle={styles.contentContainer}>
              {/* Live tracking of orders that are still on their way. */}
              {activeOrders.length > 0 && (
                <>
                  <View style={styles.groupHeaderRow}>
                    <GroupTitle style={styles.groupTitleFlex}>{translations.trackOrders}</GroupTitle>
                    <Pressable
                      onPress={() => router.push('/(main)/orders')}
                      style={styles.linkButton}
                      android_ripple={ROW_RIPPLE}
                      accessibilityRole="link"
                    >
                      <Text style={styles.linkText}>{translations.viewAllOrders}</Text>
                    </Pressable>
                  </View>

                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.activeOrdersScroll}>
                    {activeOrders.map((order) => {
                      // Shared plain labels (constants/orderStatus) with bundled translations.
                      const getStatusLabel = (status: string) => {
                        if (isOnlinePaymentMethod(order.payment_method) && order.payment_status === 'pending') {
                          return translateNow(paymentLabel(order.payment_method, order.payment_status));
                        }
                        return translateNow(orderStatusLabel(status));
                      };

                      return (
                        <Pressable
                          key={order.id}
                          style={styles.trackingCard}
                          android_ripple={ROW_RIPPLE}
                          onPress={() => router.push(`/(main)/orders/${order.id}`)}
                          accessibilityRole="button"
                        >
                          <View style={styles.trackingHeader}>
                            <View style={styles.trackingHeaderText}>
                              <Text style={styles.trackingOrderNum}>{translations.orderHash}{shortOrderNumber(order.order_number) || '...'}</Text>
                              <DisplayText style={styles.trackingAmount}>{formatRupees(getOrderDisplayTotal(order))}</DisplayText>
                            </View>
                            <View style={styles.trackingStatusBadge}>
                              <Text style={styles.trackingStatusText}>
                                {getStatusLabel(order.status)}
                              </Text>
                            </View>
                          </View>

                          <View style={styles.trackingProgress}>
                            <TrackingStep status="placed" currentStatus={order.status} isLast={false} icon="clipboard-text-outline" />
                            <TrackingStep status="confirmed" currentStatus={order.status} isLast={false} icon="check" />
                            <TrackingStep status="picked_up" currentStatus={order.status} isLast={false} icon="package-variant" />
                            <TrackingStep status="in_transit" currentStatus={order.status} isLast={false} icon="truck-delivery" />
                            <TrackingStep status="delivered" currentStatus={order.status} isLast={true} icon="home" />
                          </View>

                          {/* Five labels at a readable size do not fit under the
                              dots on small phones, so name the current step only. */}
                          <Text style={styles.stepLabel}>
                            {[
                              translations.stepPlaced,
                              translations.stepConfirmed,
                              translations.stepPickedUp,
                              translations.stepOnTheWay,
                              translations.stepDelivered,
                            ][getTrackingStepIndex(order.status)]}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </ScrollView>
                </>
              )}

              {/* Recent orders */}
              <View style={styles.groupHeaderRow}>
                <GroupTitle style={styles.groupTitleFlex}>{getTranslatedText('recentOrders')}</GroupTitle>
                <Pressable
                  onPress={() => router.push('/(main)/orders')}
                  style={styles.linkButton}
                  android_ripple={ROW_RIPPLE}
                  accessibilityRole="link"
                >
                  <Text style={styles.linkText}>{getTranslatedText('viewAllOrders')}</Text>
                </Pressable>
              </View>

              {!recentOrders || recentOrders.length === 0 ? (
                <SettingsRow icon="package-variant-closed" label={getTranslatedText('noRecentOrders')} />
              ) : (
                recentOrders.map((order, index) => {
                  const statusText = translateNow(orderStatusLabel(order.status));
                  const delivered = order.status === 'delivered';
                  return (
                    <View key={order.id}>
                      <SettingsRow
                        icon="package-variant"
                        label={`${getTranslatedText('orderHash')}${shortOrderNumber(order.order_number, order.id)}`}
                        description={formatShortDate(order.created_at, currentLanguage)}
                        onPress={() => router.push(`/(main)/orders/${order.id}`)}
                        accessibilityLabel={`${getTranslatedText('orderHash')}${shortOrderNumber(order.order_number, order.id)}, ${statusText}`}
                        chevron
                        right={
                          <Text style={[styles.orderStatus, delivered && styles.orderStatusDone]} numberOfLines={2}>
                            {statusText}
                          </Text>
                        }
                      />
                      {index < recentOrders.length - 1 && <RowDivider />}
                    </View>
                  );
                })
              )}
              <SectionBand />
              <View style={styles.tilesGrid}>
                {tiles.map((tile) => (
                  <Pressable
                    key={tile.key}
                    style={styles.tile}
                    android_ripple={ROW_RIPPLE}
                    onPress={tile.onPress}
                    accessibilityRole="button"
                    accessibilityLabel={tile.label}
                  >
                    <MaterialCommunityIcons name={tile.icon} size={26} color={SF.awning} />
                    <Text style={styles.tileLabel}>{tile.label}</Text>
                  </Pressable>
                ))}
              </View>

              <SectionBand />

              {/* Your shop: KYC first (it unlocks credit), then shop tools. */}
              <GroupTitle>{translations.yourShop}</GroupTitle>
              <SettingsRow
                icon={kycStatus.isVerified ? 'shield-check-outline' : 'shield-alert-outline'}
                label={getTranslatedText('kycVerification')}
                description={kycLabel}
                onPress={handleKYCPress}
                accessibilityLabel={`${getTranslatedText('kycVerification')}, ${kycLabel}`}
                accessibilityHint={
                  kycStatus.isVerified
                    ? undefined
                    : kycStatus.isSubmitted
                      ? getTranslatedText('viewStatus')
                      : getTranslatedText('completeKyc')
                }
                right={
                  kycStatus.isVerified ? (
                    <MaterialCommunityIcons name="check-decagram" size={24} color={SF.save} />
                  ) : (
                    <View style={styles.kycAction}>
                      <Text style={styles.kycActionText}>
                        {kycStatus.isSubmitted ? getTranslatedText('viewStatus') : getTranslatedText('completeKyc')}
                      </Text>
                      <MaterialCommunityIcons name="chevron-right" size={22} color={SF.awning} />
                    </View>
                  )
                }
              />
              <RowDivider />
              <SettingsRow
                icon="image-outline"
                label={translations.shopPhoto}
                description={user?.shop_image ? undefined : translations.addCoverPhoto}
                onPress={chooseShopPhotoSource}
                disabled={imageUploadInProgress}
                right={
                  user?.shop_image ? (
                    <Image source={{ uri: user.shop_image }} style={styles.shopThumb} resizeMode="cover" />
                  ) : (
                    <MaterialCommunityIcons name="camera-plus-outline" size={24} color={SF.ink2} />
                  )
                }
              />
              <RowDivider />
              {/* Loans and Stock Sharing are bottom-bar tabs, so they are not repeated here. */}
              <SettingsRow
                icon="heart-outline"
                label={translations.myWishlist}
                onPress={() => {
                  try {
                    router.push('/(main)/retailer/wishlist');
                  } catch (error) { console.error(error); }
                }}
              />

              <SectionBand />


              {/* Refer & Earn. Text comes from Supabase settings; colours stay Shopfront. */}
              <View style={styles.referral}>
                <View style={styles.referralHead}>
                  <View style={styles.referralWell}>
                    <MaterialCommunityIcons name="gift-outline" size={26} color={SF.awning} />
                  </View>
                  <View style={styles.referralText}>
                    <DisplayText style={styles.referralTitle}>{getBannerTitle()}</DisplayText>
                    <Text style={styles.referralDesc}>{getBannerSubtitle()}</Text>
                  </View>
                </View>

                <View style={styles.referralActions}>
                  <Pressable
                    style={styles.codeContainer}
                    android_ripple={ROW_RIPPLE}
                    onPress={handleCopyCode}
                    accessibilityRole="button"
                    accessibilityLabel={`${translations.yourReferralCode}, ${referralCode}`}
                  >
                    <DisplayText style={styles.referralCode} numberOfLines={1}>
                      {referralCode}
                    </DisplayText>
                    <MaterialCommunityIcons name="content-copy" size={20} color={SF.awning} />
                  </Pressable>
                  <Pressable
                    style={styles.shareButton}
                    android_ripple={{ color: 'rgba(255,255,255,0.25)' }}
                    onPress={handleShare}
                    accessibilityRole="button"
                    accessibilityLabel={translations.shareReferral}
                  >
                    <MaterialCommunityIcons name="share-variant" size={24} color={SF.paper} />
                  </Pressable>
                </View>

                {referralStats && (referralStats.total_referrals > 0 || referralStats.total_earnings > 0) && (
                  <Text style={styles.referralStatText}>
                    {translations.referralsEarned
                      .replace('{count}', String(referralStats.total_referrals))
                      .replace('{amount}', String(referralStats.total_earnings))}
                  </Text>
                )}
                {/* Show current offer if available and within date range */}
                {(() => {
                  const offer = referralSettings?.current_offer;
                  if (!offer?.enabled) return null;

                  // Check if offer is within valid date range
                  const now = new Date();
                  const startDate = offer.start_date ? new Date(offer.start_date) : null;
                  const endDate = offer.end_date ? new Date(offer.end_date) : null;

                  if (startDate && now < startDate) return null; // Offer hasn't started
                  if (endDate && now > endDate) return null; // Offer has expired

                  return (
                    <View style={styles.currentOffer}>
                      <MaterialCommunityIcons name="tag-outline" size={18} color={SF.awning} />
                      <Text style={styles.currentOfferText}>
                        {offer.description || offer.title || translations.specialOffer}
                      </Text>
                    </View>
                  );
                })()}
              </View>

              <SectionBand />

              <GroupTitle>{translations.settings}</GroupTitle>
              <SettingsRow icon="help-circle-outline" label={translations.helpSupport} onPress={() => handleNavigation('help')} />
              <RowDivider />
              <SettingsRow icon="cog-outline" label={translations.settings} onPress={() => handleNavigation('settings')} />
              <RowDivider />
              <SettingsRow icon="information-outline" label={translations.aboutUs} onPress={() => handleNavigation('about')} />
              <RowDivider />
              {/* Logout keeps its confirmation (confirmLogout). */}
              <SettingsRow icon="logout" label={translations.logout} onPress={confirmLogout} danger />
            </ScrollView>
          </>
        )}
      </View>
    );
  } catch (error) {
    console.error('Error rendering profile:', error);
    return (
      <View style={[styles.container, styles.loadingContainer]}>
        <Text style={styles.errorText}>{translations.anErrorOccurred}</Text>
      </View>
    );
  }
});

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: SF.paper,
  },
  container: {
    flex: 1,
    backgroundColor: SF.paper,
  },
  contentContainer: {
    // The awning hangs 13dp over the content; clear the floating nav + cart bar.
    paddingTop: 13,
    paddingBottom: NAV_CLEARANCE,
  },
  loadingContainer: {
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  loadingText: {
    ...TYPE.body,
    color: SF.ink2,
    marginTop: 12,
  },
  errorContainer: {
    flex: 1,
  },
  errorText: {
    ...TYPE.body,
    color: SF.ink,
    textAlign: 'center',
  },
  header: {
    backgroundColor: SF.saffron,
    paddingHorizontal: 16,
    paddingBottom: 16,
    zIndex: 2,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  avatarRing: {
    width: 62,
    height: 62,
    borderRadius: 31,
    backgroundColor: SF.paper,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 14,
  },
  avatar: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: SF.cream,
  },
  avatarBusy: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: 31,
    backgroundColor: 'rgba(255,255,255,0.7)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarBadge: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: SF.awning,
    borderWidth: 2,
    borderColor: SF.paper,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerText: {
    flex: 1,
  },
  shopName: {
    fontSize: 21,
    lineHeight: 26,
    color: SF.cocoa,
  },
  ownerName: {
    ...TYPE.label,
    color: SF.cocoa,
  },
  phone: {
    ...TYPE.meta,
    fontWeight: '500',
    color: SF.cocoa,
  },
  address: {
    ...TYPE.meta,
    color: SF.cocoa,
  },
  awning: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: -13,
  },
  tilesGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    paddingHorizontal: SPACE.lg,
    paddingTop: SPACE.lg,
    paddingBottom: SPACE.sm,
  },
  tile: {
    width: '48.5%',
    minHeight: 76,
    borderRadius: RADIUS.lg,
    backgroundColor: SF.cream,
    paddingHorizontal: SPACE.md,
    paddingVertical: SPACE.md,
    marginBottom: SPACE.sm,
    justifyContent: 'center',
    overflow: 'hidden',
  },
  tileLabel: {
    ...TYPE.label,
    color: SF.cocoa,
    marginTop: 6,
  },
  kycAction: {
    flexDirection: 'row',
    alignItems: 'center',
    maxWidth: '45%',
  },
  kycActionText: {
    ...TYPE.label,
    color: SF.awning,
    textAlign: 'right',
    flexShrink: 1,
  },
  shopThumb: {
    width: 48,
    height: 40,
    borderRadius: RADIUS.sm,
    backgroundColor: SF.cream,
  },
  groupHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    paddingRight: SPACE.sm,
  },
  groupTitleFlex: {
    flex: 1,
  },
  linkButton: {
    minHeight: MIN_TOUCH,
    justifyContent: 'center',
    paddingHorizontal: SPACE.sm,
    borderRadius: RADIUS.md,
  },
  linkText: {
    ...TYPE.label,
    color: SF.awning,
    textDecorationLine: 'underline',
  },
  activeOrdersScroll: {
    paddingHorizontal: SPACE.lg,
    paddingTop: SPACE.xs,
    paddingBottom: SPACE.md,
    gap: SPACE.md,
  },
  trackingCard: {
    width: 280,
    backgroundColor: SF.paper,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: SF.line,
    padding: SPACE.lg,
    overflow: 'hidden',
  },
  trackingHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginBottom: SPACE.md,
  },
  trackingHeaderText: {
    flex: 1,
  },
  trackingOrderNum: {
    ...TYPE.meta,
    color: SF.ink2,
  },
  trackingAmount: {
    fontSize: 20,
    lineHeight: 25,
    color: SF.cocoa,
  },
  trackingStatusBadge: {
    backgroundColor: SF.cream,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 10,
    paddingVertical: 4,
    maxWidth: '55%',
  },
  trackingStatusText: {
    ...TYPE.label,
    fontSize: 14,
    color: SF.awning,
  },
  trackingProgress: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  stepLabel: {
    ...TYPE.label,
    color: SF.cocoa,
    marginTop: SPACE.sm,
  },
  orderStatus: {
    ...TYPE.meta,
    color: SF.ink2,
    maxWidth: 120,
    textAlign: 'right',
  },
  orderStatusDone: {
    color: SF.save,
    fontWeight: '600',
  },
  referral: {
    marginHorizontal: SPACE.lg,
    marginVertical: SPACE.lg,
    padding: SPACE.lg,
    borderRadius: RADIUS.lg,
    backgroundColor: SF.cream,
  },
  referralHead: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  referralWell: {
    width: 44,
    height: 44,
    borderRadius: RADIUS.md,
    backgroundColor: SF.paper,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: SPACE.md,
  },
  referralText: {
    flex: 1,
  },
  referralTitle: {
    fontSize: 18,
    lineHeight: 24,
    color: SF.cocoa,
  },
  referralDesc: {
    ...TYPE.meta,
    color: SF.ink,
    marginTop: 2,
  },
  referralActions: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: SPACE.md,
    gap: SPACE.sm,
  },
  codeContainer: {
    flex: 1,
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: SF.paper,
    borderRadius: RADIUS.md,
    paddingHorizontal: 14,
    overflow: 'hidden',
  },
  referralCode: {
    fontSize: 20,
    lineHeight: 26,
    color: SF.awning,
    letterSpacing: 1,
    flexShrink: 1,
  },
  shareButton: {
    width: 52,
    height: 52,
    borderRadius: RADIUS.lg,
    backgroundColor: SF.awning,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  referralStatText: {
    ...TYPE.label,
    color: SF.cocoa,
    marginTop: SPACE.md,
  },
  currentOffer: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: SPACE.sm,
    gap: 6,
  },
  currentOfferText: {
    ...TYPE.label,
    color: SF.awning,
    flex: 1,
  },
});
