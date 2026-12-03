import React, { useCallback, useState } from 'react';
import { View, StyleSheet, ScrollView, Text, Pressable, ActivityIndicator, Alert, BackHandler } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { SystemStatusBar } from '../../components/SystemStatusBar';
import { RoleSelector } from '../../components/forms/RoleSelector';
import { DisplayText } from '../../components/shopfront/DisplayText';
import { Awning } from '../../components/shopfront/Awning';
import { useInstantTranslation } from '../../hooks/useInstantTranslation';
import { useAuthStore } from '../../store/auth';
import { detailsRouteFor, setSignupRole } from '../../services/auth/signupRole';
import { userFacingError } from '../../utils/userFacingError';
import { MIN_TOUCH, RADIUS, SF, SPACE, TYPE } from '../../constants/shopfront';
import { callSupport, whatsappSupport } from '../../constants/support';

// Bundled in constants/translations/auth.ts.
const TEXTS = {
  title: 'What kind of business do you run?',
  subtitle: 'Tap the one that fits you',
  needHelp: 'Need help?',
  callUs: 'Call us',
  whatsapp: 'WhatsApp',
  helpMessage: 'Hello, I need help signing up on Dukaaon.',
};

const SAVE_FAILED = 'Could not change. Please try again.';

/**
 * Asked once, after the code is accepted, only for people with no business
 * details yet (utils/loginRole.ts needsRoleChoice). Also opened from the
 * details forms' "Change" link. Existing accounts never see it.
 */
export default function RoleChoice() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { t } = useInstantTranslation(TEXTS);
  const userId = useAuthStore((s) => s.user?.id);
  const [saving, setSaving] = useState(false);

  // Signed in but no business type yet: Back closes the app (like Home) rather
  // than showing the language and login screens again.
  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        BackHandler.exitApp();
        return true;
      });
      return () => sub.remove();
    }, [])
  );

  const onChoose = async (role: 'retailer' | 'seller') => {
    if (!userId) {
      router.replace('/(auth)/login');
      return;
    }
    setSaving(true);
    try {
      const finalRole = await setSignupRole(userId, role);
      if (finalRole !== role) {
        // Details already complete: the role stays (owner's rule); go home.
        router.replace(finalRole === 'retailer' ? '/(main)/home' : '/(main)/wholesaler');
        return;
      }
      router.replace(detailsRouteFor(finalRole));
    } catch (error) {
      console.warn('[RoleChoice] Could not set role:', error);
      Alert.alert('', userFacingError(error, SAVE_FAILED));
    } finally {
      setSaving(false);
    }
  };

  return (
    <View style={styles.container}>
      <SystemStatusBar style="dark" />
      <ScrollView
        contentContainerStyle={[styles.scrollContent, { paddingBottom: insets.bottom + SPACE.lg }]}
        bounces={false}
      >
        <View style={[styles.header, { paddingTop: insets.top + SPACE.xl }]}>
          <DisplayText style={styles.headerTitle} accessibilityRole="header">
            {t.title}
          </DisplayText>
          <Text style={styles.headerSubtitle}>{t.subtitle}</Text>
          <View style={styles.awning} pointerEvents="none">
            <Awning />
          </View>
        </View>

        <View style={styles.body}>
          <RoleSelector onChoose={onChoose} disabled={saving} />
          {saving && <ActivityIndicator style={styles.spinner} color={SF.awning} />}

          <View style={styles.helpRow}>
            <Text style={styles.helpLabel}>{t.needHelp}</Text>
            <Pressable
              onPress={callSupport}
              style={styles.helpLink}
              android_ripple={{ color: SF.cream2 }}
              accessibilityRole="button"
              accessibilityLabel={`${t.needHelp} ${t.callUs}`}
            >
              <MaterialCommunityIcons name="phone-outline" size={20} color={SF.awning} />
              <Text style={styles.helpLinkText}>{t.callUs}</Text>
            </Pressable>
            <Pressable
              onPress={() => whatsappSupport(t.helpMessage)}
              style={styles.helpLink}
              android_ripple={{ color: SF.cream2 }}
              accessibilityRole="button"
              accessibilityLabel={`${t.needHelp} ${t.whatsapp}`}
            >
              <MaterialCommunityIcons name="whatsapp" size={20} color={SF.awning} />
              <Text style={styles.helpLinkText}>{t.whatsapp}</Text>
            </Pressable>
          </View>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: SF.paper },
  scrollContent: { flexGrow: 1 },
  header: {
    backgroundColor: SF.saffron,
    alignItems: 'center',
    paddingHorizontal: SPACE.xl,
    paddingBottom: SPACE.xl,
    zIndex: 2,
  },
  headerTitle: { ...TYPE.title, color: SF.cocoa, textAlign: 'center' },
  headerSubtitle: { ...TYPE.body, color: SF.cocoa, textAlign: 'center', marginTop: 4 },
  awning: { position: 'absolute', left: 0, right: 0, bottom: -13 },
  body: { flex: 1, paddingHorizontal: SPACE.lg + 4, paddingTop: SPACE.xl + 12 },
  spinner: { marginTop: SPACE.lg },
  helpRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 'auto',
    paddingTop: SPACE.xl,
  },
  helpLabel: { ...TYPE.meta, color: SF.ink2, marginRight: SPACE.xs },
  helpLink: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: MIN_TOUCH,
    paddingHorizontal: SPACE.sm,
    borderRadius: RADIUS.md,
    gap: 6,
  },
  helpLinkText: { ...TYPE.label, color: SF.awning },
});
