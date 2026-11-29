/**
 * Shopfront building blocks for the account screens (profile, settings,
 * language, text size, edit profile, help, about, KYC, loans, stock sharing).
 * Visual rules: DESIGN.md. Tokens: constants/shopfront.ts.
 *
 * Kept local to the account area so every one of those screens uses the same
 * header, row, field and button styles.
 */
import React, { useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleProp,
  StyleSheet,
  Text,
  TextInputProps,
  View,
  ViewStyle,
} from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { MIN_TOUCH, RADIUS, SF, SPACE, TYPE } from '../../constants/shopfront';
import { DisplayText } from '../shopfront/DisplayText';
import { Awning } from '../shopfront/Awning';
import { ScaledTextInput } from '../common/ScaledTextInput';

type IconName = React.ComponentProps<typeof MaterialCommunityIcons>['name'];

export const ROW_RIPPLE = { color: SF.cream2 } as const;

/** Bottom padding that clears the floating bottom nav plus the cart bar. */
export const NAV_CLEARANCE = 190;

/* ------------------------------------------------------------------ headers */

interface TaskHeaderProps {
  title: string;
  onBack: () => void;
  backLabel: string;
  /** Status bar inset when the screen draws edge to edge. */
  topInset?: number;
  right?: React.ReactNode;
}

/** White header for task screens: 48dp back button and a DisplayText title. */
export function TaskHeader({ title, onBack, backLabel, topInset = 0, right }: TaskHeaderProps) {
  return (
    <View style={[styles.taskHeader, { paddingTop: topInset }]}>
      <Pressable
        onPress={onBack}
        style={styles.backButton}
        android_ripple={{ color: SF.cream2, borderless: true }}
        accessibilityRole="button"
        accessibilityLabel={backLabel}
        hitSlop={4}
      >
        <MaterialCommunityIcons name="arrow-left" size={26} color={SF.cocoa} />
      </Pressable>
      <DisplayText style={styles.taskTitle} numberOfLines={2} accessibilityRole="header">
        {title}
      </DisplayText>
      {right ?? <View style={styles.headerSpacer} />}
    </View>
  );
}

interface ShopHeaderProps {
  title: string;
  subtitle?: string;
  topInset?: number;
  /** Shows a back button when given (tab screens have none). */
  onBack?: () => void;
  backLabel?: string;
  right?: React.ReactNode;
  children?: React.ReactNode;
}

/** Saffron header ending in the awning (tab screens). Cocoa text only. */
export function ShopHeader({ title, subtitle, topInset = 0, onBack, backLabel, right, children }: ShopHeaderProps) {
  return (
    <View style={[styles.shopHeader, { paddingTop: topInset + 6 }]}>
      <View style={styles.shopHeaderRow}>
        {onBack ? (
          <Pressable
            onPress={onBack}
            style={styles.backButton}
            android_ripple={{ color: 'rgba(46,33,29,0.12)', borderless: true }}
            accessibilityRole="button"
            accessibilityLabel={backLabel}
            hitSlop={4}
          >
            <MaterialCommunityIcons name="arrow-left" size={26} color={SF.cocoa} />
          </Pressable>
        ) : null}
        <View style={[styles.shopHeaderText, !onBack && styles.shopHeaderTextNoBack]}>
          <DisplayText style={styles.shopTitle} numberOfLines={2} accessibilityRole="header">
            {title}
          </DisplayText>
          {subtitle ? (
            <Text style={styles.shopSubtitle} numberOfLines={2}>
              {subtitle}
            </Text>
          ) : null}
        </View>
        {right}
      </View>
      {children}
      <View style={styles.awning} pointerEvents="none">
        <Awning />
      </View>
    </View>
  );
}

/* --------------------------------------------------------------------- rows */

interface SettingsRowProps {
  icon: IconName;
  label: string;
  value?: string;
  description?: string;
  onPress?: () => void;
  danger?: boolean;
  /** Defaults to true when the row is pressable and has no `right`. */
  chevron?: boolean;
  right?: React.ReactNode;
  disabled?: boolean;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  accessibilityRole?: 'button' | 'link' | 'radio' | 'switch' | 'text';
  accessibilityState?: { selected?: boolean; checked?: boolean; disabled?: boolean; busy?: boolean };
  style?: StyleProp<ViewStyle>;
}

