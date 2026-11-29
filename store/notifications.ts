import { create } from 'zustand';
import { Notification } from '../components/notifications/NotificationItem';
import { supabase } from '../services/supabase/supabase';

/** The signed-in user's id (auth.uid()), read from the local session. */
async function currentUserId(): Promise<string | null> {
  try {
    const { data } = await supabase.auth.getSession();
    return data.session?.user?.id ?? null;
  } catch {
    return null;
  }
}

interface NotificationsState {
  notifications: Notification[];
  unreadCount: number;
  loading: boolean;
  error: string | null;
  fetchNotifications: () => Promise<void>;
  markAsRead: (id: string) => Promise<void>;
  markAllAsRead: () => Promise<void>;
  addNotification: (notification: Notification) => void;
}

export const useNotificationsStore = create<NotificationsState>((set, get) => ({
  notifications: [],
  unreadCount: 0,
  loading: false,
  error: null,

  fetchNotifications: async () => {
    set({ loading: true });
    try {
      // Production RLS lets any signed-in user read every notification, so the
      // query itself must be limited to this user's rows.
      const userId = await currentUserId();
      if (!userId) {
        set({ notifications: [], unreadCount: 0, error: null });
        return;
      }
      const { data, error } = await supabase
        .from('notifications')
        .select('*')
        .eq('user_id', userId)
        .order('created_at', { ascending: false });

      if (error) throw error;

      set({
        notifications: data as Notification[],
        unreadCount: data.filter(n => !n.read).length,
        error: null
      });
    } catch (error) {
      console.error('Error fetching notifications:', error);
      set({ error: error instanceof Error ? error.message : 'Failed to fetch notifications' });
    } finally {
      set({ loading: false });
    }
  },

  markAsRead: async (id: string) => {
    try {
      const notification = get().notifications.find(n => n.id === id);
      if (!notification || notification.read) return;

      const { error } = await supabase
        .from('notifications')
        .update({ read: true })
        .eq('id', id);

      if (error) throw error;

      set(state => ({
        notifications: state.notifications.map(n =>
          n.id === id ? { ...n, read: true } : n
        ),
        unreadCount: Math.max(0, state.unreadCount - 1)
      }));
    } catch (error) {
      console.error('Error marking notification as read:', error);
      set({ error: error instanceof Error ? error.message : 'Failed to mark notification as read' });
    }
  },

  markAllAsRead: async () => {
    try {
      const userId = await currentUserId();
      if (!userId) return;
      // A seller may also match rows they created for a buyer (seller_id
      // policy), so only mark this user's own notifications.
      const { error } = await supabase
        .from('notifications')
        .update({ read: true })
        .eq('user_id', userId)
        .eq('read', false);

      if (error) throw error;

      set(state => ({
        notifications: state.notifications.map(n => ({ ...n, read: true })),
        unreadCount: 0
      }));
    } catch (error) {
      console.error('Error marking all notifications as read:', error);
      set({ error: error instanceof Error ? error.message : 'Failed to mark all as read' });
    }
  },

  addNotification: (notification: Notification) => {
    set(state => ({
      notifications: [notification, ...state.notifications],
      unreadCount: notification.read ? state.unreadCount : state.unreadCount + 1
    }));
  },
})); 