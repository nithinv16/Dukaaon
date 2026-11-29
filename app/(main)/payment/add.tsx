import React, { useState, useEffect } from 'react';
import { View, StyleSheet, Text, Alert, ScrollView, KeyboardAvoidingView, Platform, Pressable } from 'react-native';
import { ActivityIndicator } from 'react-native-paper';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { SystemStatusBar } from '../../../components/SystemStatusBar';
import { usePaymentStore } from '../../../store/payment';
import { PaymentMethodType } from '../../../types/payment';
import { useAuthStore } from '../../../store/auth';
import { useInstantTranslation } from '../../../hooks/useInstantTranslation';
import { SF, RADIUS, SPACE, TYPE, MIN_TOUCH } from '../../../constants/shopfront';
import { DisplayText } from '../../../components/shopfront/DisplayText';
import { tapHaptic } from '../../../utils/haptics';
import { ScaledTextInput } from '../../../components/common/ScaledTextInput';

const TEXTS = {
  success: 'Success',
  paymentMethodAddedSuccessfully: 'Payment method added successfully',
  mustLogIn: 'Please log in again to add a payment method.',
  enterUpi: 'Please enter a valid UPI ID',
  upiAt: 'UPI ID must include @ symbol',
  enterCard: 'Please enter a valid card number',
  enterExpiry: 'Please enter a valid expiry date (MM/YY)',
  enterCvv: 'Please enter a valid CVV',
  enterName: 'Please enter the name on card',
  addFailed: 'Could not save this payment method. Please try again.',
  title: 'Add payment method',
  upi: 'UPI',
  card: 'Card',
  upiId: 'UPI ID',
  cardNumber: 'Card number',
  expiry: 'Expiry (MM/YY)',
  cvv: 'CVV',
  nameOnCard: 'Name on card',
  fullName: 'Full name',
  makeDefault: 'Make this my default payment method',
  isDefault: 'Default',
  setDefault: 'Set as default',
  save: 'Save payment method',
  back: 'Go back',
};

