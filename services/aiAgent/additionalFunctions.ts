// Additional AI Agent Functions - Orders, Wishlist, Profile, Notifications
import { supabase } from '../supabase/supabase';
import { useCartStore } from '../../store/cart';
import { useWishlistStore } from '../../store/wishlist';
import { reorderToCart } from '../../components/orders/reorder';

// Order Management Functions
export async function getOrderDetails(params: any, userId: string) {
  const { order_id } = params;
  
  try {
    const { data, error } = await supabase
      .from('orders')
      .select(`
        *,
        master_orders!fk_orders_master_order_id(
          id,
          order_number,
          delivery_batches(batch_number)
        )
      `)
      .eq('id', order_id)
      .eq('user_id', userId)
      .single();

    if (error) throw error;
    return data;
  } catch (error: any) {
    return { error: `Failed to get order details: ${error.message}` };
  }
}

// Same rule as the app's Cancel order button and the database trigger
// enforce_retailer_order_changes: a retailer can cancel until pickup.
const CANCELLABLE_STATUSES = ['pending', 'placed', 'confirmed', 'accepted', 'processing'];

export async function cancelOrder(params: any, userId: string) {
  const { order_id, reason = 'Cancelled by user' } = params;
  
  try {
    const { data: order, error: fetchError } = await supabase
      .from('orders')
      .select('id, order_number, status, payment_status, total_amount, delivery_fee')
      .eq('id', order_id)
      .eq('user_id', userId)
      .single();

    if (fetchError) throw fetchError;

    if (order.status === 'cancelled') {
      return { message: 'This order is already cancelled', order_id, order_number: order.order_number };
    }
    if (!CANCELLABLE_STATUSES.includes(String(order.status))) {
      throw new Error(`This order is "${order.status}" and can no longer be cancelled (it has been picked up or finished). Ask the user to contact support.`);
    }
    if (order.payment_status === 'paid') {
      throw new Error('This order was paid online, so it is cancelled by support. Ask the user to contact support.');
    }

    const { error } = await supabase
      .from('orders')
      .update({ 
        status: 'cancelled',
        cancellation_reason: reason
      })
      .eq('id', order_id)
      .eq('user_id', userId);

    if (error) throw error;

    // Exact figures, so the reply does not guess an amount.
    const goods = Number(order.total_amount) || 0;
    const fee = Number(order.delivery_fee) || 0;
    return {
      message: 'Order cancelled successfully',
      order_id,
      order_number: order.order_number,
      goods_amount: goods,
      delivery_fee: fee,
      order_total: Math.round((goods + fee) * 100) / 100,
      reason
    };
  } catch (error: any) {
    return { error: `Failed to cancel order: ${error.message}` };
  }
}

export async function reorderPreviousOrder(params: any, userId: string) {
  const { order_id } = params;
  
  try {
    const { data: order, error: fetchError } = await supabase
      .from('orders')
      .select('id, order_number, items')
      .eq('id', order_id)
      .eq('user_id', userId)
      .single();

    if (fetchError) throw fetchError;

    // Same path as the app's "Order again": today's price, stock, minimum and
    // seller; sellers outside the service area are refused by the cart.
    const summary = await reorderToCart(Array.isArray(order.items) ? order.items : []);
    return {
      message: summary.added > 0
        ? 'Items from the previous order were added to the cart at today\'s prices. Ask the user to check the cart and place the order there.'
        : 'None of the items from that order could be added.',
      order_number: order.order_number,
      items_added: summary.added,
      items_no_longer_available: summary.unavailable,
      items_from_sellers_outside_area: summary.outOfArea,
      items_failed: summary.failed,
      items_with_new_price: summary.priceChanged,
    };
  } catch (error: any) {
    return { error: `Failed to reorder: ${error.message}` };
  }
}

export async function trackOrder(params: any, userId: string) {
  const { order_id } = params;
  
  try {
    const { data, error } = await supabase
      .from('orders')
      .select(`
        id,
        order_number,
        status,
        created_at,
        delivery_address,
        master_orders!fk_orders_master_order_id(
          id,
          order_number,
          delivery_batches(
            batch_number,
            status,
            estimated_delivery_time
          )
        )
      `)
      .eq('id', order_id)
      .eq('user_id', userId)
      .single();

    if (error) throw error;
    return data;
  } catch (error: any) {
    return { error: `Failed to track order: ${error.message}` };
  }
}

