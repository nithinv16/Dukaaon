import React, { useState, useEffect } from 'react';
import { View, StyleSheet, ScrollView, Alert, Switch, ActivityIndicator } from 'react-native';
import { useRouter } from 'expo-router';
import * as Application from 'expo-application';
import Constants from 'expo-constants';
import { useEdgeToEdge } from '../../../utils/android15EdgeToEdge';
import { supabase } from '../../../services/supabase/supabase';
import { useAuthStore } from '../../../store/auth';
import { useSettingsStore } from '../../../store/settings';
import { useInstantTranslation } from '../../../hooks/useInstantTranslation';
import { SUPPORT_PHONE, callSupport, whatsappSupport } from '../../../constants/support';
import { SF } from '../../../constants/shopfront';
import { tapHaptic } from '../../../utils/haptics';
import {
  GroupTitle,
  NAV_CLEARANCE,
  RowDivider,
  SectionBand,
  SettingsRow,
  TaskHeader,
} from '../../../components/settings/AccountUI';

// Removed rows (and why):
// - Dark Mode: the app is light-only.
// - Change Password: login is by OTP, there is no password.
// - Clear Cache / Backup Data: the store actions were placeholders that did nothing.
// - Personal Information + Business Details both opened the same screen; merged
//   into one "Edit Shop & Profile" row.
// - WhatsApp messages (components/settings/WhatsAppPreferences) is not mounted:
//   it reads/writes through the old WhatsAppService, which is no longer
//   initialised, and its number/test-message actions are local-only.
const SETTINGS_TEXTS = {
  settings: 'Settings',
  accountSettings: 'Account Settings',
  editShopProfile: 'Edit Shop & Profile',
  editShopProfileDescription: 'Your name, shop name, address and GSTIN',
  notifications: 'Notifications',
  pushNotifications: 'Push Notifications',
  pushNotificationsDescription: 'Receive push notifications for important updates',
  orderUpdates: 'Order Updates',
  orderUpdatesDescription: 'Get notified about order status changes',
  promotionsOffers: 'Promotions & Offers',
  promotionsOffersDescription: 'Receive notifications about special offers and promotions',
  appPreferences: 'App Preferences',
  textSize: 'Text Size',
  textSizeDescription: 'Make the text bigger or smaller',
  language: 'Language',
  languageDescription: 'Choose your preferred language',
  helpSupport: 'Help & Support',
  callSupport: 'Call Support',
  whatsappSupport: 'WhatsApp Support',
  whatsappSupportDescription: 'Send us a message on WhatsApp',
  resetToDefaults: 'Reset to Defaults',
  resetToDefaultsDescription: 'Reset all settings to default values',
  about: 'About',
  appVersion: 'App Version',
  logout: 'Logout',
  logoutConfirmMessage: 'Are you sure you want to logout?',
  cancel: 'Cancel',
  resetConfirmMessage: 'Are you sure you want to reset all settings to default values? This action cannot be undone.',
  reset: 'Reset',
  success: 'Success',
  resetSuccess: 'Settings reset to defaults successfully',
  goBack: 'Go back',
};

const APP_VERSION =
  Application.nativeApplicationVersion || Constants.expoConfig?.version || '';

