import messaging from '@react-native-firebase/messaging';
import { Platform, Alert, Linking } from 'react-native';
import { router } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../supabase/supabase';
import { NotificationPermissionService } from '../permissions/NotificationPermissionService';
import { isFirebaseInitialized, checkFirebaseInitialization, waitForFirebaseInitialization } from './firebase';

export interface FCMNotification {
  title: string;
  body: string;
  data?: Record<string, any>;
  type?: 'order_update' | 'delivery_update' | 'otp' | 'general';
}

class FCMService {
  private isInitialized = false;
  private fcmToken: string | null = null;
  private messageUnsubscribe?: () => void;
  private notificationOpenedUnsubscribe?: () => void;
  private tokenRefreshUnsubscribe?: () => void;

  private async waitForFirebase(): Promise<void> {
    await waitForFirebaseInitialization();
    console.log('FCM: Firebase app ready, proceeding with messaging initialization');
  }

  async initialize(): Promise<boolean> {
    try {
      console.log('FCM: Initializing Firebase Cloud Messaging...');
      
      // Wait for Firebase to be ready
      await this.waitForFirebase();
      
      // Request all necessary permissions (Android 13+ and Firebase)
      const permissionResult = await NotificationPermissionService.requestNotificationPermissions();
      
      if (!permissionResult.granted) {
        console.log('FCM: Notification permissions not granted:', permissionResult.error);
        return false;
      }
      
      console.log('FCM: All notification permissions granted');
      
      // Get FCM token
      const token = await messaging().getToken();
      if (token) {
        console.log('FCM: Token obtained:', token.substring(0, 20) + '...');
        this.fcmToken = token;
        
        // Save token to storage and database
        await AsyncStorage.setItem('fcm_token', token);
        await this.updateTokenInDatabase(token);
      } else {
        console.log('FCM: Failed to get token');
        return false;
      }
      
      // Clean up any existing listeners before re-registering
      this.cleanupListeners();

      // Set up message handlers
      this.setupMessageHandlers();

      // Set up token refresh handler
      this.setupTokenRefreshHandler();
      
      this.isInitialized = true;
      console.log('FCM: Initialization completed successfully');
      return true;
      
    } catch (error) {
      console.error('FCM: Initialization failed:', error);
      return false;
    }
  }

  async getFCMToken(): Promise<string | null> {
    try {
      const token = await messaging().getToken();
      this.fcmToken = token;
      
      // Store token locally
      await AsyncStorage.setItem('fcm_token', token);
      
      // Update token in Supabase
      await this.updateTokenInDatabase(token);
      
      console.log('FCM Token:', token);
      return token;
    } catch (error) {
      console.error('FCM: Error getting token:', error);
      return null;
    }
  }

  private async updateTokenInDatabase(token: string) {
    try {
      const userPhone = await AsyncStorage.getItem('user_phone');
      if (!userPhone) return;

      const { error } = await supabase
        .from('profiles')
        .update({ fcm_token: token })
        .eq('phone_number', userPhone);

      if (error) {
        console.error('FCM: Error updating token in database:', error);
      } else {
        console.log('FCM: Token updated in database');
      }
    } catch (error) {
      console.error('FCM: Error updating token:', error);
    }
  }

  private cleanupListeners() {
    this.messageUnsubscribe?.();
    this.messageUnsubscribe = undefined;
    this.notificationOpenedUnsubscribe?.();
    this.notificationOpenedUnsubscribe = undefined;
    this.tokenRefreshUnsubscribe?.();
    this.tokenRefreshUnsubscribe = undefined;
  }