/** 56dp list row: cream icon well, label, optional value and chevron. */
export function SettingsRow({
  icon,
  label,
  value,
  description,
  onPress,
  danger,
  chevron,
  right,
  disabled,
  accessibilityLabel,
  accessibilityHint,
  accessibilityRole,
  accessibilityState,
  style,
}: SettingsRowProps) {
  const showChevron = chevron ?? (!!onPress && !right && !danger);
  const content = (
    <>
      <View style={[styles.iconWell, danger && styles.iconWellDanger]}>
        <MaterialCommunityIcons name={icon} size={22} color={danger ? SF.danger : SF.awning} />
      </View>
      <View style={styles.rowText}>
        <Text style={[styles.rowLabel, danger && styles.rowLabelDanger]}>{label}</Text>
        {description ? <Text style={styles.rowDescription}>{description}</Text> : null}
      </View>
      {value ? (
        <Text style={styles.rowValue} numberOfLines={2}>
          {value}
        </Text>
      ) : null}
      {right}
      {showChevron ? <MaterialCommunityIcons name="chevron-right" size={24} color={SF.ink2} /> : null}
    </>
  );

  if (!onPress) {
    return (
      <View style={[styles.row, style]} accessible accessibilityLabel={accessibilityLabel}>
        {content}
      </View>
    );
  }

  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={[styles.row, disabled && styles.rowDisabled, style]}
      android_ripple={ROW_RIPPLE}
      accessibilityRole={accessibilityRole ?? 'button'}
      accessibilityLabel={accessibilityLabel ?? (value ? `${label}, ${value}` : label)}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: !!disabled, ...accessibilityState }}
    >
      {content}
    </Pressable>
  );
}

/** Hairline between rows, inset to line up with the row text. */
export function RowDivider({ inset = 68 }: { inset?: number }) {
  return <View style={[styles.hairline, { marginLeft: inset }]} />;
}

/** 6dp wash band between groups. */
export function SectionBand() {
  return <View style={styles.band} />;
}

/** Group title (DisplayText 18). */
export function GroupTitle({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[styles.groupTitleWrap, style]}>
      <DisplayText style={styles.groupTitle} accessibilityRole="header">
        {children}
      </DisplayText>
    </View>
  );
}

/** Selection mark used on radio rows: an awning ring with a filled dot. */
export function AwningRadio({ selected }: { selected: boolean }) {
  return (
    <View style={[styles.radio, selected && styles.radioOn]}>
      {selected ? <View style={styles.radioDot} /> : null}
    </View>
  );
}

/* ------------------------------------------------------------------- forms */

interface FormFieldProps extends TextInputProps {
  label: string;
  helper?: string;
  error?: string | null;
  icon?: IconName;
  /** Shown at the right edge (e.g. a lock for read-only fields). */
  trailingIcon?: IconName;
  containerStyle?: StyleProp<ViewStyle>;
  children?: React.ReactNode;
}

