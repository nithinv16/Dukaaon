import React from 'react';
import { Pressable, StyleSheet, Text, View, ViewStyle } from 'react-native';
import { DisplayText } from '../shopfront/DisplayText';
import { MIN_TOUCH, SF, SPACE } from '../../constants/shopfront';

/**
 * Home section head: title in the display face, optional "See all" link
 * (awning, underlined). No eyebrow labels, no icons.
 */
interface SectionHeaderProps {
  title: string;
  actionLabel?: string;
  onAction?: () => void;
  style?: ViewStyle;
}

export function SectionHeader({ title, actionLabel, onAction, style }: SectionHeaderProps) {
  return (
    <View style={[styles.row, style]}>
      <DisplayText style={styles.title} accessibilityRole="header">
        {title}
      </DisplayText>
      {!!actionLabel && !!onAction && (
        <Pressable
          onPress={onAction}
          android_ripple={{ color: SF.cream2 }}
          style={styles.link}
          accessibilityRole="link"
          accessibilityLabel={`${actionLabel}, ${title}`}
        >
          <Text style={styles.linkText}>{actionLabel}</Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACE.lg,
    minHeight: MIN_TOUCH,
    marginBottom: 2,
  },
  title: {
    flex: 1,
    fontSize: 21,
    lineHeight: 26,
    color: SF.cocoa,
    marginRight: SPACE.sm,
  },
  link: {
    minHeight: MIN_TOUCH,
    justifyContent: 'center',
    paddingHorizontal: SPACE.sm,
    marginRight: -SPACE.sm,
  },
  linkText: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '600',
    color: SF.awning,
    textDecorationLine: 'underline',
  },
});

export default SectionHeader;
