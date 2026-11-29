import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { NotificationPermissionService } from '../services/permissions/NotificationPermissionService';
import { setFontScaleSetting, type FontSizeSetting } from '../utils/fontScale';

export interface SettingsState {
  // Notifications
  notificationsEnabled: boolean;
  orderUpdatesEnabled: boolean;
  promotionsEnabled: boolean;

  // Appearance
  /**
   * Retained for persisted-state compatibility only. Screens hardcode light
   * colours, so dark mode is not offered and ThemeProvider ignores this.
   */
  darkMode: boolean;
  /** Retained for persisted-state compatibility. No custom fonts are bundled. */
  fontFamily: 'default' | 'roboto' | 'open-sans' | 'lato';
  /** App-wide text size, applied live by utils/fontScale. */
  fontSize: FontSizeSetting;

  // App settings
  language: 'en' | 'hi' | 'ml' | 'ta' | 'te' | 'kn' | 'mr' | 'bn';

  // Actions
  setNotifications: (enabled: boolean) => Promise<void>;
  setOrderUpdates: (enabled: boolean) => void;
  setPromotions: (enabled: boolean) => void;
  setDarkMode: (enabled: boolean) => void;
  setFontFamily: (font: 'default' | 'roboto' | 'open-sans' | 'lato') => void;
  setFontSize: (size: FontSizeSetting) => void;
  setLanguage: (lang: 'en' | 'hi' | 'ml' | 'ta' | 'te' | 'kn' | 'mr' | 'bn') => void;
  checkNotificationPermissions: () => Promise<void>;
  clearCache: () => Promise<void>;
  backupData: () => Promise<boolean>;
  restoreDefaults: () => void;
}

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set, get) => ({
      // Default values
      notificationsEnabled: true,
      orderUpdatesEnabled: true,
      promotionsEnabled: true,
      darkMode: false,
      fontFamily: 'default',
      fontSize: 'medium',
      language: 'en',

      // Actions
      setNotifications: async (enabled) => {
        if (enabled) {
          // If user wants to enable notifications, request permissions
          try {
            const result = await NotificationPermissionService.requestPermissionsWithRationale();
            const actuallyEnabled = result.granted;

            set({
              notificationsEnabled: actuallyEnabled,
              // Disable dependent settings if permissions not granted
              orderUpdatesEnabled: actuallyEnabled ? get().orderUpdatesEnabled : false,
              promotionsEnabled: actuallyEnabled ? get().promotionsEnabled : false,
            });
          } catch (error) {
            console.error('Error requesting notification permissions:', error);
            set({ notificationsEnabled: false });
          }
        } else {
          // User wants to disable notifications
          set({
            notificationsEnabled: false,
            orderUpdatesEnabled: false,
            promotionsEnabled: false,
          });
        }
      },

      setOrderUpdates: (enabled) => set({ orderUpdatesEnabled: enabled }),
      setPromotions: (enabled) => set({ promotionsEnabled: enabled }),
      // Dark mode is not supported (see darkMode above); always store false.
      setDarkMode: (_enabled) => set({ darkMode: false }),
      setFontFamily: (font) => set({ fontFamily: font }),
      setFontSize: (size) => {
        setFontScaleSetting(size);
        set({ fontSize: size });
      },
      setLanguage: (lang) => set({ language: lang }),

      clearCache: async () => {
        // In a real app, you would clear cached images, data, etc.
        // For this demo, we'll just return a successful result
        return Promise.resolve();
      },

      backupData: async () => {
        // In a real app, this would backup user data to the cloud
        // For this demo, we'll just return a successful result
        return Promise.resolve(true);
      },

      checkNotificationPermissions: async () => {
        try {
          const result = await NotificationPermissionService.checkNotificationPermissions();
          const currentState = get();

          // Update the state to reflect actual permission status
          if (currentState.notificationsEnabled !== result.granted) {
            set({
              notificationsEnabled: result.granted,
              // Disable dependent settings if permissions not granted
              orderUpdatesEnabled: result.granted ? currentState.orderUpdatesEnabled : false,
              promotionsEnabled: result.granted ? currentState.promotionsEnabled : false,
            });
          }
        } catch (error) {
          console.error('Error checking notification permissions:', error);
        }
      },

      // Keeps the chosen language: resetting a Hindi/Tamil user to English would
      // leave them unable to read the screen they need to switch it back.
      restoreDefaults: () => {
        setFontScaleSetting('medium');
        set({
          notificationsEnabled: true,
          orderUpdatesEnabled: true,
          promotionsEnabled: true,
          darkMode: false,
          fontFamily: 'default',
          fontSize: 'medium',
        });
      }
    }),
    {
      name: 'dukaaon-settings',
      storage: createJSONStorage(() => AsyncStorage),
      onRehydrateStorage: () => (state) => {
        setFontScaleSetting(state?.fontSize ?? 'medium');
      },
    }
  )
);