import React, { useState, useEffect, useCallback } from 'react';
import { View, Text, StyleSheet, ScrollView, Image, Alert, Linking, ActivityIndicator } from 'react-native';
import { useRouter } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import * as ImageManipulator from 'expo-image-manipulator';
import { decode } from 'base64-arraybuffer';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { supabase } from '../../../services/supabase/supabase';
import { CreditService } from '../../../services/credit/CreditService';
import { useAuthStore } from '../../../store/auth';
import { useInstantTranslation } from '../../../hooks/useInstantTranslation';
import { userFacingError, withTimeout } from '../../../utils/userFacingError';
import { callSupport } from '../../../constants/support';
import { RADIUS, SF, SPACE, TYPE } from '../../../constants/shopfront';
import { DisplayText } from '../../../components/shopfront/DisplayText';
import { successHaptic, warningHaptic } from '../../../utils/haptics';
import {
  NAV_CLEARANCE,
  PrimaryButton,
  SecondaryButton,
  SectionBand,
  StateMessage,
  TaskHeader,
} from '../../../components/settings/AccountUI';

type DocType = 'id_proof' | 'address_proof' | 'business_proof';
type DocStatus = 'pending' | 'verified' | 'rejected';

interface DocumentState {
  /** Stored value: a seller-kyc object path, or a legacy public URL (http...). */
  image: string | null;
  /** What <Image> shows: a short-lived signed URL, the legacy URL, or the local photo. Kept in state only. */
  displayUrl?: string | null;
  status: DocStatus;
  uploaded_at?: string;
}

interface ProfileData {
  id_proof?: string | null;
  address_proof?: string | null;
  business_proof?: string | null;
  kyc_status?: boolean | null;
}

const DOC_TYPES: DocType[] = ['id_proof', 'address_proof', 'business_proof'];

/** Private bucket for identity documents. Files are shown only through signed URLs. */
const KYC_BUCKET = 'seller-kyc';
/** Signed URLs live 10 minutes and are never written to any cache or AsyncStorage. */
const SIGNED_URL_TTL_SECONDS = 600;

/** Values from older builds are full public URLs; new ones are paths in KYC_BUCKET. */
const isLegacyUrl = (value: string) => value.startsWith('http');

/**
 * Map stored document values to URLs the <Image> can show. Legacy URLs are
 * returned as they are; paths get signed URLs. A failure only hides previews.
 */
async function resolveDisplayUrls(values: string[]): Promise<Record<string, string>> {
  const urls: Record<string, string> = {};
  const paths: string[] = [];
  for (const value of values) {
    if (isLegacyUrl(value)) urls[value] = value;
    else paths.push(value);
  }
  if (paths.length === 0) return urls;
  try {
    const { data, error } = await withTimeout(
      supabase.storage.from(KYC_BUCKET).createSignedUrls(paths, SIGNED_URL_TTL_SECONDS),
      15000
    );
    if (error) throw error;
    for (const item of data ?? []) {
      if (item.path && item.signedUrl && !item.error) urls[item.path] = item.signedUrl;
    }
  } catch (signError) {
    console.warn('Could not create KYC preview links:', signError);
  }
  return urls;
}

/** Error from update_kyc_document that carries its `code` (see the 20261127 KYC hotfix). */
class KycRpcError extends Error {
  code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.name = 'KycRpcError';
    this.code = code;
  }
}

