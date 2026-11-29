import React from 'react';
import { useEffect, useState, useRef, useCallback } from 'react';
import { View, Text, StyleSheet, ScrollView, BackHandler, Alert, Pressable, ActivityIndicator } from 'react-native';
import { Menu } from 'react-native-paper';
import { useRouter } from 'expo-router';
import { useFocusEffect } from '@react-navigation/native';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useEdgeToEdge } from '../../../utils/android15EdgeToEdge';
import { SystemStatusBar } from '../../../components/SystemStatusBar';
import { useInstantTranslation } from '../../../hooks/useInstantTranslation';
import { userFacingError, withTimeout } from '../../../utils/userFacingError';
import { RADIUS, SF, SPACE, TYPE } from '../../../constants/shopfront';
import { DisplayText } from '../../../components/shopfront/DisplayText';
import { tapHaptic } from '../../../utils/haptics';
import {
  FormField,
  GroupTitle,
  NAV_CLEARANCE,
  PrimaryButton,
  ROW_RIPPLE,
  RowDivider,
  SecondaryButton,
  SectionBand,
  ShopHeader,
  TaskHeader,
} from '../../../components/settings/AccountUI';
import { supabase } from '../../../services/supabase/supabase';
import { useAuthStore } from '../../../store/auth';
import { PRODUCT_CATEGORIES } from '../../../constants/categories';
// PayToWholesalerSection is not shown: it led to /(main)/credit/payment, which
// does not exist yet. Show it again once a real pay-to-wholesaler flow is built.
import { ActiveCreditsDisplay } from '../../../components/credit';

interface LoanApplicationForm {
  product_type: string;
  business_type: string;
  gstin: string;
  pan: string;
  avg_monthly_sales: string;
  inventory_turnover_days: string;
  requested_amount: string;
  tenure_value: string;
  tenure_unit: 'days' | 'months';
  repayment_frequency: 'daily' | 'weekly' | 'biweekly' | 'monthly';
}

interface LoanApplication {
  id: string;
  request_id: string;
  product_type: string;
  business_type: string;
  requested_amount: number;
  tenure_months: number;
  tenure_unit?: string;
  repayment_frequency: string;
  status: 'draft' | 'submitted' | 'underwriting' | 'approved' | 'rejected' | 'disbursed';
  created_at: string;
  updated_at: string;
}

// Module-level so useInstantTranslation gets a stable object. Bundled
// translations live in constants/translations/account.ts.
const LOAN_TEXTS = {
  loansCredit: 'Loans & Credit',
  quickLoans: 'Quick Loans',
  getInstantApproval: 'Money for your shop when you need it',
  loanPlatformDescription: 'Apply for a small business loan for your shop. Our team checks your application and contacts you.',
  quickBusinessLoans: 'Quick business loans with fast approval',
  flexibleRepayment: 'Pay back daily, weekly or monthly',
  competitiveRates: 'Low interest, starting from 12% per year',
  minimalDocumentation: 'Few documents: only Aadhaar and PAN needed',
  applyForLoan: 'Apply for Loan',
  interestSubmitted: 'Your loan application has been sent.',
  error: 'Error',
  success: 'Success',
  submitFailed: 'Could not send your loan application. Please try again.',

  // Form fields
  productType: 'What do you sell?',
  productTypeRequired: 'Please choose what you sell',
  businessType: 'Type of business',
  businessTypeRequired: 'Please choose your type of business',
  gstin: 'GST number (optional)',
  gstinHint: 'The 15-letter number on your GST certificate. Leave empty if you have none.',
  pan: 'PAN',
  panHint: 'The 10-letter number on your PAN card, like ABCDE1234F.',
  panRequired: 'Please enter your PAN',
  panInvalid: 'Please enter a valid PAN (e.g., ABCDE1234F)',
  avgMonthlySales: 'Your sales in a month (₹)',
  avgMonthlySalesRequired: 'Please enter your sales in a month',
  inventoryTurnoverDays: 'Days to sell your stock (optional)',
  inventoryTurnoverHint: 'About how many days new stock stays in your shop before it is sold.',
  requestedAmount: 'Loan amount you need (₹)',
  requestedAmountRequired: 'Please enter the loan amount you need',
  tenureMonthsRequired: 'Please enter how long you need to pay back',
  tenureHint: 'How long you need to pay back the loan.',
  repaymentFrequency: 'How often will you pay?',
  daily: 'Daily',
  weekly: 'Weekly',
  biweekly: 'Every 2 weeks',
  monthly: 'Monthly',
  tenureDays: 'Days',
  tenureMonths: 'Months',
  tenureValue: 'Time to pay back',
  tenureUnit: 'Days or months',
  selectProductType: 'Choose what you sell',
  selectBusinessType: 'Choose type of business',
  submitApplication: 'Submit Application',
  myApplications: 'My Loan Applications',
  applicationId: 'Application ID',
  amount: 'Amount',
  tenure: 'Time to pay back',
  months: 'months',
  days: 'days',
  appliedOn: 'Applied on',
  statusDraft: 'Sent',
  statusSubmitted: 'Submitted',
  statusUnderwriting: 'Under Review',
  statusApproved: 'Approved',
  statusRejected: 'Rejected',
  statusDisbursed: 'Money sent',
  cancel: 'Cancel',
  back: 'Back',
  retry: 'Retry',
  loginRequired: 'Please log in to apply for a loan',
  kycRequired: 'KYC Verification Required',
  kycNotSubmitted: 'Please upload your KYC documents before applying for a loan.',
  completeKyc: 'Complete KYC',
  viewKyc: 'View KYC',
  kycUnderReviewTitle: 'KYC Under Review',
  kycPending: 'We are checking your KYC documents. This takes 1–2 days. You can apply for a loan after your KYC is verified.',
  checkingKyc: 'Checking KYC status...',
  checking: 'Checking...',
  failedToCheckKyc: 'Could not check your KYC status. Please try again.',
  loadingApplications: 'Loading applications...',
  failedToLoadApplications: 'Could not load your loan applications. Please try again.',
  enterValidAmount: 'Please enter a valid amount',
  enterValidNumber: 'Please enter a valid number',
  tenureMinDays: 'Must be at least 1 day',
  tenureMinMonths: 'Must be at least 1 month',
  ok: 'OK',
  // Product type labels
  groceries: 'Groceries',
  beverages: 'Beverages',
  snacks: 'Snacks & Packaged Foods',
  household: 'Household Care',
  personalCare: 'Personal Care',
  // Business type labels
  retailer: 'Retailer',
  wholesaler: 'Wholesaler',
  manufacturer: 'Manufacturer',
  distributor: 'Distributor',
  importer: 'Importer',
  exporter: 'Exporter',
  trader: 'Trader',
  other: 'Other',
  // KYC info
  kycAutoFilled: 'Filled in from your profile',
};