// Wishlist Functions
export async function addToWishlist(params: any, userId: string) {
  const { product_id } = params;
  
  try {
    const { data: product, error: productError } = await supabase
      .from('products')
      .select('*')
      .eq('id', product_id)
      .single();

    if (productError) throw productError;

    const wishlistStore = useWishlistStore.getState();
    await wishlistStore.addToWishlist(product);

    return {
      message: 'Product added to wishlist',
      product_id
    };
  } catch (error: any) {
    return { error: `Failed to add to wishlist: ${error.message}` };
  }
}

export async function removeFromWishlistFunc(params: any, userId: string) {
  const { product_id } = params;
  
  try {
    const wishlistStore = useWishlistStore.getState();
    await wishlistStore.removeFromWishlist(product_id);

    return {
      message: 'Product removed from wishlist',
      product_id
    };
  } catch (error: any) {
    return { error: `Failed to remove from wishlist: ${error.message}` };
  }
}

export async function getWishlist(userId: string) {
  try {
    const { data, error } = await supabase
      .from('wishlists')
      .select(`
        product_id,
        products (
          id, name, price, image_url, category,
          unit, min_quantity, seller_id
        )
      `)
      .eq('user_id', userId);

    if (error) throw error;
    
    return data.map(item => item.products);
  } catch (error: any) {
    return { error: `Failed to get wishlist: ${error.message}` };
  }
}

export async function moveWishlistToCart(params: any, userId: string) {
  const { product_id, quantity = 1 } = params;
  
  try {
    // Get product details
    const { data: product, error: productError } = await supabase
      .from('products')
      .select('*')
      .eq('id', product_id)
        .single();

    if (productError) throw productError;

    // Add to cart
    const cartStore = useCartStore.getState();
    await cartStore.addToCart({
      uniqueId: '',
      product_id: product.id,
      name: product.name,
      price: product.price.toString(),
      quantity,
      image_url: product.image_url || '',
      unit: product.unit || '',
      seller_id: product.seller_id
    });

    // Remove from wishlist
    const wishlistStore = useWishlistStore.getState();
    await wishlistStore.removeFromWishlist(product_id);

    return {
      message: 'Product moved from wishlist to cart',
      product_id,
      quantity
    };
  } catch (error: any) {
    return { error: `Failed to move to cart: ${error.message}` };
  }
}

// Profile Functions
export async function getUserProfile(userId: string) {
  try {
    const { data, error } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', userId)
      .single();

    if (error) throw error;
    return data;
  } catch (error: any) {
    return { error: `Failed to get profile: ${error.message}` };
  }
}

export async function updateUserProfile(_params: any, _userId: string) {
  // Profile and shop changes go through profile_change_requests and are
  // reviewed before they apply (Edit Shop & Profile). The old version wrote
  // profiles directly and replaced business_details with only the shop name.
  return {
    message:
      'Dai cannot change shop details. Ask the user to open Profile > Edit Shop & Profile in the app; changes are reviewed before they apply.',
  };
}

// Notification Functions
export async function getNotifications(params: any, userId: string) {
  const { limit = 20, unread_only = false } = params;
  
  try {
    let query = supabase
      .from('notifications')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(limit);

    if (unread_only) {
      query = query.eq('is_read', false);
    }

    const { data, error } = await query;
    
    if (error) throw error;
    return data || [];
  } catch (error: any) {
    return { error: `Failed to get notifications: ${error.message}` };
  }
}

export async function markNotificationRead(params: any, userId: string) {
  const { notification_id } = params;
  
  try {
    const { error } = await supabase
      .from('notifications')
      .update({ is_read: true })
      .eq('id', notification_id)
      .eq('user_id', userId);

    if (error) throw error;

    return {
      message: 'Notification marked as read',
      notification_id
    };
  } catch (error: any) {
    return { error: `Failed to mark notification as read: ${error.message}` };
  }
}

export async function markAllNotificationsRead(userId: string) {
  try {
    const { error } = await supabase
      .from('notifications')
      .update({ is_read: true })
      .eq('user_id', userId)
      .eq('is_read', false);

    if (error) throw error;

    return {
      message: 'All notifications marked as read'
    };
  } catch (error: any) {
    return { error: `Failed to mark all notifications as read: ${error.message}` };
  }
}
