import React, { useEffect } from 'react';
import { View, StyleSheet, ScrollView, Linking, Image, Alert, Platform, Pressable, Text } from 'react-native';
import { Portal, Modal } from 'react-native-paper';
import { translateNow } from '../../../utils/userFacingError';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { SystemStatusBar } from '../../../components/SystemStatusBar';
import { usePaymentStore } from '../../../store/payment';
import { usePaymentConfigStore } from '../../../store/paymentConfig';
import { PaymentMethod } from '../../../types/payment';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useCartStore } from '../../../store/cart';
import { useAuthStore } from '../../../store/auth';
import { useInstantTranslation } from '../../../hooks/useInstantTranslation';
import { SF, RADIUS, SPACE, TYPE, MIN_TOUCH } from '../../../constants/shopfront';
import { DisplayText } from '../../../components/shopfront/DisplayText';
import { tapHaptic } from '../../../utils/haptics';

const TEXTS = {
  paymentMethods: 'Payment methods',
  cashOnDelivery: 'Cash on delivery',
  payWhenReceive: 'Pay when you receive your order',
  payOnline: 'Pay online',
  payOnlineSub: 'UPI, card or net banking. Safe payment by Razorpay.',
  payWithUpiApps: 'Pay with UPI apps',
  upiAppsSub: 'Pick your UPI app. You will see the order total before you pay.',
  viaRazorpay: 'Via Razorpay',
  savedCardsUpi: 'Saved cards and UPI',
  noSavedMethods: 'No saved payment methods',
  defaultPaymentMethod: 'Default payment method',
  deletePaymentMethod: 'Delete payment method',
  deleteConfirmation: 'Are you sure you want to delete this payment method?',
  cancel: 'Cancel',
  delete: 'Delete',
  back: 'Go back',
  add: 'Add payment method',
  netBanking: 'Net Banking',
  paymentError: 'Payment Error',
  amountNotSpecified: 'Please go back to your cart and try again.',
  configurationError: 'Configuration Error',
  upiConfigNotAvailable: 'UPI payment configuration is not available. Please try again later.',
  googlePayError: 'Google Pay Error',
  unableToOpenGooglePay: 'Unable to open Google Pay. The app may not be installed correctly.',
  installGooglePay: 'Install Google Pay',
  googlePayNotInstalled: 'Google Pay Not Installed',
  googlePayRequired: 'Google Pay is required to complete this payment. Would you like to install it?',
  installFromAppStore: 'Install from App Store',
  couldNotOpenGooglePay: 'Could not open Google Pay. Would you like to install the app or try another payment method?',
  tryAnotherMethod: 'Try Another Method',
  appNotFound: 'App Not Found',
  appNotInstalled: 'is not installed or could not be opened. Please install it first.',
  ok: 'OK',
  installApp: 'Install App',
  appNotInstalledDevice: 'is not installed on your device. Would you like to download it?',
  install: 'Install',
  couldNotOpenApp: 'Could not open [app.name]. Please make sure the app is installed correctly.',
  error: 'Error',
  failedToOpenPaymentApp: 'Failed to open payment app. Please try again.',
  failedToSelect: 'Could not choose this payment method. Please try again.',
};

interface UpiApp {
  name: string;
  id: string;
  icon: string;
  packageName: string; // Android package name
  uriScheme: string;   // iOS URI scheme
}

