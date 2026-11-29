/**
 * "WhatsApp messages" on/off switch, stored in
 * user_notification_settings.whatsapp_enabled (default ON for everyone).
 *
 * The server reads this before sending order messages (notify-order-whatsapp).
 * If the column does not exist yet (hotfix not applied) or the read fails, the
 * row shows ON and stays usable; a failed save reverts the switch and says so.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Switch, Alert } from 'react-native';
import { supabase } from '../../services/supabase/supabase';
import { useAuthStore } from '../../store/auth';
import { useInstantTranslation } from '../../hooks/useInstantTranslation';
import { userFacingError, withTimeout, translateNow } from '../../utils/userFacingError';
import { tapHaptic, warningHaptic } from '../../utils/haptics';
import { SF } from '../../constants/shopfront';
import { SettingsRow } from './AccountUI';

const TEXTS = {
  label: 'WhatsApp messages',
  description: 'Get order updates on WhatsApp',
  saveFailed: 'Could not change this setting. Please try again.',
  ok: 'OK',
};

export function WhatsAppSwitch({ description }: { description?: string }) {
  const userId = useAuthStore((s) => s.user?.id);
  const { t } = useInstantTranslation(TEXTS);
  const [enabled, setEnabled] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!userId) return;
    let alive = true;
    withTimeout(
      supabase.from('user_notification_settings').select('whatsapp_enabled').eq('user_id', userId).maybeSingle(),
      10000
    )
      .then(({ data, error }) => {
        if (error) throw error;
        if (alive && data && typeof (data as any).whatsapp_enabled === 'boolean') {
          setEnabled((data as any).whatsapp_enabled);
        }
      })
      .catch((error) => console.warn('[WhatsAppSwitch] Could not read setting:', error));
    return () => {
      alive = false;
    };
  }, [userId]);

  const onChange = useCallback(
    async (value: boolean) => {
      if (!userId || saving) return;
      tapHaptic();
      setEnabled(value);
      setSaving(true);
      try {
        // upsert: a profile created before the settings trigger may have no row.
        const { error } = await withTimeout(
          supabase
            .from('user_notification_settings')
            .upsert({ user_id: userId, whatsapp_enabled: value, updated_at: new Date().toISOString() }, { onConflict: 'user_id' }),
          10000
        );
        if (error) throw error;
      } catch (error) {
        console.error('[WhatsAppSwitch] Save failed:', error);
        setEnabled(!value);
        warningHaptic();
        Alert.alert('', userFacingError(error, TEXTS.saveFailed), [{ text: t.ok }]);
      } finally {
        setSaving(false);
      }
    },
    [userId, saving, t.ok]
  );

  return (
    <SettingsRow
      icon="whatsapp"
      label={t.label}
      description={description ? translateNow(description) : t.description}
      right={
        <Switch
          value={enabled}
          onValueChange={onChange}
          disabled={saving || !userId}
          trackColor={{ false: SF.line, true: SF.cream2 }}
          thumbColor={enabled ? SF.awning : SF.paper}
          ios_backgroundColor={SF.line}
          accessibilityLabel={t.label}
        />
      }
    />
  );
}

export default WhatsAppSwitch;
