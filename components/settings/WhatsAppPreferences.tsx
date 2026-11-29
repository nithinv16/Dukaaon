import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Switch,
  TouchableOpacity,
  TextInput,
  Alert,
  ScrollView,
  ActivityIndicator,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { NotificationService } from '../../services/notifications/NotificationService';
import { useAuthStore } from '../../store/auth';
import { useInstantTranslation } from '../../hooks/useInstantTranslation';
import { COLORS } from '../../constants/theme';

// UI text (bundled in constants/translations/assist.ts)
const WA_TEXTS = {
  error: 'Error',
  loadFailed: 'Could not load your WhatsApp settings. Please try again.',
  updateFailed: 'Could not change your WhatsApp settings. Please try again.',
  whatsappNotifications: 'WhatsApp Notifications',
  optInMessage: 'You will receive order updates, stock alerts, and other notifications via WhatsApp. You can opt out anytime.',
  cancel: 'Cancel',
  enable: 'Enable',
  disableTitle: 'Turn off WhatsApp messages?',
  optOutMessage: 'You will no longer receive notifications via WhatsApp. You can re-enable this anytime.',
  disable: 'Turn off',
  enabledSuccess: 'WhatsApp notifications are now on.',
  disabledSuccess: 'WhatsApp notifications are now off.',
  invalidNumberTitle: 'Invalid Number',
  invalidNumber: 'Please enter a valid 10-digit mobile number.',
  loading: 'Loading...',
  close: 'Close',
  title: 'WhatsApp Preferences',
  enableTitle: 'Enable WhatsApp Notifications',
  enableDescription: 'Receive order updates, stock alerts, and delivery notifications via WhatsApp',
  enabledText: 'WhatsApp notifications are enabled',
  whatsappNumber: 'WhatsApp Number',
  enterNumber: 'Enter WhatsApp number',
  save: 'Save',
  editNumber: 'Change WhatsApp number',
  numberDescription: "This number will be used for WhatsApp notifications. Make sure it's a valid WhatsApp number.",
  notificationTypes: 'Notification Types',
  orderUpdates: 'Order Updates',
  stockAlerts: 'Stock Alerts',
  deliveryUpdates: 'Delivery Updates',
  paymentReminders: 'Payment Reminders',
  importantInformation: 'Important Information',
  infoText: "• You can opt out of WhatsApp notifications anytime\n• Your phone number is kept secure and private\n• Standard WhatsApp charges may apply\n• You'll also receive notifications in the app",
};

interface WhatsAppPreferencesProps {
  onClose?: () => void;
}

interface PreferencesState {
  whatsapp_notifications: boolean;
  whatsapp_number: string;
  whatsapp_opt_in: boolean;
}