export default function PaymentMethods() {
  const router = useRouter();
  const params = useLocalSearchParams<{ amount?: string }>();
  const amount = params.amount ? parseFloat(params.amount) : 0;
  const { paymentMethods, loading, fetchPaymentMethods, removePaymentMethod, setDefaultMethod, defaultMethod } = usePaymentStore();
  const { upiConfig, fetchUpiConfig, loading: configLoading } = usePaymentConfigStore();
  const [deleteModalVisible, setDeleteModalVisible] = React.useState(false);
  const [selectedMethod, setSelectedMethod] = React.useState<PaymentMethod | null>(null);
  // The radios show the buyer's actual choice, nothing else.
  const codSelected = defaultMethod?.type === 'cod';
  const razorpaySelected = defaultMethod?.type === 'razorpay';
  const user = useAuthStore(state => state.user);

  // Translation setup (bundled translations in constants/translations/purchase.ts)
  const { t: tx } = useInstantTranslation(TEXTS);
  const t = (key: keyof typeof TEXTS) => tx[key] || TEXTS[key];

  // List of UPI apps to support
  const upiApps: UpiApp[] = [
    {
      name: 'Google Pay',
      id: 'gpay',
      icon: 'https://upload.wikimedia.org/wikipedia/commons/thumb/c/c7/Google_Pay_Logo_%282020%29.svg/512px-Google_Pay_Logo_%282020%29.svg.png',
      packageName: 'com.google.android.apps.nbu.paisa.user',
      uriScheme: 'googlepay://'
    },
    {
      name: 'PhonePe',
      id: 'phonepe',
      icon: 'https://upload.wikimedia.org/wikipedia/commons/thumb/2/24/Phonepe_logo.svg/2048px-Phonepe_logo.svg.png',
      packageName: 'com.phonepe.app',
      uriScheme: 'phonepe://'
    },
    {
      name: 'Paytm',
      id: 'paytm',
      icon: 'https://upload.wikimedia.org/wikipedia/commons/thumb/2/24/Paytm_Logo_%28standalone%29.svg/2560px-Paytm_Logo_%28standalone%29.svg.png',
      packageName: 'net.one97.paytm',
      uriScheme: 'paytmmp://'
    },
    {
      name: 'BHIM UPI',
      id: 'bhim',
      icon: 'https://upload.wikimedia.org/wikipedia/commons/thumb/e/ec/BHIM_logo.svg/1200px-BHIM_logo.svg.png',
      packageName: 'in.org.npci.upiapp',
      uriScheme: 'bhim://'
    }
  ];

  useEffect(() => {
    fetchPaymentMethods();
    fetchUpiConfig();
  }, []);

  const handleMethodSelect = async (method: PaymentMethod | 'cod') => {
    try {
      if (method === 'cod') {
        // Create a COD payment method object
        const codMethod: PaymentMethod = {
          id: 'cod',
          type: 'cod',
          title: 'Cash on Delivery',
          is_default: true,
          details: {}, // Empty details for COD
          user_id: 'system',
          created_at: new Date().toISOString()
        };

        await setDefaultMethod(codMethod);
      } else {
        await setDefaultMethod(method.id);
      }

      // Simply navigate back after selecting
      router.back();
    } catch (error) {
      console.error('Error selecting payment method:', error);
      Alert.alert(t('error'), t('failedToSelect'));
    }
  };

  const handleRazorpaySelect = async () => {
    try {
      // Create a Razorpay payment method object
      const razorpayMethod: PaymentMethod = {
        id: 'razorpay',
        type: 'razorpay',
        title: 'Razorpay - Secure Payment Gateway',
        is_default: true,
        details: {
          gateway: 'razorpay'
        },
        user_id: user?.id || 'system',
        created_at: new Date().toISOString()
      };

      await setDefaultMethod(razorpayMethod);
      router.back();
    } catch (error) {
      console.error('Error selecting Razorpay:', error);
      Alert.alert(t('error'), t('failedToSelect'));
    }
  };

  const handleDelete = async () => {
    if (selectedMethod) {
      await removePaymentMethod(selectedMethod.id);
      setDeleteModalVisible(false);
      setSelectedMethod(null);
    }
  };

  const handleUpiAppSelect = async (app: UpiApp) => {
    try {
      if (!amount || amount <= 0) {
        Alert.alert(t('paymentError'), t('amountNotSpecified'));
        return;
      }

      // Set Razorpay as payment method
      const razorpayMethod: PaymentMethod = {
        id: 'razorpay',
        type: 'razorpay',
        title: `Razorpay - ${app.name}`,
        is_default: true,
        details: {
          gateway: 'razorpay',
          preferred_upi_app: app.id, // Store preferred app for reference
        },
        user_id: user?.id || 'system',
        created_at: new Date().toISOString()
      };

      await setDefaultMethod(razorpayMethod);

      // Get cart items to calculate amounts
      const { items } = useCartStore.getState();
      const subtotal = items.reduce((sum, item) => sum + (Number(item.price) * item.quantity), 0);
      // For now, use amount as total (delivery fee should be calculated in checkout)
      // If amount was passed from cart, it should include delivery fee
      const total = amount;
      const deliveryFee = Math.max(0, total - subtotal);

      // Land on the checkout summary ("Pay ₹X with <app>"). Nothing is created
      // until the buyer taps Pay there: no auto-pay from a list tap.
      router.replace({
        pathname: '/(main)/checkout',
        params: {
          subtotal: subtotal.toString(),
          deliveryFee: deliveryFee.toString(),
          total: total.toString(),
          preferredMethod: 'upi', // Pre-select UPI method
          upiAppName: app.name,
        }
      } as any);
    } catch (error) {
      console.error('Error selecting UPI app through Razorpay:', error);
      Alert.alert(t('error'), t('failedToSelect'));
    }
  };

  // Legacy function - kept for reference but now routes through Razorpay
  const handleUpiAppSelectLegacy = async (app: UpiApp) => {
    try {
      if (!amount) {
        Alert.alert(t('paymentError'), t('amountNotSpecified'));
        return;
      }

      const merchantId = "merchant" + Math.floor(Math.random() * 10000);
      const transactionId = "txn" + Date.now();

      // Get UPI configuration from Supabase
      if (!upiConfig) {
        Alert.alert(t('configurationError'), t('upiConfigNotAvailable'));
        return;
      }

      const merchantName = upiConfig.merchant_name;
      const upiId = upiConfig.upi_id;

      // Google Pay specific implementation
      if (app.id === 'gpay') {
        const currencyCode = "INR";

        if (Platform.OS === 'android') {
          // For Android, follow the official Google Pay API structure

          // 1. First try the most reliable method - tez:// URI scheme
          try {
            // According to Google Pay docs, the preferred format for tez:// scheme
            const googlePayUrl = `tez://upi/pay?pa=${upiId}&pn=${merchantName}&am=${amount}&cu=${currencyCode}&tn=${transactionId}&tr=${transactionId}`;
            console.log('Trying Google Pay with primary URI scheme:', googlePayUrl);
            await Linking.openURL(googlePayUrl);
            return;
          } catch (err) {
            console.log('Failed primary Google Pay method, trying alternative...', err);

            // 2. Try the intent URL approach with package name (alternative method)
            try {
              const intentUrl = `intent://pay?pa=${upiId}&pn=${merchantName}&am=${amount}&cu=${currencyCode}&tr=${transactionId}#Intent;scheme=upi;package=com.google.android.apps.nbu.paisa.user;end`;
              await Linking.openURL(intentUrl);
              return;
            } catch (err2) {
              console.log('Failed intent URL method, trying generic UPI...', err2);

              // 3. Try generic UPI intent as last resort
              try {
                // Standard UPI deep link format that other UPI apps can handle
                const fallbackUrl = `upi://pay?pa=${upiId}&pn=${merchantName}&am=${amount}&cu=${currencyCode}&tr=${transactionId}`;
                await Linking.openURL(fallbackUrl);
                return;
              } catch (err3) {
                console.log('All Google Pay methods failed:', err3);

                // Show detailed error with install option
                Alert.alert(
                  t('googlePayError'),
                  t('unableToOpenGooglePay'),
                  [
                    {
                      text: t('cancel'),
                      style: 'cancel'
                    },
                    {
                      text: t('installGooglePay'),
                      onPress: () => {
                        Linking.openURL('market://details?id=com.google.android.apps.nbu.paisa.user').catch(() => {
                          Linking.openURL('https://play.google.com/store/apps/details?id=com.google.android.apps.nbu.paisa.user');
                        });
                      }
                    }
                  ]
                );
              }
            }
          }
        } else {
          // iOS handling - Google Pay on iOS follows different patterns

          // First check if Google Pay is installed at all
          try {
            const isGpayInstalled = await Linking.canOpenURL('gpay://');

            if (isGpayInstalled) {
              // 1. Try the official iOS Google Pay scheme for UPI
              // According to docs, gpay:// is the main scheme for iOS
              const iosGpayUrl = `gpay://upi/pay?pa=${upiId}&pn=${merchantName}&am=${amount}&cu=${currencyCode}&tr=${transactionId}`;
              console.log('Opening Google Pay on iOS with:', iosGpayUrl);
              await Linking.openURL(iosGpayUrl);
              return;
            } else {
              // App is not installed, offer to install
              Alert.alert(
                t('googlePayNotInstalled'),
                t('googlePayRequired'),
                [
                  {
                    text: t('cancel'),
                    style: 'cancel'
                  },
                  {
                    text: t('installFromAppStore'),
                    onPress: () => Linking.openURL('https://apps.apple.com/in/app/google-pay-save-pay-manage/id1193357041')
                  }
                ]
              );
              return;
            }
          } catch (err) {
            console.log('Failed to check or open Google Pay on iOS:', err);

            // Try alternative Google Pay URI schemes as fallback
            try {
              // Try alternative scheme
              const altScheme = `googlepay://upi/pay?pa=${upiId}&pn=${merchantName}&am=${amount}&cu=${currencyCode}&tr=${transactionId}`;
              await Linking.openURL(altScheme);
              return;
            } catch (err2) {
              console.log('All iOS Google Pay methods failed:', err2);

              // Offer to install or try another payment method
              Alert.alert(
                t('paymentError'),
                t('couldNotOpenGooglePay'),
                [
                  {
                    text: t('tryAnotherMethod'),
                    style: 'cancel'
                  },
                  {
                    text: t('installGooglePay'),
                    onPress: () => Linking.openURL('https://apps.apple.com/in/app/google-pay-save-pay-manage/id1193357041')
                  }
                ]
              );
            }
          }
        }
        return;
      }

      // Handle other UPI apps (PhonePe, Paytm, BHIM)
      if (Platform.OS === 'android') {
        // Try opening the specific app with explicit package
        try {
          const upiParams = `pa=${upiId}&pn=${merchantName}&am=${amount}&cu=INR&tr=${transactionId}`;
          await Linking.openURL(`${app.packageName}://upi/pay?${upiParams}`);
        } catch (err) {
          console.error(`Failed to open ${app.name} with package scheme:`, err);

          // If app-specific intent fails, try generic UPI intent
          try {
            const genericUrl = `upi://pay?pa=${upiId}&pn=${merchantName}&am=${amount}&cu=INR&tr=${transactionId}`;
            await Linking.openURL(genericUrl);
          } catch (err2) {
            console.error('Failed to open generic UPI intent:', err2);
            Alert.alert(
              t('appNotFound'),
              `${app.name} ${t('appNotInstalled')}`,
              [
                {
                  text: t('ok'),
                  style: 'cancel'
                },
                {
                  text: t('installApp'),
                  onPress: () => {
                    Linking.openURL(`market://details?id=${app.packageName}`).catch(() => {
                      // If Google Play can't be opened, open in browser
                      Linking.openURL(`https://play.google.com/store/apps/details?id=${app.packageName}`);
                    });
                  }
                }
              ]
            );
          }
        }
      } else {
        // For iOS, use appropriate payment app URL schemes
        let iosUpiUrl = '';
        let appStoreUrl = '';

        // Construct platform-specific payment URLs with the UPI ID
        switch (app.id) {
          case 'phonepe':
            iosUpiUrl = `phonepe://pay?pa=${upiId}&pn=${merchantName}&am=${amount}&cu=INR&tr=${transactionId}`;
            appStoreUrl = 'https://apps.apple.com/in/app/phonepe-secure-payments-app/id1170055821';
            break;
          case 'paytm':
            iosUpiUrl = `paytmmp://pay?pa=${upiId}&pn=${merchantName}&am=${amount}&cu=INR&tr=${transactionId}`;
            appStoreUrl = 'https://apps.apple.com/in/app/paytm-secure-upi-payments/id473941634';
            break;
          case 'bhim':
            iosUpiUrl = `bhim://pay?pa=${upiId}&pn=${merchantName}&am=${amount}&cu=INR&tr=${transactionId}`;
            appStoreUrl = 'https://apps.apple.com/in/app/bhim-making-india-cashless/id1200315258';
            break;
          default:
            // Fallback to standard UPI URL
            iosUpiUrl = `upi://pay?pa=${upiId}&pn=${merchantName}&am=${amount}&cu=INR&tr=${transactionId}`;
            break;
        }

        // Check if app is installed
        try {
          const canOpen = await Linking.canOpenURL(app.uriScheme);

          if (canOpen) {
            // The app is installed, try opening it with the payment URL
            await Linking.openURL(iosUpiUrl);
          } else {
            // App is not installed, show dialog to download it
            Alert.alert(
              t('appNotFound'),
              `${app.name} ${t('appNotInstalledDevice')}`,
              [
                {
                  text: t('cancel'),
                  style: 'cancel'
                },
                {
                  text: t('install'),
                  onPress: () => Linking.openURL(appStoreUrl)
                }
              ]
            );
          }
        } catch (err) {
          console.error(`Failed to open ${app.name}:`, err);
          Alert.alert(
            t('paymentError'),
            t('couldNotOpenApp').replace('[app.name]', app.name)
          );
        }
      }
    } catch (error) {
      console.error('Error opening UPI app:', error);
      Alert.alert(t('error'), t('failedToOpenPaymentApp'));
    }
  };

  const renderPaymentMethodIcon = (type: string) => {
    switch (type) {
      case 'upi':
        return 'qrcode';
      case 'card':
        return 'credit-card';
      case 'netbanking':
        return 'bank';
      case 'cod':
        return 'cash';
      case 'razorpay':
        return 'shield-checkmark';
      default:
        return 'help-circle';
    }
  };

  const renderPaymentMethodTitle = (method: PaymentMethod) => {
    switch (method.type) {
      case 'upi':
        return `UPI: ${method.details.upi_id}`;
      case 'card':
        return `**** **** **** ${method.details.card_last4}`;
      case 'netbanking':
        return `${method.details.bank_name} ${t('netBanking')}`;
      case 'cod':
        return t('cashOnDelivery');
      case 'razorpay':
        return t('payOnline');
      default:
        return method.title;
    }
  };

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
            accessibilityLabel={t('back')}
          >
            <MaterialCommunityIcons name="arrow-left" size={26} color={SF.cocoa} />
          </Pressable>
          <DisplayText style={styles.headerTitle} numberOfLines={1}>
            {t('paymentMethods')}
          </DisplayText>
          <Pressable
            onPress={() => router.push('/(main)/payment/add')}
            style={styles.headerButton}
            android_ripple={{ color: SF.cream2, borderless: true }}
            accessibilityRole="button"
            accessibilityLabel={t('add')}
          >
            <MaterialCommunityIcons name="plus" size={28} color={SF.awning} />
          </Pressable>
        </View>

        <ScrollView style={styles.content} contentContainerStyle={styles.scrollContent}>
          {/* Cash on Delivery and online payment (Razorpay) */}
          <View style={styles.section}>
            <MethodRow
              icon="cash"
              title={t('cashOnDelivery')}
              description={t('payWhenReceive')}
              selected={codSelected}
              onPress={() => handleMethodSelect('cod')}
            />
            <View style={styles.rowDivider} />
            <MethodRow
              icon="shield-check-outline"
              title={t('payOnline')}
              description={t('payOnlineSub')}
              selected={razorpaySelected}
              onPress={() => handleRazorpaySelect()}
            />
          </View>

          {/* UPI apps: route through Razorpay */}
          {amount > 0 && (
            <>
              <View style={styles.band} />
              <View style={styles.section}>
                <DisplayText style={styles.sectionTitle}>{t('payWithUpiApps')}</DisplayText>
                <Text style={styles.sectionSubtitle}>{t('upiAppsSub')}</Text>
                {upiApps.map((app, index) => (
                  <View key={app.id}>
                    {index > 0 && <View style={styles.rowDivider} />}
                    <Pressable
                      style={styles.row}
                      onPress={() => handleUpiAppSelect(app)}
                      android_ripple={{ color: SF.cream2 }}
                      accessibilityRole="button"
                      accessibilityLabel={`${app.name}, ${t('viaRazorpay')}`}
                    >
                      <View style={styles.upiIconWrapper}>
                        <Image source={{ uri: app.icon }} style={styles.upiAppIcon} resizeMode="contain" />
                      </View>
                      <View style={styles.rowText}>
                        <Text style={styles.rowTitle}>{app.name}</Text>
                        <Text style={styles.rowDescription}>{t('viaRazorpay')}</Text>
                      </View>
                      <MaterialCommunityIcons name="chevron-right" size={26} color={SF.ink2} />
                    </Pressable>
                  </View>
                ))}
              </View>
            </>
          )}

          <View style={styles.band} />
          <View style={styles.section}>
            <DisplayText style={styles.sectionTitle}>{t('savedCardsUpi')}</DisplayText>
            {paymentMethods.length > 0 ? (
              paymentMethods.map((method, index) => {
                const isSelected = defaultMethod?.id === method.id;
                return (
                  <View key={method.id}>
                    {index > 0 && <View style={styles.rowDivider} />}
                    <MethodRow
                      icon={method.type === 'upi' ? 'qrcode' : method.type === 'card' ? 'credit-card-outline' : 'bank-outline'}
                      title={renderPaymentMethodTitle(method)}
                      description={isSelected ? t('defaultPaymentMethod') : undefined}
                      selected={isSelected}
                      onPress={() => handleMethodSelect(method)}
                      trailing={
                        <Pressable
                          style={styles.deleteButton}
                          android_ripple={{ color: SF.cream2, borderless: true }}
                          accessibilityRole="button"
                          accessibilityLabel={t('deletePaymentMethod')}
                          onPress={e => {
                            e.stopPropagation();
                            setSelectedMethod(method);
                            setDeleteModalVisible(true);
                          }}
                        >
                          <MaterialCommunityIcons name="trash-can-outline" size={22} color={SF.danger} />
                        </Pressable>
                      }
                    />
                  </View>
                );
              })
            ) : (
              <View style={styles.emptyState}>
                <View style={styles.emptyWell}>
                  <MaterialCommunityIcons name="wallet-outline" size={32} color={SF.awning} />
                </View>
                <Text style={styles.emptyText}>{t('noSavedMethods')}</Text>
              </View>
            )}
          </View>
        </ScrollView>
      </View>

      <Portal>
        <Modal overlayAccessibilityLabel={translateNow('Close')}
          visible={deleteModalVisible}
          onDismiss={() => setDeleteModalVisible(false)}
          style={styles.sheetWrap}
          contentContainerStyle={styles.modalContent}
        >
          <View style={styles.modalHeader}>
            <MaterialCommunityIcons name="alert-outline" size={28} color={SF.danger} />
            <DisplayText style={styles.modalTitle}>{t('deletePaymentMethod')}</DisplayText>
          </View>

          <Text style={styles.modalText}>{t('deleteConfirmation')}</Text>

          <Pressable
            onPress={handleDelete}
            android_ripple={{ color: SF.cream2 }}
            style={styles.primaryButton}
            accessibilityRole="button"
            accessibilityLabel={t('delete')}
          >
            <DisplayText style={styles.primaryLabel}>{t('delete')}</DisplayText>
          </Pressable>
          <Pressable
            onPress={() => setDeleteModalVisible(false)}
            android_ripple={{ color: SF.cream2 }}
            style={styles.secondaryButton}
            accessibilityRole="button"
            accessibilityLabel={t('cancel')}
          >
            <Text style={styles.secondaryLabel}>{t('cancel')}</Text>
          </Pressable>
        </Modal>
      </Portal>
    </SafeAreaView>
  );
}

