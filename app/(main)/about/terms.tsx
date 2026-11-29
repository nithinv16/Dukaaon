import React from 'react';
import { View, Text, StyleSheet, ScrollView } from 'react-native';
import { useRouter } from 'expo-router';
import { SF, SPACE, TYPE } from '../../../constants/shopfront';
import { DisplayText } from '../../../components/shopfront/DisplayText';
import { useInstantTranslation } from '../../../hooks/useInstantTranslation';
import { NAV_CLEARANCE, TaskHeader } from '../../../components/settings/AccountUI';

// Legal text stays in English; the screen title is translated.
const TEXTS = { title: 'Terms of Service', goBack: 'Go back' };

export default function TermsOfService() {
  const router = useRouter();
  const { t } = useInstantTranslation(TEXTS);

  return (
    <View style={styles.safeArea}>
      <TaskHeader title={t.title} onBack={() => router.back()} backLabel={t.goBack} />
      
      <ScrollView style={styles.container}>
        <Text style={styles.lastUpdated}>Last Updated: May 10, 2023</Text>
        
        <DisplayText style={styles.sectionTitle}>1. Introduction</DisplayText>
        <Text style={styles.paragraph}>
          Welcome to DukaaOn ("we," "our," or "us"). These Terms of Service ("Terms") govern your use of the DukaaOn mobile application, website, and services (collectively, the "Service").
        </Text>
        <Text style={styles.paragraph}>
          By accessing or using our Service, you agree to be bound by these Terms. If you disagree with any part of the Terms, you may not access the Service.
        </Text>
        
        <DisplayText style={styles.sectionTitle}>2. Eligibility</DisplayText>
        <Text style={styles.paragraph}>
          You must be at least 18 years old and capable of forming a binding contract to use our Service. By using our Service, you represent and warrant that you meet these requirements.
        </Text>
        
        <DisplayText style={styles.sectionTitle}>3. User Accounts</DisplayText>
        <Text style={styles.paragraph}>
          When you create an account with us, you must provide accurate, complete, and current information. Failure to do so constitutes a breach of the Terms, which may result in immediate termination of your account.
        </Text>
        <Text style={styles.paragraph}>
          You are responsible for safeguarding the password used to access the Service and for any activities or actions under your password.
        </Text>
        
        <DisplayText style={styles.sectionTitle}>4. Acceptable Use</DisplayText>
        <Text style={styles.paragraph}>
          You agree not to use the Service:
        </Text>
        <Text style={styles.bulletPoint}>• In any way that violates any applicable laws or regulations.</Text>
        <Text style={styles.bulletPoint}>• To impersonate or attempt to impersonate any person or entity.</Text>
        <Text style={styles.bulletPoint}>• To engage in any other conduct that restricts or inhibits anyone's use or enjoyment of the Service.</Text>
        <Text style={styles.bulletPoint}>• To attempt to gain unauthorized access to any portion of the Service.</Text>
        
        <DisplayText style={styles.sectionTitle}>5. User Content</DisplayText>
        <Text style={styles.paragraph}>
          Our Service allows you to post, link, store, share, and otherwise make available certain information, text, graphics, or other material ("Content"). You are responsible for the Content that you post on or through the Service, including its legality, reliability, and appropriateness.
        </Text>
        
        <DisplayText style={styles.sectionTitle}>6. Intellectual Property</DisplayText>
        <Text style={styles.paragraph}>
          The Service and its original content (excluding Content provided by users), features, and functionality are and will remain the exclusive property of DukaaOn and its licensors.
        </Text>
        
        <DisplayText style={styles.sectionTitle}>7. Fees and Payment</DisplayText>
        <Text style={styles.paragraph}>
          Some features of the Service may require payment of fees. You agree to pay all fees associated with the Service as outlined at the time of purchase.
        </Text>
        <Text style={styles.paragraph}>
          All fees are exclusive of all taxes, levies, or duties imposed by taxing authorities, and you shall be responsible for payment of all such taxes, levies, or duties.
        </Text>
        
        <DisplayText style={styles.sectionTitle}>8. Termination</DisplayText>
        <Text style={styles.paragraph}>
          We may terminate or suspend your account immediately, without prior notice or liability, for any reason, including without limitation if you breach the Terms.
        </Text>
        <Text style={styles.paragraph}>
          Upon termination, your right to use the Service will immediately cease. If you wish to terminate your account, you may simply discontinue using the Service.
        </Text>
        
        <DisplayText style={styles.sectionTitle}>9. Limitation of Liability</DisplayText>
        <Text style={styles.paragraph}>
          In no event shall DukaaOn, nor its directors, employees, partners, agents, suppliers, or affiliates, be liable for any indirect, incidental, special, consequential, or punitive damages, including without limitation, loss of profits, data, use, goodwill, or other intangible losses, resulting from:
        </Text>
        <Text style={styles.bulletPoint}>• Your access to or use of or inability to access or use the Service.</Text>
        <Text style={styles.bulletPoint}>• Any conduct or content of any third party on the Service.</Text>
        <Text style={styles.bulletPoint}>• Any content obtained from the Service.</Text>
        <Text style={styles.bulletPoint}>• Unauthorized access, use, or alteration of your transmissions or content.</Text>
        
        <DisplayText style={styles.sectionTitle}>10. Governing Law</DisplayText>
        <Text style={styles.paragraph}>
          These Terms shall be governed and construed in accordance with the laws of India, without regard to its conflict of law provisions.
        </Text>
        
        <DisplayText style={styles.sectionTitle}>11. Changes to Terms</DisplayText>
        <Text style={styles.paragraph}>
          We reserve the right, at our sole discretion, to modify or replace these Terms at any time. We will provide notice prior to any new terms taking effect.
        </Text>
        <Text style={styles.paragraph}>
          By continuing to access or use our Service after those revisions become effective, you agree to be bound by the revised Terms.
        </Text>
        
        <DisplayText style={styles.sectionTitle}>12. Contact Us</DisplayText>
        <Text style={styles.paragraph}>
          If you have any questions about these Terms, please contact us at:
        </Text>
        <Text style={styles.contactInfo}>Email: support@dukaaon.in</Text>
        <Text style={styles.contactInfo}>Website: www.dukaaon.in</Text>
        
        <View style={styles.bottomPadding} />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: SF.paper,
  },
  container: {
    flex: 1,
    backgroundColor: SF.paper,
    paddingHorizontal: SPACE.lg,
    paddingTop: SPACE.lg,
  },
  lastUpdated: {
    ...TYPE.meta,
    color: SF.ink2,
    marginBottom: SPACE.lg,
  },
  sectionTitle: {
    fontSize: 18,
    lineHeight: 24,
    marginTop: SPACE.xl,
    marginBottom: SPACE.sm,
    color: SF.cocoa,
  },
  subSectionTitle: {
    ...TYPE.bodyStrong,
    marginTop: SPACE.md,
    marginBottom: 6,
    color: SF.cocoa,
  },
  paragraph: {
    ...TYPE.body,
    lineHeight: 24,
    color: SF.ink,
    marginBottom: SPACE.md,
  },
  bulletPoint: {
    ...TYPE.body,
    lineHeight: 24,
    color: SF.ink,
    marginBottom: 6,
    marginLeft: SPACE.md,
  },
  contactInfo: {
    ...TYPE.body,
    lineHeight: 24,
    color: SF.awning,
    marginLeft: SPACE.md,
  },
  listItem: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 56,
    paddingVertical: SPACE.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: SF.line,
    gap: SPACE.md,
  },
  listWell: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: SF.cream,
    alignItems: 'center',
    justifyContent: 'center',
  },
  listText: {
    flex: 1,
  },
  listTitle: {
    ...TYPE.body,
    color: SF.cocoa,
  },
  listMeta: {
    ...TYPE.meta,
    color: SF.ink2,
  },
  bottomPadding: {
    height: NAV_CLEARANCE,
  },
});