  private setupMessageHandlers() {
    // Handle foreground messages
    this.messageUnsubscribe = messaging().onMessage(async (remoteMessage) => {
      console.log('FCM: Foreground message received:', remoteMessage);
      this.handleForegroundMessage(remoteMessage);
    });

    // Handle background/quit state messages
    this.notificationOpenedUnsubscribe = messaging().onNotificationOpenedApp((remoteMessage) => {
      console.log('FCM: Notification opened app:', remoteMessage);
      this.handleNotificationPress(remoteMessage);
    });

    // Handle app opened from quit state
    messaging()
      .getInitialNotification()
      .then((remoteMessage) => {
        if (remoteMessage) {
          console.log('FCM: App opened from quit state:', remoteMessage);
          this.handleNotificationPress(remoteMessage);
        }
      });

    // Handle background messages
    messaging().setBackgroundMessageHandler(async (remoteMessage) => {
      console.log('FCM: Background message received:', remoteMessage);
      this.handleBackgroundMessage(remoteMessage);
    });
  }

  private setupTokenRefreshHandler() {
    this.tokenRefreshUnsubscribe = messaging().onTokenRefresh((token) => {
      console.log('FCM: Token refreshed:', token);
      this.fcmToken = token;
      AsyncStorage.setItem('fcm_token', token);
      this.updateTokenInDatabase(token);
    });
  }

  private handleForegroundMessage(remoteMessage: any) {
    const { notification, data } = remoteMessage;
    
    if (notification) {
      // Show in-app notification
      Alert.alert(
        notification.title || 'Notification',
        notification.body || '',
        [
          {
            text: 'OK',
            onPress: () => this.handleNotificationPress(remoteMessage)
          }
        ]
      );
    }

    // Add to notifications store
    this.addToNotificationStore(remoteMessage);
  }

  private handleBackgroundMessage(remoteMessage: any) {
    console.log('FCM: Handling background message:', remoteMessage);
    // Add to notifications store
    this.addToNotificationStore(remoteMessage);
  }

  /**
   * Resolve a notification payload to a route.
   *
   * Returns null when there is nothing better to do than leave the user where
   * they are — an OTP notification, for instance, is informational and should not
   * yank the screen out from under someone mid-task.
   */
  private resolveNotificationRoute(
    data: Record<string, any> | undefined
  ): { pathname: string; params?: Record<string, string> } | null {
    if (!data) return null;

    const orderId = data.orderId || data.order_id || data.master_order_id;

    switch (data.type) {
      case 'order_update':
      case 'delivery_update':
      case 'payment':
      case 'payment_update':
        // A concrete order to show; otherwise fall through to the list.
        return orderId
          ? { pathname: '/(main)/orders/[id]', params: { id: String(orderId) } }
          : { pathname: '/(main)/orders' };

      case 'new_order':
        // Seller-facing. The inbox is correct here rather than the buyer's order
        // detail screen, which is not the seller's view of the order.
        return { pathname: '/(main)/notifications' };

      case 'otp':
        // Deliberately no navigation: the code is in the notification itself.
        return null;

      default:
        return { pathname: '/(main)/notifications' };
    }
  }

  /**
   * Navigate, retrying briefly while the router mounts.
   *
   * getInitialNotification() resolves during startup, which can be before the
   * Expo Router tree exists. A single push at that moment is silently lost, which
   * is the cold-start half of "tapping a notification does nothing". Retrying for
   * a few seconds covers the gap without needing the navigator to call back into
   * this service.
   */
  private navigateToRoute(
    route: { pathname: string; params?: Record<string, string> },
    attempt: number = 0
  ) {
    const MAX_ATTEMPTS = 12; // ~6s at 500ms
    try {
      router.push({ pathname: route.pathname, params: route.params });
      console.log('FCM: navigated to', route.pathname);
    } catch (error) {
      if (attempt < MAX_ATTEMPTS) {
        setTimeout(() => this.navigateToRoute(route, attempt + 1), 500);
      } else {
        console.warn(
          'FCM: could not navigate to',
          route.pathname,
          '- navigation never became ready',
          error
        );
      }
    }
  }

  private handleNotificationPress(remoteMessage: any) {
    const { data } = remoteMessage;

    // This previously only console.logged the intended destination, so every
    // notification tap — foreground, background and cold start — left the user on
    // whatever screen they were already on.
    const route = this.resolveNotificationRoute(data);

    if (!route) {
      console.log('FCM: notification has no destination, staying put', {
        type: data?.type,
      });
      return;
    }

    this.navigateToRoute(route);
  }

