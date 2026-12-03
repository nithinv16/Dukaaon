import React, { useState, useEffect, useCallback } from 'react';
import { View, StyleSheet, ScrollView, Pressable, Alert, Text, BackHandler } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useRouter } from 'expo-router';
import { SystemStatusBar } from '../../components/SystemStatusBar';
import { DocumentUpload } from '../../components/kyc/DocumentUpload';
import { KycTextField } from '../../components/kyc/KycTextField';
import { KycButton } from '../../components/kyc/KycButton';
import { supabase } from '../../services/supabase/supabase';
import { useAuthStore } from '../../store/auth';
import { useInstantTranslation } from '../../hooks/useInstantTranslation';
import { userFacingError } from '../../utils/userFacingError';
import { MIN_TOUCH, RADIUS, SF, SPACE, TYPE } from '../../constants/shopfront';
import { DisplayText } from '../../components/shopfront/DisplayText';
import { tapHaptic, warningHaptic } from '../../utils/haptics';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { SimpleAuthLoader } from '../../services/auth/SimpleAuthLoader';
import { detailsRouteFor, setSignupRole } from '../../services/auth/signupRole';

type SellerType = 'wholesaler' | 'manufacturer';

interface SellerKYCForm {
  businessName: string;
  ownerName: string;
  sellerType: SellerType;
  yearsInBusiness: string;
  registrationNumber: string;
  gstNumber: string;
  description: string;
  address: {
    street: string;
    city: string;
    state: string;
    pincode: string;
  };
  imageUrl?: string;
}

// Original English text. Bundled in constants/translations/auth.ts.
const SELLER_KYC_TEXTS = {
  businessDetails: 'Business Details',
  provideWholesaleDetails: 'Provide your wholesale business details',
  businessName: 'Business Name',
  ownerName: 'Owner Name',
  typeOfSeller: 'Type of Seller',
  wholesaler: 'Wholesaler',
  manufacturer: 'Manufacturer',
  yearsInBusiness: 'Years in Business',
  registrationNumber: 'Registration Number',
  gstNumber: 'GST Number',
  businessDescription: 'Business Description',
  businessDescriptionPlaceholder: 'Brief description of what your business specializes in',
  businessAddress: 'Business Address',
  streetAddress: 'Street Address',
  city: 'City',
  state: 'State',
  pincode: 'Pincode',
  shopPhoto: 'Shop Photo',
  shopPhotoDescription: 'Upload a clear photo of your shop\'s front',
  takePhoto: 'Take Photo',
  chooseFile: 'Choose File',
  submit: 'Submit',
  businessNameRequired: 'Business name is required',
  ownerNameRequired: 'Owner name is required',
  yearsInBusinessRequired: 'Years in business is required',
  registrationNumberRequired: 'Registration number is required',
  gstNumberRequired: 'GST number is required',
  validGstNumber: 'Enter a valid GST number',
  allAddressFieldsRequired: 'All address fields are required',
  validPincode: 'Enter a valid 6-digit pincode',
  shopPhotoRequired: 'Shop photo is required',
  submitKycError: 'Failed to submit KYC details. Please try again.',
  changeRole: 'Change',
  changeRoleTitle: 'Change role?',
  changeRoleMessage: 'You will be logged out and will need to log in again with your mobile number.',
  cancel: 'Cancel',
  seller: 'Wholesaler / Distributor',
  shopOwnerQuestion: 'Run a shop and want to buy stock?',
  switchToShopOwner: 'Switch to shop owner',
  switchWillClear: 'The details you entered on this form will be removed.',
  switch: 'Switch',
  switchFailed: 'Could not change. Please try again.',
  fixFieldsAbove: 'Please fix the highlighted fields above.',
};

