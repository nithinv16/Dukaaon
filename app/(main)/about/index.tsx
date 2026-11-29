import React from 'react';
import { View, Text, StyleSheet, ScrollView, Image, Linking } from 'react-native';
import { useRouter } from 'expo-router';
import * as Application from 'expo-application';
import Constants from 'expo-constants';
import { useEdgeToEdge } from '../../../utils/android15EdgeToEdge';
import { useInstantTranslation } from '../../../hooks/useInstantTranslation';
import { RADIUS, SF, SPACE, TYPE } from '../../../constants/shopfront';
import { DisplayText } from '../../../components/shopfront/DisplayText';
import {
  GroupTitle,
  NAV_CLEARANCE,
  PrimaryButton,
  RowDivider,
  SectionBand,
  SettingsRow,
  TaskHeader,
} from '../../../components/settings/AccountUI';

// Module-level so useInstantTranslation gets a stable object. Bundled
// translations live in constants/translations/account.ts.
const ABOUT_TEXTS = {
  aboutUs: 'About Us',
  ourMission: 'Our Mission',
  mission: 'Empowering retailers and wholesalers through technology, making business operations seamless and efficient.',
  visitWebsite: 'Visit Our Website',
  terms: 'Terms of Service',
  privacy: 'Privacy Policy',
  licenses: 'Licenses',
  support: 'Support',
  version: 'Version',
  supportDescription: 'Call, WhatsApp or email us',
  goBack: 'Go back',
};

export default function About() {
  const router = useRouter();
  const { t: translations, isLoading } = useInstantTranslation(ABOUT_TEXTS);
  // Same source as Settings > App Version, so the two never disagree.
  const appVersion = Application.nativeApplicationVersion || Constants.expoConfig?.version || '';
  const { insets } = useEdgeToEdge({ statusBarStyle: 'dark' });

  // Calculate dynamic bottom navigation height
  const bottomNavHeight = 60 + insets.bottom;

  const handleVisitWebsite = () => {
    Linking.openURL('https://www.dukaaon.in');
  };

  return (
    <View style={styles.safeArea}>
      <TaskHeader title={translations.aboutUs} onBack={() => router.back()} backLabel={translations.goBack} />

      <ScrollView
        style={styles.content}
        contentContainerStyle={{ paddingBottom: Math.max(NAV_CLEARANCE, bottomNavHeight + 20) }}
        showsVerticalScrollIndicator={false}
      >
        {/* The logo carries its own saffron ground. */}
        <View style={styles.coverContainer}>
          <Image
            source={require('../../../assets/images/logo.png')}
            style={styles.coverLogo}
            resizeMode="contain"
            accessibilityRole="image"
            accessibilityLabel="dukaaOn"
          />
        </View>

        <View style={styles.appInfoContainer}>
          <DisplayText style={styles.appName}>dukaaOn</DisplayText>
          <Text style={styles.version}>
            {translations.version} {appVersion}
          </Text>
        </View>

        <SectionBand />

        <GroupTitle>{translations.ourMission}</GroupTitle>
        <Text style={styles.description}>{translations.mission}</Text>

        <View style={styles.websiteWrap}>
          <PrimaryButton
            label={translations.visitWebsite}
            icon="web"
            onPress={handleVisitWebsite}
            disabled={isLoading}
          />
        </View>

        <SectionBand />

        <SettingsRow
          icon="file-document-outline"
          label={translations.terms}
          onPress={() => router.push('/(main)/about/terms')}
        />
        <RowDivider />
        <SettingsRow
          icon="shield-check-outline"
          label={translations.privacy}
          onPress={() => router.push('/(main)/about/privacy')}
        />
        <RowDivider />
        <SettingsRow
          icon="license"
          label={translations.licenses}
          onPress={() => router.push('/(main)/about/licenses')}
        />
        <RowDivider />
        <SettingsRow
          icon="lifebuoy"
          label={translations.support}
          description={translations.supportDescription}
          onPress={() => router.push('/(main)/help')}
        />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: SF.paper,
  },
  content: {
    flex: 1,
  },
  coverContainer: {
    marginHorizontal: SPACE.lg,
    marginTop: SPACE.lg,
    borderRadius: RADIUS.xl,
    backgroundColor: SF.saffron,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: SPACE.md,
  },
  coverLogo: {
    width: '80%',
    height: 120,
  },
  appInfoContainer: {
    alignItems: 'center',
    paddingHorizontal: SPACE.lg,
    paddingTop: SPACE.md,
    paddingBottom: SPACE.lg,
  },
  appName: {
    fontSize: 24,
    lineHeight: 30,
    color: SF.cocoa,
  },
  version: {
    ...TYPE.meta,
    color: SF.ink2,
    marginTop: 2,
  },
  description: {
    ...TYPE.body,
    color: SF.ink,
    paddingHorizontal: SPACE.lg,
    paddingTop: SPACE.xs,
  },
  websiteWrap: {
    paddingHorizontal: SPACE.lg,
    paddingTop: SPACE.lg,
    paddingBottom: SPACE.lg,
  },
});