export const WhatsAppPreferences: React.FC<WhatsAppPreferencesProps> = ({ onClose }) => {
  const { user } = useAuthStore();
  const { t } = useInstantTranslation(WA_TEXTS);
  const [preferences, setPreferences] = useState<PreferencesState>({
    whatsapp_notifications: false,
    whatsapp_number: '',
    whatsapp_opt_in: false,
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [tempNumber, setTempNumber] = useState('');

  useEffect(() => {
    loadPreferences();
  }, []);

  const loadPreferences = async () => {
    try {
      setLoading(true);
      if (user?.phone_number) {
        const prefs = await NotificationService.getWhatsAppPreferences(user.phone_number);
        if (prefs) {
          setPreferences({
            whatsapp_notifications: prefs.whatsapp_notifications || false,
            whatsapp_number: prefs.whatsapp_number || user.phone_number,
            whatsapp_opt_in: prefs.whatsapp_opt_in || false,
          });
          setTempNumber(prefs.whatsapp_number || user.phone_number);
        } else {
          // Set defaults if no preferences found
          setPreferences({
            whatsapp_notifications: false,
            whatsapp_number: user.phone_number,
            whatsapp_opt_in: false,
          });
          setTempNumber(user.phone_number);
        }
      }
    } catch (error) {
      console.error('Error loading WhatsApp preferences:', error);
      Alert.alert('', t.loadFailed);
    } finally {
      setLoading(false);
    }
  };

  const handleOptInToggle = async (value: boolean) => {
    try {
      setSaving(true);
      
      if (value) {
        // Show confirmation dialog for opt-in
        Alert.alert(
          t.whatsappNotifications,
          t.optInMessage,
          [
            {
              text: t.cancel,
              style: 'cancel',
              onPress: () => setSaving(false),
            },
            {
              text: t.enable,
              onPress: async () => {
                await updateOptInStatus(value);
              },
            },
          ]
        );
      } else {
        // Show confirmation dialog for opt-out
        Alert.alert(
          t.disableTitle,
          t.optOutMessage,
          [
            {
              text: t.cancel,
              style: 'cancel',
              onPress: () => setSaving(false),
            },
            {
              text: t.disable,
              style: 'destructive',
              onPress: async () => {
                await updateOptInStatus(value);
              },
            },
          ]
        );
      }
    } catch (error) {
      setSaving(false);
      console.error('Error toggling opt-in:', error);
    }
  };

  const updateOptInStatus = async (value: boolean) => {
    try {
      if (user?.phone_number) {
        const success = await NotificationService.updateWhatsAppOptIn(user.phone_number, value);
        if (success) {
          setPreferences(prev => ({ ...prev, whatsapp_opt_in: value }));
          Alert.alert('', value ? t.enabledSuccess : t.disabledSuccess);
        } else {
          Alert.alert('', t.updateFailed);
        }
      }
    } catch (error) {
      console.error('Error updating opt-in status:', error);
      Alert.alert('', t.updateFailed);
    } finally {
      setSaving(false);
    }
  };

  const handleNotificationsToggle = async (value: boolean) => {
    try {
      setSaving(true);
      // This would update the general notification preference
      // Implementation depends on your user preferences structure
      setPreferences(prev => ({ ...prev, whatsapp_notifications: value }));
      setSaving(false);
    } catch (error) {
      setSaving(false);
      console.error('Error updating notifications preference:', error);
    }
  };

  const handleNumberEdit = () => {
    setIsEditing(true);
  };

  const handleNumberSave = async () => {
    try {
      setSaving(true);
      
      // Validate phone number format
      const cleanNumber = tempNumber.replace(/\D/g, '');
      if (cleanNumber.length < 10) {
        Alert.alert(t.invalidNumberTitle, t.invalidNumber);
        setSaving(false);
        return;
      }
      
      // Format number with country code if not present
      let formattedNumber = tempNumber;
      if (!formattedNumber.startsWith('+')) {
        formattedNumber = '+91' + cleanNumber; // Assuming Indian numbers
      }
      
      setPreferences(prev => ({ ...prev, whatsapp_number: formattedNumber }));
      setTempNumber(formattedNumber);
      setIsEditing(false);
      // NOTE: the number is only kept on this screen; nothing saves it to the server yet,
      // so no "updated successfully" message is shown.
    } catch (error) {
      console.error('Error updating WhatsApp number:', error);
      Alert.alert('', t.updateFailed);
    } finally {
      setSaving(false);
    }
  };

  const handleNumberCancel = () => {
    setTempNumber(preferences.whatsapp_number);
    setIsEditing(false);
  };

  // "Send Test Message" was removed: it showed "Test message sent!" without sending anything.

  if (loading) {
    return (
      <View style={styles.loadingContainer}>
        <ActivityIndicator size="large" color={COLORS.orangeDark} />
        <Text style={styles.loadingText}>{t.loading}</Text>
      </View>
    );
  }

  return (
    <ScrollView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={onClose} style={styles.closeButton} accessibilityRole="button" accessibilityLabel={t.close}>
          <Ionicons name="close" size={28} color="#333" />
        </TouchableOpacity>
        <Text style={styles.title}>{t.title}</Text>
      </View>

      <View style={styles.content}>
        {/* WhatsApp Opt-in Section */}
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Ionicons name="logo-whatsapp" size={24} color="#25D366" />
            <Text style={styles.sectionTitle}>{t.whatsappNotifications}</Text>
          </View>
          
          <View style={styles.optionRow}>
            <View style={styles.optionInfo}>
              <Text style={styles.optionTitle}>{t.enableTitle}</Text>
              <Text style={styles.optionDescription}>
                {t.enableDescription}
              </Text>
            </View>
            <Switch
              value={preferences.whatsapp_opt_in}
              onValueChange={handleOptInToggle}
              disabled={saving}
              trackColor={{ false: '#9E9E9E', true: '#1B7F3B' }}
              accessibilityLabel={t.enableTitle}
              thumbColor={preferences.whatsapp_opt_in ? '#FFFFFF' : '#FFFFFF'}
            />
          </View>

          {preferences.whatsapp_opt_in && (
            <View style={styles.enabledInfo}>
              <Ionicons name="checkmark-circle" size={20} color="#1B7F3B" />
              <Text style={styles.enabledText}>{t.enabledText}</Text>
            </View>
          )}
        </View>

        {/* WhatsApp Number Section */}
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Ionicons name="phone-portrait" size={24} color="#007AFF" />
            <Text style={styles.sectionTitle}>{t.whatsappNumber}</Text>
          </View>
          
          <View style={styles.numberContainer}>
            {isEditing ? (
              <View style={styles.editContainer}>
                <TextInput
                  style={styles.numberInput}
                  value={tempNumber}
                  onChangeText={setTempNumber}
                  placeholder={t.enterNumber}
                  placeholderTextColor={COLORS.textSecondary}
                  keyboardType="phone-pad"
                  autoFocus
                />
                <View style={styles.editButtons}>
                  <TouchableOpacity
                    onPress={handleNumberCancel}
                    style={[styles.editButton, styles.cancelButton]}
                    disabled={saving}
                  >
                    <Text style={styles.cancelButtonText}>{t.cancel}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={handleNumberSave}
                    style={[styles.editButton, styles.saveButton]}
                    disabled={saving}
                  >
                    {saving ? (
                      <ActivityIndicator size="small" color="#FFFFFF" />
                    ) : (
                      <Text style={styles.saveButtonText}>{t.save}</Text>
                    )}
                  </TouchableOpacity>
                </View>
              </View>
            ) : (
              <View style={styles.numberDisplay}>
                <Text style={styles.numberText}>{preferences.whatsapp_number}</Text>
                <TouchableOpacity onPress={handleNumberEdit} style={styles.editIcon} accessibilityRole="button" accessibilityLabel={t.editNumber}>
                  <Ionicons name="pencil" size={24} color="#0059B3" />
                </TouchableOpacity>
              </View>
            )}
          </View>
          
          <Text style={styles.numberDescription}>
            {t.numberDescription}
          </Text>
        </View>

        {/* Notification Types Section */}
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Ionicons name="notifications" size={24} color="#FF9500" />
            <Text style={styles.sectionTitle}>{t.notificationTypes}</Text>
          </View>
          
          <View style={styles.notificationTypes}>
            <View style={styles.typeItem}>
              <Ionicons name="bag" size={20} color="#007AFF" />
              <Text style={styles.typeText}>{t.orderUpdates}</Text>
              <Ionicons name="checkmark" size={20} color="#1B7F3B" />
            </View>
            <View style={styles.typeItem}>
              <Ionicons name="cube" size={20} color="#007AFF" />
              <Text style={styles.typeText}>{t.stockAlerts}</Text>
              <Ionicons name="checkmark" size={20} color="#1B7F3B" />
            </View>
            <View style={styles.typeItem}>
              <Ionicons name="car" size={20} color="#007AFF" />
              <Text style={styles.typeText}>{t.deliveryUpdates}</Text>
              <Ionicons name="checkmark" size={20} color="#1B7F3B" />
            </View>
            <View style={styles.typeItem}>
              <Ionicons name="card" size={20} color="#007AFF" />
              <Text style={styles.typeText}>{t.paymentReminders}</Text>
              <Ionicons name="checkmark" size={20} color="#1B7F3B" />
            </View>
          </View>
        </View>

        {/* Information Section */}
        <View style={styles.infoSection}>
          <View style={styles.infoHeader}>
            <Ionicons name="information-circle" size={20} color="#007AFF" />
            <Text style={styles.infoTitle}>{t.importantInformation}</Text>
          </View>
          <Text style={styles.infoText}>{t.infoText}</Text>
        </View>
      </View>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F8F9FA',
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#F8F9FA',
  },
  loadingText: {
    marginTop: 16,
    fontSize: 16,
    color: COLORS.textSecondary,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 16,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E5E5E5',
  },
  closeButton: {
    marginRight: 8,
    minWidth: 48,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: 20,
    fontWeight: '600',
    color: '#333',
  },
  content: {
    padding: 16,
  },
  section: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 16,
    marginBottom: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 3,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 16,
  },
  sectionTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: '#333',
    marginLeft: 8,
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  optionInfo: {
    flex: 1,
    marginRight: 16,
  },
  optionTitle: {
    fontSize: 16,
    fontWeight: '500',
    color: '#333',
    marginBottom: 4,
  },
  optionDescription: {
    fontSize: 14,
    color: COLORS.textSecondary,
    lineHeight: 20,
  },
  enabledInfo: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 12,
    padding: 8,
    backgroundColor: '#F0F9F0',
    borderRadius: 8,
  },
  enabledText: {
    fontSize: 16,
    color: '#1B7F3B',
    marginLeft: 8,
    fontWeight: '500',
  },
  numberContainer: {
    marginBottom: 8,
  },
  numberDisplay: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 12,
    backgroundColor: '#F8F9FA',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#E5E5E5',
    minHeight: 56,
  },
  numberText: {
    fontSize: 16,
    color: '#333',
    fontWeight: '500',
  },
  editIcon: {
    minWidth: 48,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  editContainer: {
    gap: 12,
  },
  numberInput: {
    padding: 12,
    backgroundColor: '#FFFFFF',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#007AFF',
    fontSize: 16,
    color: '#333',
    minHeight: 48,
  },
  editButtons: {
    flexDirection: 'row',
    gap: 12,
  },
  editButton: {
    flex: 1,
    padding: 12,
    borderRadius: 8,
    alignItems: 'center',
    minHeight: 48,
    justifyContent: 'center',
  },
  cancelButton: {
    backgroundColor: '#F8F9FA',
    borderWidth: 1,
    borderColor: '#E5E5E5',
  },
  saveButton: {
    backgroundColor: COLORS.orangeDark,
  },
  cancelButtonText: {
    fontSize: 16,
    color: COLORS.text,
    fontWeight: '500',
  },
  saveButtonText: {
    fontSize: 16,
    color: '#FFFFFF',
    fontWeight: '500',
  },
  numberDescription: {
    fontSize: 14,
    color: COLORS.textSecondary,
    lineHeight: 20,
  },
  notificationTypes: {
    gap: 12,
  },
  typeItem: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 8,
  },
  typeText: {
    flex: 1,
    fontSize: 16,
    color: '#333',
    marginLeft: 12,
  },
  testButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#25D366',
    padding: 16,
    borderRadius: 8,
    gap: 8,
  },
  testButtonText: {
    fontSize: 16,
    color: '#FFFFFF',
    fontWeight: '600',
  },
  infoSection: {
    backgroundColor: '#F0F7FF',
    borderRadius: 12,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E3F2FD',
  },
  infoHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 8,
  },
  infoTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: '#0059B3',
    marginLeft: 8,
  },
  infoText: {
    fontSize: 15,
    color: COLORS.textSecondary,
    lineHeight: 22,
  },
});

export default WhatsAppPreferences;