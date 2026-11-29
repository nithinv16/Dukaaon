import React from 'react';
import { View, Text, StyleSheet, ScrollView } from 'react-native';
import { useRouter } from 'expo-router';
import { SF, SPACE, TYPE } from '../../../constants/shopfront';
import { DisplayText } from '../../../components/shopfront/DisplayText';
import { useInstantTranslation } from '../../../hooks/useInstantTranslation';
import { NAV_CLEARANCE, TaskHeader } from '../../../components/settings/AccountUI';

// Legal text stays in English; the screen title is translated.
const TEXTS = { title: 'Privacy Policy', goBack: 'Go back' };

export default function PrivacyPolicy() {
  const router = useRouter();
  const { t } = useInstantTranslation(TEXTS);

  return (
    <View style={styles.safeArea}>
      <TaskHeader title={t.title} onBack={() => router.back()} backLabel={t.goBack} />
      
      <ScrollView style={styles.container}>
        <Text style={styles.lastUpdated}>Last Updated: March 25, 2024</Text>
        
        <DisplayText style={styles.sectionTitle}>1. Introduction</DisplayText>
        <Text style={styles.paragraph}>
          Dukaaon ("we," "our," or "us") is committed to protecting your privacy. This Privacy Policy explains how we collect, use, disclose, and safeguard your information when you use our mobile application and services.
        </Text>
        
        <DisplayText style={styles.sectionTitle}>2. Information We Collect</DisplayText>
        <Text style={styles.subSectionTitle}>2.1 Personal Information</Text>
        <Text style={styles.bulletPoint}>• Name and contact information</Text>
        <Text style={styles.bulletPoint}>• Phone number</Text>
        <Text style={styles.bulletPoint}>• Email address</Text>
        <Text style={styles.bulletPoint}>• Business details</Text>
        <Text style={styles.bulletPoint}>• Location data</Text>
        <Text style={styles.bulletPoint}>• Profile information</Text>
        <Text style={styles.bulletPoint}>• KYC documents</Text>
        
        <Text style={styles.subSectionTitle}>2.2 Usage Information</Text>
        <Text style={styles.bulletPoint}>• Device information</Text>
        <Text style={styles.bulletPoint}>• IP address</Text>
        <Text style={styles.bulletPoint}>• App usage statistics</Text>
        <Text style={styles.bulletPoint}>• Transaction history</Text>
        <Text style={styles.bulletPoint}>• Search queries</Text>
        <Text style={styles.bulletPoint}>• Location data</Text>
        
        <Text style={styles.subSectionTitle}>2.3 Payment Information</Text>
        <Text style={styles.bulletPoint}>• Payment method details</Text>
        <Text style={styles.bulletPoint}>• Transaction history</Text>
        <Text style={styles.bulletPoint}>• Bank account information (for sellers)</Text>
        
        <DisplayText style={styles.sectionTitle}>3. How We Use Your Information</DisplayText>
        <Text style={styles.subSectionTitle}>3.1 Primary Uses</Text>
        <Text style={styles.bulletPoint}>• Account creation and management</Text>
        <Text style={styles.bulletPoint}>• Order processing and delivery</Text>
        <Text style={styles.bulletPoint}>• Payment processing</Text>
        <Text style={styles.bulletPoint}>• Location-based services</Text>
        <Text style={styles.bulletPoint}>• Customer support</Text>
        <Text style={styles.bulletPoint}>• Business verification</Text>
        
        <Text style={styles.subSectionTitle}>3.2 Secondary Uses</Text>
        <Text style={styles.bulletPoint}>• Analytics and improvement</Text>
        <Text style={styles.bulletPoint}>• Marketing communications</Text>
        <Text style={styles.bulletPoint}>• Fraud prevention</Text>
        <Text style={styles.bulletPoint}>• Legal compliance</Text>
        
        <DisplayText style={styles.sectionTitle}>4. Data Protection</DisplayText>
        <Text style={styles.paragraph}>
          We implement appropriate technical and organizational measures to protect your personal data against unauthorized or unlawful processing, accidental loss, destruction or damage.
        </Text>
        
        <DisplayText style={styles.sectionTitle}>5. Data Sharing</DisplayText>
        <Text style={styles.paragraph}>
          We may share your information with third-party service providers, business partners, and regulatory authorities as necessary to provide our services and comply with legal obligations.
        </Text>
        
        <DisplayText style={styles.sectionTitle}>6. Your Rights</DisplayText>
        <Text style={styles.paragraph}>
          You have the right to access, correct, update, or request deletion of your personal information. You can also object to processing or request restriction of processing in certain circumstances.
        </Text>
        
        <DisplayText style={styles.sectionTitle}>7. Children's Privacy</DisplayText>
        <Text style={styles.paragraph}>
          Our services are not intended for children under 13. We do not knowingly collect personal information from children under 13.
        </Text>
        
        <DisplayText style={styles.sectionTitle}>8. Changes to Privacy Policy</DisplayText>
        <Text style={styles.paragraph}>
          We may update this Privacy Policy periodically. We will notify you of any changes by posting the new Privacy Policy on this page.
        </Text>
        
        <DisplayText style={styles.sectionTitle}>9. Contact Us</DisplayText>
        <Text style={styles.paragraph}>
          For privacy-related queries, contact us at:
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
