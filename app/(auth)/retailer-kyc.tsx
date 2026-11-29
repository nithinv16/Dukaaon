import React, { useState, useEffect, useRef, useCallback } from 'react';
import { View, StyleSheet, ScrollView, Image, Platform, Alert, Linking, Pressable, ActivityIndicator, LayoutChangeEvent } from 'react-native';
import { Text } from 'react-native';
import { useRouter } from 'expo-router';
import { SystemStatusBar } from '../../components/SystemStatusBar';
import * as ImagePicker from 'expo-image-picker';
import * as ImageManipulator from 'expo-image-manipulator';
import {
  getPreciseLocation,
  reverseGeocodeDetails,
  geocodeAddress,
  POOR_ACCURACY_METERS,
  LOCATION_DETECTED_TEXT,
} from '../../utils/location';
import { supabase } from '../../services/supabase/supabase';
import { useAuthStore } from '../../store/auth';
import { decode } from 'base64-arraybuffer';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { SimpleAuthLoader } from '../../services/auth/SimpleAuthLoader';
import { useInstantTranslation } from '../../hooks/useInstantTranslation';
import { userFacingError, withTimeout } from '../../utils/userFacingError';
import { MIN_TOUCH, RADIUS, SF, SPACE, TYPE } from '../../constants/shopfront';
import { DisplayText } from '../../components/shopfront/DisplayText';
import { KycTextField } from '../../components/kyc/KycTextField';
import { KycButton } from '../../components/kyc/KycButton';
import { warningHaptic } from '../../utils/haptics';

/** AsyncStorage key for the unfinished form (restored after the app is killed). */
const DRAFT_KEY = 'retailer_kyc_draft';
/** Network calls that gate the Submit spinner. */
const SAVE_TIMEOUT_MS = 20000;
/** A ~1024px JPEG on a slow 2G/3G link. */
const UPLOAD_TIMEOUT_MS = 60000;

type LocationSource = 'gps' | 'address';

interface ShopLocation {
  latitude: number;
  longitude: number;
  address: string;
  source: LocationSource;
  accuracy?: number | null;
}

interface RetailerKYCForm {
  shopName: string;
  ownerName: string;
  address: string;
  pincode: string;
  gstNumber?: string;
  shopLocation?: ShopLocation;
}

type PhotoStatus = 'none' | 'uploading' | 'uploaded' | 'failed';

interface ShopPhoto {
  /** Local preview (resized file) or the remote URL once uploaded. */
  previewUri?: string;
  /** Kept only until the upload succeeds, so a failed upload can be retried. */
  base64?: string;
  uploadedUrl?: string;
  status: PhotoStatus;
}

/** Problem shown under the location field, with the options that fit it. */
type LocationProblem = 'denied' | 'blocked' | 'services_off' | 'unavailable' | 'geocode_failed' | 'need_address' | null;

type FieldKey = 'shopName' | 'ownerName' | 'address' | 'shopLocation' | 'pincode' | 'gstNumber';
const FIELD_ORDER: FieldKey[] = ['shopName', 'ownerName', 'address', 'shopLocation', 'pincode', 'gstNumber'];

// Original English text (never changes). Bundled in constants/translations/auth.ts
// so this screen is translated before KYC is done, in one lookup (no per-string calls).
const TEXTS = {
  completeProfile: 'Complete Profile',
  enterShopDetails: 'Enter your shop details to complete your profile',
  shopDetails: 'Shop details',
  changeRole: 'Change Role',
  changeRoleTitle: 'Change role?',
  changeRoleMessage: 'You will be logged out and will need to log in again with your mobile number.',
  cancel: 'Cancel',
  retailer: 'Retailer',
  shopName: 'Shop Name',
  ownerName: 'Owner Name',
  shopAddress: 'Shop Address',
  shopLocation: 'Shop Location',
  fetchLocation: 'Fetch Shop Location',
  fetchingLocation: 'Fetching location...',
  locationWhy: 'We need your shop location to show nearby wholesalers and deliver your orders.',
  locationAtShop: 'Fetch the location only when you are at your shop.',
  locationDenied: 'Location permission is off. You can allow it, or use your shop address instead.',
  locationBlocked: 'Location permission is blocked. Open Settings to allow it, or use your shop address instead.',
  locationServicesOff: 'Location (GPS) is turned off on your phone. Turn it on and try again, or use your shop address instead.',
  locationUnavailable: 'Could not get your location. Try again near a door or window, or use your shop address instead.',
  locationPoorAccuracy: 'Location is not very accurate (about {meters} m). Try again near a door or window.',
  locationFromGps: 'Location set by GPS',
  locationFromAddress: 'Location set from your address',
  locationDetected: LOCATION_DETECTED_TEXT,
  useAddressInstead: 'Use my address instead',
  findingAddress: 'Finding your address on the map...',
  geocodeFailed: 'Could not find this address on the map. Please check the address and pincode, or try GPS again.',
  needAddressFirst: 'Please enter your shop address and pincode first.',
  tryAgain: 'Try Again',
  getLocationAgain: 'Get location again',
  openSettings: 'Open Settings',
  pincode: 'Pincode',
  gstNumberOptional: 'GST Number (Optional)',
  shopPhotoTitle: 'Shop Photo (optional)',
  shopPhotoDescription: 'A clear photo of your shop front helps wholesalers know your shop.',
  noImageSelected: 'No photo yet',
  takePhoto: 'Take photo',
  chooseFromGallery: 'Choose from gallery',
  removePhoto: 'Remove photo',
  uploadingPhoto: 'Uploading photo...',
  photoUploaded: 'Photo uploaded',
  photoUploadFailed: 'Could not upload the photo. Please try again.',
  permissionRequired: 'Permission Required',
  cameraPermissionNeeded: 'Please allow camera access to take a photo of your shop.',
  photoPickFailed: 'Could not open the photo. Please try again.',
  submit: 'Submit',
  shopNameRequired: 'Shop name is required',
  ownerNameRequired: 'Owner name is required',
  addressRequired: 'Address is required',
  pincodeRequired: 'Pincode is required',
  pincodeInvalid: 'Enter valid 6-digit pincode',
  locationRequired: 'Please add your shop location',
  fixFieldsAbove: 'Please fix the highlighted fields above.',
  photoUploadFailedOnSubmit: 'Could not upload the shop photo. Try again, or remove the photo and add it later from your profile.',
  loginExpired: 'Your login has expired. Please log in again.',
};

