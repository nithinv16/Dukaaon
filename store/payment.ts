import { create } from 'zustand';
import { PaymentMethod } from '../types/payment';
import { supabase } from '../services/supabase/supabase';
import { useAuthStore } from './auth';
import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * The buyer's chosen payment method is remembered on the device, so a cold
 * start shows what they picked last time instead of "Add Payment Method".
 * Cash on Delivery is the fallback when nothing has been chosen: it needs no
 * setup and is what most retailers use.
 */
const DEFAULT_METHOD_KEY = 'dukaaon.defaultPaymentMethod.v1';

export const COD_PAYMENT_METHOD: PaymentMethod = {
  id: 'cod',
  type: 'cod',
  title: 'Cash on Delivery',
  is_default: true,
  details: {},
  user_id: 'system',
  created_at: new Date(0).toISOString(),
};

async function persistDefaultMethod(method: PaymentMethod | null): Promise<void> {
  try {
    const userId = useAuthStore.getState().user?.id;
    if (!method) {
      await AsyncStorage.removeItem(DEFAULT_METHOD_KEY);
      return;
    }
    await AsyncStorage.setItem(DEFAULT_METHOD_KEY, JSON.stringify({ userId, method }));
  } catch (error) {
    console.warn('[PaymentStore] Could not save default payment method:', error);
  }
}

