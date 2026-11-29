import React, { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import { Badge, IconButton } from 'react-native-paper';
import { useRouter } from 'expo-router';
import { useCartStore } from '../store/cart';
import { translateNow } from '../utils/userFacingError';

export default function CartIcon() {
  const router = useRouter();
  const { items, loading, loadCart, cleanup } = useCartStore();

  useEffect(() => {
    // Load cart when component mounts
    loadCart();
    
    // Cleanup when component unmounts
    return () => {
      cleanup();
    };
  }, []);

  // Get number of unique products in cart
  const productCount = items.length;

  return (
    <View style={styles.container}>
      <IconButton
        icon="cart"
        size={26}
        onPress={() => router.push('/(main)/cart')}
        style={styles.icon}
        accessibilityLabel={translateNow('Cart')}
      />
      {productCount > 0 && !loading && (
        <Badge
          size={20}
          style={styles.badge}
        >
          {productCount}
        </Badge>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'relative',
    marginRight: 8,
  },
  icon: {
    margin: 0,
    width: 48,
    height: 48,
  },
  badge: {
    position: 'absolute',
    top: 0,
    right: 0,
    backgroundColor: '#C62828',
    color: 'white',
    fontSize: 12,
    fontWeight: '700',
    zIndex: 1,
  },
}); 