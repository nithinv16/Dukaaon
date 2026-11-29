import React from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import * as Sentry from '@sentry/react-native';
import { router } from 'expo-router';
import { translationService, type SupportedLanguage } from '../services/translationService';
import { useSettingsStore } from '../store/settings';
import { callSupport } from '../constants/support';
import { RADIUS, SF, SPACE, TYPE } from '../constants/shopfront';

interface Props {
  children: React.ReactNode;
}

interface State {
  hasError: boolean;
  error?: Error;
  /** Number of resets since the last successful render; stops "Try Again" loops. */
  retries: number;
}

// Shown to users. Bundled translations live in constants/translations/common.ts,
// because a crashed tree cannot rely on hooks or the network.
const TEXT = {
  title: 'Something went wrong',
  body: 'Sorry, this screen stopped working. Your cart and orders are safe.',
  tryAgain: 'Try Again',
  goHome: 'Go to Home',
  callSupport: 'Call Support',
};

function tr(text: string): string {
  try {
    const language = (useSettingsStore.getState().language || 'en') as SupportedLanguage;
    return translationService.getCachedTranslationSync(text, language) ?? text;
  } catch {
    return text;
  }
}

/**
 * Only storage/session corruption warrants clearing saved login keys. The old
 * check matched any message containing "auth" (e.g. "author", "unauthorized
 * product"), silently logging users out on unrelated errors.
 */
function isSessionStorageError(error?: Error): boolean {
  const message = error?.message ?? '';
  return (
    message.includes('AsyncStorage') ||
    message.includes('Session timeout') ||
    message.includes('Profile fetch timeout')
  );
}

export class ErrorBoundary extends React.Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, retries: 0 };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.error('Error caught by boundary:', error, errorInfo);

    if (isSessionStorageError(error)) {
      // Corrupted saved session: clear only the auth keys (cart and settings are kept).
      const AsyncStorage = require('@react-native-async-storage/async-storage').default;
      AsyncStorage.multiRemove(['auth_verified', 'user_phone', 'user_role', 'user_id', 'profile_id']).catch(
        (clearError: unknown) => console.error('Failed to clear auth state:', clearError)
      );
    }

    Sentry.withScope((scope) => {
      scope.setTag('component', 'ErrorBoundary');
      scope.setExtra('componentStack', errorInfo.componentStack);
      Sentry.captureException(error);
    });
  }

  private reset = () => {
    this.setState((prev) => ({ hasError: false, error: undefined, retries: prev.retries + 1 }));
  };

  private goHome = () => {
    this.setState({ hasError: false, error: undefined, retries: 0 });
    try {
      router.replace('/');
    } catch (error) {
      console.error('ErrorBoundary: navigation home failed', error);
    }
  };

  render() {
    if (!this.state.hasError) return this.props.children;

    // After two failed retries the same screen is clearly broken; steer to Home.
    const canRetry = this.state.retries < 2;

    return (
      <View style={styles.container}>
        <View style={styles.well}>
          <MaterialCommunityIcons name="store-alert-outline" size={34} color={SF.awning} />
        </View>
        {/* Plain Text (not DisplayText): the crash may have taken the language context with it. */}
        <Text style={styles.title} accessibilityRole="header">{tr(TEXT.title)}</Text>
        <Text style={styles.body}>{tr(TEXT.body)}</Text>
        {canRetry && (
          <Pressable
            onPress={this.reset}
            style={[styles.button, styles.primary]}
            android_ripple={{ color: 'rgba(255,255,255,0.25)' }}
            accessibilityRole="button"
          >
            <Text style={styles.primaryLabel}>{tr(TEXT.tryAgain)}</Text>
          </Pressable>
        )}
        <Pressable
          onPress={this.goHome}
          style={[styles.button, canRetry ? styles.secondary : styles.primary]}
          android_ripple={{ color: canRetry ? SF.cream2 : 'rgba(255,255,255,0.25)' }}
          accessibilityRole="button"
        >
          <MaterialCommunityIcons name="home-outline" size={22} color={canRetry ? SF.awning : SF.paper} style={styles.icon} />
          <Text style={canRetry ? styles.secondaryLabel : styles.primaryLabel}>{tr(TEXT.goHome)}</Text>
        </Pressable>
        <Pressable
          onPress={callSupport}
          style={[styles.button, styles.link]}
          android_ripple={{ color: SF.cream2 }}
          accessibilityRole="button"
        >
          <MaterialCommunityIcons name="phone-outline" size={22} color={SF.awning} style={styles.icon} />
          <Text style={styles.linkLabel}>{tr(TEXT.callSupport)}</Text>
        </Pressable>
      </View>
    );
  }
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: SPACE.xl,
    backgroundColor: SF.paper,
  },
  well: {
    width: 72,
    height: 72,
    borderRadius: RADIUS.xl,
    backgroundColor: SF.cream,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: SPACE.lg,
  },
  title: {
    fontSize: 22,
    lineHeight: 28,
    fontWeight: '700',
    color: SF.cocoa,
    marginBottom: SPACE.md,
    textAlign: 'center',
  },
  body: {
    fontSize: 17,
    lineHeight: 24,
    color: SF.ink,
    marginBottom: 28,
    textAlign: 'center',
  },
  button: {
    alignSelf: 'stretch',
    minHeight: 52,
    borderRadius: RADIUS.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACE.lg,
    paddingVertical: SPACE.sm,
    marginBottom: SPACE.md,
    overflow: 'hidden',
  },
  primary: {
    backgroundColor: SF.awning,
  },
  secondary: {
    backgroundColor: SF.paper,
    borderWidth: 1.5,
    borderColor: SF.line,
  },
  link: {
    backgroundColor: SF.paper,
  },
  icon: {
    marginRight: SPACE.sm,
  },
  primaryLabel: {
    fontSize: 17,
    lineHeight: 22,
    fontWeight: '700',
    color: SF.paper,
    textAlign: 'center',
  },
  secondaryLabel: {
    ...TYPE.label,
    fontSize: 16,
    color: SF.cocoa,
    textAlign: 'center',
  },
  linkLabel: {
    ...TYPE.label,
    fontSize: 16,
    color: SF.awning,
    textDecorationLine: 'underline',
    textAlign: 'center',
  },
});

// Also export as default for better compatibility
export default ErrorBoundary;
