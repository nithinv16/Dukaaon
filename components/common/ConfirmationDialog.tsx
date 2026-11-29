import React from 'react';
import { StyleSheet, Pressable, Text, View } from 'react-native';
import { Portal, Dialog } from 'react-native-paper';
import { useInstantTranslation } from '../../hooks/useInstantTranslation';
import { RADIUS, SF, SPACE, TYPE } from '../../constants/shopfront';
import { DisplayText } from '../shopfront/DisplayText';

interface ConfirmationDialogProps {
  visible: boolean;
  title: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  /** Overrides the confirm button colour. It is the background behind white text, so keep it >= 4.5:1. */
  confirmButtonColor?: string;
  /** Destructive actions (the default) use a red confirm button; others use the awning colour. */
  destructive?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

// Fallback labels. Bundled translations: constants/translations/account.ts / common.ts.
const DIALOG_TEXTS = {
  confirm: 'Confirm',
  cancel: 'Cancel',
  confirmation: 'Confirmation',
  areYouSure: 'Are you sure?',
};

export function ConfirmationDialog({
  visible,
  title,
  message,
  confirmText,
  cancelText,
  confirmButtonColor,
  destructive = true,
  onConfirm,
  onCancel,
}: ConfirmationDialogProps) {
  const { t } = useInstantTranslation(DIALOG_TEXTS);
  // Destructive confirms are a red fill with white text; others use the awning.
  const confirmColor = confirmButtonColor || (destructive ? SF.danger : SF.awning);
  return (
    <Portal>
      <Dialog visible={visible} onDismiss={onCancel} style={styles.dialog}>
        <View style={styles.titleWrap}>
          <DisplayText style={styles.title} accessibilityRole="header">{title || t.confirmation}</DisplayText>
        </View>
        <Dialog.Content>
          <Text style={styles.message}>{message || t.areYouSure}</Text>
        </Dialog.Content>
        <View style={styles.actions}>
          <Pressable
            onPress={onCancel}
            style={[styles.button, styles.secondary]}
            android_ripple={{ color: SF.cream2 }}
            accessibilityRole="button"
          >
            <Text style={styles.secondaryLabel}>{cancelText || t.cancel}</Text>
          </Pressable>
          <Pressable
            onPress={onConfirm}
            style={[styles.button, { backgroundColor: confirmColor }]}
            android_ripple={{ color: 'rgba(255,255,255,0.25)' }}
            accessibilityRole="button"
          >
            <DisplayText style={styles.primaryLabel}>{confirmText || t.confirm}</DisplayText>
          </Pressable>
        </View>
      </Dialog>
    </Portal>
  );
}

const styles = StyleSheet.create({
  dialog: {
    backgroundColor: SF.paper,
    borderRadius: RADIUS.xl,
  },
  titleWrap: {
    paddingHorizontal: 24,
    // Paper (MD3) also sets marginTop 24 on the first child; keep it explicit.
    marginTop: 24,
    paddingBottom: 12,
  },
  title: {
    fontSize: 21,
    lineHeight: 27,
    color: SF.cocoa,
  },
  message: {
    ...TYPE.body,
    fontSize: 17,
    lineHeight: 24,
    color: SF.ink,
  },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    gap: SPACE.sm,
    paddingHorizontal: SPACE.lg,
    paddingBottom: SPACE.lg,
  },
  button: {
    flexGrow: 1,
    minWidth: 112,
    minHeight: 52,
    borderRadius: RADIUS.lg,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACE.lg,
    paddingVertical: SPACE.sm,
    overflow: 'hidden',
  },
  secondary: {
    backgroundColor: SF.paper,
    borderWidth: 1.5,
    borderColor: SF.line,
  },
  secondaryLabel: {
    ...TYPE.label,
    fontSize: 16,
    color: SF.cocoa,
    textAlign: 'center',
  },
  primaryLabel: {
    ...TYPE.button,
    color: SF.paper,
    textAlign: 'center',
  },
});