export default function AddPaymentMethodScreen() {
  const [paymentType, setPaymentType] = useState<PaymentMethodType>('upi');
  const [upiId, setUpiId] = useState('');
  const [cardNumber, setCardNumber] = useState('');
  const [expiry, setExpiry] = useState('');
  const [cvv, setCvv] = useState('');
  const [nameOnCard, setNameOnCard] = useState('');
  const [isDefault, setIsDefault] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  
  const addPaymentMethod = usePaymentStore(state => state.addPaymentMethod);
  const storeLoading = usePaymentStore(state => state.loading);
  const user = useAuthStore(state => state.user);
  const { t: translations } = useInstantTranslation(TEXTS);

  const handleSave = async () => {
    try {
      setError(null);
      setLoading(true);
      
      if (!user) {
        throw new Error(translations.mustLogIn);
      }
      
      // Generate a default title based on payment type
      const title = paymentType === 'upi' 
        ? `UPI - ${upiId}` 
        : `Card - ${cardNumber.slice(-4)}`;

      // Validate based on payment type
      if (paymentType === 'upi') {
        if (!upiId) {
          throw new Error(translations.enterUpi);
        }
        if (!upiId.includes('@')) {
          throw new Error(translations.upiAt);
        }
      } else if (paymentType === 'card') {
        if (!cardNumber || cardNumber.length < 16) {
          throw new Error(translations.enterCard);
        }
        if (!expiry || !expiry.includes('/')) {
          throw new Error(translations.enterExpiry);
        }
        if (!cvv || cvv.length < 3) {
          throw new Error(translations.enterCvv);
        }
        if (!nameOnCard) {
          throw new Error(translations.enterName);
        }
      }

      // Never store the full card number, expiry or CVV: only what is needed to
      // show the card in the list. Payments are taken by Razorpay, which asks for
      // the card itself.
      const details: any = paymentType === 'upi' 
        ? { upi_id: upiId }
        : { 
            name_on_card: nameOnCard,
            card_last4: cardNumber.replace(/\s+/g, '').slice(-4),
            card_brand: getCardBrand(cardNumber)
          };

      await addPaymentMethod({
        type: paymentType,
        title,
        is_default: isDefault,
        details
      });

      setLoading(false);
      Alert.alert(translations.success, translations.paymentMethodAddedSuccessfully);
      router.back();
    } catch (err: any) {
      setLoading(false);
      console.error('Error saving payment method:', err);
      // Validation messages above are already translated; anything else is not shown raw.
      const own = Object.values(translations).includes(err?.message);
      setError(own ? err.message : translations.addFailed);
    }
  };

  // Function to determine card brand based on first digits
  const getCardBrand = (number: string) => {
    const cleanedNumber = number.replace(/\s+/g, '');
    
    if (/^4/.test(cleanedNumber)) return 'Visa';
    if (/^5[1-5]/.test(cleanedNumber)) return 'Mastercard';
    if (/^3[47]/.test(cleanedNumber)) return 'American Express';
    if (/^6(?:011|5)/.test(cleanedNumber)) return 'Discover';
    
    return 'Unknown';
  };

  const formatCardNumber = (text: string) => {
    // Remove non-digits
    const cleaned = text.replace(/\D/g, '');
    // Add space after every 4 digits
    const formatted = cleaned.replace(/(\d{4})(?=\d)/g, '$1 ');
    // Limit to 19 characters (16 digits + 3 spaces)
    return formatted.substring(0, 19);
  };

  const formatExpiry = (text: string) => {
    // Remove non-digits
    const cleaned = text.replace(/\D/g, '');
    // Insert slash after first 2 digits
    if (cleaned.length >= 2) {
      return cleaned.substring(0, 2) + '/' + cleaned.substring(2, 4);
    }
    return cleaned;
  };

  const typeOptions: { value: PaymentMethodType; label: string }[] = [
    { value: 'upi', label: translations.upi },
    { value: 'card', label: translations.card },
  ];
  const busy = loading || storeLoading;

  return (
    <SafeAreaView style={styles.safeContainer}>
      <SystemStatusBar style="dark" backgroundColor={SF.paper} />
      <View style={styles.container}>
        <View style={styles.header}>
          <Pressable
            onPress={() => router.back()}
            style={styles.headerButton}
            android_ripple={{ color: SF.cream2, borderless: true }}
            accessibilityRole="button"
            accessibilityLabel={translations.back}
          >
            <MaterialCommunityIcons name="arrow-left" size={26} color={SF.cocoa} />
          </Pressable>
          <DisplayText style={styles.headerTitle} numberOfLines={1}>
            {translations.title}
          </DisplayText>
        </View>

        <ScrollView style={styles.scrollContent} keyboardShouldPersistTaps="handled">
          <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.form}>
            {/* UPI or card */}
            <View style={styles.segment} accessibilityRole="radiogroup">
              {typeOptions.map(option => {
                const active = paymentType === option.value;
                return (
                  <Pressable
                    key={option.value}
                    onPress={() => {
                      tapHaptic();
                      setPaymentType(option.value);
                    }}
                    android_ripple={{ color: SF.cream2 }}
                    style={[styles.segmentChip, active && styles.segmentChipOn]}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: active, checked: active }}
                    accessibilityLabel={option.label}
                  >
                    <Text style={[styles.segmentLabel, active && styles.segmentLabelOn]}>{option.label}</Text>
                  </Pressable>
                );
              })}
            </View>

            {error && (
              <View style={styles.errorContainer} accessibilityLiveRegion="polite">
                <MaterialCommunityIcons name="alert-circle-outline" size={22} color={SF.danger} />
                <Text style={styles.errorText}>{error}</Text>
              </View>
            )}

            {paymentType === 'upi' ? (
              <View style={styles.inputContainer}>
                <Text style={styles.label}>{translations.upiId}</Text>
                <ScaledTextInput
                  style={styles.input}
                  placeholder="username@bank"
                  placeholderTextColor={SF.ink2}
                  value={upiId}
                  onChangeText={setUpiId}
                  autoCapitalize="none"
                  keyboardType="email-address"
                  accessibilityLabel={translations.upiId}
                />
              </View>
            ) : (
              <>
                <View style={styles.inputContainer}>
                  <Text style={styles.label}>{translations.cardNumber}</Text>
                  <ScaledTextInput
                    style={styles.input}
                    placeholder="0000 0000 0000 0000"
                    placeholderTextColor={SF.ink2}
                    value={cardNumber}
                    onChangeText={text => setCardNumber(formatCardNumber(text))}
                    keyboardType="number-pad"
                    maxLength={19}
                    accessibilityLabel={translations.cardNumber}
                  />
                </View>

                <View style={styles.row}>
                  <View style={[styles.inputContainer, styles.rowItem, styles.rowGap]}>
                    <Text style={styles.label}>{translations.expiry}</Text>
                    <ScaledTextInput
                      style={styles.input}
                      placeholder="MM/YY"
                      placeholderTextColor={SF.ink2}
                      value={expiry}
                      onChangeText={text => setExpiry(formatExpiry(text))}
                      keyboardType="number-pad"
                      maxLength={5}
                      accessibilityLabel={translations.expiry}
                    />
                  </View>

                  <View style={[styles.inputContainer, styles.rowItem]}>
                    <Text style={styles.label}>{translations.cvv}</Text>
                    <ScaledTextInput
                      style={styles.input}
                      placeholder="000"
                      placeholderTextColor={SF.ink2}
                      value={cvv}
                      onChangeText={setCvv}
                      keyboardType="number-pad"
                      maxLength={4}
                      secureTextEntry
                      accessibilityLabel={translations.cvv}
                    />
                  </View>
                </View>

                <View style={styles.inputContainer}>
                  <Text style={styles.label}>{translations.nameOnCard}</Text>
                  <ScaledTextInput
                    style={styles.input}
                    placeholder={translations.fullName}
                    placeholderTextColor={SF.ink2}
                    value={nameOnCard}
                    onChangeText={setNameOnCard}
                    autoCapitalize="characters"
                    accessibilityLabel={translations.nameOnCard}
                  />
                </View>
              </>
            )}

            {/* Default toggle */}
            <View style={styles.defaultContainer}>
              <Text style={styles.defaultText}>{translations.makeDefault}</Text>
              <Pressable
                onPress={() => {
                  tapHaptic();
                  setIsDefault(!isDefault);
                }}
                android_ripple={{ color: SF.cream2 }}
                style={[styles.defaultChip, isDefault && styles.defaultChipOn]}
                accessibilityRole="switch"
                accessibilityState={{ checked: isDefault }}
                accessibilityLabel={translations.makeDefault}
              >
                {isDefault && <MaterialCommunityIcons name="check" size={18} color={SF.onCocoa} style={styles.defaultIcon} />}
                <Text style={[styles.defaultChipLabel, isDefault && styles.defaultChipLabelOn]}>
                  {isDefault ? translations.isDefault : translations.setDefault}
                </Text>
              </Pressable>
            </View>

            <Pressable
              onPress={handleSave}
              disabled={busy}
              android_ripple={{ color: SF.cream2 }}
              style={styles.saveButton}
              accessibilityRole="button"
              accessibilityLabel={translations.save}
              accessibilityState={{ disabled: busy, busy }}
            >
              {busy ? (
                <ActivityIndicator size="small" color={SF.paper} />
              ) : (
                <DisplayText style={styles.saveLabel}>{translations.save}</DisplayText>
              )}
            </Pressable>
          </KeyboardAvoidingView>
        </ScrollView>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeContainer: {
    flex: 1,
    backgroundColor: SF.paper,
  },
  container: {
    flex: 1,
    backgroundColor: SF.paper,
  },
  // Task header: white, 48dp back button, title 21.
  header: {
    minHeight: 60,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 4,
    borderBottomWidth: 1,
    borderBottomColor: SF.line,
  },
  headerButton: {
    width: MIN_TOUCH,
    height: MIN_TOUCH,
    borderRadius: MIN_TOUCH / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    flex: 1,
    fontSize: 21,
    lineHeight: 28,
    color: SF.cocoa,
    marginLeft: 4,
  },
  scrollContent: {
    flex: 1,
  },
  form: {
    padding: 20,
  },
  segment: {
    flexDirection: 'row',
    marginBottom: 20,
  },
  segmentChip: {
    flex: 1,
    minHeight: MIN_TOUCH,
    borderRadius: RADIUS.md,
    borderWidth: 1.5,
    borderColor: SF.line,
    backgroundColor: SF.paper,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: SPACE.sm,
    overflow: 'hidden',
  },
  segmentChipOn: {
    backgroundColor: SF.cocoa,
    borderColor: SF.cocoa,
  },
  segmentLabel: {
    ...TYPE.label,
    fontSize: 16,
    color: SF.cocoa,
  },
  segmentLabelOn: {
    color: SF.onCocoa,
  },
  errorContainer: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: SF.wash,
    padding: SPACE.md,
    borderRadius: RADIUS.md,
    marginBottom: 20,
  },
  errorText: {
    ...TYPE.body,
    flex: 1,
    color: SF.danger,
    marginLeft: SPACE.sm,
  },
  inputContainer: {
    marginBottom: 20,
  },
  label: {
    ...TYPE.label,
    marginBottom: 6,
    color: SF.cocoa,
  },
  input: {
    minHeight: 52,
    borderWidth: 1.5,
    borderColor: SF.line,
    borderRadius: RADIUS.md,
    paddingHorizontal: 14,
    fontSize: 16,
    color: SF.cocoa,
    backgroundColor: SF.paper,
  },
  row: {
    flexDirection: 'row',
    marginBottom: 10,
  },
  rowItem: {
    flex: 1,
  },
  rowGap: {
    marginRight: 10,
  },
  defaultContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginVertical: 20,
  },
  defaultText: {
    ...TYPE.body,
    flex: 1,
    color: SF.ink,
    marginRight: SPACE.md,
  },
  defaultChip: {
    minHeight: MIN_TOUCH,
    paddingHorizontal: SPACE.lg,
    borderRadius: RADIUS.md,
    borderWidth: 1.5,
    borderColor: SF.line,
    backgroundColor: SF.paper,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  defaultChipOn: {
    backgroundColor: SF.cocoa,
    borderColor: SF.cocoa,
  },
  defaultIcon: {
    marginRight: 6,
  },
  defaultChipLabel: {
    ...TYPE.label,
    color: SF.cocoa,
  },
  defaultChipLabelOn: {
    color: SF.onCocoa,
  },
  saveButton: {
    marginTop: 20,
    minHeight: 56,
    borderRadius: RADIUS.lg,
    backgroundColor: SF.awning,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 18,
    overflow: 'hidden',
  },
  saveLabel: {
    ...TYPE.button,
    color: SF.paper,
    textAlign: 'center',
  },
});