// Fallback passed to userFacingError (bundled too).
const SAVE_FAILED = 'We had trouble saving your shop details. Please try again.';

const isNonEmpty = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const PLACEHOLDER_VALUES = ['My Shop', 'Address pending'];
const cleanPrefill = (value: unknown): string =>
  isNonEmpty(value) && !PLACEHOLDER_VALUES.includes(value.trim()) ? value : '';

export default function RetailerKYC() {
  const router = useRouter();
  const user = useAuthStore((state) => state.user);
  const setUser = useAuthStore((state) => state.setUser);
  const { t: translations } = useInstantTranslation(TEXTS);

  console.log('RetailerKYC - Component mounted with user:', user?.id, 'role:', user?.role);

  // Pre-fill from the existing profile (e.g. a retailer sent back here to fix details).
  const bd: any = user?.business_details || {};
  const [form, setForm] = useState<RetailerKYCForm>(() => ({
    shopName: cleanPrefill(bd.shopName),
    ownerName: cleanPrefill(bd.ownerName),
    address: cleanPrefill(bd.address),
    pincode: isNonEmpty(bd.pincode) ? String(bd.pincode).replace(/\D/g, '').slice(0, 6) : '',
    gstNumber: isNonEmpty(bd.gstNumber) ? String(bd.gstNumber).toUpperCase() : '',
    shopLocation:
      typeof user?.latitude === 'number' && typeof user?.longitude === 'number'
        ? {
          latitude: user.latitude,
          longitude: user.longitude,
          address: user.location_address || '',
          source: 'gps',
          accuracy: null,
        }
        : undefined,
  }));
  const [photo, setPhoto] = useState<ShopPhoto>(() =>
    isNonEmpty(user?.shop_image)
      ? { previewUri: user!.shop_image, uploadedUrl: user!.shop_image, status: 'uploaded' }
      : { status: 'none' }
  );
  const [errors, setErrors] = useState<Partial<Record<FieldKey, string>>>({});
  const [submitError, setSubmitError] = useState('');
  const [loading, setLoading] = useState(false);
  const [fetchingLocation, setFetchingLocation] = useState(false);
  const [geocoding, setGeocoding] = useState(false);
  const [locationProblem, setLocationProblem] = useState<LocationProblem>(null);
  const [processingPhoto, setProcessingPhoto] = useState(false);

  const insets = useSafeAreaInsets();
  const scrollRef = useRef<ScrollView>(null);
  const cardYRef = useRef(0);
  const fieldYRef = useRef<Partial<Record<FieldKey, number>>>({});
  const draftLoadedRef = useRef(false);
  const uploadPromiseRef = useRef<Promise<string | null> | null>(null);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // A short warning buzz when the save fails.
  useEffect(() => {
    if (submitError) warningHaptic();
  }, [submitError]);

  const onFieldLayout = (key: FieldKey) => (event: LayoutChangeEvent) => {
    fieldYRef.current[key] = event.nativeEvent.layout.y;
  };

  const clearError = (key: FieldKey) => {
    setErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const updateField = (key: 'shopName' | 'ownerName' | 'address' | 'pincode' | 'gstNumber', value: string) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    clearError(key);
    if (submitError) setSubmitError('');
  };

  // ---------------------------------------------------------------------------
  // Photo: resize, upload once, keep the URL.
  // ---------------------------------------------------------------------------

  const uploadPhoto = useCallback(async (base64: string): Promise<string | null> => {
    const fileName = `${user?.id || 'temp'}/shop_${Date.now()}.jpg`;
    setPhoto((prev) => ({ ...prev, status: 'uploading' }));
    try {
      const { error: uploadError } = await withTimeout(
        supabase.storage.from('shop-images').upload(fileName, decode(base64), {
          contentType: 'image/jpeg',
          upsert: true,
        }),
        UPLOAD_TIMEOUT_MS
      );
      if (uploadError) throw uploadError;
      const { data: { publicUrl } } = supabase.storage.from('shop-images').getPublicUrl(fileName);
      console.log('[RetailerKYC] Shop photo uploaded:', publicUrl);
      if (isMountedRef.current) {
        // Drop the base64 once it is safely uploaded.
        setPhoto((prev) => ({ ...prev, uploadedUrl: publicUrl, base64: undefined, status: 'uploaded' }));
      }
      return publicUrl;
    } catch (uploadErr) {
      console.error('[RetailerKYC] Shop photo upload failed:', uploadErr);
      if (isMountedRef.current) {
        setPhoto((prev) => ({ ...prev, status: 'failed' }));
      }
      return null;
    }
  }, [user?.id]);

  const startUpload = useCallback((base64: string) => {
    const promise = uploadPhoto(base64).finally(() => {
      if (uploadPromiseRef.current === promise) uploadPromiseRef.current = null;
    });
    uploadPromiseRef.current = promise;
    return promise;
  }, [uploadPhoto]);

  /** Resize a picked/captured image to ~1024px wide and start its upload. */
  const handlePickedAsset = useCallback(async (asset: ImagePicker.ImagePickerAsset) => {
    setProcessingPhoto(true);
    try {
      const resizeWidth = asset.width && asset.width < 1024 ? asset.width : 1024;
      const manipulated = await ImageManipulator.manipulateAsync(
        asset.uri,
        [{ resize: { width: resizeWidth } }],
        { compress: 0.6, format: ImageManipulator.SaveFormat.JPEG, base64: true }
      );
      if (!manipulated.base64) throw new Error('No image data');
      setPhoto({ previewUri: manipulated.uri, base64: manipulated.base64, status: 'uploading' });
      if (submitError) setSubmitError('');
      startUpload(manipulated.base64);
    } catch (err) {
      console.error('[RetailerKYC] Could not process photo:', err);
      Alert.alert('', translations.photoPickFailed);
    } finally {
      if (isMountedRef.current) setProcessingPhoto(false);
    }
  }, [startUpload, submitError, translations.photoPickFailed]);

  const handleTakePhoto = async () => {
    try {
      // Camera permission is only needed (and only requested) for taking a photo.
      let permission = await ImagePicker.getCameraPermissionsAsync();
      if (!permission.granted && permission.canAskAgain !== false) {
        permission = await ImagePicker.requestCameraPermissionsAsync();
      }
      if (!permission.granted) {
        Alert.alert(translations.permissionRequired, translations.cameraPermissionNeeded, [
          { text: translations.cancel, style: 'cancel' },
          { text: translations.openSettings, onPress: () => Linking.openSettings().catch(() => undefined) },
        ]);
        return;
      }
      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: ['images'],
        allowsEditing: false,
        quality: 0.8,
      });
      if (!result.canceled && result.assets?.[0]) {
        await handlePickedAsset(result.assets[0]);
      }
    } catch (err) {
      console.error('[RetailerKYC] Camera error:', err);
      Alert.alert('', translations.photoPickFailed);
    }
  };

  const handleChooseFromGallery = async () => {
    try {
      // The system photo picker does not need a media-library permission.
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [4, 3],
        quality: 0.8,
      });
      if (!result.canceled && result.assets?.[0]) {
        await handlePickedAsset(result.assets[0]);
      }
    } catch (err) {
      console.error('[RetailerKYC] Gallery error:', err);
      Alert.alert('', translations.photoPickFailed);
    }
  };

  const handleRetryUpload = () => {
    if (photo.base64) startUpload(photo.base64);
  };

  const handleRemovePhoto = () => {
    uploadPromiseRef.current = null;
    setPhoto({ status: 'none' });
    if (submitError) setSubmitError('');
  };

  // ---------------------------------------------------------------------------
  // Draft: restore on mount, save on change, clear on success.
  // Also pick up a camera result if Android killed the app while the camera was open.
  // ---------------------------------------------------------------------------

  useEffect(() => {
    const restore = async () => {
      try {
        const raw = await AsyncStorage.getItem(DRAFT_KEY);
        if (raw) {
          const draft = JSON.parse(raw);
          if (draft && (!draft.userId || draft.userId === user?.id) && draft.form) {
            console.log('[RetailerKYC] Restoring saved draft');
            setForm((prev) => ({
              shopName: draft.form.shopName ?? prev.shopName,
              ownerName: draft.form.ownerName ?? prev.ownerName,
              address: draft.form.address ?? prev.address,
              pincode: draft.form.pincode ?? prev.pincode,
              gstNumber: draft.form.gstNumber ?? prev.gstNumber,
              shopLocation: draft.form.shopLocation ?? prev.shopLocation,
            }));
            // Only an uploaded photo survives a restart (local files may be gone).
            if (isNonEmpty(draft.photoUrl)) {
              setPhoto({ previewUri: draft.photoUrl, uploadedUrl: draft.photoUrl, status: 'uploaded' });
            }
          }
        }
      } catch (err) {
        console.warn('[RetailerKYC] Could not restore draft:', err);
      } finally {
        draftLoadedRef.current = true;
      }

      try {
        const pending: any = await ImagePicker.getPendingResultAsync();
        const pendingResult = Array.isArray(pending) ? pending[0] : pending;
        if (pendingResult && !pendingResult.canceled && pendingResult.assets?.[0]) {
          console.log('[RetailerKYC] Recovered pending camera/gallery result');
          await handlePickedAsset(pendingResult.assets[0]);
        }
      } catch (err) {
        console.warn('[RetailerKYC] getPendingResultAsync failed:', err);
      }
    };
    restore();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!draftLoadedRef.current) return;
    const timer = setTimeout(() => {
      AsyncStorage.setItem(
        DRAFT_KEY,
        JSON.stringify({ userId: user?.id ?? null, form, photoUrl: photo.uploadedUrl ?? null, savedAt: Date.now() })
      ).catch((err) => console.warn('[RetailerKYC] Could not save draft:', err));
    }, 500);
    return () => clearTimeout(timer);
  }, [form, photo.uploadedUrl, user?.id]);

  // ---------------------------------------------------------------------------
  // Change role (signs the user out, so confirm first).
  // ---------------------------------------------------------------------------

  const doChangeRole = async () => {
    try {
      if (user?.id) {
        console.log('Changing role for user:', user.id);

        // Clear business_details so user can re-enter KYC info
        const { error: profileError } = await supabase
          .from('profiles')
          .update({
            business_details: null,
            status: 'pending'
          })
          .eq('id', user.id);

        if (profileError) {
          console.error('Error clearing business_details in profile:', profileError);
        } else {
          console.log('Business_details cleared in profile successfully');
        }

        // Note: We don't update the role in database since user will select new role on login
        // The login flow will update the role when user proceeds
      }

      // CRITICAL: Sign out from Supabase to clear their persistent session
      // Without this, Supabase will restore the session on app restart
      console.log('Signing out from Supabase...');
      await supabase.auth.signOut();
      console.log('Supabase sign out complete');

      // Clear ALL cached auth data (this is the key fix for app restart issue)
      await SimpleAuthLoader.clearCachedAuth();
      console.log('SimpleAuthLoader cache cleared');

      // Clear role from AsyncStorage so login screen shows role selection
      await AsyncStorage.multiRemove(['user_role', DRAFT_KEY]);

      // Clear user from store
      setUser(null);

      // Navigate to login
      router.replace('/(auth)/login');
    } catch (error) {
      console.error('Error during role change:', error);
      // Navigate anyway
      router.replace('/(auth)/login');
    }
  };

  const handleChangeRole = () => {
    Alert.alert(translations.changeRoleTitle, translations.changeRoleMessage, [
      { text: translations.cancel, style: 'cancel' },
      { text: translations.changeRole, style: 'destructive', onPress: doChangeRole },
    ]);
  };

  // ---------------------------------------------------------------------------
  // Location: precise GPS, or geocode the typed address.
  // ---------------------------------------------------------------------------

  const handleFetchShopLocation = async () => {
    if (fetchingLocation) return;
    setFetchingLocation(true);
    setLocationProblem(null);
    try {
      const result = await getPreciseLocation();

      if (result.status !== 'ok') {
        if (result.status === 'denied') {
          setLocationProblem(result.canAskAgain ? 'denied' : 'blocked');
        } else {
          setLocationProblem(result.status);
        }
        return;
      }

      const { latitude, longitude, accuracy } = result.coords;
      const details = await reverseGeocodeDetails(latitude, longitude);

      setForm((prev) => ({
        ...prev,
        // Pre-fill address and pincode only when the user has not typed them.
        address: prev.address.trim() ? prev.address : (details.address ?? prev.address),
        pincode: prev.pincode.trim() ? prev.pincode : (details.postalCode ?? prev.pincode),
        shopLocation: {
          latitude,
          longitude,
          address: details.address ?? LOCATION_DETECTED_TEXT,
          source: 'gps',
          accuracy: accuracy ?? null,
        },
      }));
      clearError('shopLocation');
      if (details.address) clearError('address');
      if (details.postalCode) clearError('pincode');
      if (submitError) setSubmitError('');
    } catch (error) {
      console.error('[RetailerKYC] Error fetching shop location:', error);
      setLocationProblem('unavailable');
    } finally {
      if (isMountedRef.current) setFetchingLocation(false);
    }
  };

  const handleUseAddressInstead = async () => {
    if (geocoding) return;
    if (!form.address.trim() || form.pincode.length !== 6) {
      setLocationProblem('need_address');
      const missing: Partial<Record<FieldKey, string>> = {};
      if (!form.address.trim()) missing.address = translations.addressRequired;
      if (form.pincode.length !== 6) missing.pincode = form.pincode ? translations.pincodeInvalid : translations.pincodeRequired;
      setErrors((prev) => ({ ...prev, ...missing }));
      return;
    }
    setGeocoding(true);
    setLocationProblem(null);
    try {
      const coords = await geocodeAddress(form.address, form.pincode);
      if (!coords) {
        setLocationProblem('geocode_failed');
        return;
      }
      setForm((prev) => ({
        ...prev,
        shopLocation: {
          latitude: coords.latitude,
          longitude: coords.longitude,
          address: `${prev.address.trim()}, ${prev.pincode}`,
          source: 'address',
          accuracy: null,
        },
      }));
      clearError('shopLocation');
      if (submitError) setSubmitError('');
    } catch (error) {
      console.error('[RetailerKYC] Geocoding failed:', error);
      setLocationProblem('geocode_failed');
    } finally {
      if (isMountedRef.current) setGeocoding(false);
    }
  };

  // ---------------------------------------------------------------------------
  // Validation and submit.
  // ---------------------------------------------------------------------------

  const validateForm = (): Partial<Record<FieldKey, string>> => {
    const newErrors: Partial<Record<FieldKey, string>> = {};

    if (!form.shopName.trim()) newErrors.shopName = translations.shopNameRequired;
    if (!form.ownerName.trim()) newErrors.ownerName = translations.ownerNameRequired;
    if (!form.address.trim()) newErrors.address = translations.addressRequired;
    if (!form.pincode) newErrors.pincode = translations.pincodeRequired;
    else if (!/^\d{6}$/.test(form.pincode)) newErrors.pincode = translations.pincodeInvalid;
    // Coordinates from GPS or from geocoding the address are both fine.
    if (!form.shopLocation) newErrors.shopLocation = translations.locationRequired;
    // The shop photo is optional.

    return newErrors;
  };

  const scrollToField = (key: FieldKey) => {
    const y = fieldYRef.current[key];
    if (typeof y === 'number') {
      scrollRef.current?.scrollTo({ y: Math.max(0, cardYRef.current + y - 24), animated: true });
    }
  };

  const prepareBusinessDetails = (formData: RetailerKYCForm) => ({
    address: formData.address.trim(),
    pincode: formData.pincode,
    shopName: formData.shopName.trim(),
    gstNumber: formData.gstNumber?.trim() || null,
    ownerName: formData.ownerName.trim(),
    created_at: new Date().toISOString()
  });

  const handleSubmit = async () => {
    if (loading) return;
    setSubmitError('');

    const newErrors = validateForm();
    setErrors(newErrors);
    const firstInvalid = FIELD_ORDER.find((key) => newErrors[key]);
    if (firstInvalid) {
      setSubmitError(translations.fixFieldsAbove);
      scrollToField(firstInvalid);
      return;
    }

    setLoading(true);
    console.log('Starting KYC submission');

    try {
      if (!user || !user.id) {
        console.error('User data is missing');
        setSubmitError(translations.loginExpired);
        return;
      }

      console.log('Processing KYC submission for user ID:', user.id);

      // Photo (optional): use the URL from the upload started at pick time.
      // Only if that upload failed or is still running do we wait/retry here.
      let finalShopImageUrl: string | null = photo.uploadedUrl ?? null;
      if (photo.status !== 'none' && !finalShopImageUrl) {
        if (uploadPromiseRef.current) {
          finalShopImageUrl = await uploadPromiseRef.current;
        } else if (photo.base64) {
          finalShopImageUrl = await startUpload(photo.base64);
        }
        if (!finalShopImageUrl) {
          setSubmitError(translations.photoUploadFailedOnSubmit);
          return;
        }
      }

      const businessDetails = prepareBusinessDetails(form);
      const locationUpdate = form.shopLocation
        ? {
          latitude: form.shopLocation.latitude,
          longitude: form.shopLocation.longitude,
          // No readable reverse-geocode result: store the typed address instead.
          location_address:
            form.shopLocation.address && form.shopLocation.address !== LOCATION_DETECTED_TEXT
              ? form.shopLocation.address
              : businessDetails.address,
        }
        : {};

      // NOTE: the client no longer redefines update_profile_business_details via
      // the execute_sql_admin RPC. The function is owned by
      // supabase/migrations/20260818000000_restrict_seller_details_to_sellers.sql.
      const { data: updateResult, error: updateError } = await withTimeout(
        supabase.rpc('update_profile_business_details', {
          p_user_id: user.id,
          p_shop_name: businessDetails.shopName,
          p_owner_name: businessDetails.ownerName,
          p_address: businessDetails.address,
          p_pincode: businessDetails.pincode,
          p_gst_number: businessDetails.gstNumber
        }),
        SAVE_TIMEOUT_MS
      );

      console.log('Custom function result:', updateResult, 'error:', updateError);

      const finishSuccess = async (profile: any | null) => {
        if (profile) {
          useAuthStore.getState().setUser(profile);
        } else {
          useAuthStore.getState().setUser({
            ...user,
            status: 'active' as 'pending' | 'active' | 'suspended',
            business_details: businessDetails,
            ...(finalShopImageUrl ? { shop_image: finalShopImageUrl } : {}),
            ...locationUpdate,
          });
        }
        // Set auth_verified flag for persistent login; the draft is no longer needed.
        await AsyncStorage.setItem('auth_verified', 'true');
        await AsyncStorage.removeItem(DRAFT_KEY).catch(() => undefined);
        console.log('KYC submitted successfully, redirecting to home');
        router.replace('/(main)/home/');
      };

      if (!updateError && updateResult && (updateResult as any).success) {
        console.log('Successfully updated business_details with custom function!');

        // Location and photo are separate columns.
        const extraUpdate: Record<string, any> = { ...locationUpdate };
        if (finalShopImageUrl) extraUpdate.shop_image = finalShopImageUrl;
        if (Object.keys(extraUpdate).length > 0) {
          try {
            const { error: extraError } = await withTimeout(
              supabase.from('profiles').update(extraUpdate).eq('id', user.id),
              SAVE_TIMEOUT_MS
            );
            if (extraError) console.error('Error updating shop location/photo:', extraError);
          } catch (extraErr) {
            console.error('Shop location/photo update timed out:', extraErr);
          }
        }

        let freshProfile: any = null;
        try {
          const { data: profileData, error: profileError } = await withTimeout(
            supabase.from('profiles').select('*').eq('id', user.id).single(),
            SAVE_TIMEOUT_MS
          );
          if (!profileError && profileData) freshProfile = profileData;
        } catch (profileErr) {
          console.warn('Could not reload profile after KYC, using local data:', profileErr);
        }
        await finishSuccess(freshProfile);
        return;
      }

      // If the custom function failed, fall back to a direct update.
      console.log('Custom function failed, trying direct update...');
      const updateData: Record<string, any> = {
        business_details: businessDetails,
        status: 'active' as 'pending' | 'active' | 'suspended',
        ...locationUpdate,
      };
      // Never overwrite an existing photo with null.
      if (finalShopImageUrl) updateData.shop_image = finalShopImageUrl;

      const { data: directResult, error: directError } = await withTimeout(
        supabase.from('profiles').update(updateData).eq('id', user.id).select('*'),
        SAVE_TIMEOUT_MS
      );
      console.log('Direct update result:', directResult, 'error:', directError);

      if (!directError && directResult && directResult.length > 0) {
        await finishSuccess(directResult[0]);
        return;
      }

      // Last resort - update only business_details field and location
      console.log('Direct update failed, trying business_details only update...');
      const { data: bdResult, error: bdError } = await withTimeout(
        supabase
          .from('profiles')
          .update({ business_details: businessDetails, ...locationUpdate })
          .eq('id', user.id)
          .select('*'),
        SAVE_TIMEOUT_MS
      );
      console.log('Business details only update result:', bdResult, 'error:', bdError);

      if (!bdError && bdResult && bdResult.length > 0) {
        await finishSuccess(bdResult[0]);
        return;
      }

      console.error('All update methods failed!', updateError, directError, bdError);
      setSubmitError(userFacingError(bdError || directError || updateError, SAVE_FAILED));
    } catch (error) {
      console.error('Error submitting KYC:', error);
      setSubmitError(userFacingError(error, SAVE_FAILED));
    } finally {
      if (isMountedRef.current) setLoading(false);
    }
  };

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  const locationProblemText: Record<Exclude<LocationProblem, null>, string> = {
    denied: translations.locationDenied,
    blocked: translations.locationBlocked,
    services_off: translations.locationServicesOff,
    unavailable: translations.locationUnavailable,
    geocode_failed: translations.geocodeFailed,
    need_address: translations.needAddressFirst,
  };

  const poorAccuracy =
    form.shopLocation?.source === 'gps' &&
    typeof form.shopLocation.accuracy === 'number' &&
    form.shopLocation.accuracy > POOR_ACCURACY_METERS;

  const shownLocationAddress =
    form.shopLocation?.address === LOCATION_DETECTED_TEXT
      ? translations.locationDetected
      : (form.shopLocation?.address || '');

  const photoBusy = processingPhoto || photo.status === 'uploading';

  return (
    <View style={styles.container}>
      <SystemStatusBar style="dark" />

      {/* Task header. Back = change role (asks first: it logs the user out). */}
      <View style={[styles.header, { paddingTop: insets.top + SPACE.xs }]}>
        <Pressable
          style={styles.backButton}
          android_ripple={{ color: SF.cream2, borderless: true }}
          onPress={handleChangeRole}
          accessibilityRole="button"
          accessibilityLabel={translations.changeRole}
        >
          <MaterialCommunityIcons name="arrow-left" size={26} color={SF.cocoa} />
        </Pressable>
        <DisplayText style={styles.headerTitle} numberOfLines={2} accessibilityRole="header">
          {translations.completeProfile}
        </DisplayText>
      </View>

      <ScrollView
        ref={scrollRef}
        style={styles.scrollView}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.intro}>
          <Text style={styles.introText}>{translations.enterShopDetails}</Text>
          <View style={styles.roleRow}>
            <View style={styles.rolePill}>
              <MaterialCommunityIcons name="storefront-outline" size={18} color={SF.awning} />
              <Text style={styles.rolePillText}>{translations.retailer}</Text>
            </View>
            <Pressable
              style={styles.roleChange}
              android_ripple={{ color: SF.cream2 }}
              onPress={handleChangeRole}
              accessibilityRole="button"
              accessibilityLabel={translations.changeRole}
            >
              <Text style={styles.roleChangeText}>{translations.changeRole}</Text>
            </Pressable>
          </View>
        </View>

        <View
          style={styles.form}
          onLayout={(e) => { cardYRef.current = e.nativeEvent.layout.y; }}
        >
          {/* Field wrappers stay direct children of the form so their layout y
              is the scroll offset used to jump to the first error. */}
          <View style={styles.sectionHead}>
            <DisplayText style={styles.sectionTitle} accessibilityRole="header">{translations.shopDetails}</DisplayText>
          </View>
            <View style={styles.pad} onLayout={onFieldLayout('shopName')}>
              <KycTextField
                label={translations.shopName}
                value={form.shopName}
                onChangeText={(text) => updateField('shopName', text)}
                error={errors.shopName}
                icon="storefront-outline"
              />
            </View>

            <View style={styles.pad} onLayout={onFieldLayout('ownerName')}>
              <KycTextField
                label={translations.ownerName}
                value={form.ownerName}
                onChangeText={(text) => updateField('ownerName', text)}
                error={errors.ownerName}
                icon="account-outline"
              />
            </View>

            <View style={styles.pad} onLayout={onFieldLayout('address')}>
              <KycTextField
                label={translations.shopAddress}
                value={form.address}
                onChangeText={(text) => updateField('address', text)}
                multiline
                numberOfLines={3}
                error={errors.address}
                icon="map-marker-outline"
              />
            </View>

            <View style={styles.pad} onLayout={onFieldLayout('pincode')}>
              <KycTextField
                label={translations.pincode}
                value={form.pincode}
                onChangeText={(text) => updateField('pincode', text.replace(/\D/g, '').slice(0, 6))}
                keyboardType="number-pad"
                maxLength={6}
                error={errors.pincode}
                icon="mailbox-outline"
              />
            </View>
          <View style={styles.separator} />

          {/* Shop Location Section */}
          <View style={styles.section} onLayout={onFieldLayout('shopLocation')}>
            <DisplayText style={styles.sectionTitle} accessibilityRole="header">{translations.shopLocation}</DisplayText>

            <View style={styles.locationNotice}>
              <View style={styles.pinWell}>
                <MaterialCommunityIcons name="map-marker-outline" size={26} color={SF.awning} />
              </View>
              <Text style={styles.noticeText}>
                {translations.locationWhy} {translations.locationAtShop}
              </Text>
            </View>

            {form.shopLocation ? (
              <View style={styles.locationResult}>
                <MaterialCommunityIcons name="check-circle" size={22} color={SF.save} style={styles.noticeIcon} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.locationResultTitle}>
                    {form.shopLocation.source === 'gps' ? translations.locationFromGps : translations.locationFromAddress}
                  </Text>
                  {shownLocationAddress ? (
                    <Text style={styles.locationResultAddress}>{shownLocationAddress}</Text>
                  ) : null}
                </View>
              </View>
            ) : null}

            {poorAccuracy ? (
              <Text style={styles.warningText}>
                {translations.locationPoorAccuracy.replace('{meters}', String(Math.round(form.shopLocation!.accuracy as number)))}
              </Text>
            ) : null}

            <KycButton
              variant="secondary"
              label={fetchingLocation
                ? translations.fetchingLocation
                : (locationProblem ? translations.tryAgain : form.shopLocation ? translations.getLocationAgain : translations.fetchLocation)}
              onPress={handleFetchShopLocation}
              loading={fetchingLocation}
              disabled={fetchingLocation || geocoding}
              icon="crosshairs-gps"
              style={styles.blockButton}
            />

            {locationProblem ? (
              <View style={styles.locationProblem} accessibilityLiveRegion="polite">
                <Text style={styles.locationProblemText}>{locationProblemText[locationProblem]}</Text>
                {locationProblem === 'blocked' || locationProblem === 'denied' || locationProblem === 'services_off' ? (
                  <KycButton
                    variant="secondary"
                    label={translations.openSettings}
                    onPress={() => Linking.openSettings().catch(() => undefined)}
                    icon="cog-outline"
                    style={styles.blockButton}
                  />
                ) : null}
              </View>
            ) : null}

            {/* Always offered as a fallback when GPS is not working or not wanted. */}
            {(locationProblem || !form.shopLocation || form.shopLocation.source === 'address') ? (
              <KycButton
                variant="secondary"
                label={geocoding ? translations.findingAddress : translations.useAddressInstead}
                onPress={handleUseAddressInstead}
                loading={geocoding}
                disabled={geocoding || fetchingLocation}
                icon="home-map-marker"
                style={styles.blockButton}
              />
            ) : null}

            {errors.shopLocation ? (
              <Text style={styles.fieldError} accessibilityLiveRegion="polite">{errors.shopLocation}</Text>
            ) : null}
          </View>

          <View style={styles.separator} />

          <View style={styles.section} onLayout={onFieldLayout('gstNumber')}>
            <KycTextField
              label={translations.gstNumberOptional}
              value={form.gstNumber}
              onChangeText={(text) => updateField('gstNumber', text.toUpperCase())}
              autoCapitalize="characters"
              autoCorrect={false}
              error={errors.gstNumber}
              icon="file-document-outline"
              containerStyle={styles.lastField}
            />
          </View>

          <View style={styles.separator} />

          {/* Shop Image Upload (optional) */}
          <View style={styles.section}>
            <DisplayText style={styles.sectionTitle} accessibilityRole="header">{translations.shopPhotoTitle}</DisplayText>
            <Text style={styles.description}>
              {translations.shopPhotoDescription}
            </Text>

            <View style={styles.previewWell}>
              {photo.previewUri ? (
                <>
                  <Image source={{ uri: photo.previewUri }} style={styles.previewImage} />
                  {photo.status === 'uploaded' ? (
                    <View style={styles.successBadge}>
                      <MaterialCommunityIcons name="check-circle" size={28} color={SF.save} />
                    </View>
                  ) : null}
                </>
              ) : (
                <View style={styles.placeholderImage}>
                  <MaterialCommunityIcons name="camera-plus-outline" size={40} color={SF.awning} />
                  <Text style={styles.placeholderText}>{translations.noImageSelected}</Text>
                </View>
              )}
            </View>

            {photoBusy ? (
              <View style={styles.photoStatusRow} accessibilityLiveRegion="polite">
                <ActivityIndicator size="small" color={SF.awning} />
                <Text style={styles.photoStatusText}>{translations.uploadingPhoto}</Text>
              </View>
            ) : null}
            {photo.status === 'uploaded' && photo.previewUri && !processingPhoto ? (
              <Text style={styles.photoUploadedText}>{translations.photoUploaded}</Text>
            ) : null}
            {photo.status === 'failed' && !processingPhoto ? (
              <View style={styles.locationProblem} accessibilityLiveRegion="polite">
                <Text style={styles.locationProblemText}>{translations.photoUploadFailed}</Text>
                <KycButton
                  variant="secondary"
                  label={translations.tryAgain}
                  onPress={handleRetryUpload}
                  disabled={!photo.base64}
                  icon="refresh"
                  style={styles.blockButton}
                />
              </View>
            ) : null}

            <View style={styles.photoButtons}>
              <KycButton
                variant="secondary"
                label={translations.takePhoto}
                onPress={handleTakePhoto}
                disabled={photoBusy}
                icon="camera-outline"
                style={styles.photoButton}
              />
              <KycButton
                variant="secondary"
                label={translations.chooseFromGallery}
                onPress={handleChooseFromGallery}
                disabled={photoBusy}
                icon="image-outline"
                style={styles.photoButton}
              />
            </View>
            {photo.status !== 'none' ? (
              <KycButton
                variant="danger-text"
                label={translations.removePhoto}
                onPress={handleRemovePhoto}
                disabled={processingPhoto}
                icon="delete-outline"
                style={styles.removeButton}
              />
            ) : null}
          </View>
        </View>
      </ScrollView>

      {/* Sticky Submit, with the error banner right above it. */}
      <View style={[styles.bottomBar, { paddingBottom: insets.bottom + SPACE.md }]}>
        {submitError ? (
          <View style={styles.submitErrorBanner} accessibilityLiveRegion="polite">
            <MaterialCommunityIcons name="alert-circle-outline" size={22} color={SF.danger} style={styles.noticeIcon} />
            <Text style={styles.submitErrorText}>{submitError}</Text>
          </View>
        ) : null}
        <KycButton
          label={translations.submit}
          onPress={handleSubmit}
          loading={loading}
          disabled={loading}
          style={styles.submitButton}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: SF.paper,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: SPACE.xs,
    paddingBottom: SPACE.xs,
    backgroundColor: SF.paper,
    borderBottomWidth: 1,
    borderBottomColor: SF.line,
  },
  backButton: {
    width: MIN_TOUCH,
    height: MIN_TOUCH,
    borderRadius: MIN_TOUCH / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    flex: 1,
    fontSize: 21,
    lineHeight: 27,
    color: SF.cocoa,
    marginLeft: SPACE.xs,
    marginRight: SPACE.lg,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingBottom: SPACE.xl,
  },
  intro: {
    paddingHorizontal: SPACE.lg,
    paddingTop: SPACE.lg,
    paddingBottom: SPACE.md,
  },
  introText: {
    ...TYPE.body,
    color: SF.ink,
  },
  roleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    marginTop: SPACE.sm,
    gap: SPACE.sm,
  },
  rolePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: SF.cream,
    borderRadius: RADIUS.pill,
    paddingHorizontal: SPACE.md,
    paddingVertical: 6,
  },
  rolePillText: {
    ...TYPE.label,
    color: SF.cocoa,
  },
  roleChange: {
    minHeight: MIN_TOUCH,
    justifyContent: 'center',
    paddingHorizontal: SPACE.sm,
    borderRadius: RADIUS.md,
    overflow: 'hidden',
  },
  roleChangeText: {
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '700',
    color: SF.awning,
  },
  form: {},
  sectionHead: {
    paddingHorizontal: SPACE.lg,
    paddingTop: SPACE.lg,
  },
  pad: {
    paddingHorizontal: SPACE.lg,
  },
  section: {
    paddingHorizontal: SPACE.lg,
    paddingTop: SPACE.lg,
    paddingBottom: SPACE.sm,
  },
  separator: {
    height: 6,
    backgroundColor: SF.wash,
  },
  sectionTitle: {
    fontSize: 18,
    lineHeight: 24,
    color: SF.cocoa,
    marginBottom: SPACE.md,
  },
  lastField: {
    marginBottom: SPACE.sm,
  },
  description: {
    ...TYPE.body,
    color: SF.ink,
    marginTop: -SPACE.xs,
    marginBottom: SPACE.md,
  },
  locationNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: SPACE.md,
  },
  pinWell: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: SF.cream,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: SPACE.md,
  },
  noticeIcon: {
    marginRight: SPACE.sm,
    marginTop: 1,
  },
  noticeText: {
    flex: 1,
    ...TYPE.body,
    color: SF.ink,
  },
  locationResult: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingVertical: SPACE.sm,
    marginBottom: SPACE.sm,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: SF.line,
  },
  locationResultTitle: {
    ...TYPE.bodyStrong,
    color: SF.save,
  },
  locationResultAddress: {
    ...TYPE.body,
    color: SF.ink,
    marginTop: 2,
  },
  warningText: {
    ...TYPE.body,
    color: SF.awning,
    marginBottom: SPACE.sm,
  },
  blockButton: {
    marginTop: SPACE.sm,
  },
  locationProblem: {
    marginTop: SPACE.md,
  },
  locationProblemText: {
    fontSize: 15,
    lineHeight: 21,
    color: SF.danger,
  },
  fieldError: {
    fontSize: 14,
    lineHeight: 19,
    color: SF.danger,
    marginTop: SPACE.sm,
  },
  previewWell: {
    minHeight: 168,
    borderRadius: RADIUS.lg,
    backgroundColor: SF.cream,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  previewImage: {
    width: '100%',
    height: 200,
    resizeMode: 'cover',
  },
  successBadge: {
    position: 'absolute',
    top: SPACE.sm,
    right: SPACE.sm,
    backgroundColor: SF.paper,
    borderRadius: 16,
  },
  placeholderImage: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: SPACE.lg,
  },
  placeholderText: {
    ...TYPE.body,
    color: SF.ink,
    marginTop: SPACE.sm,
  },
  photoStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACE.sm,
    marginTop: SPACE.md,
  },
  photoStatusText: {
    ...TYPE.body,
    color: SF.ink,
  },
  photoUploadedText: {
    ...TYPE.bodyStrong,
    color: SF.save,
    marginTop: SPACE.md,
  },
  photoButtons: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: SPACE.sm,
    marginTop: SPACE.md,
  },
  photoButton: {
    flexGrow: 1,
    flexBasis: 140,
  },
  removeButton: {
    alignSelf: 'flex-start',
    marginTop: SPACE.xs,
  },
  bottomBar: {
    paddingHorizontal: SPACE.lg,
    paddingTop: SPACE.md,
    backgroundColor: SF.paper,
    borderTopWidth: 1,
    borderTopColor: SF.line,
  },
  submitErrorBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: SF.cream,
    borderRadius: RADIUS.md,
    padding: SPACE.md,
    marginBottom: SPACE.md,
  },
  submitErrorText: {
    flex: 1,
    fontSize: 15,
    lineHeight: 21,
    color: SF.danger,
  },
  submitButton: {
    minHeight: 56,
  },
});