// Module-level so useInstantTranslation gets a stable object. Bundled
// translations live in constants/translations/account.ts (and auth.ts for
// "Take photo" / "Choose from gallery").
const KYC_TEXTS = {
  title: 'KYC Verification',
  goBack: 'Go back',
  intro: 'Upload a clear photo of each document. We will check your documents in 1–2 days.',
  idProof: 'ID Proof',
  idProofExamples: 'For example: Aadhaar card, PAN card or Voter ID',
  addressProof: 'Address Proof',
  addressProofExamples: 'For example: Aadhaar card, electricity bill or ration card',
  businessProof: 'Business Proof',
  businessProofExamples: 'For example: shop licence, GST certificate or Udyam certificate',
  takePhoto: 'Take photo',
  chooseFromGallery: 'Choose from gallery',
  takeNewPhoto: 'Take new photo',
  uploading: 'Uploading...',
  statusPending: 'Waiting for check',
  statusVerified: 'Verified',
  statusRejected: 'Not accepted',
  statusNotUploaded: 'Not uploaded',
  bannerVerified: 'Your KYC is verified.',
  bannerUnderReview: 'All documents uploaded. We will check your documents in 1–2 days.',
  bannerRejected: 'Some documents were not accepted. Please upload clear photos again.',
  rejectionReason: 'Reason:',
  callSupport: 'Call Support',
  verifiedCannotChange: 'KYC is verified. To change a document, call support.',
  uploadedSuccess: 'Document uploaded. We will check it in 1–2 days.',
  success: 'Success',
  error: 'Error',
  uploadFailed: 'Could not upload the document. Please try again.',
  loadFailed: 'Could not load your KYC details. Please try again.',
  retry: 'Retry',
  cameraPermission: 'Please allow camera access to take photos. You can turn it on in your phone settings.',
  galleryPermission: 'Please allow photo access to upload documents. You can turn it on in your phone settings.',
  openSettings: 'Open Settings',
  cancel: 'Cancel',
  photoFailed: 'Could not open the photo. Please try again.',
  uploadedOn: 'Uploaded on',
  errorAppUpdate: 'Please update the Dukaaon app to upload documents.',
  errorFileNotFound: 'The photo did not reach us. Please upload it again.',
  errorNotOwner: 'Please log in again to upload your documents.',
  errorInvalidType: 'Could not save this document. Please update the app and try again.',
};

/** update_kyc_document error codes that have their own message. */
const KYC_ERROR_TEXT: Record<string, keyof typeof KYC_TEXTS> = {
  KYC_APP_UPDATE_REQUIRED: 'errorAppUpdate',
  KYC_FILE_NOT_FOUND: 'errorFileNotFound',
  KYC_NOT_OWNER: 'errorNotOwner',
  KYC_INVALID_TYPE: 'errorInvalidType',
};

const DOC_LABEL_KEYS: Record<DocType, { label: keyof typeof KYC_TEXTS; examples: keyof typeof KYC_TEXTS; icon: string }> = {
  id_proof: { label: 'idProof', examples: 'idProofExamples', icon: 'card-account-details-outline' },
  address_proof: { label: 'addressProof', examples: 'addressProofExamples', icon: 'home-map-marker' },
  business_proof: { label: 'businessProof', examples: 'businessProofExamples', icon: 'storefront-outline' },
};

const emptyDocuments = (): Record<DocType, DocumentState> => ({
  id_proof: { image: null, status: 'pending' },
  address_proof: { image: null, status: 'pending' },
  business_proof: { image: null, status: 'pending' },
});

