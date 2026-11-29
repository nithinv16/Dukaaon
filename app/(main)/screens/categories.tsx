import React, { useRef, useCallback, useState } from 'react';
import { View, StyleSheet, Pressable } from 'react-native';
import { useRouter } from 'expo-router';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { useInstantTranslation } from '../../../hooks/useInstantTranslation';
import { CategoryGrid, CategoryGridHandle } from '../../../components/home/CategoryGrid';
import { useBottomNav } from '../../../contexts/BottomNavContext';
import { DisplayText } from '../../../components/shopfront/DisplayText';
import { Awning } from '../../../components/shopfront/Awning';
import { MIN_TOUCH, SF } from '../../../constants/shopfront';

const TEXTS = {
  title: 'Categories',
  back: 'Go back',
  search: 'Search',
  closeSearch: 'Close search',
};

// Safe router hook with validation
const useSafeRouter = () => {
  let router;

  try {
    router = useRouter();
  } catch (error) {
    console.error('[Categories] Error initializing router:', error);
    router = null;
  }

  // Create safe router wrapper
  const safeRouter = {
    push: (path: string) => {
      if (router && typeof router.push === 'function') {
        router.push(path);
      } else {
        console.warn('[Categories] router.push not available for path:', path);
      }
    },
    replace: (path: string) => {
      if (router && typeof router.replace === 'function') {
        router.replace(path);
      } else {
        console.warn('[Categories] router.replace not available for path:', path);
      }
    },
    back: () => {
      if (router && typeof router.back === 'function') {
        router.back();
      } else {
        console.warn('[Categories] router.back not available');
      }
    },
    canGoBack: () => {
      if (router && typeof router.canGoBack === 'function') {
        return router.canGoBack();
      }
      return false;
    }
  };

  return safeRouter;
};

export default function Categories() {
  const router = useSafeRouter();
  const categoryGridRef = useRef<CategoryGridHandle>(null);
  const insets = useSafeAreaInsets();
  const { show: showBottomNav } = useBottomNav();
  const { t } = useInstantTranslation(TEXTS);
  const [searchOpen, setSearchOpen] = useState(false);

  // No auto-hiding UI: the header stays put and the bottom bar is always shown here.
  useFocusEffect(
    useCallback(() => {
      showBottomNav();
    }, [showBottomNav])
  );

  const goBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/(main)/home');
    }
  };

  const toggleSearch = () => {
    categoryGridRef.current?.toggleSearch();
    setSearchOpen(open => !open);
  };

  // Browsing screen: saffron header ending in the awning (DESIGN.md).
  return (
    <View style={styles.safeArea}>
      <View style={[styles.header, { paddingTop: insets.top + 4 }]}>
        <Pressable
          onPress={goBack}
          style={styles.backButton}
          android_ripple={{ color: SF.cream2, borderless: true }}
          accessibilityRole="button"
          accessibilityLabel={t.back}
        >
          <MaterialCommunityIcons name="arrow-left" size={26} color={SF.cocoa} />
        </Pressable>
        <DisplayText style={styles.headerTitle} numberOfLines={1}>{t.title}</DisplayText>
        <Pressable
          onPress={toggleSearch}
          style={styles.roundButton}
          android_ripple={{ color: SF.cream2 }}
          accessibilityRole="button"
          accessibilityLabel={searchOpen ? t.closeSearch : t.search}
        >
          <MaterialCommunityIcons name={searchOpen ? 'close' : 'magnify'} size={24} color={SF.cocoa} />
        </Pressable>
        <View style={styles.awning} pointerEvents="none">
          <Awning />
        </View>
      </View>
      <View style={styles.gridContainer}>
        <CategoryGrid
          ref={categoryGridRef}
          hideHeader={true}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: SF.paper,
  },
  gridContainer: {
    flex: 1,
    // Room for the awning that hangs over the top of the grid.
    paddingTop: 13,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingLeft: 4,
    paddingRight: 8,
    paddingBottom: 12,
    backgroundColor: SF.saffron,
    zIndex: 2,
  },
  backButton: {
    width: MIN_TOUCH,
    height: MIN_TOUCH,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    flex: 1,
    fontSize: 21,
    lineHeight: 26,
    color: SF.cocoa,
  },
  roundButton: {
    width: MIN_TOUCH,
    height: MIN_TOUCH,
    borderRadius: MIN_TOUCH / 2,
    backgroundColor: SF.paper,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  awning: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: -13,
  },
});