type LoanTextKey = keyof typeof LOAN_TEXTS;

/**
 * KYC state for the loan gate. profiles.kyc_status is a boolean (true =
 * verified). When it is not verified but all three documents are uploaded,
 * the documents are waiting for our team to check them.
 */
type LoanKycState = 'verified' | 'under_review' | 'not_submitted' | 'error';

export default function Loans() {
  const router = useRouter();
  const user = useAuthStore((state) => state.user);
  const { insets } = useEdgeToEdge({ statusBarStyle: 'dark' });
  const [showForm, setShowForm] = useState(false);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [kycStatus, setKycStatus] = useState<LoanKycState | null>(null);
  const [kycErrorMessage, setKycErrorMessage] = useState('');
  const [applicationsError, setApplicationsError] = useState<string | null>(null);
  const [checkingKyc, setCheckingKyc] = useState(false);
  const [productTypeMenuVisible, setProductTypeMenuVisible] = useState(false);
  const [businessTypeMenuVisible, setBusinessTypeMenuVisible] = useState(false);
  const [productTypeAnchor, setProductTypeAnchor] = useState({ x: 0, y: 0 });
  const [businessTypeAnchor, setBusinessTypeAnchor] = useState({ x: 0, y: 0 });
  const productTypeAnchorRef = useRef<View>(null);
  const businessTypeAnchorRef = useRef<View>(null);
  const [loanApplications, setLoanApplications] = useState<LoanApplication[]>([]);
  const [loadingApplications, setLoadingApplications] = useState(false);

  const [form, setForm] = useState<LoanApplicationForm>({
    product_type: '',
    business_type: '',
    gstin: '',
    pan: '',
    avg_monthly_sales: '',
    inventory_turnover_days: '',
    requested_amount: '',
    tenure_value: '',
    tenure_unit: 'months',
    repayment_frequency: 'monthly',
  });

  const [kycData, setKycData] = useState<{
    business_name?: string;
    owner_name?: string;
    gstin?: string;
    pan?: string;
    business_address?: string;
    pincode?: string;
  } | null>(null);

  const [errors, setErrors] = useState<Partial<Record<keyof LoanApplicationForm | 'tenure_value', string>>>({});

  const { t: translated } = useInstantTranslation(LOAN_TEXTS);
  const t = (key: LoanTextKey): string => translated[key] || LOAN_TEXTS[key] || key;

  // Product type options from categories (with translation) - memoized to update when translations change
  // Explicitly ensure useMemo is available (prevents production build issues)
  const productTypeOptions = React.useMemo(() => {
    const productTypeMap: Record<string, string> = {
      groceries: 'groceries',
      beverages: 'beverages',
      snacks: 'snacks',
      household: 'household',
      'personal-care': 'personalCare',
    };
    return PRODUCT_CATEGORIES.map(cat => ({
      value: cat.id,
      label: productTypeMap[cat.id] ? t(productTypeMap[cat.id] as LoanTextKey) : cat.name,
    }));
  }, [translated]);

  // Business type options (with translation) - memoized to update when translations change
  // Explicitly use React.useMemo to prevent production build issues
  const businessTypeOptions = React.useMemo(() => {
    return [
      { value: 'retailer', label: t('retailer') },
      { value: 'wholesaler', label: t('wholesaler') },
      { value: 'manufacturer', label: t('manufacturer') },
      { value: 'distributor', label: t('distributor') },
      { value: 'importer', label: t('importer') },
      { value: 'exporter', label: t('exporter') },
      { value: 'trader', label: t('trader') },
      { value: 'other', label: t('other') },
    ];
  }, [translated]);

  // Check KYC status. Returns the new state so the Apply button can act on it.
  const checkKycStatus = useCallback(async (): Promise<LoanKycState | null> => {
    if (!user?.id) {
      setKycStatus(null);
      return null;
    }

    setCheckingKyc(true);
    try {
      const { data: profile, error } = await withTimeout(
        supabase
          .from('profiles')
          .select('kyc_status, id_proof, address_proof, business_proof')
          .eq('id', user.id)
          .single(),
        15000
      );
      if (error) throw error;

      let next: LoanKycState;
      if (profile?.kyc_status === true) {
        next = 'verified';
      } else if (profile?.id_proof && profile?.address_proof && profile?.business_proof) {
        next = 'under_review';
      } else {
        next = 'not_submitted';
      }
      setKycStatus(next);
      return next;
    } catch (error) {
      // A failed check is not the same as "not submitted": show an error with Retry.
      console.error('Error checking KYC status:', error);
      setKycStatus('error');
      setKycErrorMessage(userFacingError(error, LOAN_TEXTS.failedToCheckKyc));
      return 'error';
    } finally {
      setCheckingKyc(false);
    }
  }, [user?.id]);

  useEffect(() => {
    checkKycStatus();
  }, [checkKycStatus]);

  // Fetch loan applications. A failed load shows an error with Retry, not an empty list.
  const fetchLoanApplications = useCallback(async () => {
    if (!user?.id) {
      setLoanApplications([]);
      return;
    }

    setLoadingApplications(true);
    setApplicationsError(null);
    try {
      const { data, error } = await withTimeout(
        supabase
          .from('loan_applications')
          .select('*')
          .eq('created_by', user.id)
          .order('created_at', { ascending: false }),
        15000
      );
      if (error) throw error;
      setLoanApplications(data || []);
    } catch (error) {
      console.error('Error fetching loan applications:', error);
      setApplicationsError(userFacingError(error, LOAN_TEXTS.failedToLoadApplications));
    } finally {
      setLoadingApplications(false);
    }
  }, [user?.id]);

  useEffect(() => {
    fetchLoanApplications();
  }, [fetchLoanApplications]);

  // Fetch retailer KYC data when form is shown
  useEffect(() => {
    const fetchKycData = async () => {
      if (!showForm || !user?.id) return;

      // Don't fetch if KYC is not verified
      if (kycStatus !== 'verified') {
        return;
      }

      try {
        setLoading(true);

        // Fetch profile with business_details
        // Auto-fill is optional: on a slow network give up and let the user type.
        const { data: profile, error: profileError } = await withTimeout(
          supabase
            .from('profiles')
            .select('business_details')
            .eq('id', user.id)
            .single(),
          10000
        );

        if (profileError) {
          console.error('Error fetching profile:', profileError);
        }

        // Fetch seller_details if exists (for sellers who are also retailers)
        // Note: seller_details may not have gst_number column, so we only fetch business_name, owner_name, address
        const { data: sellerDetails, error: sellerError } = await withTimeout(
          supabase
            .from('seller_details')
            .select('business_name, owner_name, address')
            .eq('user_id', user.id)
            .maybeSingle(),
          10000
        );

        if (sellerError && sellerError.code !== 'PGRST116') {
          console.error('Error fetching seller details:', sellerError);
        }

        // Extract KYC data from profile.business_details (primary source for retailers)
        const businessDetails = profile?.business_details || {};

        // Parse address from seller_details if it's JSONB
        let sellerAddress = '';
        if (sellerDetails?.address) {
          if (typeof sellerDetails.address === 'string') {
            sellerAddress = sellerDetails.address;
          } else if (typeof sellerDetails.address === 'object') {
            sellerAddress = sellerDetails.address.street ||
              sellerDetails.address.location_address ||
              JSON.stringify(sellerDetails.address);
          }
        }

        const extractedKyc: typeof kycData = {
          business_name: sellerDetails?.business_name || businessDetails?.shopName || '',
          owner_name: sellerDetails?.owner_name || businessDetails?.ownerName || '',
          gstin: businessDetails?.gstNumber || '', // GSTIN comes from business_details for retailers
          pan: '', // PAN is typically entered separately in loan form, not stored in KYC
          business_address: sellerAddress ||
            (typeof businessDetails?.address === 'string'
              ? businessDetails.address
              : (businessDetails?.address?.street || businessDetails?.address || '')),
          pincode: businessDetails?.pincode || '',
        };

        setKycData(extractedKyc);

        // Auto-fill form fields if KYC data exists
        if (extractedKyc.business_name || extractedKyc.owner_name || extractedKyc.gstin) {
          setForm(prev => ({
            ...prev,
            gstin: prev.gstin || extractedKyc.gstin || '',
            // Note: PAN might not be in business_details, so we don't auto-fill it
            // Business type and product type are user inputs, not from KYC
          }));
        }
      } catch (error) {
        console.error('Error fetching KYC data:', error);
      } finally {
        setLoading(false);
      }
    };

    fetchKycData();
  }, [showForm, user?.id, kycStatus]);

  // Handle back button navigation, only while Loans is the visible screen
  // (a screen opened on top of Loans handles its own Back).
  useFocusEffect(
    useCallback(() => {
      const backHandler = BackHandler.addEventListener('hardwareBackPress', () => {
        if (showForm) {
          setShowForm(false);
          return true;
        }
        if (router.canGoBack()) {
          router.back();
          return true;
        }
        router.replace('/(main)/home');
        return true;
      });
      return () => backHandler.remove();
    }, [router, showForm])
  );

  const validateForm = (): boolean => {
    const newErrors: Partial<Record<keyof LoanApplicationForm | 'tenure_value', string>> = {};

    if (!form.product_type.trim()) {
      newErrors.product_type = t('productTypeRequired');
    }
    if (!form.business_type.trim()) {
      newErrors.business_type = t('businessTypeRequired');
    }
    if (!form.pan.trim()) {
      newErrors.pan = t('panRequired');
    } else if (!/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/.test(form.pan.toUpperCase())) {
      newErrors.pan = t('panInvalid');
    }
    if (!form.avg_monthly_sales.trim()) {
      newErrors.avg_monthly_sales = t('avgMonthlySalesRequired');
    } else if (isNaN(parseFloat(form.avg_monthly_sales)) || parseFloat(form.avg_monthly_sales) <= 0) {
      newErrors.avg_monthly_sales = t('enterValidAmount');
    }
    // Optional (loan_applications.inventory_turnover_days is nullable).
    if (form.inventory_turnover_days.trim() && isNaN(parseInt(form.inventory_turnover_days)) || parseInt(form.inventory_turnover_days) < 0) {
      newErrors.inventory_turnover_days = t('enterValidNumber');
    }
    if (!form.requested_amount.trim()) {
      newErrors.requested_amount = t('requestedAmountRequired');
    } else if (isNaN(parseFloat(form.requested_amount)) || parseFloat(form.requested_amount) <= 0) {
      newErrors.requested_amount = t('enterValidAmount');
    }
    if (!form.tenure_value.trim()) {
      newErrors.tenure_value = t('tenureMonthsRequired');
    } else if (isNaN(parseInt(form.tenure_value)) || parseInt(form.tenure_value) <= 0) {
      newErrors.tenure_value = t('enterValidNumber');
    } else if (form.tenure_unit === 'days' && parseInt(form.tenure_value) < 1) {
      newErrors.tenure_value = t('tenureMinDays');
    } else if (form.tenure_unit === 'months' && parseInt(form.tenure_value) < 1) {
      newErrors.tenure_value = t('tenureMinMonths');
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleSubmit = async () => {
    if (!validateForm()) return;

    if (!user?.id) {
      Alert.alert(t('error'), t('loginRequired'));
      return;
    }

    // Check KYC status before submitting
    if (kycStatus !== 'verified') {
      // The form branch below shows the KYC message (not submitted, under
      // review, or check failed) with the right button.
      setShowForm(true);
      return;
    }

    setSubmitting(true);
    try {
      // Generate a unique request_id
      const request_id = `LOAN-${Date.now()}-${Math.random().toString(36).substr(2, 9).toUpperCase()}`;

      // Convert tenure to months for storage (if in days, convert to approximate months)
      let tenure_months: number;
      if (form.tenure_unit === 'days') {
        // Convert days to months (approximate: 30 days = 1 month)
        tenure_months = Math.ceil(parseInt(form.tenure_value) / 30);
      } else {
        tenure_months = parseInt(form.tenure_value);
      }

      const applicationData = {
        request_id,
        product_type: form.product_type.trim(),
        business_type: form.business_type.trim(),
        gstin: form.gstin.trim() || null,
        pan: form.pan.toUpperCase().trim(),
        avg_monthly_sales: parseFloat(form.avg_monthly_sales),
        inventory_turnover_days: form.inventory_turnover_days.trim()
          ? parseInt(form.inventory_turnover_days)
          : null,
        requested_amount: parseFloat(form.requested_amount),
        tenure_months,
        tenure_unit: form.tenure_unit,
        repayment_frequency: form.repayment_frequency,
        // Store KYC data that was auto-fetched
        kyc_business_name: kycData?.business_name || null,
        kyc_owner_name: kycData?.owner_name || null,
        kyc_gstin: kycData?.gstin || null,
        kyc_pan: kycData?.pan || null,
        kyc_business_address: kycData?.business_address || null,
        kyc_pincode: kycData?.pincode || null,
        status: 'draft',
        created_by: user.id,
      };

      const { error } = await withTimeout(
        supabase
          .from('loan_applications')
          .insert(applicationData),
        20000
      );

      if (error) {
        console.error('Error submitting loan application:', error);
        throw error;
      }

      Alert.alert(
        t('success'),
        t('interestSubmitted'),
        [
          {
            text: t('ok'),
            onPress: async () => {
              setShowForm(false);
              // Reset form
              setForm({
                product_type: '',
                business_type: '',
                gstin: '',
                pan: '',
                avg_monthly_sales: '',
                inventory_turnover_days: '',
                requested_amount: '',
                tenure_value: '',
                tenure_unit: 'months',
                repayment_frequency: 'monthly',
              });
              // Refresh loan applications list
              fetchLoanApplications();
              setKycData(null);
              setErrors({});
            },
          },
        ]
      );
    } catch (error) {
      console.error('Error submitting loan application:', error);
      Alert.alert(t('error'), userFacingError(error, LOAN_TEXTS.submitFailed));
    } finally {
      setSubmitting(false);
    }
  };

  // Shopfront tab header: saffron + awning. The (main) layout pads this screen
  // by the status bar; the header pulls up into it and pads itself back.
  const tabHeader = (
    <ShopHeader title={t('loansCredit')} subtitle={t('getInstantApproval')} topInset={insets.top} />
  );

  // Two-option / four-option choice chips (replace SegmentedButtons).
  const renderChoices = <V extends string>(
    value: V,
    options: { value: V; label: string }[],
    onChange: (value: V) => void,
    label: string
  ) => (
    <View style={styles.choiceRow} accessibilityRole="radiogroup" accessibilityLabel={label}>
      {options.map((option) => {
        const selected = value === option.value;
        return (
          <Pressable
            key={option.value}
            onPress={() => {
              tapHaptic();
              onChange(option.value);
            }}
            style={[styles.choice, options.length > 2 && styles.choiceWide, selected && styles.choiceSelected]}
            android_ripple={ROW_RIPPLE}
            accessibilityRole="radio"
            accessibilityState={{ selected, checked: selected }}
          >
            <Text style={[styles.choiceText, selected && styles.choiceTextSelected]}>{option.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );

  // Dropdown field that looks like the other inputs (label above, 56dp, line border).
  const renderDropdown = (
    label: string,
    value: string,
    placeholder: string,
    visible: boolean,
    setVisible: (v: boolean) => void,
    options: { value: string; label: string }[],
    onSelect: (value: string) => void,
    error: string | undefined,
    anchorRef: React.RefObject<View | null>
  ) => (
    <View style={styles.field}>
      <Text style={styles.label}>
        {label} <Text style={styles.required}>*</Text>
      </Text>
      <View ref={anchorRef} collapsable={false}>
        <Menu
          visible={visible}
          onDismiss={() => setVisible(false)}
          anchor={
            <Pressable
              onPress={() => setVisible(true)}
              style={[
                styles.dropdownContainer,
                visible && styles.dropdownOpen,
                !!error && styles.dropdownError,
              ]}
              android_ripple={ROW_RIPPLE}
              accessibilityRole="button"
              accessibilityLabel={`${label}, ${value ? options.find((opt) => opt.value === value)?.label || value : placeholder}`}
              accessibilityState={{ expanded: visible }}
            >
              <Text style={[styles.dropdownText, !value && styles.dropdownPlaceholder]}>
                {value ? options.find((opt) => opt.value === value)?.label || value : placeholder}
              </Text>
              <MaterialCommunityIcons name={visible ? 'chevron-up' : 'chevron-down'} size={24} color={SF.ink2} />
            </Pressable>
          }
          contentStyle={styles.menuContent}
          style={styles.menuWrapper}
        >
          {options.map((option) => (
            <Menu.Item
              key={option.value}
              onPress={() => onSelect(option.value)}
              title={option.label}
              titleStyle={[styles.menuItemText, option.value === value && styles.menuItemTextSelected]}
              style={styles.menuItem}
            />
          ))}
        </Menu>
      </View>
      {error ? <Text style={styles.errorHelper}>{error}</Text> : null}
    </View>
  );

  if (loading) {
    return (
      <View style={[styles.safeArea, { marginTop: -insets.top }]}>
        {tabHeader}
        <View style={styles.centerContent}>
          <ActivityIndicator size="large" color={SF.awning} />
        </View>
      </View>
    );
  }

  if (showForm) {
    // Show the KYC message if KYC is not verified: still checking, check
    // failed (error + Retry), documents under review, or not submitted.
    if (kycStatus !== 'verified') {
      const isUnderReview = kycStatus === 'under_review';
      const isError = kycStatus === 'error';
      const title = isError ? t('error') : isUnderReview ? t('kycUnderReviewTitle') : t('kycRequired');
      const message = checkingKyc
        ? t('checkingKyc')
        : isError
          ? kycErrorMessage || t('failedToCheckKyc')
          : isUnderReview
            ? t('kycPending')
            : t('kycNotSubmitted');
      return (
        <View style={styles.safeArea}>
          <TaskHeader title={t('applyForLoan')} onBack={() => setShowForm(false)} backLabel={t('back')} />
          <ScrollView
            style={styles.scrollView}
            contentContainerStyle={[styles.scrollContent, styles.kycMessageContent]}
            showsVerticalScrollIndicator={false}
          >
            <View style={[styles.kycMessageWell, isError && styles.kycMessageWellError]}>
              <Ionicons
                name={isError ? 'alert-circle-outline' : isUnderReview ? 'time-outline' : 'document-text-outline'}
                size={34}
                color={isError ? SF.danger : SF.awning}
              />
            </View>
            <DisplayText style={styles.kycMessageTitle}>
              {title}
            </DisplayText>
            <Text style={styles.kycMessageText}>
              {message}
            </Text>
            {checkingKyc && (
              <ActivityIndicator size="large" color={SF.awning} style={styles.kycMessageIcon} />
            )}
            {!checkingKyc && isError && (
              <PrimaryButton
                label={t('retry')}
                onPress={async () => {
                  const next = await checkKycStatus();
                  if (next === 'verified') setShowForm(true);
                }}
                style={styles.kycButton}
              />
            )}
            {!checkingKyc && !isError && (
              <PrimaryButton
                label={isUnderReview ? t('viewKyc') : t('completeKyc')}
                onPress={() => {
                  setShowForm(false);
                  router.push('/(main)/kyc');
                }}
                style={styles.kycButton}
              />
            )}
            <SecondaryButton
              label={t('back')}
              onPress={() => setShowForm(false)}
              style={styles.kycButton}
            />
          </ScrollView>
        </View>
      );
    }

    return (
      <View style={styles.safeArea}>
        <TaskHeader title={t('applyForLoan')} onBack={() => setShowForm(false)} backLabel={t('back')} />
        <ScrollView
          style={styles.scrollView}
          contentContainerStyle={[styles.scrollContent, styles.formContent]}
          showsVerticalScrollIndicator={true}
          keyboardShouldPersistTaps="handled"
        >
          {/* Product Type Dropdown */}
          {renderDropdown(
            t('productType'),
            form.product_type,
            t('selectProductType'),
            productTypeMenuVisible,
            setProductTypeMenuVisible,
            productTypeOptions,
            (value) => {
              setForm({ ...form, product_type: value });
              setProductTypeMenuVisible(false);
              // Clear error when selection is made
              if (errors.product_type) {
                setErrors((prev) => ({ ...prev, product_type: undefined }));
              }
            },
            errors.product_type,
            productTypeAnchorRef
          )}

          {/* Business Type Dropdown */}
          {renderDropdown(
            t('businessType'),
            form.business_type,
            t('selectBusinessType'),
            businessTypeMenuVisible,
            setBusinessTypeMenuVisible,
            businessTypeOptions,
            (value) => {
              setForm({ ...form, business_type: value });
              setBusinessTypeMenuVisible(false);
              // Clear error when selection is made
              if (errors.business_type) {
                setErrors((prev) => ({ ...prev, business_type: undefined }));
              }
            },
            errors.business_type,
            businessTypeAnchorRef
          )}

          {kycData && (kycData.business_name || kycData.owner_name || kycData.gstin) && (
            <View style={styles.kycInfoCard}>
              <MaterialCommunityIcons name="check-circle-outline" size={20} color={SF.save} />
              <Text style={styles.kycInfoText}>{t('kycAutoFilled')}</Text>
            </View>
          )}

          <FormField
            label={t('gstin')}
            value={form.gstin}
            onChangeText={(text) => setForm({ ...form, gstin: text.toUpperCase() })}
            error={errors.gstin}
            helper={t('gstinHint')}
            maxLength={15}
            autoCapitalize="characters"
          />

          <FormField
            label={`${t('pan')} *`}
            accessibilityLabel={t('pan')}
            value={form.pan}
            onChangeText={(text) => setForm({ ...form, pan: text.toUpperCase() })}
            error={errors.pan}
            helper={t('panHint')}
            maxLength={10}
            autoCapitalize="characters"
          />

          <FormField
            label={`${t('avgMonthlySales')} *`}
            accessibilityLabel={t('avgMonthlySales')}
            value={form.avg_monthly_sales}
            onChangeText={(text) => setForm({ ...form, avg_monthly_sales: text.replace(/[^0-9.]/g, '') })}
            keyboardType="decimal-pad"
            error={errors.avg_monthly_sales}
          />

          <FormField
            label={t('inventoryTurnoverDays')}
            value={form.inventory_turnover_days}
            onChangeText={(text) => setForm({ ...form, inventory_turnover_days: text.replace(/[^0-9]/g, '') })}
            keyboardType="number-pad"
            error={errors.inventory_turnover_days}
            helper={t('inventoryTurnoverHint')}
          />

          <FormField
            label={`${t('requestedAmount')} *`}
            accessibilityLabel={t('requestedAmount')}
            value={form.requested_amount}
            onChangeText={(text) => setForm({ ...form, requested_amount: text.replace(/[^0-9.]/g, '') })}
            keyboardType="decimal-pad"
            error={errors.requested_amount}
          />

          <View style={styles.tenureContainer}>
            <FormField
              label={`${t('tenureValue')} *`}
              accessibilityLabel={t('tenureValue')}
              value={form.tenure_value}
              onChangeText={(text) => setForm({ ...form, tenure_value: text.replace(/[^0-9]/g, '') })}
              keyboardType="number-pad"
              error={errors.tenure_value}
              helper={t('tenureHint')}
              containerStyle={styles.tenureField}
            />
            <Text style={styles.segmentLabel}>
              {t('tenureUnit')}
            </Text>
            {renderChoices(
              form.tenure_unit,
              [
                { value: 'days', label: t('tenureDays') },
                { value: 'months', label: t('tenureMonths') },
              ],
              (value) => setForm({ ...form, tenure_unit: value }),
              t('tenureUnit')
            )}
          </View>

          <View style={styles.segmentContainer}>
            <Text style={styles.segmentLabel}>
              {t('repaymentFrequency')}
            </Text>
            {renderChoices(
              form.repayment_frequency,
              [
                { value: 'daily', label: t('daily') },
                { value: 'weekly', label: t('weekly') },
                { value: 'biweekly', label: t('biweekly') },
                { value: 'monthly', label: t('monthly') },
              ],
              (value) => setForm({ ...form, repayment_frequency: value }),
              t('repaymentFrequency')
            )}
          </View>

          <View style={styles.buttonContainer}>
            <SecondaryButton
              label={t('cancel')}
              onPress={() => setShowForm(false)}
              disabled={submitting}
              style={styles.button}
            />
            <PrimaryButton
              label={t('submitApplication')}
              onPress={handleSubmit}
              loading={submitting}
              disabled={submitting}
              style={[styles.button, styles.submitButton]}
            />
          </View>
        </ScrollView>
      </View>
    );
  }

  // Helper functions for status and formatting
  const getStatusColor = (status: LoanApplication['status']) => {
    switch (status) {
      // Text colour on the light chip (>= 4.5:1)
      case 'approved': return SF.save;
      case 'rejected': return SF.danger;
      case 'disbursed': return SF.save;
      case 'underwriting': return SF.awning;
      case 'submitted': return SF.awning;
      default: return SF.ink2;
    }
  };

  const getStatusText = (status: LoanApplication['status']) => {
    const map: Record<string, LoanTextKey> = {
      draft: 'statusDraft',
      submitted: 'statusSubmitted',
      underwriting: 'statusUnderwriting',
      approved: 'statusApproved',
      rejected: 'statusRejected',
      disbursed: 'statusDisbursed',
    };
    return map[status] ? t(map[status]) : status;
  };

  const formatDate = (dateString: string) => {
    return new Date(dateString).toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  };

  const features: { icon: React.ComponentProps<typeof Ionicons>['name']; text: string }[] = [
    { icon: 'flash-outline', text: t('quickBusinessLoans') },
    { icon: 'calendar-outline', text: t('flexibleRepayment') },
    { icon: 'trending-up-outline', text: t('competitiveRates') },
    { icon: 'document-text-outline', text: t('minimalDocumentation') },
  ];

  return (
    <View style={[styles.safeArea, { marginTop: -insets.top }]}>
      <SystemStatusBar style="dark" />
      {tabHeader}
      <ScrollView contentContainerStyle={styles.mainContent}>
        <View style={styles.hero}>
          <View style={styles.heroHeader}>
            <View style={styles.heroIconContainer}>
              <Ionicons name="cash-outline" size={26} color={SF.awning} />
            </View>
            <View style={styles.heroHeaderText}>
              <DisplayText style={styles.heroTitle}>{t('quickLoans')}</DisplayText>
              <Text style={styles.heroDescription}>
                {t('loanPlatformDescription')}
              </Text>
            </View>
          </View>

          <View style={styles.featuresList}>
            {features.map((feature) => (
              <View key={feature.icon} style={styles.featureRow}>
                <Ionicons name={feature.icon} size={20} color={SF.awning} />
                <Text style={styles.featureText}>{feature.text}</Text>
              </View>
            ))}
          </View>

          <PrimaryButton
            label={checkingKyc ? t('checking') : t('applyForLoan')}
            onPress={async () => {
              if (!user?.id) {
                Alert.alert(t('error'), t('loginRequired'));
                return;
              }
              // Always re-check, then open the form. If KYC is not verified the
              // form area shows why (not submitted / under review / check
              // failed with Retry) and a button to the KYC screen.
              await checkKycStatus();
              setShowForm(true);
            }}
            loading={checkingKyc}
            disabled={checkingKyc}
            style={styles.applyButton}
          />

          {kycStatus === 'under_review' && (
            <View style={styles.kycReviewBanner} accessibilityRole="alert">
              <Ionicons name="time-outline" size={22} color={SF.awning} />
              <View style={styles.kycReviewTextBox}>
                <Text style={styles.kycReviewTitle}>{t('kycUnderReviewTitle')}</Text>
                <Text style={styles.kycReviewText}>{t('kycPending')}</Text>
              </View>
            </View>
          )}
        </View>

        {/* Show existing loan applications */}
        {loadingApplications ? (
          <>
            <SectionBand />
            <View style={styles.loadingContainer}>
              <ActivityIndicator size="small" color={SF.awning} />
              <Text style={styles.loadingText}>{t('loadingApplications')}</Text>
            </View>
          </>
        ) : applicationsError ? (
          <>
            <SectionBand />
            <View style={styles.loadErrorBox}>
              <Text style={styles.loadErrorText}>{applicationsError}</Text>
              <PrimaryButton label={t('retry')} onPress={fetchLoanApplications} />
            </View>
          </>
        ) : loanApplications.length > 0 ? (
          <>
            <SectionBand />
            <GroupTitle>{t('myApplications')}</GroupTitle>
            {loanApplications.map((application, index) => (
              <View key={application.id}>
                <View style={styles.applicationRow}>
                  <View style={styles.cardHeader}>
                    <View style={styles.cardHeaderText}>
                      <Text style={styles.applicationIdLabel}>{t('applicationId')}</Text>
                      <Text style={styles.applicationIdValue}>{application.request_id}</Text>
                    </View>
                    <View style={[styles.statusBadge, (application.status === 'underwriting' || application.status === 'submitted') && styles.statusBadgeCream]}>
                      <Text style={[styles.statusText, { color: getStatusColor(application.status) }]}>{getStatusText(application.status)}</Text>
                    </View>
                  </View>

                  <View style={styles.cardRow}>
                    <View style={styles.cardColumn}>
                      <Text style={styles.cardLabel}>{t('amount')}</Text>
                      <DisplayText style={styles.cardAmount}>₹{application.requested_amount.toLocaleString('en-IN')}</DisplayText>
                    </View>
                    <View style={styles.cardColumn}>
                      <Text style={styles.cardLabel}>{t('tenure')}</Text>
                      <Text style={styles.cardValue}>
                        {/* tenure_months is always months (a days entry is saved rounded up to months). */}
                        {application.tenure_months} {t('months')}
                      </Text>
                    </View>
                    <View style={styles.cardColumn}>
                      <Text style={styles.cardLabel}>{t('appliedOn')}</Text>
                      <Text style={styles.cardValue}>{formatDate(application.created_at)}</Text>
                    </View>
                  </View>
                </View>
                {index < loanApplications.length - 1 && <RowDivider inset={SPACE.lg} />}
              </View>
            ))}
          </>
        ) : null}

        {/* "Pay to Wholesaler" (PayToWholesalerSection) is hidden: it opened
            /(main)/credit/payment, which does not exist yet. */}

        <SectionBand />
        {/* Active Credits Display - Requirements 4.8 */}
        <ActiveCreditsDisplay />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: SF.paper,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: SPACE.lg,
    paddingTop: SPACE.lg,
    paddingBottom: NAV_CLEARANCE,
  },
  mainContent: {
    // The awning hangs 13dp over the content; clear the floating nav + cart bar.
    paddingTop: 13,
    paddingBottom: NAV_CLEARANCE,
  },
  formContent: {
    paddingTop: SPACE.lg,
  },
  centerContent: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  // KYC gate
  kycMessageContent: {
    alignItems: 'center',
    paddingTop: SPACE.xl,
  },
  kycMessageWell: {
    width: 64,
    height: 64,
    borderRadius: RADIUS.xl,
    backgroundColor: SF.cream,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: SPACE.md,
  },
  kycMessageWellError: {
    backgroundColor: SF.wash,
  },
  kycMessageIcon: {
    marginVertical: SPACE.md,
  },
  kycMessageTitle: {
    fontSize: 21,
    lineHeight: 27,
    color: SF.cocoa,
    textAlign: 'center',
    marginBottom: SPACE.sm,
  },
  kycMessageText: {
    ...TYPE.body,
    color: SF.ink,
    textAlign: 'center',
    marginBottom: SPACE.lg,
  },
  kycButton: {
    alignSelf: 'stretch',
    marginBottom: SPACE.md,
  },
  // Form
  field: {
    marginBottom: SPACE.lg,
  },
  label: {
    ...TYPE.label,
    color: SF.cocoa,
    marginBottom: 6,
  },
  required: {
    color: SF.danger,
  },
  dropdownContainer: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: SF.paper,
    borderWidth: 1.5,
    borderColor: SF.line,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: SPACE.sm,
    overflow: 'hidden',
  },
  dropdownOpen: {
    borderColor: SF.awning,
  },
  dropdownError: {
    borderColor: SF.danger,
  },
  dropdownText: {
    ...TYPE.body,
    color: SF.cocoa,
    flex: 1,
    marginRight: SPACE.sm,
  },
  dropdownPlaceholder: {
    color: SF.ink2,
  },
  menuContent: {
    backgroundColor: SF.paper,
    borderRadius: RADIUS.md,
  },
  menuWrapper: {
    marginTop: 4,
  },
  menuItem: {
    minHeight: 48,
  },
  menuItemText: {
    ...TYPE.body,
    color: SF.cocoa,
  },
  menuItemTextSelected: {
    color: SF.awning,
    fontWeight: '700',
  },
  errorHelper: {
    ...TYPE.meta,
    color: SF.danger,
    marginTop: 6,
  },
  kycInfoCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: SF.wash,
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACE.md,
    paddingVertical: 10,
    marginBottom: SPACE.lg,
    gap: SPACE.sm,
  },
  kycInfoText: {
    ...TYPE.label,
    color: SF.save,
    flex: 1,
  },
  tenureContainer: {
    marginBottom: SPACE.lg,
  },
  tenureField: {
    marginBottom: SPACE.md,
  },
  segmentContainer: {
    marginBottom: SPACE.lg,
  },
  segmentLabel: {
    ...TYPE.label,
    color: SF.cocoa,
    marginBottom: SPACE.sm,
  },
  choiceRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: SPACE.sm,
  },
  choice: {
    flexGrow: 1,
    flexBasis: '40%',
    minHeight: 48,
    borderRadius: RADIUS.md,
    borderWidth: 1.5,
    borderColor: SF.line,
    backgroundColor: SF.paper,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACE.sm,
    paddingVertical: 6,
    overflow: 'hidden',
  },
  choiceWide: {
    flexBasis: '45%',
  },
  choiceSelected: {
    backgroundColor: SF.cream,
    borderColor: SF.awning,
    borderWidth: 2,
  },
  choiceText: {
    ...TYPE.label,
    color: SF.cocoa,
    textAlign: 'center',
  },
  choiceTextSelected: {
    color: SF.awning,
    fontWeight: '700',
  },
  buttonContainer: {
    flexDirection: 'row',
    gap: SPACE.md,
    marginTop: SPACE.sm,
  },
  button: {
    flex: 1,
  },
  submitButton: {
    flex: 1.6,
  },
  // Main
  hero: {
    paddingHorizontal: SPACE.lg,
    paddingTop: SPACE.lg,
    paddingBottom: SPACE.lg,
  },
  heroHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginBottom: SPACE.md,
  },
  heroIconContainer: {
    width: 48,
    height: 48,
    borderRadius: RADIUS.md,
    backgroundColor: SF.cream,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: SPACE.md,
  },
  heroHeaderText: {
    flex: 1,
  },
  heroTitle: {
    fontSize: 20,
    lineHeight: 26,
    color: SF.cocoa,
  },
  heroDescription: {
    ...TYPE.body,
    color: SF.ink,
    marginTop: 2,
  },
  featuresList: {
    gap: 10,
    marginBottom: SPACE.lg,
  },
  featureRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  featureText: {
    ...TYPE.body,
    color: SF.ink,
    flex: 1,
  },
  applyButton: {
    alignSelf: 'stretch',
  },
  kycReviewBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: SF.cream,
    borderRadius: RADIUS.md,
    padding: SPACE.md,
    marginTop: SPACE.md,
    gap: 10,
  },
  kycReviewTextBox: {
    flex: 1,
  },
  kycReviewTitle: {
    ...TYPE.bodyStrong,
    color: SF.cocoa,
  },
  kycReviewText: {
    ...TYPE.meta,
    color: SF.ink,
    marginTop: 2,
  },
  loadingContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: SPACE.xl,
    gap: SPACE.sm,
  },
  loadingText: {
    ...TYPE.body,
    color: SF.ink2,
  },
  loadErrorBox: {
    padding: SPACE.lg,
    gap: SPACE.md,
  },
  loadErrorText: {
    ...TYPE.body,
    color: SF.danger,
    textAlign: 'center',
  },
  applicationRow: {
    paddingHorizontal: SPACE.lg,
    paddingVertical: SPACE.md,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    marginBottom: SPACE.sm,
  },
  cardHeaderText: {
    flex: 1,
    marginRight: SPACE.sm,
  },
  applicationIdLabel: {
    ...TYPE.meta,
    color: SF.ink2,
  },
  applicationIdValue: {
    ...TYPE.bodyStrong,
    color: SF.cocoa,
  },
  statusBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: RADIUS.sm,
    backgroundColor: SF.wash,
    maxWidth: '50%',
  },
  statusBadgeCream: {
    backgroundColor: SF.cream,
  },
  statusText: {
    ...TYPE.label,
    fontSize: 14,
  },
  cardRow: {
    flexDirection: 'row',
    gap: SPACE.sm,
  },
  cardColumn: {
    flex: 1,
  },
  cardLabel: {
    ...TYPE.meta,
    color: SF.ink2,
  },
  cardAmount: {
    fontSize: 20,
    lineHeight: 25,
    color: SF.cocoa,
  },
  cardValue: {
    ...TYPE.bodyStrong,
    color: SF.cocoa,
  },
});
