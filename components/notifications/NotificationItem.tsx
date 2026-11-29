import React from 'react';
import { View, StyleSheet, Pressable, Text } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useInstantTranslation } from '../../hooks/useInstantTranslation';
import { RADIUS, SF, SPACE, TYPE } from '../../constants/shopfront';
const TEXTS = {
  daysAgo: 'days ago',
  hoursAgo: 'hours ago',
  minutesAgo: 'minutes ago',
  justNow: 'just now',
  notification: 'Notification',
};

export interface Notification {
  id: string;
  title: string;
  message: string;
  type: 'order' | 'payment' | 'promotion' | 'system';
  read: boolean;
  created_at: string;
  data?: {
    orderId?: string;
    paymentId?: string;
    promotionId?: string;
  };
}

interface NotificationItemProps {
  notification: Notification;
  onMarkAsRead: (id: string) => void;
}

const getTimeAgo = (date: string, t: typeof TEXTS) => {
  const now = new Date().getTime();
  const past = new Date(date).getTime();
  const diff = now - past;

  const minutes = Math.floor(diff / 60000);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);

  if (days > 0) return `${days} ${t.daysAgo}`;
  if (hours > 0) return `${hours} ${t.hoursAgo}`;
  if (minutes > 0) return `${minutes} ${t.minutesAgo}`;
  return t.justNow;
};

export function NotificationItem({ notification, onMarkAsRead }: NotificationItemProps) {
  const router = useRouter();
  const { t } = useInstantTranslation(TEXTS);
  const handlePress = () => {
    onMarkAsRead(notification.id);
    
    // Navigate based on notification type
    switch (notification.type) {
      case 'order':
        if (notification.data?.orderId) {
          router.push(`/(main)/orders/${notification.data.orderId}`);
        }
        break;
      case 'payment':
        if (notification.data?.paymentId) {
          router.push('/(main)/payment/methods');
        }
        break;
      // Promotions have no detail screen (there is no /promotions route), so
      // tapping one only marks it read instead of opening an error screen.
    }
  };

  const getIcon = (): React.ComponentProps<typeof MaterialCommunityIcons>['name'] => {
    switch (notification.type) {
      case 'order': return 'package-variant';
      case 'payment': return 'cash';
      case 'promotion': return 'tag-outline';
      default: return 'bell-outline';
    }
  };

  const title = notification?.title || t.notification;
  const timeAgo = getTimeAgo(notification.created_at, t);
  return (
    <Pressable
      style={[styles.container, !notification.read && styles.unread]}
      onPress={handlePress}
      android_ripple={{ color: SF.cream2 }}
      accessibilityRole="button"
      accessibilityLabel={[title, notification?.message, timeAgo].filter(Boolean).join(', ')}
    >
      <View style={[styles.iconWell, !notification.read && styles.iconWellOnCream]}>
        <MaterialCommunityIcons name={getIcon()} size={24} color={SF.awning} />
      </View>
      <View style={styles.content}>
        <Text style={styles.title}>{title}</Text>
        {!!notification?.message && <Text style={styles.message}>{notification.message}</Text>}
        <Text style={styles.time}>{timeAgo}</Text>
      </View>
      {!notification.read && <View style={styles.unreadDot} />}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  // Hairline-separated rows; unread rows sit on cream.
  container: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingHorizontal: SPACE.lg,
    paddingVertical: SPACE.md + 2,
    backgroundColor: SF.paper,
    borderBottomWidth: 1,
    borderBottomColor: SF.line,
  },
  unread: {
    backgroundColor: SF.cream,
  },
  iconWell: {
    width: 44,
    height: 44,
    borderRadius: RADIUS.md,
    backgroundColor: SF.cream,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Keeps the well visible when the row itself is cream.
  iconWellOnCream: {
    backgroundColor: SF.paper,
  },
  content: {
    flex: 1,
    marginLeft: SPACE.md,
  },
  title: {
    ...TYPE.bodyStrong,
    color: SF.cocoa,
  },
  message: {
    fontSize: 15,
    lineHeight: 21,
    color: SF.ink,
    marginTop: 2,
  },
  time: {
    fontSize: 13.5,
    lineHeight: 18,
    color: SF.ink2,
    marginTop: SPACE.xs,
  },
  unreadDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: SF.awning,
    marginLeft: SPACE.sm,
    marginTop: 6,
  },
});
