/**
 * Set the business type (shop owner = 'retailer', wholesaler = 'seller') while
 * signing up, without logging out.
 *
 * Used by the "What kind of business do you run?" screen and by the switch
 * links on the two details forms. The owner's rule still holds: the type can
 * change only until that side's details are complete (utils/loginRole.ts
 * roleForLogin). Switching removes the other side's half-filled details so a
 * seller form left half done does not follow a shop owner around.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../supabase/supabase';
import { useAuthStore } from '../../store/auth';
import { SimpleAuthLoader } from './SimpleAuthLoader';
import { roleForLogin } from '../../utils/loginRole';

export type SignupRole = 'retailer' | 'seller';

const RETAILER_DRAFT_KEY = 'retailer_kyc_draft';

export function detailsRouteFor(role: string): '/(auth)/retailer-kyc' | '/(auth)/seller-kyc' {
  return role === 'retailer' ? '/(auth)/retailer-kyc' : '/(auth)/seller-kyc';
}

/** Returns the role the account has afterwards (unchanged when its details are complete). */
export async function setSignupRole(userId: string, wanted: SignupRole): Promise<string> {
  const { data: profile, error } = await supabase
    .from('profiles')
    .select('role, business_details')
    .eq('id', userId)
    .single();
  if (error) throw error;

  const current = String(profile.role ?? '');
  const { data: sellerDetails } = await supabase
    .from('seller_details')
    .select('business_name, owner_name, seller_type, registration_number, gst_number, address')
    .eq('user_id', userId)
    .maybeSingle();

  const finalRole = roleForLogin({
    existingRole: current,
    selectedRole: wanted,
    businessDetails: profile.business_details,
    sellerDetails,
  });

  if (finalRole !== current) {
    if (finalRole === 'retailer') {
      // Half-filled seller form: remove it.
      const { error: delError } = await supabase.from('seller_details').delete().eq('user_id', userId);
      if (delError) console.warn('[signupRole] Could not remove seller details:', delError);
      const { error: upError } = await supabase
        .from('profiles')
        .update({ role: 'retailer', updated_at: new Date().toISOString() })
        .eq('id', userId);
      if (upError) throw upError;
    } else {
      // Half-filled shop form: remove it (and the on-phone draft).
      const { error: upError } = await supabase
        .from('profiles')
        .update({ role: finalRole, business_details: null, updated_at: new Date().toISOString() })
        .eq('id', userId);
      if (upError) throw upError;
      await AsyncStorage.removeItem(RETAILER_DRAFT_KEY).catch(() => undefined);
    }
  }

  await AsyncStorage.setItem('user_role', finalRole);
  const store = useAuthStore.getState();
  if (store.user && store.user.id === userId && store.user.role !== finalRole) {
    const updated = {
      ...store.user,
      role: finalRole,
      ...(finalRole !== 'retailer' ? { business_details: null } : {}),
    } as typeof store.user;
    store.setUser(updated);
    // The cached profile decides where the app opens next time.
    await SimpleAuthLoader.cacheAuthData(updated as any).catch(() => undefined);
  }
  return finalRole;
}
