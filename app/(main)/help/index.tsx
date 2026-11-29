import React, { useEffect } from 'react';
import { View, Text, StyleSheet, ScrollView, Linking, BackHandler } from 'react-native';
import { useRouter } from 'expo-router';
import { useEdgeToEdge } from '../../../utils/android15EdgeToEdge';
import { useInstantTranslation } from '../../../hooks/useInstantTranslation';
import { SUPPORT_EMAIL, SUPPORT_PHONE, callSupport, whatsappSupport } from '../../../constants/support';
import { SF, SPACE, TYPE } from '../../../constants/shopfront';
import { DisplayText } from '../../../components/shopfront/DisplayText';
import {
  GroupTitle,
  NAV_CLEARANCE,
  PrimaryButton,
  RowDivider,
  SecondaryButton,
  TaskHeader,
} from '../../../components/settings/AccountUI';

interface FAQItem {
  question: string;
  answer: string;
}

// Module-level so useInstantTranslation gets a stable object. All of these have
// bundled translations in constants/translations/account.ts.
const HELP_TEXTS = {
  helpSupport: 'Help & Support',
  contactUs: 'Contact Us',
  contactUsHint: 'Talk to us for any problem with orders, payments or your account.',
  callSupport: 'Call Support',
  whatsappSupport: 'WhatsApp Support',
  email: 'Email',
  goBack: 'Go back',
  frequentlyAskedQuestions: 'Frequently Asked Questions',
  faq1Question: 'How do I get started with Dukaaon?',
  faq1Answer: 'Finish your KYC, then browse products from wholesalers near you and place your order.',
  faq2Question: 'What is Scredit Score?',
  faq2Answer: 'Scredit Score is our score for your shop. It shows how well you pay on time and helps decide how much credit you can get.',
  faq3Question: 'How can I improve my Scredit Score?',
  faq3Answer: 'Pay on time, do not use up your full credit limit, and keep ordering regularly.',
  faq4Question: 'How long does KYC verification take?',
  faq4Answer: 'We usually check your documents in 1–2 days after you upload all of them.',
};

export default function Help() {
  const router = useRouter();
  // Contact buttons never wait for translations: English shows first and is
  // replaced as soon as the translated text is ready.
  const { t } = useInstantTranslation(HELP_TEXTS);

  // Add edge-to-edge support for proper bottom navigation spacing
  const { insets } = useEdgeToEdge({ statusBarStyle: 'dark' });

  // Calculate bottom navigation height including safe area
  const bottomNavHeight = 60 + insets.bottom;

  // Handle back button navigation for help screen
  useEffect(() => {
    const backHandler = BackHandler.addEventListener('hardwareBackPress', () => {
      // Navigate back to the previous screen instead of exiting the app
      if (router.canGoBack()) {
        router.back();
        return true; // Prevent default behavior
      } else {
        // If we can't go back, navigate to home screen
        router.replace('/(main)/home');
        return true; // Prevent default behavior
      }
    });

    return () => backHandler.remove();
  }, [router]);

  const faqs: FAQItem[] = [
    { question: t.faq1Question, answer: t.faq1Answer },
    { question: t.faq2Question, answer: t.faq2Answer },
    { question: t.faq3Question, answer: t.faq3Answer },
    { question: t.faq4Question, answer: t.faq4Answer },
  ];

  const handleEmail = () => {
    Linking.openURL(`mailto:${SUPPORT_EMAIL}`).catch(() => {});
  };

  return (
    <View style={styles.safeArea}>
      <TaskHeader title={t.helpSupport} onBack={() => router.back()} backLabel={t.goBack} />

      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={[styles.scrollContent, { paddingBottom: Math.max(NAV_CLEARANCE, bottomNavHeight + 20) }]}
        showsVerticalScrollIndicator={true}
      >
        {/* Contact: big, plain buttons. A person is always one tap away. */}
        <View style={styles.contact}>
          <DisplayText style={styles.sectionTitle} accessibilityRole="header">{t.contactUs}</DisplayText>
          <Text style={styles.contactHint}>{t.contactUsHint}</Text>
          <PrimaryButton
            label={t.callSupport}
            icon="phone"
            onPress={callSupport}
            accessibilityHint={SUPPORT_PHONE}
            style={styles.contactButton}
          />
          <SecondaryButton
            label={t.whatsappSupport}
            icon="whatsapp"
            onPress={() => whatsappSupport()}
            style={styles.contactButton}
          />
          <SecondaryButton
            label={t.email}
            icon="email-outline"
            onPress={handleEmail}
            accessibilityHint={SUPPORT_EMAIL}
            style={styles.contactButton}
          />
          <Text style={styles.contactDetails}>{SUPPORT_PHONE}  •  {SUPPORT_EMAIL}</Text>
        </View>

        <View style={styles.band} />

        <GroupTitle>{t.frequentlyAskedQuestions}</GroupTitle>
        {faqs.map((faq, index) => (
          <View key={index}>
            <View style={styles.faq}>
              <Text style={styles.question}>{faq.question}</Text>
              <Text style={styles.answer}>{faq.answer}</Text>
            </View>
            {index < faqs.length - 1 && <RowDivider inset={SPACE.lg} />}
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: SF.paper,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingTop: SPACE.sm,
  },
  contact: {
    paddingHorizontal: SPACE.lg,
    paddingTop: SPACE.md,
    paddingBottom: SPACE.lg,
  },
  sectionTitle: {
    fontSize: 20,
    lineHeight: 26,
    color: SF.cocoa,
  },
  contactHint: {
    ...TYPE.body,
    color: SF.ink2,
    marginTop: 2,
    marginBottom: SPACE.lg,
  },
  contactButton: {
    minHeight: 56,
    marginBottom: SPACE.md,
  },
  contactDetails: {
    ...TYPE.meta,
    color: SF.ink2,
    textAlign: 'center',
    marginTop: SPACE.xs,
  },
  band: {
    height: 6,
    backgroundColor: SF.wash,
  },
  faq: {
    paddingHorizontal: SPACE.lg,
    paddingVertical: SPACE.md,
  },
  question: {
    ...TYPE.bodyStrong,
    fontSize: 17,
    lineHeight: 23,
    color: SF.cocoa,
    marginBottom: 6,
  },
  answer: {
    ...TYPE.body,
    color: SF.ink,
  },
});