export default function Settings() {
  const router = useRouter();
  const { insets } = useEdgeToEdge({ statusBarStyle: 'dark' });
  const { t } = useInstantTranslation(SETTINGS_TEXTS);
  const {
    notificationsEnabled,
    orderUpdatesEnabled,
    promotionsEnabled,
    setNotifications,
    setOrderUpdates,
    setPromotions,
    checkNotificationPermissions,
    restoreDefaults,
  } = useSettingsStore();

  const [loggingOut, setLoggingOut] = useState(false);
  const [notificationLoading, setNotificationLoading] = useState(false);

  // Check notification permissions when screen loads - defer to avoid blocking navigation
  useEffect(() => {
    const timer = setTimeout(() => {
      checkNotificationPermissions();
    }, 100); // Small delay to allow navigation to complete first

    return () => clearTimeout(timer);
  }, [checkNotificationPermissions]);

  const handleResetDefaults = () => {
    Alert.alert(t.resetToDefaults, t.resetConfirmMessage, [
      { text: t.cancel, style: 'cancel' },
      {
        text: t.reset,
        style: 'destructive',
        onPress: async () => {
          await restoreDefaults();
          Alert.alert(t.success, t.resetSuccess);
        },
      },
    ]);
  };

  const handleLogout = () => {
    Alert.alert(t.logout, t.logoutConfirmMessage, [
      { text: t.cancel, style: 'cancel' },
      {
        text: t.logout,
        style: 'destructive',
        onPress: async () => {
          setLoggingOut(true);
          try {
            await supabase.auth.signOut();
          } catch (error) {
            console.error('Error signing out:', error);
          }
          useAuthStore.getState().clearAuth();
          router.replace('/(auth)/language');
        },
      },
    ]);
  };

  const toggleTrack = { false: SF.line, true: SF.cream2 };

  return (
    <View style={styles.safeArea}>
      <TaskHeader title={t.settings} onBack={() => router.back()} backLabel={t.goBack} />

      <ScrollView style={styles.container} contentContainerStyle={styles.content}>
        {/* Account Section */}
        <GroupTitle>{t.accountSettings}</GroupTitle>
        <SettingsRow
          icon="store-edit-outline"
          label={t.editShopProfile}
          description={t.editShopProfileDescription}
          onPress={() => router.push('/(main)/settings/edit-profile')}
        />

        <SectionBand />

        {/* App Preferences */}
        <GroupTitle>{t.appPreferences}</GroupTitle>
        <SettingsRow
          icon="translate"
          label={t.language}
          description={t.languageDescription}
          onPress={() => router.push('/(main)/settings/language')}
        />
        <RowDivider />
        <SettingsRow
          icon="format-size"
          label={t.textSize}
          description={t.textSizeDescription}
          onPress={() => router.push('/(main)/settings/font')}
        />

        <SectionBand />

        {/* Notifications Section */}
        <GroupTitle>{t.notifications}</GroupTitle>
        <SettingsRow
          icon="bell-outline"
          label={t.pushNotifications}
          description={t.pushNotificationsDescription}
          right={
            <View style={styles.switchWrap}>
              {notificationLoading && (
                <ActivityIndicator size="small" color={SF.awning} style={{ marginRight: 8 }} />
              )}
              <Switch
                value={notificationsEnabled}
                onValueChange={async (value) => {
                  tapHaptic();
                  setNotificationLoading(true);
                  try {
                    await setNotifications(value);
                  } catch (error) {
                    console.error('Error toggling notifications:', error);
                  } finally {
                    setNotificationLoading(false);
                  }
                }}
                disabled={notificationLoading}
                trackColor={toggleTrack}
                thumbColor={notificationsEnabled ? SF.awning : SF.paper}
                ios_backgroundColor={SF.line}
                accessibilityLabel={t.pushNotifications}
              />
            </View>
          }
        />
        <RowDivider />
        <SettingsRow
          icon="truck-delivery-outline"
          label={t.orderUpdates}
          description={t.orderUpdatesDescription}
          right={
            <Switch
              value={orderUpdatesEnabled}
              onValueChange={(value) => {
                tapHaptic();
                setOrderUpdates(value);
              }}
              disabled={!notificationsEnabled}
              trackColor={toggleTrack}
              thumbColor={orderUpdatesEnabled ? SF.awning : SF.paper}
              ios_backgroundColor={SF.line}
              accessibilityLabel={t.orderUpdates}
            />
          }
        />
        <RowDivider />
        {/* No WhatsApp switch here: order WhatsApp messages go only to sellers
            (notify-order-whatsapp), so a retailer switch would do nothing. Add
            <WhatsAppSwitch /> back when retailers start getting WhatsApp updates. */}
        <SettingsRow
          icon="tag-outline"
          label={t.promotionsOffers}
          description={t.promotionsOffersDescription}
          right={
            <Switch
              value={promotionsEnabled}
              onValueChange={(value) => {
                tapHaptic();
                setPromotions(value);
              }}
              disabled={!notificationsEnabled}
              trackColor={toggleTrack}
              thumbColor={promotionsEnabled ? SF.awning : SF.paper}
              ios_backgroundColor={SF.line}
              accessibilityLabel={t.promotionsOffers}
            />
          }
        />

        <SectionBand />

        {/* Help: real, tappable support contacts */}
        <GroupTitle>{t.helpSupport}</GroupTitle>
        <SettingsRow
          icon="phone-outline"
          label={t.callSupport}
          description={SUPPORT_PHONE}
          onPress={callSupport}
        />
        <RowDivider />
        <SettingsRow
          icon="whatsapp"
          label={t.whatsappSupport}
          description={t.whatsappSupportDescription}
          onPress={() => whatsappSupport()}
        />

        <SectionBand />

        {/* About */}
        <GroupTitle>{t.about}</GroupTitle>
        <SettingsRow icon="information-outline" label={t.appVersion} value={APP_VERSION} />
        <RowDivider />
        <SettingsRow
          icon="restore"
          label={t.resetToDefaults}
          description={t.resetToDefaultsDescription}
          onPress={handleResetDefaults}
          chevron={false}
        />
        <RowDivider />
        {/* Logout keeps its confirmation (handleLogout). */}
        <SettingsRow
          icon="logout"
          label={t.logout}
          onPress={handleLogout}
          danger
          disabled={loggingOut}
          accessibilityState={{ busy: loggingOut }}
          right={loggingOut ? <ActivityIndicator size="small" color={SF.danger} /> : undefined}
        />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: SF.paper,
  },
  container: {
    flex: 1,
    backgroundColor: SF.paper,
  },
  content: {
    paddingBottom: NAV_CLEARANCE,
  },
  switchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
  },
});