  private addToNotificationStore(remoteMessage: any) {
    const { notification, data } = remoteMessage;
    
    if (notification) {
      const notificationItem = {
        id: Date.now().toString(),
        title: notification.title || 'Notification',
        message: notification.body || '',
        type: this.mapNotificationType(data?.type || 'general'),
        data: data || {},
        read: false,
        created_at: new Date().toISOString()
      };

      // Save to database (the store will be updated when components fetch notifications)
      this.saveNotificationToDatabase(notificationItem);
    }
  }

  private mapNotificationType(fcmType: string): 'order' | 'payment' | 'promotion' | 'system' {
    switch (fcmType) {
      case 'order_update':
      case 'delivery_update':
        return 'order';
      case 'payment':
        return 'payment';
      case 'promotion':
        return 'promotion';
      default:
        return 'system';
    }
  }

  private async saveNotificationToDatabase(notification: any) {
    try {
      // Get current user session
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        console.log('FCM: No authenticated user, skipping notification save');
        return;
      }

      const { error } = await supabase
        .from('notifications')
        .insert({
          ...notification,
          user_id: user.id
        });

      if (error) {
        console.error('FCM: Error saving notification to database:', error);
      }
    } catch (error) {
      console.error('FCM: Error saving notification:', error);
    }
  }

  // Method to send notification (for testing or admin use)
  async sendNotification(notification: FCMNotification, targetToken?: string) {
    try {
      // This would typically be called from your backend
      // For testing purposes, you can use Firebase Admin SDK from your backend
      console.log('FCM: Sending notification:', notification);
      
      // In a real app, you would call your backend API here
      // Example: await fetch('/api/send-notification', { ... })
      
    } catch (error) {
      console.error('FCM: Error sending notification:', error);
    }
  }

  // Get current FCM token
  async getCurrentToken(): Promise<string | null> {
    try {
      // Ensure service is initialized
      if (!this.isInitialized) {
        console.log('FCM: Service not initialized, initializing now...');
        await this.initialize();
      }
      
      // Check if we have permission
      const hasPermission = await this.isNotificationEnabled();
      if (!hasPermission) {
        console.log('FCM: Notification permission not granted');
        return null;
      }
      
      // If we already have a token, return it
      if (this.fcmToken) {
        return this.fcmToken;
      }
      
      // Try to get token from storage first
      const storedToken = await AsyncStorage.getItem('fcm_token');
      if (storedToken) {
        this.fcmToken = storedToken;
        return storedToken;
      }
      
      // If no stored token, get fresh token
      const token = await messaging().getToken();
      if (token) {
        this.fcmToken = token;
        await AsyncStorage.setItem('fcm_token', token);
        await this.updateTokenInDatabase(token);
        return token;
      }
      
      return null;
    } catch (error) {
      console.error('FCM: Error getting current token:', error);
      return null;
    }
  }

  // Check if notifications are enabled
  async isNotificationEnabled(): Promise<boolean> {
    const authStatus = await messaging().hasPermission();
    return authStatus === messaging.AuthorizationStatus.AUTHORIZED ||
           authStatus === messaging.AuthorizationStatus.PROVISIONAL;
  }

  // Subscribe to topic
  async subscribeToTopic(topic: string) {
    try {
      await messaging().subscribeToTopic(topic);
      console.log(`FCM: Subscribed to topic: ${topic}`);
    } catch (error) {
      console.error(`FCM: Error subscribing to topic ${topic}:`, error);
    }
  }

  // Unsubscribe from topic
  async unsubscribeFromTopic(topic: string) {
    try {
      await messaging().unsubscribeFromTopic(topic);
      console.log(`FCM: Unsubscribed from topic: ${topic}`);
    } catch (error) {
      console.error(`FCM: Error unsubscribing from topic ${topic}:`, error);
    }
  }
}

// Export singleton instance
export const fcmService = new FCMService();
export default fcmService;