export default function KYC() {
  const router = useRouter();
  const user = useAuthStore(state => state.user);
  const { t } = useInstantTranslation(KYC_TEXTS);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [uploading, setUploading] = useState<DocType | null>(null);
  const [profileData, setProfileData] = useState<ProfileData>({});
  const [documents, setDocuments] = useState<Record<DocType, DocumentState>>(emptyDocuments);
  // Rejection comes from credit_facilities.kyc_status ('rejected'); profiles
  // only stores a verified boolean.
  const [rejected, setRejected] = useState(false);
  const [rejectionReason, setRejectionReason] = useState<string | null>(null);

  const isKycVerified = profileData.kyc_status === true;

  const fetchKYCDocuments = useCallback(async () => {
    if (!user?.id) {
      setLoading(false);
      setLoadError(KYC_TEXTS.loadFailed);
      return;
    }

    setLoading(true);
    setLoadError(null);
    try {
      const { data: profile, error: profileError } = await withTimeout(
        supabase
          .from('profiles')
          .select('id, id_proof, address_proof, business_proof, kyc_status')
          .eq('id', user.id)
          .single(),
        15000
      );

      if (profileError) throw profileError;

      // Optional: a failed read here only hides the "not accepted" state.
      let facilityRejected = false;
      let reason: string | null = null;
      if (profile?.kyc_status !== true) {
        try {
          const facility = await withTimeout(CreditService.getCreditFacility(user.id), 10000);
          facilityRejected = facility?.kyc_status === 'rejected';
          reason = facilityRejected ? facility?.kyc_rejection_reason || null : null;
        } catch (facilityError) {
          console.warn('Could not load KYC review result:', facilityError);
        }
      }

      const docStatus: DocStatus = profile?.kyc_status ? 'verified' : facilityRejected ? 'rejected' : 'pending';
      const stored = DOC_TYPES
        .map(type => (profile as ProfileData | null)?.[type])
        .filter((value): value is string => !!value);
      const displayUrls = await resolveDisplayUrls(stored);
      const next = emptyDocuments();
      for (const type of DOC_TYPES) {
        const value = (profile as ProfileData | null)?.[type];
        if (value) next[type] = { image: value, displayUrl: displayUrls[value] ?? null, status: docStatus };
      }

      setProfileData(profile || {});
      setDocuments(next);
      setRejected(facilityRejected);
      setRejectionReason(reason);
    } catch (error) {
      console.error('Error fetching KYC details:', error);
      setLoadError(userFacingError(error, KYC_TEXTS.loadFailed));
    } finally {
      setLoading(false);
    }
  }, [user?.id]);

  useEffect(() => {
    fetchKYCDocuments();
  }, [fetchKYCDocuments]);

  const showPermissionAlert = (message: string) => {
    Alert.alert('', message, [
      { text: t.cancel, style: 'cancel' },
      { text: t.openSettings, onPress: () => Linking.openSettings().catch(() => {}) },
    ]);
  };

  const uploadDocument = async (base64Image: string, docType: DocType) => {
    if (!user?.id) {
      throw new Error('User ID not found');
    }

    // Private seller-kyc bucket: KYC_doc/{user_id}/{document_type}/{type}_{date}_{time}.jpg
    const dateStamp = new Date().toISOString().replace(/[:.]/g, '-').split('T')[0];
    const fileName = `${docType}_${dateStamp}_${Date.now()}.jpg`;
    const filePath = `KYC_doc/${user.id}/${docType}/${fileName}`;

    const { error: uploadError } = await withTimeout(
      supabase.storage.from(KYC_BUCKET).upload(filePath, decode(base64Image), {
        contentType: 'image/jpeg',
        upsert: true,
      }),
      60000
    );
    if (uploadError) throw uploadError;

    // The profile stores the object path, never a URL.
    const { data: rpcResult, error: rpcError } = await withTimeout(
      supabase.rpc('update_kyc_document', {
        p_user_id: user.id,
        p_document_type: docType,
        p_document_url: filePath,
      }),
      15000
    );
    if (rpcError) throw rpcError;
    if (rpcResult && !rpcResult.success) {
      throw new KycRpcError(rpcResult.error || 'Failed to update database', rpcResult.code);
    }

    return filePath;
  };

  const uploadErrorMessage = (error: unknown): string => {
    // Duck-typed: instanceof on Error subclasses is unreliable after transpiling.
    const code = (error as { code?: unknown } | null)?.code;
    const key = typeof code === 'string' && Object.prototype.hasOwnProperty.call(KYC_ERROR_TEXT, code)
      ? KYC_ERROR_TEXT[code]
      : undefined;
    return key ? t[key] : userFacingError(error, KYC_TEXTS.uploadFailed);
  };

  const processAndUpload = async (asset: ImagePicker.ImagePickerAsset, docType: DocType) => {
    setUploading(docType);
    try {
      const manipulatedImage = await ImageManipulator.manipulateAsync(
        asset.uri,
        asset.width && asset.width <= 2000 ? [] : [{ resize: { width: 2000 } }],
        { compress: 0.8, format: ImageManipulator.SaveFormat.JPEG, base64: true }
      );

      const storedPath = await uploadDocument(manipulatedImage.base64 || '', docType);

      // Preview the photo from the phone; no signed URL is needed right after upload.
      setDocuments(prev => ({
        ...prev,
        [docType]: {
          image: storedPath,
          displayUrl: manipulatedImage.uri,
          status: 'pending',
          uploaded_at: new Date().toISOString(),
        },
      }));
      setProfileData(prev => ({ ...prev, [docType]: storedPath }));

      successHaptic();
      Alert.alert(t.success, t.uploadedSuccess);
    } catch (error) {
      console.error('Error uploading document:', error);
      warningHaptic();
      Alert.alert(t.error, uploadErrorMessage(error));
    } finally {
      setUploading(null);
    }
  };

  const handleTakePhoto = async (docType: DocType) => {
    if (isKycVerified) return;
    try {
      // Ask for camera permission only when the user wants to take a photo.
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) {
        showPermissionAlert(t.cameraPermission);
        return;
      }
      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsEditing: true,
        quality: 0.8,
      });
      if (!result.canceled && result.assets?.[0]) {
        await processAndUpload(result.assets[0], docType);
      }
    } catch (error) {
      console.error('Error taking photo:', error);
      Alert.alert(t.error, t.photoFailed);
    }
  };

  const handlePickFromGallery = async (docType: DocType) => {
    if (isKycVerified) return;
    try {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        showPermissionAlert(t.galleryPermission);
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsEditing: true,
        quality: 0.8,
      });
      if (!result.canceled && result.assets?.[0]) {
        await processAndUpload(result.assets[0], docType);
      }
    } catch (error) {
      console.error('Error picking image:', error);
      Alert.alert(t.error, t.photoFailed);
    }
  };

  const statusInfo = (doc: DocumentState) => {
    if (!doc.image) return { label: t.statusNotUploaded, color: SF.ink2, bg: SF.wash, icon: 'upload' };
    switch (doc.status) {
      case 'verified':
        return { label: t.statusVerified, color: SF.save, bg: SF.wash, icon: 'check-circle' };
      case 'rejected':
        return { label: t.statusRejected, color: SF.danger, bg: SF.wash, icon: 'close-circle' };
      default:
        return { label: t.statusPending, color: SF.awning, bg: SF.cream, icon: 'clock-outline' };
    }
  };

  const renderDocument = (type: DocType, index: number) => {
    const doc = documents[type];
    const keys = DOC_LABEL_KEYS[type];
    const isUploading = uploading === type;
    const busy = uploading !== null;
    const status = statusInfo(doc);

    return (
      <View key={type}>
        {index > 0 && <SectionBand />}
        <View style={styles.docSection}>
          <View style={styles.documentHeader}>
            <View style={styles.iconWell}>
              <MaterialCommunityIcons name={keys.icon as any} size={24} color={SF.awning} />
            </View>
            <View style={styles.documentTitleBox}>
              <DisplayText style={styles.documentTitle}>{t[keys.label]}</DisplayText>
              <Text style={styles.documentExamples}>{t[keys.examples]}</Text>
            </View>
          </View>

          <View style={[styles.statusPill, { backgroundColor: status.bg }]}>
            <MaterialCommunityIcons name={status.icon as any} size={18} color={status.color} />
            <Text style={[styles.statusText, { color: status.color }]}>{status.label}</Text>
          </View>

          {doc.image && doc.displayUrl && (
            <View style={styles.imageContainer}>
              <Image
                source={{ uri: doc.displayUrl }}
                style={[styles.documentImage, doc.status === 'rejected' && styles.documentImageRejected]}
                resizeMode="contain"
                accessibilityRole="image"
                accessibilityLabel={t[keys.label]}
              />
              {doc.uploaded_at && (
                <Text style={styles.uploadDate}>
                  {t.uploadedOn}: {new Date(doc.uploaded_at).toLocaleDateString('en-IN')}
                </Text>
              )}
            </View>
          )}

          {isKycVerified ? (
            <Text style={styles.verifiedText}>{t.verifiedCannotChange}</Text>
          ) : isUploading ? (
            <View style={styles.uploadingRow} accessibilityLiveRegion="polite">
              <ActivityIndicator size="small" color={SF.awning} />
              <Text style={styles.uploadingText}>{t.uploading}</Text>
            </View>
          ) : (
            <View style={styles.actions}>
              <PrimaryButton
                label={doc.image ? t.takeNewPhoto : t.takePhoto}
                icon="camera"
                onPress={() => handleTakePhoto(type)}
                disabled={busy}
              />
              <SecondaryButton
                label={t.chooseFromGallery}
                icon="image-outline"
                onPress={() => handlePickFromGallery(type)}
                disabled={busy}
              />
            </View>
          )}
        </View>
      </View>
    );
  };

  const allUploaded = DOC_TYPES.every(type => !!documents[type].image);

  const renderBanner = () => {
    if (isKycVerified) {
      return (
        <View style={[styles.banner, styles.bannerSuccess]}>
          <MaterialCommunityIcons name="check-decagram" size={26} color={SF.save} />
          <Text style={[styles.bannerText, { color: SF.save }]}>{t.bannerVerified}</Text>
        </View>
      );
    }
    if (rejected) {
      return (
        <View style={[styles.banner, styles.bannerError]} accessibilityRole="alert">
          <MaterialCommunityIcons name="alert-circle" size={26} color={SF.danger} />
          <View style={styles.bannerBody}>
            <Text style={[styles.bannerText, { color: SF.danger }]}>{t.bannerRejected}</Text>
            {rejectionReason ? (
              <Text style={styles.bannerReason}>{t.rejectionReason} {rejectionReason}</Text>
            ) : null}
            <PrimaryButton
              label={t.callSupport}
              icon="phone"
              onPress={callSupport}
              destructive
              style={styles.bannerButton}
            />
          </View>
        </View>
      );
    }
    return (
      <View style={[styles.banner, styles.bannerInfo]}>
        <MaterialCommunityIcons name={allUploaded ? 'clock-outline' : 'information-outline'} size={26} color={SF.awning} />
        <Text style={styles.bannerText}>{allUploaded ? t.bannerUnderReview : t.intro}</Text>
      </View>
    );
  };

  return (
    <View style={styles.safeArea}>
      <TaskHeader title={t.title} onBack={() => router.back()} backLabel={t.goBack} />

      {loading ? (
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={SF.awning} />
        </View>
      ) : loadError ? (
        <StateMessage
          icon="alert-circle-outline"
          message={loadError}
          danger
          actionLabel={t.retry}
          onAction={fetchKYCDocuments}
        />
      ) : (
        <ScrollView style={styles.scrollView} showsVerticalScrollIndicator={false}>
          <View style={styles.content}>
            <View style={styles.bannerWrap}>{renderBanner()}</View>
            {DOC_TYPES.map(renderDocument)}
          </View>
        </ScrollView>
      )}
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
  content: {
    flex: 1,
    paddingBottom: NAV_CLEARANCE, // Clear the bottom navigation
  },
  bannerWrap: {
    paddingHorizontal: SPACE.lg,
    paddingTop: SPACE.lg,
  },
  banner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    borderRadius: RADIUS.md,
    padding: 14,
    marginBottom: SPACE.sm,
  },
  bannerInfo: {
    backgroundColor: SF.cream,
  },
  bannerSuccess: {
    backgroundColor: SF.wash,
  },
  bannerError: {
    backgroundColor: SF.wash,
    borderWidth: 1.5,
    borderColor: SF.danger,
  },
  bannerBody: {
    flex: 1,
  },
  bannerText: {
    ...TYPE.bodyStrong,
    flex: 1,
    marginLeft: 10,
    color: SF.cocoa,
  },
  bannerReason: {
    ...TYPE.body,
    marginLeft: 10,
    marginTop: 6,
    color: SF.ink,
  },
  bannerButton: {
    marginLeft: 10,
    marginTop: 12,
    alignSelf: 'flex-start',
  },
  docSection: {
    paddingHorizontal: SPACE.lg,
    paddingVertical: SPACE.lg,
  },
  documentHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginBottom: SPACE.md,
  },
  iconWell: {
    width: 40,
    height: 40,
    borderRadius: RADIUS.md,
    backgroundColor: SF.cream,
    alignItems: 'center',
    justifyContent: 'center',
  },
  documentTitleBox: {
    flex: 1,
    marginLeft: SPACE.md,
  },
  documentTitle: {
    fontSize: 18,
    lineHeight: 24,
    color: SF.cocoa,
  },
  documentExamples: {
    ...TYPE.meta,
    marginTop: 2,
    color: SF.ink2,
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    borderRadius: RADIUS.sm,
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginBottom: SPACE.md,
  },
  statusText: {
    ...TYPE.label,
    marginLeft: 6,
  },
  imageContainer: {
    alignItems: 'center',
    marginBottom: SPACE.md,
  },
  documentImage: {
    width: '100%',
    height: 200,
    borderRadius: RADIUS.md,
    backgroundColor: SF.wash,
  },
  documentImageRejected: {
    borderWidth: 2,
    borderColor: SF.danger,
  },
  uploadDate: {
    ...TYPE.meta,
    color: SF.ink2,
    marginTop: SPACE.sm,
  },
  actions: {
    gap: 10,
  },
  uploadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 52,
  },
  uploadingText: {
    ...TYPE.body,
    marginLeft: 10,
    color: SF.cocoa,
  },
  verifiedText: {
    ...TYPE.label,
    color: SF.save,
    marginTop: 4,
    textAlign: 'center',
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: SPACE.xl,
  },
});