/** A 56dp payment-method row: icon well, title and line, awning radio. */
function MethodRow({
  icon,
  title,
  description,
  selected,
  onPress,
  trailing,
}: {
  icon: string;
  title: string;
  description?: string;
  selected: boolean;
  onPress: () => void;
  trailing?: React.ReactNode;
}) {
  return (
    <Pressable
      style={styles.row}
      onPress={() => {
        tapHaptic();
        onPress();
      }}
      android_ripple={{ color: SF.cream2 }}
      accessibilityRole="radio"
      accessibilityState={{ selected, checked: selected }}
      accessibilityLabel={description ? `${title}, ${description}` : title}
    >
      <View style={[styles.iconWell, selected && styles.iconWellOn]}>
        <MaterialCommunityIcons name={icon as any} size={24} color={SF.awning} />
      </View>
      <View style={styles.rowText}>
        <Text style={styles.rowTitle}>{title}</Text>
        {!!description && <Text style={styles.rowDescription}>{description}</Text>}
      </View>
      {trailing}
      <View style={[styles.radio, selected && styles.radioOn]}>{selected && <View style={styles.radioDot} />}</View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  safeContainer: {
    flex: 1,
    backgroundColor: SF.paper,
  },
  container: {
    flex: 1,
  },
  // Task header: white, 48dp back button, title 21.
  header: {
    minHeight: 60,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 4,
    backgroundColor: SF.paper,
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
  content: {
    flex: 1,
  },
  scrollContent: {
    paddingBottom: 40,
  },
  section: {
    paddingHorizontal: SPACE.lg,
    paddingVertical: SPACE.sm,
  },
  band: {
    height: 6,
    backgroundColor: SF.wash,
  },
  sectionTitle: {
    fontSize: 18,
    lineHeight: 24,
    color: SF.cocoa,
    marginTop: SPACE.sm,
  },
  sectionSubtitle: {
    ...TYPE.meta,
    color: SF.ink2,
    marginTop: 2,
    marginBottom: SPACE.xs,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 56,
    paddingVertical: 10,
  },
  rowDivider: {
    height: 1,
    backgroundColor: SF.line,
  },
  iconWell: {
    width: 40,
    height: 40,
    borderRadius: RADIUS.md,
    backgroundColor: SF.wash,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: SPACE.md,
  },
  iconWellOn: {
    backgroundColor: SF.cream,
  },
  rowText: {
    flex: 1,
    minWidth: 0,
  },
  rowTitle: {
    ...TYPE.bodyStrong,
    color: SF.cocoa,
  },
  rowDescription: {
    ...TYPE.meta,
    color: SF.ink2,
    marginTop: 2,
  },
  radio: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: SF.ink2,
    justifyContent: 'center',
    alignItems: 'center',
    marginLeft: SPACE.md,
  },
  radioOn: {
    borderColor: SF.awning,
  },
  radioDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: SF.awning,
  },
  deleteButton: {
    width: MIN_TOUCH,
    height: MIN_TOUCH,
    alignItems: 'center',
    justifyContent: 'center',
  },
  upiIconWrapper: {
    width: 40,
    height: 40,
    borderRadius: RADIUS.md,
    backgroundColor: SF.paper,
    borderWidth: 1,
    borderColor: SF.line,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: SPACE.md,
    overflow: 'hidden',
  },
  upiAppIcon: {
    width: 28,
    height: 28,
  },
  emptyState: {
    alignItems: 'center',
    paddingVertical: SPACE.xl,
  },
  emptyWell: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: SF.cream,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyText: {
    ...TYPE.body,
    color: SF.ink2,
    marginTop: SPACE.md,
    textAlign: 'center',
  },
  // Delete sheet
  sheetWrap: {
    justifyContent: 'flex-end',
    marginBottom: 0,
  },
  modalContent: {
    backgroundColor: SF.paper,
    borderTopLeftRadius: RADIUS.xl,
    borderTopRightRadius: RADIUS.xl,
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 32,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: SPACE.md,
  },
  modalTitle: {
    flex: 1,
    fontSize: 22,
    lineHeight: 28,
    color: SF.cocoa,
    marginLeft: SPACE.sm,
  },
  modalText: {
    ...TYPE.body,
    color: SF.ink,
    marginBottom: SPACE.xl,
  },
  primaryButton: {
    minHeight: 52,
    borderRadius: RADIUS.lg,
    backgroundColor: SF.awning,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 18,
    overflow: 'hidden',
  },
  primaryLabel: {
    ...TYPE.button,
    color: SF.paper,
    textAlign: 'center',
  },
  secondaryButton: {
    minHeight: 52,
    borderRadius: RADIUS.lg,
    backgroundColor: SF.paper,
    borderWidth: 1.5,
    borderColor: SF.line,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 18,
    marginTop: 10,
    overflow: 'hidden',
  },
  secondaryLabel: {
    ...TYPE.label,
    fontSize: 16,
    color: SF.cocoa,
  },
});
