import React, { useState } from 'react';
import { View, Image, StyleSheet, Alert, Text, ActivityIndicator } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import * as ImageManipulator from 'expo-image-manipulator';
import { supabase } from '../../services/supabase/supabase';
import { decode } from 'base64-arraybuffer';
import { useInstantTranslation } from '../../hooks/useInstantTranslation';
import { userFacingError, withTimeout } from '../../utils/userFacingError';
import { RADIUS, SF, SPACE, TYPE } from '../../constants/shopfront';
import { DisplayText } from '../shopfront/DisplayText';
import { KycButton } from './KycButton';

// Bundled in constants/translations/auth.ts.
const TEXTS = {
  permissionsRequired: 'Permissions Required',
  mediaPermission: 'Please allow photo access to upload documents. You can turn it on in your phone settings.',
  cameraPermission: 'Please allow camera access to take photos. You can turn it on in your phone settings.',
  ok: 'OK',
  pickFailed: 'Could not open the photo. Please try again.',
  documentUpload: 'Document Upload',
  uploadRequired: 'Please upload the required document',
  retake: 'Change photo',
  takePhoto: 'Take Photo',
  chooseFile: 'Choose File',
  uploading: 'Uploading photo...',
};

const UPLOAD_FAILED = 'Could not upload the photo. Please try again.';
const UPLOAD_TIMEOUT_MS = 60000;  

export type DocumentType = 
  | 'business_proof'
  | 'gst_certificate'
  | 'warehouse_photo'
  | 'shop_photo';

interface DocumentUploadProps {
  type: DocumentType;
  title: string;
  description: string;
  required?: boolean;
  style?: any;
  onUpload?: (doc: any) => Promise<void>;
  takePhotoText?: string;
  chooseFileText?: string;
}