export default function SellerKYC() {
  const router = useRouter();
  const user = useAuthStore((state) => state.user);
  const setUser = useAuthStore((state) => state.setUser);
  const setSession = useAuthStore((state) => state.setSession);

  const { t: translations } = useInstantTranslation(SELLER_KYC_TEXTS);

  const [form, setForm] = useState<SellerKYCForm>({
    businessName: '',
    ownerName: '',
    sellerType: 'wholesaler',
    yearsInBusiness: '',
    registrationNumber: '',
    gstNumber: '',
    description: '',
    address: {
      street: '',
      city: '',
      state: '',
      pincode: '',
    },
    imageUrl: ''
  });

  const [errors, setErrors] = useState<Partial<Record<keyof SellerKYCForm | 'address', string>>>({});
  const [loading, setLoading] = useState(false);
  const [imageUploaded, setImageUploaded] = useState(false);
  // Shown in the banner right above the sticky Submit button.
  const [submitError, setSubmitError] = useState('');
  const insets = useSafeAreaInsets();

  // A short warning buzz when the banner shows a problem.
  useEffect(() => {
    if (submitError) warningHaptic();
  }, [submitError]);

  // Back / "Change": choose the business type again (no logout).
  const handleChangeRole = () => {
    router.replace('/(auth)/role');
  };

  // Hardware Back / back gesture does what the header arrow does. Without this,
  // Back fell through to the navigation history and showed the language screen.
  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        handleChangeRole();
        return true;
      });
      return () => sub.remove();
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])
  );

  // Most wrong picks are shop owners stuck on this GST form: one tap out.
  const [switching, setSwitching] = useState(false);
  const switchToShopOwner = () => {
    Alert.alert(translations.switchToShopOwner, translations.switchWillClear, [
      { text: translations.cancel, style: 'cancel' },
      {
        text: translations.switch,
        onPress: async () => {
          if (!user?.id) return router.replace('/(auth)/login');
          setSwitching(true);
          try {
            const role = await setSignupRole(user.id, 'retailer');
            router.replace(detailsRouteFor(role));
          } catch (error) {
            console.warn('[SellerKYC] Could not switch to shop owner:', error);
            Alert.alert('', userFacingError(error, SELLER_KYC_TEXTS.switchFailed));
          } finally {
            setSwitching(false);
          }
        },
      },
    ]);
  };

  const validateForm = () => {
    const newErrors: typeof errors = {};

    if (!form.businessName) newErrors.businessName = translations.businessNameRequired;
    if (!form.ownerName) newErrors.ownerName = translations.ownerNameRequired;
    if (!form.yearsInBusiness) newErrors.yearsInBusiness = translations.yearsInBusinessRequired;
    if (!form.registrationNumber) newErrors.registrationNumber = translations.registrationNumberRequired;
    if (!form.gstNumber) {
      newErrors.gstNumber = translations.gstNumberRequired;
    } else if (!/^\d{2}[A-Z]{5}\d{4}[A-Z]{1}[A-Z\d]{1}[Z]{1}[A-Z\d]{1}$/.test(form.gstNumber)) {
      newErrors.gstNumber = translations.validGstNumber;
    }

    // Validate address
    if (!form.address.street || !form.address.city ||
      !form.address.state || !form.address.pincode) {
      newErrors.address = translations.allAddressFieldsRequired;
    } else if (form.address.pincode.length !== 6) {
      newErrors.address = translations.validPincode;
    }

    // Validate shop image - rely primarily on form.imageUrl as it's more reliable
    if (!form.imageUrl || form.imageUrl.trim() === '') {
      newErrors.imageUrl = translations.shopPhotoRequired;
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleSubmit = async () => {
    setSubmitError('');
    if (!validateForm()) {
      setSubmitError(translations.fixFieldsAbove);
      return;
    }

    setLoading(true);
    try {
      console.log('Current user:', user);

      if (!user?.id) {
        throw new Error('User ID is missing. Please log in again.');
      }

      // Create seller details with image URL
      const insertData = {
        user_id: user.id,
        business_name: form.businessName,
        owner_name: form.ownerName,
        seller_type: form.sellerType,
        years_in_business: parseInt(form.yearsInBusiness),
        registration_number: form.registrationNumber,
        gst_number: form.gstNumber,
        description: form.description,
        address: form.address,
        image_url: form.imageUrl,
        status: 'pending'
      };

      console.log('Upserting seller details:', insertData);

      // Use upsert to handle existing records
      const { error: upsertError } = await supabase
        .from('seller_details')
        .upsert(insertData, {
          onConflict: 'user_id',
          ignoreDuplicates: false
        });

      if (upsertError) {
        console.error('Seller details upsert error:', upsertError);
        throw upsertError;
      }

      console.log('Seller details created/updated successfully');

      // Update profile status - split into separate update and fetch operations
      try {
        // First, just update the profile status
        const { error: updateError } = await supabase
          .from('profiles')
          .update({ status: 'active' })
          .eq('id', user.id);

        if (updateError) {
          console.warn('Warning: Failed to update profile status:', updateError);
          // Continue anyway, since the seller details were created successfully
        } else {
          console.log('Profile status updated to active');

          // Then fetch the updated profile separately
          const { data: updatedProfile, error: fetchError } = await supabase
            .from('profiles')
            .select('*')
            .eq('id', user.id)
            .maybeSingle();

          if (fetchError) {
            console.warn('Warning: Failed to fetch updated profile:', fetchError);
          } else if (updatedProfile) {
            // Update local state
            setUser(updatedProfile);
            console.log('Updated user state with latest profile data');
          }
        }
      } catch (profileError) {
        console.warn('Warning: Error in profile update process:', profileError);
        // Continue anyway - the important part (seller details) was successful
      }

      // Try to update the session state
      try {
        const { data: { session }, error: sessionError } = await supabase.auth.getSession();
        if (sessionError) {
          console.warn('Warning: Failed to get updated session:', sessionError);
        } else if (session) {
          await setSession(session);
          console.log('Session state updated');
        }
      } catch (sessionError) {
        console.warn('Warning: Error updating session state:', sessionError);
        // Continue anyway
      }

      // Set auth_verified flag for persistent login
      await AsyncStorage.setItem('auth_verified', 'true');
      console.log('Set auth_verified flag after successful seller KYC');

      // Always redirect, even if some of the updates failed
      console.log('KYC submission was successful, redirecting to wholesaler home');
      router.replace('/(main)/wholesaler');

    } catch (error) {
      console.error('Error in seller KYC:', error);
      setSubmitError(userFacingError(error, 'Failed to submit KYC details. Please try again.'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <View style={styles.container}>
      <SystemStatusBar style="dark" />

      {/* Task header. Back = choose the business type again. */}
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
          {translations.businessDetails}
        </DisplayText>
      </View>

      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <Pressable
          style={styles.shopOwnerBanner}
          android_ripple={{ color: SF.cream2 }}
          onPress={switchToShopOwner}
          disabled={switching}
          accessibilityRole="button"
          accessibilityLabel={`${translations.shopOwnerQuestion} ${translations.switchToShopOwner}`}
        >
          <MaterialCommunityIcons name="storefront-outline" size={26} color={SF.awning} />
          <View style={styles.shopOwnerText}>
            <Text style={styles.shopOwnerQuestion}>{translations.shopOwnerQuestion}</Text>
            <Text style={styles.shopOwnerLink}>{translations.switchToShopOwner}</Text>
          </View>
          <MaterialCommunityIcons name="chevron-right" size={24} color={SF.awning} />
        </Pressable>

        <View style={styles.intro}>
          <Text style={styles.introText}>{translations.provideWholesaleDetails}</Text>
          <View style={styles.roleRow}>
            <View style={styles.rolePill}>
              <MaterialCommunityIcons name="truck-outline" size={18} color={SF.awning} />
              <Text style={styles.rolePillText}>{translations.seller}</Text>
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

        <View style={styles.section}>
          <DisplayText style={styles.sectionTitle} accessibilityRole="header">{translations.businessName}</DisplayText>

          <KycTextField
            label={translations.businessName}
            value={form.businessName}
            onChangeText={(value) => setForm({ ...form, businessName: value })}
            error={errors.businessName}
            icon="storefront-outline"
          />

          <KycTextField
            label={translations.ownerName}
            value={form.ownerName}
            onChangeText={(value) => setForm({ ...form, ownerName: value })}
            error={errors.ownerName}
            icon="account-outline"
          />

          <Text style={styles.label}>{translations.typeOfSeller}</Text>
          <View style={styles.sellerType} accessibilityRole="radiogroup">
            {([
              { value: 'wholesaler', label: translations.wholesaler, icon: 'warehouse' },
              { value: 'manufacturer', label: translations.manufacturer, icon: 'factory' },
            ] as const).map((option) => {
              const selected = form.sellerType === option.value;
              return (
                <Pressable
                  key={option.value}
                  style={[styles.typeOption, selected ? styles.typeOptionSelected : styles.typeOptionIdle]}
                  android_ripple={{ color: SF.cream2 }}
                  onPress={() => {
                    if (!selected) tapHaptic();
                    setForm({ ...form, sellerType: option.value as SellerType });
                  }}
                  accessibilityRole="radio"
                  accessibilityState={{ selected, checked: selected }}
                  accessibilityLabel={option.label}
                >
                  <MaterialCommunityIcons name={option.icon} size={22} color={SF.awning} />
                  <Text style={styles.typeOptionText}>{option.label}</Text>
                  <MaterialCommunityIcons
                    name={selected ? 'radiobox-marked' : 'radiobox-blank'}
                    size={22}
                    color={selected ? SF.awning : SF.ink2}
                  />
                </Pressable>
              );
            })}
          </View>

          <KycTextField
            label={translations.yearsInBusiness}
            value={form.yearsInBusiness}
            onChangeText={(value) => setForm({ ...form, yearsInBusiness: value.replace(/[^0-9]/g, '') })}
            keyboardType="number-pad"
            error={errors.yearsInBusiness}
            icon="calendar-outline"
          />

          <KycTextField
            label={translations.registrationNumber}
            value={form.registrationNumber}
            onChangeText={(value) => setForm({ ...form, registrationNumber: value })}
            error={errors.registrationNumber}
            icon="file-certificate-outline"
          />

          <KycTextField
            label={translations.gstNumber}
            value={form.gstNumber}
            onChangeText={(value) => setForm({ ...form, gstNumber: value.toUpperCase() })}
            error={errors.gstNumber}
            autoCapitalize="characters"
            icon="bank-outline"
          />

          <KycTextField
            label={translations.businessDescription}
            value={form.description}
            onChangeText={(value) => setForm({ ...form, description: value })}
            placeholder={translations.businessDescriptionPlaceholder}
            multiline
            numberOfLines={3}
          />
        </View>

        <View style={styles.separator} />

        <View style={styles.section}>
          <DisplayText style={styles.sectionTitle} accessibilityRole="header">{translations.businessAddress}</DisplayText>

          <KycTextField
            label={translations.streetAddress}
            value={form.address.street}
            onChangeText={(value) => setForm({
              ...form,
              address: { ...form.address, street: value }
            })}
            multiline
            numberOfLines={2}
            icon="map-marker-outline"
          />

          <View style={styles.row}>
            <KycTextField
              label={translations.city}
              value={form.address.city}
              onChangeText={(value) => setForm({
                ...form,
                address: { ...form.address, city: value }
              })}
              containerStyle={styles.halfInput}
            />
            <KycTextField
              label={translations.state}
              value={form.address.state}
              onChangeText={(value) => setForm({
                ...form,
                address: { ...form.address, state: value }
              })}
              containerStyle={styles.halfInput}
            />
          </View>

          <KycTextField
            label={translations.pincode}
            value={form.address.pincode}
            onChangeText={(value) => setForm({
              ...form,
              address: { ...form.address, pincode: value.replace(/[^0-9]/g, '') }
            })}
            keyboardType="number-pad"
            maxLength={6}
            error={errors.address}
            icon="mailbox-outline"
          />
        </View>

        <View style={styles.separator} />

        <View style={styles.section}>
          <DocumentUpload
            type="shop_photo"
            title={translations.shopPhoto}
            description={translations.shopPhotoDescription}
            takePhotoText={translations.takePhoto}
            chooseFileText={translations.chooseFile}
            required
            onUpload={async (doc) => {
              try {
                console.log('Document uploaded:', doc);
                setForm(prev => ({
                  ...prev,
                  imageUrl: doc.uri
                }));
                setImageUploaded(true);
                setErrors(prev => {
                  const newErrors = { ...prev };
                  delete newErrors.imageUrl;
                  return newErrors;
                });
              } catch (err) {
                console.error('Error updating image URL in form:', err);
              }
            }}
          />
          {errors.imageUrl ? (
            <Text style={styles.fieldError} accessibilityLiveRegion="polite">{errors.imageUrl}</Text>
          ) : null}
        </View>
      </ScrollView>

      {/* Sticky Submit, with the error banner right above it. */}
      <View style={[styles.bottomBar, { paddingBottom: insets.bottom + SPACE.md }]}>
        {submitError ? (
          <View style={styles.submitErrorBanner} accessibilityLiveRegion="polite">
            <MaterialCommunityIcons name="alert-circle-outline" size={22} color={SF.danger} style={styles.bannerIcon} />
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
  shopOwnerBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACE.md,
    marginHorizontal: SPACE.lg,
    marginTop: SPACE.lg,
    paddingHorizontal: SPACE.md,
    paddingVertical: SPACE.md,
    minHeight: 64,
    borderRadius: RADIUS.lg,
    backgroundColor: SF.cream,
    overflow: 'hidden',
  },
  shopOwnerText: {
    flex: 1,
  },
  shopOwnerQuestion: {
    fontSize: 15,
    lineHeight: 21,
    color: SF.ink,
  },
  shopOwnerLink: {
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '700',
    color: SF.awning,
    marginTop: 2,
  },
  intro: {
    paddingHorizontal: SPACE.lg,
    paddingTop: SPACE.lg,
    paddingBottom: SPACE.xs,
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
  label: {
    ...TYPE.label,
    color: SF.cocoa,
    marginBottom: 6,
  },
  sellerType: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: SPACE.sm,
    marginBottom: SPACE.lg,
  },
  typeOption: {
    flexGrow: 1,
    flexBasis: 140,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACE.sm,
    minHeight: 56,
    paddingHorizontal: SPACE.md,
    paddingVertical: SPACE.sm,
    borderRadius: RADIUS.lg,
    overflow: 'hidden',
  },
  typeOptionIdle: {
    backgroundColor: SF.paper,
    borderWidth: 1.5,
    borderColor: SF.line,
  },
  typeOptionSelected: {
    backgroundColor: SF.cream,
    borderWidth: 2,
    borderColor: SF.awning,
  },
  typeOptionText: {
    flex: 1,
    fontSize: 16,
    lineHeight: 21,
    fontWeight: '600',
    color: SF.cocoa,
  },
  row: {
    flexDirection: 'row',
    gap: SPACE.md,
  },
  halfInput: {
    flex: 1,
  },
  fieldError: {
    fontSize: 14,
    lineHeight: 19,
    color: SF.danger,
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
  bannerIcon: {
    marginRight: SPACE.sm,
    marginTop: 1,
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
