import React, { useEffect } from 'react';
import { View, StyleSheet, FlatList, RefreshControl, Pressable, Text, ActivityIndicator } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { NotificationItem } from '../../../components/notifications/NotificationItem';
import { useNotificationsStore } from '../../../store/notifications';
import { useInstantTranslation } from '../../../hooks/useInstantTranslation';
import { DisplayText } from '../../../components/shopfront/DisplayText';
import { MIN_TOUCH, RADIUS, SF, SPACE, TYPE } from '../../../constants/shopfront';

// Space under the list so the last row clears the floating bottom nav.
const NAV_CLEARANCE = 120;

const TEXTS = {
  title: 'Notifications',
  unread: 'unread',
  markAllRead: 'Mark all as read',
  empty: 'No notifications yet',
  emptyMessage: 'Order updates and offers will appear here.',
  goBack: 'Go back',
};

export default function Notifications() {
  const router = useRouter();
  const { notifications, loading, unreadCount, fetchNotifications, markAsRead, markAllAsRead } =
    useNotificationsStore();
  const { t } = useInstantTranslation(TEXTS);

  useEffect(() => {
    fetchNotifications();
  }, []);

  const topBar = (
    <View style={styles.topBar}>
      <Pressable
        style={styles.backButton}
        onPress={() => router.back()}
        android_ripple={{ color: SF.cream2, borderless: true }}
        accessibilityRole="button"
        accessibilityLabel={t.goBack}
      >
        <MaterialCommunityIcons name="arrow-left" size={26} color={SF.cocoa} />
      </Pressable>
      <DisplayText style={styles.topBarTitle} accessibilityRole="header" numberOfLines={1}>
        {t.title}
      </DisplayText>
    </View>
  );

  if (loading && notifications.length === 0) {
    return (
      <View style={styles.container}>
        {topBar}
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" color={SF.awning} />
        </View>
      </View>
    );
  }

  if (notifications.length === 0) {
    return (
      <View style={styles.container}>
        {topBar}
        <View style={styles.centerContainer}>
          <View style={styles.emptyIcon}>
            <MaterialCommunityIcons name="bell-outline" size={34} color={SF.awning} />
          </View>
          <DisplayText style={styles.emptyTitle} accessibilityRole="header">{t.empty}</DisplayText>
          <Text style={styles.emptyText}>{t.emptyMessage}</Text>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {topBar}
      <FlatList
        data={notifications}
        renderItem={({ item }) => <NotificationItem notification={item} onMarkAsRead={markAsRead} />}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.listContent}
        refreshControl={
          <RefreshControl
            refreshing={loading}
            onRefresh={fetchNotifications}
            colors={[SF.awning]}
            tintColor={SF.awning}
          />
        }
        ListHeaderComponent={
          unreadCount > 0 ? (
            <View style={styles.unreadBar}>
              <Text style={styles.unreadText}>
                {unreadCount} {t.unread}
              </Text>
              <Pressable
                onPress={markAllAsRead}
                style={styles.markAllButton}
                android_ripple={{ color: SF.cream2 }}
                accessibilityRole="button"
              >
                <Text style={styles.markAllText}>{t.markAllRead}</Text>
              </Pressable>
            </View>
          ) : null
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: SF.paper,
  },
  // Task header: white, 48dp back button, display title.
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 60,
    paddingLeft: SPACE.xs,
    paddingRight: SPACE.lg,
    backgroundColor: SF.paper,
    borderBottomWidth: 1,
    borderBottomColor: SF.line,
  },
  backButton: {
    width: MIN_TOUCH,
    height: MIN_TOUCH,
    borderRadius: MIN_TOUCH / 2,
    justifyContent: 'center',
    alignItems: 'center',
  },
  topBarTitle: {
    flex: 1,
    fontSize: 21,
    lineHeight: 28,
    color: SF.cocoa,
    marginLeft: SPACE.xs,
  },
  centerContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: SPACE.xl,
  },
  emptyIcon: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: SF.cream,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: SPACE.lg,
  },
  emptyTitle: {
    ...TYPE.section,
    color: SF.cocoa,
    textAlign: 'center',
  },
  emptyText: {
    ...TYPE.body,
    marginTop: SPACE.sm,
    color: SF.ink2,
    textAlign: 'center',
  },
  listContent: {
    paddingBottom: NAV_CLEARANCE,
  },
  unreadBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    paddingLeft: SPACE.lg,
    paddingRight: SPACE.sm,
    paddingVertical: SPACE.xs,
    borderBottomWidth: 1,
    borderBottomColor: SF.line,
  },
  unreadText: {
    ...TYPE.meta,
    color: SF.ink,
  },
  markAllButton: {
    minHeight: MIN_TOUCH,
    justifyContent: 'center',
    paddingHorizontal: SPACE.sm,
    borderRadius: RADIUS.sm,
    overflow: 'hidden',
  },
  markAllText: {
    ...TYPE.label,
    color: SF.awning,
  },
});
