// KYC documents go to the private seller-kyc bucket and are shown through
// signed URLs (supabase/hotfix/20261127_kyc_private/PLAN.md section 5).
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock')
);

const mockUpload = jest.fn();
const mockCreateSignedUrls = jest.fn();
const mockGetPublicUrl = jest.fn();
const mockStorageFrom = jest.fn((_bucket: string) => ({
  upload: mockUpload,
  createSignedUrls: mockCreateSignedUrls,
  getPublicUrl: mockGetPublicUrl,
}));
const mockRpc = jest.fn();
let mockProfile: Record<string, unknown> = {};
jest.mock('../../services/supabase/supabase', () => ({
  supabase: {
    from: () => ({
      select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: mockProfile, error: null }) }) }),
    }),
    storage: { from: (bucket: string) => mockStorageFrom(bucket) },
    rpc: (...args: any[]) => mockRpc(...args),
  },
}));
jest.mock('../../services/credit/CreditService', () => ({
  CreditService: { getCreditFacility: jest.fn(() => Promise.resolve(null)) },
}));
jest.mock('../../store/auth', () => ({
  useAuthStore: (selector: (s: any) => any) => selector({ user: { id: 'u1' } }),
}));
jest.mock('../../hooks/useInstantTranslation', () => ({
  useInstantTranslation: (texts: Record<string, string>) => ({ t: texts }),
}));
jest.mock('../../utils/userFacingError', () => ({
  userFacingError: (_e: unknown, fallback: string) => fallback,
  withTimeout: (p: Promise<unknown>) => p,
}));
jest.mock('../../constants/support', () => ({ callSupport: jest.fn() }));
jest.mock('../../utils/haptics', () => ({ successHaptic: jest.fn(), warningHaptic: jest.fn() }));
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn() }) }));
jest.mock('@expo/vector-icons', () => ({ MaterialCommunityIcons: () => null }));
jest.mock('../../components/shopfront/DisplayText', () => {
  const { Text } = require('react-native');
  return { DisplayText: (p: any) => <Text>{p.children}</Text> };
});
jest.mock('../../components/settings/AccountUI', () => {
  const { Text, TouchableOpacity } = require('react-native');
  const Button = (p: any) => (
    <TouchableOpacity accessibilityLabel={p.label} onPress={p.onPress}><Text>{p.label}</Text></TouchableOpacity>
  );
  return {
    NAV_CLEARANCE: 0,
    PrimaryButton: Button,
    SecondaryButton: Button,
    SectionBand: () => null,
    StateMessage: (p: any) => <Text>{p.message}</Text>,
    TaskHeader: (p: any) => <Text>{p.title}</Text>,
  };
});
jest.mock('expo-image-picker', () => ({
  requestCameraPermissionsAsync: jest.fn(() => Promise.resolve({ granted: true })),
  launchCameraAsync: jest.fn(() => Promise.resolve({ canceled: false, assets: [{ uri: 'file:///raw.jpg' }] })),
  requestMediaLibraryPermissionsAsync: jest.fn(),
  launchImageLibraryAsync: jest.fn(),
  MediaTypeOptions: { Images: 'Images' },
}));
jest.mock('expo-image-manipulator', () => ({
  manipulateAsync: jest.fn(() => Promise.resolve({ uri: 'file:///small.jpg', base64: 'AAAA' })),
  SaveFormat: { JPEG: 'jpeg' },
}));

import React from 'react';
import { Alert, Image } from 'react-native';
import renderer, { act } from 'react-test-renderer';
import AsyncStorage from '@react-native-async-storage/async-storage';
import KYC from '../../app/(main)/kyc/index';

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

async function renderScreen() {
  let tree: any;
  await act(async () => {
    tree = renderer.create(<KYC />);
  });
  await act(flush);
  return tree;
}

const imageUris = (tree: any) => tree.root.findAllByType(Image).map((n: any) => n.props.source.uri);