/** Label above, 56dp white input with a line border that turns awning on focus. */
export function FormField({
  label,
  helper,
  error,
  icon,
  trailingIcon,
  containerStyle,
  editable = true,
  multiline,
  onFocus,
  onBlur,
  style,
  children,
  ...inputProps
}: FormFieldProps) {
  const [focused, setFocused] = useState(false);
  return (
    <View style={[styles.field, containerStyle]}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <View
        style={[
          styles.inputBox,
          multiline && styles.inputBoxMultiline,
          focused && styles.inputBoxFocused,
          !!error && styles.inputBoxError,
          !editable && styles.inputBoxReadOnly,
        ]}
      >
        {icon ? <MaterialCommunityIcons name={icon} size={22} color={SF.ink2} style={styles.inputIcon} /> : null}
        <ScaledTextInput
          {...inputProps}
          editable={editable}
          multiline={multiline}
          accessibilityLabel={inputProps.accessibilityLabel ?? label}
          placeholderTextColor={SF.ink2}
          selectionColor={SF.awning}
          onFocus={(e) => {
            setFocused(true);
            onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            onBlur?.(e);
          }}
          style={[styles.input, multiline && styles.inputMultiline, !editable && styles.inputReadOnly, style]}
        />
        {trailingIcon ? (
          <MaterialCommunityIcons name={trailingIcon} size={20} color={SF.ink2} style={styles.inputTrailing} />
        ) : null}
      </View>
      {error ? (
        <Text style={styles.errorText} accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : helper ? (
        <Text style={styles.helperText}>{helper}</Text>
      ) : null}
      {children}
    </View>
  );
}

/* ----------------------------------------------------------------- buttons */

interface ButtonProps {
  label: string;
  onPress: () => void;
  icon?: IconName;
  disabled?: boolean;
  loading?: boolean;
  /** Primary only: red fill for destructive confirms. */
  destructive?: boolean;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  style?: StyleProp<ViewStyle>;
}

/** Awning fill, white DisplayText label 17, ≥52dp, radius 16. */
export function PrimaryButton({ label, onPress, icon, disabled, loading, destructive, accessibilityLabel, accessibilityHint, style }: ButtonProps) {
  const inactive = disabled || loading;
  return (
    <Pressable
      onPress={onPress}
      disabled={inactive}
      style={[styles.primary, destructive && styles.primaryDanger, inactive && styles.buttonDisabled, style]}
      android_ripple={{ color: 'rgba(255,255,255,0.25)' }}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: !!inactive, busy: !!loading }}
    >
      {loading ? (
        <ActivityIndicator size="small" color={SF.paper} style={styles.buttonIcon} />
      ) : icon ? (
        <MaterialCommunityIcons name={icon} size={22} color={SF.paper} style={styles.buttonIcon} />
      ) : null}
      <DisplayText style={styles.primaryLabel}>{label}</DisplayText>
    </Pressable>
  );
}

/** White with a 1.5px line border and a cocoa label. */
export function SecondaryButton({ label, onPress, icon, disabled, loading, accessibilityLabel, accessibilityHint, style }: ButtonProps) {
  const inactive = disabled || loading;
  return (
    <Pressable
      onPress={onPress}
      disabled={inactive}
      style={[styles.secondary, inactive && styles.buttonDisabled, style]}
      android_ripple={ROW_RIPPLE}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: !!inactive, busy: !!loading }}
    >
      {loading ? (
        <ActivityIndicator size="small" color={SF.awning} style={styles.buttonIcon} />
      ) : icon ? (
        <MaterialCommunityIcons name={icon} size={22} color={SF.awning} style={styles.buttonIcon} />
      ) : null}
      <Text style={styles.secondaryLabel}>{label}</Text>
    </Pressable>
  );
}

/* ------------------------------------------------------------------ states */

/** Centered message with an optional retry, for load errors and empty lists. */
export function StateMessage({
  icon,
  message,
  danger,
  actionLabel,
  onAction,
  children,
}: {
  icon: IconName;
  message: string;
  danger?: boolean;
  actionLabel?: string;
  onAction?: () => void;
  children?: React.ReactNode;
}) {
  return (
    <View style={styles.state}>
      <View style={[styles.stateWell, danger && styles.iconWellDanger]}>
        <MaterialCommunityIcons name={icon} size={30} color={danger ? SF.danger : SF.awning} />
      </View>
      <Text style={styles.stateText}>{message}</Text>
      {actionLabel && onAction ? (
        <PrimaryButton label={actionLabel} onPress={onAction} style={styles.stateButton} />
      ) : null}
      {children}
    </View>
  );
}

export const accountStyles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: SF.paper },
  body: { ...TYPE.body, color: SF.ink },
  meta: { ...TYPE.meta, color: SF.ink2 },
  label: { ...TYPE.label, color: SF.cocoa },
});

