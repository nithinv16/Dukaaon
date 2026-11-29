/**
 * ProgressiveImage - Progressive image loading component
 * 
 * Implements Requirements 2.4:
 * - Use progressive image loading with low-resolution placeholders
 * - Upgrade to full resolution progressively
 * 
 * This component shows a low-quality placeholder while the full image loads,
 * then smoothly transitions to the full-resolution image.
 */

import React, { useState, useCallback, useRef, useEffect } from 'react';
import {
  View,
  Image,
  ImageProps,
  StyleSheet,
  Animated,
  ImageSourcePropType,
  ImageStyle,
  StyleProp,
} from 'react-native';
import { SF } from '../../constants/shopfront';

interface ProgressiveImageProps extends Omit<ImageProps, 'source'> {
  /** Full resolution image source */
  source: ImageSourcePropType;
  /** Low resolution placeholder source (optional) */
  thumbnailSource?: ImageSourcePropType;
  /** Placeholder color while loading */
  placeholderColor?: string;
  /** Animation duration for fade transition (ms) */
  fadeDuration?: number;
  /** Style for the image */
  style?: StyleProp<ImageStyle>;
  /** Callback when full image loads */
  onLoadEnd?: () => void;
  /** Callback when image fails to load */
  onError?: () => void;
  /** Bundled image shown if the remote image fails or there is no URL */
  fallbackSource?: ImageSourcePropType;
}

const DEFAULT_FALLBACK = require('../../assets/images/products/default.jpg');

const ProgressiveImage: React.FC<ProgressiveImageProps> = ({
  source,
  thumbnailSource,
  placeholderColor = SF.wash,
  fadeDuration = 300,
  style,
  onLoadEnd,
  onError,
  fallbackSource = DEFAULT_FALLBACK,
  ...imageProps
}) => {
  const [isLoading, setIsLoading] = useState(true);
  const [hasError, setHasError] = useState(false);
  const thumbnailOpacity = useRef(new Animated.Value(1)).current;
  const fullImageOpacity = useRef(new Animated.Value(0)).current;
  const sourceKey = typeof source === 'object' && source && 'uri' in source ? source.uri : String(source);

  // A new image URL gets a fresh attempt (recycled list cells reuse this component).
  useEffect(() => {
    setHasError(false);
  }, [sourceKey]);

  // Handle full image load complete
  const handleLoadEnd = useCallback(() => {
    setIsLoading(false);
    
    // Fade out thumbnail, fade in full image
    Animated.parallel([
      Animated.timing(thumbnailOpacity, {
        toValue: 0,
        duration: fadeDuration,
        useNativeDriver: true,
      }),
      Animated.timing(fullImageOpacity, {
        toValue: 1,
        duration: fadeDuration,
        useNativeDriver: true,
      }),
    ]).start();

    onLoadEnd?.();
  }, [fadeDuration, thumbnailOpacity, fullImageOpacity, onLoadEnd]);

  // Handle image load error
  const handleError = useCallback(() => {
    setHasError(true);
    setIsLoading(false);
    onError?.();
  }, [onError]);

  // Generate low-quality placeholder URL if not provided
  const getPlaceholderSource = useCallback((): ImageSourcePropType | null => {
    if (thumbnailSource) {
      return thumbnailSource;
    }

    // Only build a thumbnail URL when the URL is already a Supabase image
    // *transformation* URL (/storage/v1/render/image/...). Plain object URLs
    // (/storage/v1/object/public/...) ignore ?width=&quality=, so the old code
    // downloaded the full image twice on slow networks.
    if (typeof source === 'object' && source && 'uri' in source && source.uri) {
      const uri = source.uri;
      if (uri.includes('/storage/v1/render/image/')) {
        const separator = uri.includes('?') ? '&' : '?';
        return { uri: `${uri}${separator}width=64&quality=20` };
      }
    }

    return null;
  }, [source, thumbnailSource]);

  const placeholderSource = getPlaceholderSource();
  const hasRemoteUri = typeof source === 'number' || (typeof source === 'object' && !!source && 'uri' in source && !!source.uri);

  return (
    <View style={[styles.container, style]}>
      {/* Placeholder background */}
      <View style={[styles.placeholder, { backgroundColor: placeholderColor }]} />

      {/* Low-resolution thumbnail */}
      {placeholderSource && (
        <Animated.Image
          {...imageProps}
          source={placeholderSource}
          style={[styles.image, style, { opacity: thumbnailOpacity }]}
          blurRadius={2}
        />
      )}

      {/* Full resolution image */}
      {!hasError && hasRemoteUri && (
        <Animated.Image
          {...imageProps}
          source={source}
          style={[styles.image, style, { opacity: fullImageOpacity }]}
          onLoadEnd={handleLoadEnd}
          onError={handleError}
        />
      )}

      {/* Error state */}
      {(hasError || !hasRemoteUri) && (
        <Image
          source={fallbackSource}
          style={[styles.image, style]}
          resizeMode="cover"
          accessibilityIgnoresInvertColors
        />
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    overflow: 'hidden',
  },
  placeholder: {
    ...StyleSheet.absoluteFillObject,
  },
  image: {
    ...StyleSheet.absoluteFillObject,
  },
  errorContainer: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: SF.wash,
  },
  errorIcon: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: SF.line,
  },
});

export default ProgressiveImage;