beforeEach(() => {
  jest.clearAllMocks();
  mockUpload.mockResolvedValue({ data: {}, error: null });
  mockCreateSignedUrls.mockImplementation((paths: string[]) =>
    Promise.resolve({ data: paths.map(p => ({ path: p, signedUrl: `https://signed/${p}?token=t`, error: null })), error: null })
  );
  mockRpc.mockResolvedValue({ data: { success: true }, error: null });
  mockProfile = { id: 'u1', kyc_status: false };
});

describe('KYC screen private storage', () => {
  it('shows stored paths through signed URLs and legacy URLs as they are', async () => {
    mockProfile = {
      id: 'u1',
      kyc_status: false,
      id_proof: 'KYC_doc/u1/id_proof/id_proof_2026-11-27_1.jpg',
      address_proof: 'https://x.supabase.co/storage/v1/object/public/profiles/KYC_doc/u1/address_proof/a.jpg',
    };
    const tree = await renderScreen();

    expect(mockStorageFrom).toHaveBeenCalledWith('seller-kyc');
    expect(mockCreateSignedUrls).toHaveBeenCalledWith(['KYC_doc/u1/id_proof/id_proof_2026-11-27_1.jpg'], 600);
    expect(imageUris(tree)).toEqual([
      'https://signed/KYC_doc/u1/id_proof/id_proof_2026-11-27_1.jpg?token=t',
      'https://x.supabase.co/storage/v1/object/public/profiles/KYC_doc/u1/address_proof/a.jpg',
    ]);
    const stored = JSON.stringify((AsyncStorage.setItem as jest.Mock).mock.calls);
    expect(stored).not.toContain('signed');
  });

  it('uploads to seller-kyc and saves the path, not a URL', async () => {
    const tree = await renderScreen();
    const takePhoto = tree.root.findAll(
      (n: any) => n.props.accessibilityLabel === 'Take photo' && typeof n.props.onPress === 'function'
    )[0];
    await act(async () => {
      await takePhoto.props.onPress();
    });

    expect(mockStorageFrom).not.toHaveBeenCalledWith('profiles');
    expect(mockGetPublicUrl).not.toHaveBeenCalled();
    const [path] = mockUpload.mock.calls[0];
    expect(path).toMatch(/^KYC_doc\/u1\/id_proof\/[A-Za-z0-9._-]+\.jpg$/);
    expect(mockRpc).toHaveBeenCalledWith('update_kyc_document', {
      p_user_id: 'u1',
      p_document_type: 'id_proof',
      p_document_url: path,
    });
    expect(imageUris(tree)).toEqual(['file:///small.jpg']);
  });

  it.each([
    ['KYC_APP_UPDATE_REQUIRED', 'Please update the Dukaaon app to upload documents.'],
    ['KYC_FILE_NOT_FOUND', 'The photo did not reach us. Please upload it again.'],
    ['KYC_NOT_OWNER', 'Please log in again to upload your documents.'],
    ['KYC_INVALID_TYPE', 'Could not save this document. Please update the app and try again.'],
    ['KYC_ERROR', 'Could not upload the document. Please try again.'],
  ])('maps %s to a plain message', async (code, message) => {
    mockRpc.mockResolvedValue({ data: { success: false, code, error: 'raw server text' }, error: null });
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const tree = await renderScreen();
    const takePhoto = tree.root.findAll(
      (n: any) => n.props.accessibilityLabel === 'Take photo' && typeof n.props.onPress === 'function'
    )[0];
    await act(async () => {
      await takePhoto.props.onPress();
    });
    expect(alert).toHaveBeenCalledWith('Error', message);
  });

  it('bundles every new message in all 8 languages', () => {
    const { accountTranslations } = require('../../constants/translations/account');
    for (const text of [
      'Please update the Dukaaon app to upload documents.',
      'The photo did not reach us. Please upload it again.',
      'Please log in again to upload your documents.',
      'Could not save this document. Please update the app and try again.',
    ]) {
      const entry = accountTranslations[text];
      expect(Object.keys(entry).sort()).toEqual(['bn', 'en', 'hi', 'kn', 'ml', 'mr', 'ta', 'te']);
      expect(entry.en).toBe(text);
    }
  });
});