const styles = StyleSheet.create({
  taskHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: SF.paper,
    paddingHorizontal: 4,
    paddingBottom: 4,
    minHeight: 56,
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
  taskTitle: {
    flex: 1,
    fontSize: 21,
    lineHeight: 27,
    color: SF.cocoa,
    marginLeft: 4,
    paddingTop: 2,
  },
  headerSpacer: { width: MIN_TOUCH },
  shopHeader: {
    backgroundColor: SF.saffron,
    paddingHorizontal: 12,
    paddingBottom: 12,
    zIndex: 2,
  },
  shopHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: MIN_TOUCH,
    gap: 4,
  },
  shopHeaderText: { flex: 1 },
  shopHeaderTextNoBack: { paddingLeft: 4 },
  shopTitle: {
    fontSize: 21,
    lineHeight: 27,
    color: SF.cocoa,
  },
  shopSubtitle: {
    ...TYPE.meta,
    fontWeight: '500',
    color: SF.cocoa,
  },
  awning: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: -13,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 56,
    paddingHorizontal: SPACE.lg,
    paddingVertical: SPACE.sm,
    backgroundColor: SF.paper,
    gap: SPACE.md,
  },
  rowDisabled: { opacity: 0.55 },
  iconWell: {
    width: 40,
    height: 40,
    borderRadius: RADIUS.md,
    backgroundColor: SF.cream,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconWellDanger: { backgroundColor: SF.wash },
  rowText: { flex: 1 },
  rowLabel: { ...TYPE.body, color: SF.cocoa },
  rowLabelDanger: { color: SF.danger, fontWeight: '600' },
  rowDescription: { ...TYPE.meta, color: SF.ink2, marginTop: 1 },
  rowValue: { ...TYPE.meta, color: SF.ink2, maxWidth: '40%', textAlign: 'right' },
  hairline: { height: StyleSheet.hairlineWidth, backgroundColor: SF.line },
  band: { height: 6, backgroundColor: SF.wash },
  groupTitleWrap: {
    paddingHorizontal: SPACE.lg,
    paddingTop: SPACE.lg,
    paddingBottom: SPACE.xs,
  },
  groupTitle: { fontSize: 18, lineHeight: 24, color: SF.cocoa },
  radio: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: SF.ink2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioOn: { borderColor: SF.awning },
  radioDot: { width: 12, height: 12, borderRadius: 6, backgroundColor: SF.awning },
  field: { marginBottom: SPACE.lg },
  fieldLabel: { ...TYPE.label, color: SF.cocoa, marginBottom: 6 },
  inputBox: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 56,
    backgroundColor: SF.paper,
    borderWidth: 1.5,
    borderColor: SF.line,
    borderRadius: 14,
    paddingHorizontal: 14,
  },
  inputBoxMultiline: { alignItems: 'flex-start', paddingTop: 6 },
  inputBoxFocused: { borderColor: SF.awning },
  inputBoxError: { borderColor: SF.danger },
  inputBoxReadOnly: { backgroundColor: SF.wash },
  inputIcon: { marginRight: 10 },
  inputTrailing: { marginLeft: 8 },
  input: {
    flex: 1,
    ...TYPE.body,
    color: SF.cocoa,
    minHeight: 48,
    paddingVertical: 10,
  },
  inputMultiline: { minHeight: 88, textAlignVertical: 'top' },
  inputReadOnly: { color: SF.ink },
  helperText: { ...TYPE.meta, color: SF.ink2, marginTop: 6 },
  errorText: { ...TYPE.meta, color: SF.danger, marginTop: 6 },
  primary: {
    minHeight: 52,
    borderRadius: RADIUS.lg,
    backgroundColor: SF.awning,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACE.lg,
    paddingVertical: SPACE.sm,
    overflow: 'hidden',
  },
  primaryDanger: { backgroundColor: SF.danger },
  primaryLabel: { ...TYPE.button, color: SF.paper, textAlign: 'center' },
  secondary: {
    minHeight: 52,
    borderRadius: RADIUS.lg,
    backgroundColor: SF.paper,
    borderWidth: 1.5,
    borderColor: SF.line,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACE.lg,
    paddingVertical: SPACE.sm,
    overflow: 'hidden',
  },
  secondaryLabel: { ...TYPE.label, fontSize: 16, color: SF.cocoa, textAlign: 'center' },
  buttonIcon: { marginRight: 8 },
  buttonDisabled: { opacity: 0.55 },
  state: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: SPACE.xl,
  },
  stateWell: {
    width: 64,
    height: 64,
    borderRadius: 20,
    backgroundColor: SF.cream,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: SPACE.md,
  },
  stateText: { ...TYPE.body, color: SF.ink, textAlign: 'center' },
  stateButton: { marginTop: SPACE.lg, minWidth: 200 },
});