export function DocumentUpload({ 
  type, 
  title, 
  description, 
  onUpload, 
  takePhotoText,
  chooseFileText,
}: DocumentUploadProps) {
  const [image, setImage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const { t } = useInstantTranslation(TEXTS);

  const requestPermissions = async (): Promise<boolean> => {
    try {
      const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
      return status === 'granted';
    } catch (err) {
      console.warn('Permission request error:', err);
      return false;
    }
  };

  const pickImage = async () => {
    try {
      // Request permissions first
      const hasPermissions = await requestPermissions();
      if (!hasPermissions) {
        Alert.alert(t.permissionsRequired, t.mediaPermission, [{ text: t.ok }]);
        return;
      }

      console.log('Launching image library...');
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsEditing: true,
        aspect: [4, 3],
        quality: 0.8,
      });

      if (!result.canceled && result.assets[0]) {
        console.log('Image selected successfully, processing...');
        const asset = result.assets[0];
        
        // Resize image using ImageManipulator
        const manipulatedImage = await ImageManipulator.manipulateAsync(
          asset.uri,
          [{ resize: { width: 2000, height: 2000 } }],
          { compress: 0.8, format: ImageManipulator.SaveFormat.JPEG }
        );
        
        setImage(manipulatedImage.uri);
        await handleUpload(manipulatedImage.uri);
      } else {
        console.log('Image selection was canceled');
      }
    } catch (error) {
      console.error('Error picking image:', error);
      Alert.alert('', t.pickFailed);
    }
  };

  const takePhoto = async () => {
    try {
      // Request camera permissions
      const { status } = await ImagePicker.requestCameraPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert(t.permissionsRequired, t.cameraPermission, [{ text: t.ok }]);
        return;
      }

      console.log('Launching camera...');
      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsEditing: true,
        aspect: [4, 3],
        quality: 0.8,
      });

      if (!result.canceled && result.assets[0]) {
        console.log('Photo taken successfully, processing...');
        const asset = result.assets[0];
        
        // Resize image using ImageManipulator
        const manipulatedImage = await ImageManipulator.manipulateAsync(
          asset.uri,
          [{ resize: { width: 2000, height: 2000 } }],
          { compress: 0.8, format: ImageManipulator.SaveFormat.JPEG }
        );
        
        setImage(manipulatedImage.uri);
        await handleUpload(manipulatedImage.uri);
      } else {
        console.log('Photo capture was canceled');
      }
    } catch (error) {
      console.error('Error taking photo:', error);
      Alert.alert('', t.pickFailed);
    }
  };

  const handleUpload = async (uri: string) => {
    setLoading(true);
    try {
      console.log('Starting image upload process...');
      
      // Convert image to base64
      console.log('Converting image to base64 from URI');
      const response = await fetch(uri);
      const blob = await response.blob();
      console.log('Blob created, size:', blob.size);
      const finalBase64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const result = reader.result as string;
          // Extract only the base64 data part
          const base64 = result.split(',')[1];
          resolve(base64);
        };
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
      
      if (!finalBase64) {
        console.error('Failed to get base64 data from image');
        throw new Error('Failed to get base64 data from image');
      }

      // Upload to the correct bucket - 'building_image'
      const fileName = `${type}_${Date.now()}.jpg`;
      const filePath = `seller-kyc/${fileName}`;
      
      console.log(`Uploading to building_image bucket, path: ${filePath}`);
      
      const { data, error } = await withTimeout(
        supabase.storage
          .from('building_image')
          .upload(filePath, decode(finalBase64), {
            contentType: 'image/jpeg',
            upsert: true
          }),
        UPLOAD_TIMEOUT_MS
      );

      if (error) {
        console.error('Supabase upload error:', error);
        console.error('Error details:', JSON.stringify(error, null, 2));
        throw error;
      }

      console.log('Upload successful, getting public URL');
      
      // Get the public URL
      const { data: { publicUrl } } = supabase.storage
        .from('building_image')
        .getPublicUrl(filePath);

      console.log('Upload completed successfully:', publicUrl);

      if (onUpload) {
        await onUpload({
          type,
          uri: publicUrl,
          status: 'uploaded',
        });
      }
    } catch (error) {
      console.error('Upload error:', error);
      console.error('Upload error details:', JSON.stringify(error, null, 2));
      Alert.alert('', userFacingError(error, UPLOAD_FAILED));
      setImage(null);
    } finally {
      setLoading(false);
    }
  };

  return (
    <View style={styles.container}>
      <DisplayText style={styles.title} accessibilityRole="header">{title || t.documentUpload}</DisplayText>
      <Text style={styles.description}>{description || t.uploadRequired}</Text>

      {/* Cream preview well: the photo once chosen, else a camera pictogram. */}
      <View style={styles.previewWell}>
        {image ? (
          <Image source={{ uri: image }} style={styles.image} />
        ) : (
          <MaterialCommunityIcons name="camera-plus-outline" size={40} color={SF.awning} />
        )}
      </View>

      {loading ? (
        <View style={styles.uploadingRow} accessibilityLiveRegion="polite">
          <ActivityIndicator size="small" color={SF.awning} />
          <Text style={styles.uploadingText}>{t.uploading}</Text>
        </View>
      ) : null}

      {image ? (
        <KycButton
          variant="secondary"
          icon="refresh"
          label={t.retake}
          onPress={pickImage}
          disabled={loading}
          style={styles.changeButton}
        />
      ) : (
        <View style={styles.buttonContainer}>
          <KycButton
            variant="secondary"
            icon="camera-outline"
            label={takePhotoText ?? t.takePhoto}
            onPress={takePhoto}
            loading={loading}
            disabled={loading}
            style={styles.button}
          />
          <KycButton
            variant="secondary"
            icon="image-outline"
            label={chooseFileText ?? t.chooseFile}
            onPress={pickImage}
            loading={loading}
            disabled={loading}
            style={styles.button}
          />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    marginBottom: SPACE.sm,
  },
  title: {
    fontSize: 18,
    lineHeight: 24,
    color: SF.cocoa,
    marginBottom: SPACE.xs,
  },
  description: {
    ...TYPE.body,
    marginBottom: SPACE.md,
    color: SF.ink,
  },
  previewWell: {
    minHeight: 168,
    borderRadius: RADIUS.lg,
    backgroundColor: SF.cream,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  image: {
    width: '100%',
    height: 200,
    resizeMode: 'cover',
  },
  uploadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACE.sm,
    marginTop: SPACE.md,
  },
  uploadingText: {
    ...TYPE.body,
    color: SF.ink,
  },
  buttonContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: SPACE.sm,
    marginTop: SPACE.md,
  },
  button: {
    flexGrow: 1,
    flexBasis: 140,
  },
  changeButton: {
    marginTop: SPACE.md,
  },
});
