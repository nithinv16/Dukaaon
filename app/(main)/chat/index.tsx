import React from 'react';
import { View, StyleSheet, Linking, ScrollView, Pressable, Text } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { MIN_TOUCH, SF, SPACE, TYPE } from '../../../constants/shopfront';
import { DisplayText } from '../../../components/shopfront/DisplayText';
import { callSupport, whatsappSupport, SUPPORT_EMAIL } from '../../../constants/support';
import { useInstantTranslation } from '../../../hooks/useInstantTranslation';

interface ConnectOption {
  id: string;
  title: string;
  icon: string;
  iconColor: string;
  description: string;
  action: () => void;
}

// UI text (bundled in constants/translations/assist.ts)
const CONNECT_TEXTS = {
  connect: 'Connect',
  whatsappTitle: 'WhatsApp Support',
  whatsappDescription: 'Send us a message on WhatsApp',
  callTitle: 'Call Support',
  callDescription: 'Speak directly with our support team',
  emailTitle: 'Email Support',
  emailDescription: 'Write to us and we will reply by email',
  orderByPhoneTitle: 'Order by phone',
  orderByPhoneDescription: 'Call, WhatsApp or chat with Dai to place an order',
  goBack: 'Go back',
};

// Clears the floating nav and the cart bar above it.
const BOTTOM_CLEARANCE = 190;

export default function Connect() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { t } = useInstantTranslation(CONNECT_TEXTS);
  const canGoBack = router.canGoBack();

  const connectOptions: ConnectOption[] = [
    {
      id: 'whatsapp',
      title: t.whatsappTitle,
      icon: 'whatsapp',
      iconColor: SF.save,
      description: t.whatsappDescription,
      action: () => whatsappSupport(),
    },
    {
      id: 'call',
      title: t.callTitle,
      icon: 'phone-outline',
      iconColor: SF.awning,
      description: t.callDescription,
      action: () => callSupport(),
    },
    {
      id: 'email',
      title: t.emailTitle,
      icon: 'email-outline',
      iconColor: SF.awning,
      description: t.emailDescription,
      // If no mail app is set up, fall back to a phone call.
      action: () => {
        Linking.openURL(`mailto:${SUPPORT_EMAIL}`).catch(() => callSupport());
      },
    },
    {
      id: 'phone-order',
      title: t.orderByPhoneTitle,
      icon: 'cart-outline',
      iconColor: SF.awning,
      description: t.orderByPhoneDescription,
      action: () => router.push('/(main)/phone-order'),
    },
  ];

  return (
    <View style={styles.container}>
      {/* Task header */}
      <View style={[styles.header, { paddingTop: insets.top + SPACE.xs }]}>
        {canGoBack ? (
          <Pressable
            style={styles.backButton}
            android_ripple={{ color: SF.cream2, borderless: true }}
            onPress={() => router.back()}
            accessibilityRole="button"
            accessibilityLabel={t.goBack}
          >
            <MaterialCommunityIcons name="arrow-left" size={26} color={SF.cocoa} />
          </Pressable>
        ) : (
          <View style={styles.backSpacer} />
        )}
        <DisplayText style={styles.headerTitle} accessibilityRole="header">{t.connect}</DisplayText>
      </View>

      <ScrollView contentContainerStyle={{ paddingBottom: BOTTOM_CLEARANCE + insets.bottom }}>
        {connectOptions.map((option, index) => (
          <Pressable
            key={option.id}
            style={[styles.row, index > 0 && styles.rowDivider]}
            android_ripple={{ color: SF.cream2 }}
            onPress={option.action}
            accessibilityRole="button"
            accessibilityLabel={option.title}
            accessibilityHint={option.description}
          >
            <View style={styles.iconWell}>
              <MaterialCommunityIcons name={option.icon as any} size={28} color={option.iconColor} />
            </View>
            <View style={styles.textContainer}>
              <Text style={styles.title}>{option.title}</Text>
              <Text style={styles.description}>{option.description}</Text>
            </View>
            <MaterialCommunityIcons name="chevron-right" size={26} color={SF.ink2} />
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: SF.paper,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: SPACE.xs,
    paddingBottom: SPACE.xs,
    backgroundColor: SF.paper,
    borderBottomWidth: 1,
    borderBottomColor: SF.line,
  },
  backButton: {
    width: MIN_TOUCH,
    height: MIN_TOUCH,
    borderRadius: MIN_TOUCH / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backSpacer: {
    width: SPACE.md,
    height: MIN_TOUCH,
  },
  headerTitle: {
    flex: 1,
    fontSize: 21,
    lineHeight: 27,
    color: SF.cocoa,
    marginLeft: SPACE.xs,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 76,
    paddingHorizontal: SPACE.lg,
    paddingVertical: SPACE.md,
    backgroundColor: SF.paper,
  },
  rowDivider: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: SF.line,
  },
  iconWell: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: SF.cream,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: SPACE.md,
  },
  textContainer: {
    flex: 1,
    marginRight: SPACE.sm,
  },
  title: {
    fontSize: 17,
    lineHeight: 22,
    fontWeight: '600',
    color: SF.cocoa,
  },
  description: {
    ...TYPE.meta,
    fontSize: 15,
    lineHeight: 20,
    color: SF.ink,
    marginTop: 2,
  },
});