async function readPersistedDefaultMethod(): Promise<PaymentMethod | null> {
  try {
    const raw = await AsyncStorage.getItem(DEFAULT_METHOD_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { userId?: string; method?: PaymentMethod };
    const userId = useAuthStore.getState().user?.id;
    // Never carry one account's choice over to another account on the same phone.
    if (parsed?.userId && userId && parsed.userId !== userId) return null;
    return parsed?.method?.type ? parsed.method : null;
  } catch (error) {
    console.warn('[PaymentStore] Could not read default payment method:', error);
    return null;
  }
}

interface PaymentState {
  paymentMethods: PaymentMethod[];
  defaultMethod: PaymentMethod | null;
  loading: boolean;
  error: string | null;
  fetchPaymentMethods: () => Promise<void>;
  addPaymentMethod: (method: Omit<PaymentMethod, 'id' | 'created_at'>) => Promise<void>;
  removePaymentMethod: (id: string) => Promise<void>;
  setDefaultMethod: (method: PaymentMethod | string) => Promise<void>;
  /** Restore the remembered method (falls back to Cash on Delivery). */
  hydrateDefaultMethod: () => Promise<void>;
}

export const usePaymentStore = create<PaymentState>((set, get) => ({
  paymentMethods: [],
  // Cash on Delivery until the remembered choice is restored.
  defaultMethod: COD_PAYMENT_METHOD,
  loading: false,
  error: null,

  fetchPaymentMethods: async () => {
    try {
      set({ loading: true });
      const user = useAuthStore.getState().user;
      if (!user) throw new Error('No user found');

      const { data, error } = await supabase
        .from('payment_methods')
        .select('*')
        .eq('user_id', user.id)
        .order('is_default', { ascending: false });

      if (error) throw error;

      const methods = data as PaymentMethod[];
      // A saved method marked default wins; otherwise keep what the buyer last
      // picked on this device (COD / Razorpay are not rows in payment_methods),
      // and fall back to Cash on Delivery.
      const remembered = await readPersistedDefaultMethod();
      const rememberedIsValid =
        !!remembered &&
        (remembered.type === 'cod' ||
          remembered.type === 'razorpay' ||
          methods.some(m => m.id === remembered.id));
      const defaultMethod =
        (rememberedIsValid
          ? methods.find(m => m.id === remembered!.id) || remembered
          : null) ||
        methods.find(m => m.is_default) ||
        COD_PAYMENT_METHOD;

      set({
        paymentMethods: methods,
        defaultMethod,
        loading: false,
        error: null
      });
    } catch (error) {
      console.error('Error fetching payment methods:', error);
      const remembered = (await readPersistedDefaultMethod()) || get().defaultMethod || COD_PAYMENT_METHOD;
      set({
        loading: false,
        defaultMethod: remembered,
        error: error instanceof Error ? error.message : 'Failed to fetch payment methods',
      });
    }
  },

  addPaymentMethod: async (method) => {
    try {
      set({ loading: true });
      
      const user = useAuthStore.getState().user;
      if (!user) throw new Error('You must be logged in to add a payment method');

      // First check if we need to reset other default methods
      if (method.is_default) {
        await supabase
          .from('payment_methods')
          .update({ is_default: false })
          .eq('user_id', user.id);
      }

      // Add timestamp and add proper values
      const paymentData = {
        ...method,
        user_id: user.id,
        created_at: new Date().toISOString()
      };
      
      console.log('Inserting payment method with data:', paymentData);
      
      const { data, error } = await supabase
        .from('payment_methods')
        .insert(paymentData)
        .select()
        .single();

      if (error) {
        console.error('Database error:', error);
        throw error;
      }

      set(state => ({
        paymentMethods: [...state.paymentMethods, data],
        defaultMethod: method.is_default ? data : state.defaultMethod,
        loading: false,
        error: null
      }));
      if (method.is_default) await persistDefaultMethod(data);

      return data;
    } catch (error) {
      console.error('Error adding payment method:', error);
      set({ loading: false, error: error instanceof Error ? error.message : 'Failed to add payment method' });
      throw error;
    }
  },

  removePaymentMethod: async (id) => {
    try {
      set({ loading: true });
      
      const user = useAuthStore.getState().user;
      if (!user) throw new Error('No user found');
      
      const { error } = await supabase
        .from('payment_methods')
        .delete()
        .eq('id', id)
        .eq('user_id', user.id);  // Important: Add the user_id check

      if (error) throw error;

      set(state => ({
        paymentMethods: state.paymentMethods.filter(m => m.id !== id),
        defaultMethod: state.defaultMethod?.id === id ? COD_PAYMENT_METHOD : state.defaultMethod,
        loading: false,
        error: null
      }));
      if (get().defaultMethod?.id === 'cod') await persistDefaultMethod(COD_PAYMENT_METHOD);
    } catch (error) {
      console.error('Error removing payment method:', error);
      set({ loading: false, error: error instanceof Error ? error.message : 'Failed to remove payment method' });
      throw error;
    }
  },

  setDefaultMethod: async (methodOrId: PaymentMethod | string) => {
    if (typeof methodOrId === 'string' && methodOrId !== 'cod') {
      // Handle existing payment method
      try {
        set({ loading: true });
        
        const user = useAuthStore.getState().user;
        if (!user) throw new Error('No user found');

        // First, reset all payment methods to non-default
        const { error } = await supabase
          .from('payment_methods')
          .update({ is_default: false })
          .eq('user_id', user.id);

        if (error) throw error;

        // Then set the selected method as default
        const { error: error2 } = await supabase
          .from('payment_methods')
          .update({ is_default: true })
          .eq('id', methodOrId)
          .eq('user_id', user.id);

        if (error2) throw error2;

        set(state => ({
          paymentMethods: state.paymentMethods.map(m => ({
            ...m,
            is_default: m.id === methodOrId
          })),
          defaultMethod: state.paymentMethods.find(m => m.id === methodOrId) || null,
          loading: false,
          error: null
        }));
        await persistDefaultMethod(get().defaultMethod);
      } catch (error) {
        console.error('Error setting default method:', error);
        set({ loading: false, error: error instanceof Error ? error.message : 'Failed to set default method' });
        throw error;
      }
    } else {
      // Handle COD or new payment method (COD / Razorpay are not stored rows)
      const method =
        typeof methodOrId === 'string' ? COD_PAYMENT_METHOD : (methodOrId as PaymentMethod);
      set({ defaultMethod: method, loading: false });
      await persistDefaultMethod(method);
    }
  },

  hydrateDefaultMethod: async () => {
    const remembered = await readPersistedDefaultMethod();
    set({ defaultMethod: remembered || get().defaultMethod || COD_PAYMENT_METHOD });
  },
})); 