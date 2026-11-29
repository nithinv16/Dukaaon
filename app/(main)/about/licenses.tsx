import React from 'react';
import { View, Text, StyleSheet, ScrollView } from 'react-native';
import { useRouter } from 'expo-router';
import { SF, SPACE, TYPE } from '../../../constants/shopfront';
import { DisplayText } from '../../../components/shopfront/DisplayText';
import { useInstantTranslation } from '../../../hooks/useInstantTranslation';
import { NAV_CLEARANCE, TaskHeader } from '../../../components/settings/AccountUI';
import { MaterialCommunityIcons } from '@expo/vector-icons';

// Legal text stays in English; the screen title is translated.
const TEXTS = { title: 'Open Source Licenses', goBack: 'Go back' };

export default function Licenses() {
  const router = useRouter();
  const { t } = useInstantTranslation(TEXTS);

  // List of open source libraries used in the app
  const licenses = [
    {
      name: 'Expo',
      version: '^50.0.0',
      license: 'MIT',
      url: 'https://github.com/expo/expo',
    },
    {
      name: 'React Native',
      version: '0.73.2',
      license: 'MIT',
      url: 'https://github.com/facebook/react-native',
    },
    {
      name: 'React Native Paper',
      version: '^5.12.1',
      license: 'MIT',
      url: 'https://github.com/callstack/react-native-paper',
    },
    {
      name: 'Expo Router',
      version: '^3.4.6',
      license: 'MIT',
      url: 'https://github.com/expo/router',
    },
    {
      name: 'Zustand',
      version: '^4.5.0',
      license: 'MIT',
      url: 'https://github.com/pmndrs/zustand',
    },
    {
      name: 'Supabase JS',
      version: '^2.39.3',
      license: 'MIT',
      url: 'https://github.com/supabase/supabase-js',
    },
    {
      name: 'Firebase',
      version: '^10.7.2',
      license: 'Apache-2.0',
      url: 'https://github.com/firebase/firebase-js-sdk',
    },
    {
      name: 'React Native Safe Area Context',
      version: '4.8.2',
      license: 'MIT',
      url: 'https://github.com/th3rdwave/react-native-safe-area-context',
    },
  ];

  return (
    <View style={styles.safeArea}>
      <TaskHeader title={t.title} onBack={() => router.back()} backLabel={t.goBack} />
      
      <ScrollView style={styles.container}>
        <Text style={styles.paragraph}>
          DukaaOn uses several open source libraries. We're grateful to the developers who have contributed to these projects.
        </Text>
        
        {licenses.map((lib, index) => (
          <View key={index} style={styles.listItem}>
            <View style={styles.listWell}>
              <MaterialCommunityIcons name="code-tags" size={22} color={SF.awning} />
            </View>
            <View style={styles.listText}>
              <Text style={styles.listTitle}>{`${lib.name} (${lib.version})`}</Text>
              <Text style={styles.listMeta}>{`License: ${lib.license}`}</Text>
            </View>
          </View>
        ))}
        
        <Text style={styles.paragraph}>
          Full license texts can be found at the respective project websites or GitHub repositories.
        </Text>
        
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
