import React from 'react';
import { View, StyleSheet, TouchableOpacity } from 'react-native';
import { Text, Icon } from 'react-native-paper';
import { translateNow } from '../../utils/userFacingError';
import { MIN_TOUCH, RADIUS, SF, SPACE } from '../../constants/shopfront';

interface Props {
  children: React.ReactNode;
  componentName?: string;
  fallbackMessage?: string;
  onRetry?: () => void;
}

interface State {
  hasError: boolean;
  error?: Error;
}

/**
 * HomeComponentErrorBoundary - A lightweight error boundary for home screen sections
 * 
 * This error boundary is designed to:
 * 1. Catch errors in individual home screen components (NearbyWholesalers, NearbyManufacturers, etc.)
 * 2. Display a fallback UI without crashing the entire home screen
 * 3. Log errors for debugging
 * 4. Provide retry functionality
 * 
 * **Feature: fix-home-loading-state, Property 9: Graceful component degradation**
 * **Validates: Requirements 4.3**
 */
export class HomeComponentErrorBoundary extends React.Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(error: Error): State {
    // Update state so the next render shows the fallback UI
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    // Log the error for debugging without crashing the app
    console.error(
      `[HomeComponentErrorBoundary] Error in ${this.props.componentName || 'component'}:`,
      error.message
    );
    console.error('[HomeComponentErrorBoundary] Component stack:', errorInfo.componentStack);
    
    // In production, you might want to send this to an error tracking service
    // but we don't want to import Sentry here to keep this component lightweight
  }

  handleRetry = () => {
    // Reset error state to attempt re-render
    this.setState({ hasError: false, error: undefined });
    
    // Call optional retry callback
    if (this.props.onRetry) {
      this.props.onRetry();
    }
  };

  render() {
    if (this.state.hasError) {
      const { fallbackMessage } = this.props;
      
      return (
        <View style={styles.errorContainer}>
          <View style={styles.errorContent}>
            <Icon source="alert-circle-outline" size={36} color={SF.ink2} />
            <Text style={styles.errorTitle}>
              {translateNow('Something went wrong')}
            </Text>
            <Text style={styles.errorMessage}>
              {fallbackMessage || translateNow('This section failed to load. Please try again.')}
            </Text>
            <TouchableOpacity onPress={this.handleRetry} style={styles.retryButton} accessibilityRole="button">
              <Text style={styles.retryText}>{translateNow('Retry')}</Text>
            </TouchableOpacity>
          </View>
        </View>
      );
    }

    return this.props.children;
  }
}

const styles = StyleSheet.create({
  errorContainer: {
    marginVertical: SPACE.sm,
    marginHorizontal: SPACE.lg,
    backgroundColor: SF.wash,
    borderRadius: RADIUS.lg,
    overflow: 'hidden',
  },
  errorContent: {
    padding: 20,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 120,
  },
  errorTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: SF.cocoa,
    marginTop: 8,
    textAlign: 'center',
  },
  errorMessage: {
    fontSize: 14,
    lineHeight: 20,
    color: SF.ink,
    marginTop: 4,
    textAlign: 'center',
    paddingHorizontal: 16,
  },
  retryButton: {
    marginTop: 12,
    minHeight: MIN_TOUCH,
    minWidth: 120,
    paddingHorizontal: 20,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: SF.awning,
    borderRadius: RADIUS.md,
  },
  retryText: {
    color: SF.paper,
    fontSize: 16,
    fontWeight: '700',
  },
});

export default HomeComponentErrorBoundary;
