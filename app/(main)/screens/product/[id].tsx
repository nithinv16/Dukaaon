import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { View, Text, ScrollView, StyleSheet, Pressable, ActivityIndicator, Dimensions, Image, Alert, Modal, Linking, TextInput as RNTextInput, useWindowDimensions } from 'react-native';
import { Snackbar, Portal } from 'react-native-paper';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { useNavigation, useFocusEffect } from '@react-navigation/native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { supabase } from '../../../../services/supabase/supabase';
import { useCartStore, isSellerTooFarError } from '../../../../store/cart';
import { useWishlistStore } from '../../../../store/wishlist';
import { useAuthStore } from '../../../../store/auth';
// Video support - uncomment when expo-av is installed
// import { Video } from 'expo-av';
import { useLanguage } from '../../../../contexts/LanguageContext';
import { translationService } from '../../../../services/translationService';
import { useInstantTranslation } from '../../../../hooks/useInstantTranslation';
import { CartDistanceManager } from '../../../../components/CartDistanceManager';
import { SF, RADIUS, SPACE, TYPE, MIN_TOUCH } from '../../../../constants/shopfront';
import { DisplayText } from '../../../../components/shopfront/DisplayText';
import { Pictogram, pictogramFor } from '../../../../components/shopfront/Pictogram';
import { PackTile, formatRupees } from '../../../../components/shopfront/PackTile';
import { useHomeCart } from '../../../../components/home/useHomeCart';
import { parsePackSize, pricePerBaseUnit, singularUnit } from '../../../../utils/packSize';
import { tapHaptic } from '../../../../utils/haptics';
import { useReducedMotion } from '../../../../hooks/useReducedMotion';
import { callNumber } from '../../../../constants/support';
import { useHideBottomNavWhileFocused } from '../../../../contexts/BottomNavContext';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslateDynamic } from '../../../../utils/translationUtils';
import { VariantService, ProductVariant, createVariantGroups } from '../../../../services/products/VariantService';
import VariantSelector from '../../../../components/products/VariantSelector';
import logger from '../../../../utils/logger';
import { getServiceAreaSellerIds } from '../../../../services/serviceArea';
import { serviceAreaErrorKind } from '../../../../utils/userFacingError';


const { width: SCREEN_WIDTH, height: SCREEN_HEIGHT } = Dimensions.get('window');

const TEXTS = {
  loadingProductDetails: 'Loading product details...',
  productNotFound: 'Product not found',
  goBack: 'Go back',
  noImageAvailable: 'No image available',
  quantity: 'Quantity',
  minimumOrder: 'Minimum order: {count} {unit}',
  addToCart: 'Add to cart',
  adding: 'Adding…',
  outOfStock: 'Out of stock',
  notAvailable: 'Not available right now',
  notDeliveredHere: 'Not delivered to your area',
  outOfAreaDetail: 'This seller does not deliver to your area yet. Please order from sellers near you.',
  onlyLeft: 'Only {count} {unit} available',
  description: 'Description',
  sellerInformation: 'Seller information',
  viewSellerProducts: 'View all products from this seller →',
  reviews: 'Reviews',
  writeReview: 'Write a review',
  cancel: 'Cancel',
  writeAReview: 'Write a review',
  submit: 'Submit',
  similarProducts: 'Similar products',
  recommendedProducts: 'Recommended products',
  productAdded: 'Added to cart',
  addedOffline: 'Added to cart. It will be saved when you are back online.',
  addFailed: "Couldn't add {name} to cart. Please try again.",
  goToCart: 'Go to cart',
  failedToAdd: 'Failed to add product to cart. Please try again.',
  provideRating: 'Please provide a rating',
  reviewSubmitted: 'Review submitted successfully',
  failedToSubmit: 'Failed to submit review',
  error: 'Error',
  success: 'Success',
  failedToLoad: 'Failed to load product details',
  tryAgain: 'Try again',
  per: 'per',
  mrpLabel: 'MRP',
  marginLabel: 'Margin',
  reviewsCount: 'reviews',
  unknownSeller: 'Unknown Seller',
  noReviewsYet: 'No reviews yet',
  yourReviewOptional: 'Your review (optional)',
  verifiedPurchase: 'Verified purchase',
  anonymous: 'Customer',
  playVideo: 'Play video',
  decrease: 'Decrease quantity',
  increase: 'Increase quantity',
  back: 'Go back',
  wishlist: 'Wishlist',
  cart: 'Cart',
  call: 'Call',
  save: 'Save ₹{amount}',
  close: 'Close',
};

interface ProductMedia {
  id: string;
  media_type: 'image' | 'video';
  media_url: string;
  thumbnail_url?: string;
  display_order: number;
  caption?: string;
  is_primary: boolean;
}

interface ProductReview {
  id: string;
  user_id: string;
  rating: number;
  comment?: string;
  is_verified_purchase: boolean;
  helpful_count: number;
  created_at: string;
  profiles?: {
    phone_number?: string;
    business_details?: {
      shopName?: string;
    };
  };
}

interface ProductDetailsConfig {
  layout_type: 'default' | 'minimal' | 'detailed' | 'custom';
  show_videos_first: boolean;
  show_seller_info: boolean;
  show_similar_products: boolean;
  show_recommended_products: boolean;
  show_reviews: boolean;
  sections_order?: string[];
  custom_styles?: any;
}

interface Product {
  id: string;
  name: string;
  price: number;
  /**
   * Maximum Retail Price. Nullable - most products have no MRP recorded, and
   * the price row hides the MRP entirely rather than showing a placeholder.
   */
  mrp?: number | null;
  image_url?: string;
  description?: string;
  brand?: string;
  category?: string;
  subcategory?: string;
  min_quantity: number;
  unit: string;
  seller_id: string;
  status: string;
  /** Units in stock. null/undefined = not tracked. */
  stock_available?: number | null;
  profiles?: {
    id: string;
    /** Seller's phone, for the Call button. */
    phone_number?: string | null;
    seller_details?: {
      business_name: string;
      seller_type: string;
      image_url?: string;
      description?: string;
    };
  };
}

interface SimilarProduct {
  id: string;
  name: string;
  price: number;
  image_url?: string;
  brand?: string;
  // For the pack tile and its Add button
  mrp?: number | null;
  unit?: string | null;
  min_quantity?: number | null;
  seller_id?: string | null;
  stock_available?: number | null;
  category?: string | null;
  subcategory?: string | null;
}

export default function ProductDetails() {
  const router = useRouter();
  const navigation = useNavigation();
  const params = useLocalSearchParams<{ id: string }>();
  const { currentLanguage } = useLanguage();
  const { translateArrayFields } = useTranslateDynamic();
  const { addToCart } = useCartStore();
  const { addToWishlist, removeFromWishlist, isInWishlist } = useWishlistStore();
  const { user } = useAuthStore();

  const [product, setProduct] = useState<Product | null>(null);
  const [translatedProduct, setTranslatedProduct] = useState<Product | null>(null);
  const [media, setMedia] = useState<ProductMedia[]>([]);
  const [reviews, setReviews] = useState<ProductReview[]>([]);
  const [translatedReviews, setTranslatedReviews] = useState<ProductReview[]>([]);
  const [similarProducts, setSimilarProducts] = useState<SimilarProduct[]>([]);
  const [translatedSimilarProducts, setTranslatedSimilarProducts] = useState<SimilarProduct[]>([]);
  const [recommendedProducts, setRecommendedProducts] = useState<SimilarProduct[]>([]);
  const [translatedRecommendedProducts, setTranslatedRecommendedProducts] = useState<SimilarProduct[]>([]);
  const [config, setConfig] = useState<ProductDetailsConfig | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  // The product row could not be fetched (network/server), as opposed to "not found".
  const [loadError, setLoadError] = useState(false);
  const [currentMediaIndex, setCurrentMediaIndex] = useState(0);
  const [quantity, setQuantity] = useState(1);
  const [reviewRating, setReviewRating] = useState(0);
  const [reviewComment, setReviewComment] = useState('');
  const [showReviewForm, setShowReviewForm] = useState(false);
  const [averageRating, setAverageRating] = useState(0);
  const [totalReviews, setTotalReviews] = useState(0);
  const [imageViewerVisible, setImageViewerVisible] = useState(false);
  const [imageViewerIndex, setImageViewerIndex] = useState(0);
  const imageViewerScrollRef = useRef<ScrollView>(null);
  const [translatedSellerName, setTranslatedSellerName] = useState<string | null>(null);
  const [translatedSellerDescription, setTranslatedSellerDescription] = useState<string | null>(null);

  // Variant-related state
  const [variants, setVariants] = useState<ProductVariant[]>([]);
  const [selectedVariant, setSelectedVariant] = useState<ProductVariant | null>(null);
  const [variantLoading, setVariantLoading] = useState(false);

  // Translations (bundled in constants/translations/purchase.ts)
  const { t: tx } = useInstantTranslation(TEXTS);
  const t = (key: keyof typeof TEXTS) => tx[key] || TEXTS[key] || key;

  // Add-to-cart feedback: a snackbar instead of a blocking alert.
  const [snackbar, setSnackbar] = useState<{ message: string; goToCart: boolean } | null>(null);
  const [adding, setAdding] = useState(false);
  const [quantityText, setQuantityText] = useState('1');
  const [distanceVisible, setDistanceVisible] = useState(false);
  const [distanceError, setDistanceError] = useState('');
  // Does this product's seller deliver to the shop (within 100 km)? null = not
  // known (no saved location or the lookup failed); the cart and the database
  // still check when the order is placed.
  const [deliversHere, setDeliversHere] = useState<boolean | null>(null);

  // Fetch product details
  const fetchProductDetails = useCallback(async () => {
    if (!params.id) return;

    setIsLoading(true);
    setLoadError(false);
    let productLoaded = false;
    try {
      // Fetch product with seller details
      // Note: products.seller_id -> profiles.id -> seller_details.user_id
      const { data: productData, error: productError } = await supabase
        .from('products')
        .select(`
          *,
          profiles!seller_id (
            id,
            phone_number,
            seller_details (
              business_name,
              seller_type,
              image_url,
              description
            )
          )
        `)
        .eq('id', params.id)
        .single();

      if (productError) {
        logger.error('Error fetching product:', productError);
        // PGRST116 = no row: the product really does not exist (or is hidden).
        // Anything else (network, timeout, server) gets the Retry state.
        if ((productError as { code?: string }).code !== 'PGRST116') setLoadError(true);
        return;
      }

      productLoaded = true;
      setProduct(productData);

      // Sellers that deliver to this shop. A product page can be opened from
      // anywhere (links, banners, Dai, past orders), so check it here too.
      const area = user?.id ? await getServiceAreaSellerIds(user.id) : null;
      const areaSellerIds = area?.status === 'ok' ? area.sellerIds : null;
      const sellerDelivers = areaSellerIds ? areaSellerIds.has(productData.seller_id) : null;
      setDeliversHere(sellerDelivers);

      // Translate product details
      if (productData) {
        translateProductDetails(productData);
      }

      // Fetch product media
      const { data: mediaData } = await supabase
        .from('product_media')
        .select('*')
        .eq('product_id', params.id)
        .order('display_order', { ascending: true });

      // Always use product's image_url as the first image
      // Then append additional media from product_media table
      const allMedia: ProductMedia[] = [];

      // Add main product image as first image
      if (productData.image_url) {
        // Check if the main image is already in product_media to avoid duplicates
        const mainImageExists = mediaData?.some(
          (m: ProductMedia) => m.media_url === productData.image_url && m.media_type === 'image'
        );

        if (!mainImageExists) {
          allMedia.push({
            id: 'main',
            media_type: 'image',
            media_url: productData.image_url,
            display_order: 0,
            is_primary: true
          } as ProductMedia);
        }
      }

      // Append additional media from product_media table
      if (mediaData && mediaData.length > 0) {
        allMedia.push(...mediaData);
      }

      setMedia(allMedia);

      // Fetch product details config
      const { data: configData } = await supabase
        .from('product_details_config')
        .select('*')
        .eq('product_id', params.id)
        .single();

      if (configData) {
        setConfig(configData);
      } else {
        // Default config
        setConfig({
          layout_type: 'default',
          show_videos_first: false,
          show_seller_info: true,
          show_similar_products: true,
          show_recommended_products: true,
          show_reviews: true,
          sections_order: ['media', 'info', 'description', 'seller', 'reviews', 'similar', 'recommended']
        });
      }

      // Fetch reviews
      const { data: reviewsData } = await supabase
        .from('product_reviews')
        .select(`
          *,
          profiles:profiles!product_reviews_user_id_fkey(
            phone_number,
            business_details
          )
        `)
        .eq('product_id', params.id)
        .order('created_at', { ascending: false });

      if (reviewsData) {
        setReviews(reviewsData);
        // Translate reviews
        translateReviews(reviewsData);
        // Calculate average rating
        if (reviewsData.length > 0) {
          const avg = reviewsData.reduce((sum, r) => sum + r.rating, 0) / reviewsData.length;
          setAverageRating(avg);
          setTotalReviews(reviewsData.length);
        }
      }

      // Fetch similar products (same category)
      // Only from sellers that deliver here, when that is known.
      if (productData.category && !(areaSellerIds && areaSellerIds.size === 0)) {
        let similarQuery = supabase
          .from('products')
          .select('id, name, price, mrp, image_url, brand, unit, min_quantity, seller_id, stock_available, category, subcategory')
          .eq('category', productData.category)
          .eq('status', 'available')
          .neq('id', params.id);
        if (areaSellerIds) similarQuery = similarQuery.in('seller_id', Array.from(areaSellerIds));
        const { data: similarData } = await similarQuery.limit(10);

        if (similarData) {
          setSimilarProducts(similarData);
          // Translate similar products
          translateProducts(similarData, setTranslatedSimilarProducts);
        }
      }

      // Fetch recommended products (using recommendation service if available)
      // For now, fetch products from same seller
      // (Not when this seller does not deliver here.)
      const { data: recommendedData } = sellerDelivers === false
        ? { data: [] as SimilarProduct[] }
        : await supabase
            .from('products')
            .select('id, name, price, mrp, image_url, brand, unit, min_quantity, seller_id, stock_available, category, subcategory')
            .eq('seller_id', productData.seller_id)
            .eq('status', 'available')
            .neq('id', params.id)
            .limit(10);

      if (recommendedData) {
        setRecommendedProducts(recommendedData);
        // Translate recommended products
        translateProducts(recommendedData, setTranslatedRecommendedProducts);
      }

      // Fetch product variants
      try {
        setVariantLoading(true);
        const productVariants = await VariantService.getProductVariants(params.id);
        if (productVariants && productVariants.length > 0) {
          setVariants(productVariants);
          // Set default variant or first variant as selected
          const defaultVariant = productVariants.find(v => v.is_default) || productVariants[0];
          setSelectedVariant(defaultVariant);
        }
      } catch (variantError) {
        logger.error('Error fetching variants:', variantError);
        // Non-critical error, don't show alert
      } finally {
        setVariantLoading(false);
      }

    } catch (error) {
      logger.error('Error fetching product details:', error);
      // Only the main product row decides the screen; extras (media, reviews,
      // similar products) failing later leave the product visible.
      if (!productLoaded) setLoadError(true);
    } finally {
      setIsLoading(false);
    }
  }, [params.id, user?.id]);

  useEffect(() => {
    fetchProductDetails();
  }, [fetchProductDetails]);

  // Translate product details when product or language changes
  const translateProductDetails = async (productData: Product) => {
    if (currentLanguage === 'en') {
      setTranslatedProduct(productData);
      return;
    }

    try {
      const translated = await translateArrayFields(
        [productData],
        // Name and brand are proper nouns and stay as the seller typed them.
        ['description', 'category', 'subcategory']
      );

      if (translated && translated.length > 0) {
        setTranslatedProduct(translated[0] as Product);
      } else {
        setTranslatedProduct(productData);
      }
    } catch (error) {
      logger.error('Error translating product details:', error);
      setTranslatedProduct(productData);
    }
  };

  // Translate reviews when reviews or language changes
  const translateReviews = async (reviewsData: ProductReview[]) => {
    if (currentLanguage === 'en' || reviewsData.length === 0) {
      setTranslatedReviews(reviewsData);
      return;
    }

    try {
      const translated = await translateArrayFields(
        reviewsData,
        ['comment']
      );

      setTranslatedReviews(translated as ProductReview[]);
    } catch (error) {
      logger.error('Error translating reviews:', error);
      setTranslatedReviews(reviewsData);
    }
  };

  // Translate products array (for similar/recommended)
  const translateProducts = async (
    products: SimilarProduct[],
    setTranslated: (products: SimilarProduct[]) => void
  ) => {
    if (currentLanguage === 'en' || products.length === 0) {
      setTranslated(products);
      return;
    }

    // Similar products only show name and brand, which are never translated.
    setTranslated(products);
  };

  // Re-translate when language changes
  useEffect(() => {
    if (product) {
      translateProductDetails(product);
    }
  }, [currentLanguage, product]);

  // Update navigation options - Hide default header for immersive experience
  useEffect(() => {
    navigation.setOptions({
      headerShown: false,
    });
  }, [navigation]);

  // Memoize review IDs to detect actual content changes, not just length
  const reviewIds = useMemo(() => reviews.map(r => r.id).join(','), [reviews]);

  useEffect(() => {
    if (reviews.length > 0) {
      translateReviews(reviews);
    }
  }, [currentLanguage, reviewIds]);

  // Memoize similar product IDs to detect actual content changes
  const similarProductIds = useMemo(() => similarProducts.map(p => p.id).join(','), [similarProducts]);

  useEffect(() => {
    if (similarProducts.length > 0) {
      translateProducts(similarProducts, setTranslatedSimilarProducts);
    }
  }, [currentLanguage, similarProductIds]);

  // Memoize recommended product IDs to detect actual content changes
  const recommendedProductIds = useMemo(() => recommendedProducts.map(p => p.id).join(','), [recommendedProducts]);

  useEffect(() => {
    if (recommendedProducts.length > 0) {
      translateProducts(recommendedProducts, setTranslatedRecommendedProducts);
    }
  }, [currentLanguage, recommendedProductIds]);

  // Set quantity to min_quantity when product loads
  useEffect(() => {
    if (product && product.min_quantity) {
      setQuantity(product.min_quantity);
    }
  }, [product]);

  // Keep the typed quantity in step with the buttons.
  useEffect(() => {
    setQuantityText(String(quantity));
  }, [quantity]);

  // Scroll to selected image when modal opens
  useEffect(() => {
    if (imageViewerVisible && imageViewerScrollRef.current) {
      setTimeout(() => {
        imageViewerScrollRef.current?.scrollTo({
          x: imageViewerIndex * SCREEN_WIDTH,
          y: 0,
          animated: false,
        });
      }, 100);
    }
  }, [imageViewerVisible, imageViewerIndex]);

  // Translate seller info when seller details or language changes
  useEffect(() => {
    const translateSellerInfo = async () => {
      const sellerDetails = product?.profiles?.seller_details;
      if (!sellerDetails) {
        setTranslatedSellerName(null);
        setTranslatedSellerDescription(null);
        return;
      }

      if (currentLanguage === 'en') {
        setTranslatedSellerName(sellerDetails.business_name || null);
        setTranslatedSellerDescription(sellerDetails.description || null);
        return;
      }

      try {
        const [nameTranslation, descTranslation] = await Promise.all([
          // The seller's name is a proper noun: never machine-translated.
          Promise.resolve(null),
          sellerDetails.description
            ? translationService.translateText(sellerDetails.description, currentLanguage)
            : Promise.resolve(null)
        ]);

        setTranslatedSellerName(sellerDetails.business_name || null);
        setTranslatedSellerDescription(descTranslation?.translatedText || sellerDetails.description || null);
      } catch (error) {
        logger.error('Error translating seller info:', error);
        setTranslatedSellerName(sellerDetails.business_name || null);
        setTranslatedSellerDescription(sellerDetails.description || null);
      }
    };

    if (product) {
      translateSellerInfo();
    }
  }, [currentLanguage, product?.profiles?.seller_details]);

  // Effective price, stock and limits (a selected variant overrides the product).
  const effectiveUnitPrice = product ? (selectedVariant?.price || product.price) : 0;
  const minQuantity = Math.max(1, product?.min_quantity || 1);
  const stockLimit: number | null = selectedVariant
    ? (typeof selectedVariant.stock_quantity === 'number' ? selectedVariant.stock_quantity : null)
    : (typeof product?.stock_available === 'number' ? product.stock_available : null);
  // 'available' is the normal value; one live product uses 'active' for the same meaning.
  const isUnavailable = !!product && !['available', 'active'].includes(String(product.status || '').toLowerCase());
  const isOutOfStock =
    (stockLimit !== null && stockLimit < minQuantity) ||
    (!!selectedVariant && selectedVariant.is_active === false);
  const isOutOfArea = deliversHere === false;
  const canAdd = !!product && !isUnavailable && !isOutOfStock && !isOutOfArea;
  // Why the product can't be added (shown on the button and under the price).
  const offLabel = isUnavailable ? t('notAvailable') : isOutOfArea ? t('notDeliveredHere') : t('outOfStock');
  const maxQuantity = stockLimit !== null && stockLimit >= minQuantity ? stockLimit : Number.MAX_SAFE_INTEGER;

  const clampQuantity = (value: number) =>
    Math.min(maxQuantity, Math.max(minQuantity, Math.floor(value || 0)));

  const commitQuantityText = () => {
    const parsed = parseInt(quantityText, 10);
    const next = Number.isFinite(parsed) ? clampQuantity(parsed) : quantity;
    setQuantity(next);
    setQuantityText(String(next));
  };

  const handleAddToCart = async () => {
    if (!product || !canAdd || adding) return;

    const finalQuantity = clampQuantity(parseInt(quantityText, 10) || quantity);
    if (finalQuantity !== quantity) setQuantity(finalQuantity);

    setAdding(true);
    try {
      const cartItem = {
        uniqueId: '', // Will be set by the server
        product_id: product.id,
        name: product.name,
        price: effectiveUnitPrice.toString(),
        quantity: finalQuantity,
        image_url: media[0]?.media_url || product.image_url || '',
        unit: product.unit,
        seller_id: product.seller_id,
        min_quantity: product.min_quantity,
        variant_id: selectedVariant?.id, // Include variant ID if selected
        variant_details: selectedVariant ? selectedVariant.variant_value : undefined,
        variant_sku: selectedVariant?.sku,
      };

      const { synced } = await addToCart(cartItem);
      // Wait for the save (bounded), so "Added" is only said once it is true.
      const outcome = await Promise.race([
        synced,
        new Promise<'slow'>(resolve => setTimeout(() => resolve('slow'), 8000)),
      ]);
      if (outcome === 'failed') {
        setSnackbar({ message: t('addFailed').replace('{name}', product.name), goToCart: false });
      } else if (outcome === 'queued') {
        setSnackbar({ message: t('addedOffline'), goToCart: true });
      } else {
        // 'saved', or still saving after 8 s (the item is in the cart either way;
        // a later failure surfaces through the store's rollback below).
        setSnackbar({ message: t('productAdded'), goToCart: true });
        if (outcome === 'slow') {
          synced.then(result => {
            if (result === 'failed') {
              setSnackbar({ message: t('addFailed').replace('{name}', product.name), goToCart: false });
            }
          });
        }
      }
    } catch (error: any) {
      logger.error('Error adding to cart:', error);

      // Shop too far from the shops already in the cart: show the options.
      if (isSellerTooFarError(error)) {
        setDistanceError(error?.message || '');
        setDistanceVisible(true);
      } else if (serviceAreaErrorKind(error) === 'out_of_area') {
        setDeliversHere(false);
        setSnackbar({ message: t('outOfAreaDetail'), goToCart: false });
      } else {
        setSnackbar({ message: t('failedToAdd'), goToCart: false });
      }
    } finally {
      setAdding(false);
    }
  };

  const handleToggleWishlist = () => {
    if (!product) return;

    if (isInWishlist(product.id)) {
      removeFromWishlist(product.id);
    } else {
      addToWishlist({
        id: product.id,
        name: product.name,
        price: product.price,
        image_url: media[0]?.media_url || product.image_url || '',
        seller_id: product.seller_id,
        min_quantity: product.min_quantity,
        unit: product.unit
      });
    }
  };

  const handleSubmitReview = async () => {
    if (!user || !product || reviewRating === 0) {
      Alert.alert(t('error'), t('provideRating'));
      return;
    }

    try {
      const { error } = await supabase
        .from('product_reviews')
        .upsert({
          product_id: product.id,
          user_id: user.id,
          rating: reviewRating,
          comment: reviewComment || null
        }, {
          onConflict: 'product_id,user_id'
        });

      if (error) throw error;

      Alert.alert(t('success'), t('reviewSubmitted'));
      setReviewRating(0);
      setReviewComment('');
      setShowReviewForm(false);
      fetchProductDetails(); // Refresh reviews
    } catch (error) {
      logger.error('Error submitting review:', error);
      Alert.alert(t('error'), t('failedToSubmit'));
    }
  };

  // Header cart count, pack-tile cart wiring and the image well size.
  const cartCount = useCartStore(state => state.items.length);
  const homeCart = useHomeCart();
  const reducedMotion = useReducedMotion();
  const { width: windowWidth } = useWindowDimensions();
  const wellWidth = windowWidth - SPACE.lg * 2;
  const wellHeight = Math.round(Math.min(wellWidth * 0.82, 380));
  const [failedMedia, setFailedMedia] = useState<Record<string, boolean>>({});

  // This screen has its own bottom bar (quantity, Add to cart) and a cart
  // button in the header, so the floating nav steps aside while it is open.
  useHideBottomNavWhileFocused();
  // (main)/_layout leaves this route unpadded at the top, so the header clears the status bar itself.
  const insets = useSafeAreaInsets();

  const handleProductPress = (productId: string) => {
    router.push(`/(main)/screens/product/${productId}`);
  };

  // Use translated product if available, otherwise use original
  const displayProduct = translatedProduct || product;

  const goBack = () => {
    if (navigation.canGoBack()) {
      navigation.goBack();
    } else {
      router.back();
    }
  };

  const header = (
    <View style={[styles.header, { paddingTop: insets.top }]}>
      <Pressable
        style={styles.headerButton}
        android_ripple={{ color: SF.cream2, borderless: true }}
        accessibilityRole="button"
        accessibilityLabel={t('back')}
        onPress={goBack}
      >
        <MaterialCommunityIcons name="arrow-left" size={26} color={SF.cocoa} />
      </Pressable>
      <View style={styles.headerSpacer} />
      <View style={styles.cartWrap}>
        <Pressable
          style={styles.headerButton}
          android_ripple={{ color: SF.cream2, borderless: true }}
          onPress={() => router.push('/(main)/cart')}
          accessibilityRole="button"
          accessibilityLabel={`${t('cart')}${cartCount > 0 ? `, ${cartCount}` : ''}`}
        >
          <MaterialCommunityIcons name="cart-outline" size={26} color={SF.cocoa} />
        </Pressable>
        {cartCount > 0 && (
          <View style={styles.badge} pointerEvents="none">
            <Text style={styles.badgeText}>{cartCount > 99 ? '99+' : cartCount}</Text>
          </View>
        )}
      </View>
    </View>
  );

  if (isLoading) {
    return (
      <View style={styles.container}>
        {header}
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={SF.awning} />
          <Text style={styles.loadingText}>{t('loadingProductDetails')}</Text>
        </View>
      </View>
    );
  }

  if (!product && loadError) {
    return (
      <View style={styles.container}>
        {header}
        <View style={styles.errorContainer} accessibilityLiveRegion="polite">
          <View style={styles.errorWell}>
            <MaterialCommunityIcons name="wifi-off" size={44} color={SF.awning} />
          </View>
          <DisplayText style={styles.errorText}>{t('failedToLoad')}</DisplayText>
          <Pressable
            onPress={() => fetchProductDetails()}
            android_ripple={{ color: SF.cream2 }}
            style={[styles.primaryButton, styles.errorAction]}
            accessibilityRole="button"
            accessibilityLabel={t('tryAgain')}
          >
            <DisplayText style={styles.primaryLabel}>{t('tryAgain')}</DisplayText>
          </Pressable>
          <Pressable
            onPress={() => router.back()}
            android_ripple={{ color: SF.cream2 }}
            style={[styles.secondaryButton, styles.errorAction]}
            accessibilityRole="button"
            accessibilityLabel={t('goBack')}
          >
            <Text style={styles.secondaryLabel}>{t('goBack')}</Text>
          </Pressable>
        </View>
      </View>
    );
  }
  if (!product) {
    return (
      <View style={styles.container}>
        {header}
        <View style={styles.errorContainer}>
          <View style={styles.errorWell}>
            <Pictogram name="packet" size={48} />
          </View>
          <DisplayText style={styles.errorText}>{t('productNotFound')}</DisplayText>
          <Pressable
            onPress={() => router.back()}
            android_ripple={{ color: SF.cream2 }}
            style={styles.secondaryButton}
            accessibilityRole="button"
            accessibilityLabel={t('goBack')}
          >
            <Text style={styles.secondaryLabel}>{t('goBack')}</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  const displayMedia = config?.show_videos_first
    ? [...(media || []).filter(m => m.media_type === 'video'), ...(media || []).filter(m => m.media_type === 'image')]
    : (media || []);

  const sectionsOrder = config?.sections_order || [
    'media', 'info', 'description', 'seller', 'reviews', 'similar', 'recommended'
  ];

  // Pack size and per-kg price come from the English name/unit (DESIGN.md).
  const pack = parsePackSize(product.name, product.unit);
  const unitWord = product.unit && !/\d/.test(product.unit) ? product.unit : '';
  const sizeText = pack ? `${pack.value} ${PACK_UNIT[pack.unit]}` : '';
  const pictogram = pictogramFor(product.name);

  const renderSection = (sectionName: string) => {
    switch (sectionName) {
      case 'media':
        return renderMediaSection();
      case 'info':
        return renderInfoSection();
      case 'description':
        return renderDescriptionSection();
      case 'seller':
        return config?.show_seller_info ? renderSellerSection() : null;
      case 'reviews':
        return config?.show_reviews ? renderReviewsSection() : null;
      case 'similar':
        return config?.show_similar_products ? renderSimilarProducts() : null;
      case 'recommended':
        return config?.show_recommended_products ? renderRecommendedProducts() : null;
      default:
        return null;
    }
  };

  // Stand-in for a missing or broken photo: the category pictogram and the pack size.
  const imageFallback = (
    <View style={styles.fallback} pointerEvents="none">
      <Pictogram name={pictogram} size={72} />
      {!!sizeText && <DisplayText style={styles.fallbackPack}>{sizeText}</DisplayText>}
    </View>
  );

  const renderMediaSection = () => {
    if (displayMedia.length === 0) {
      return (
        <View style={styles.mediaSection}>
          <View
            style={[styles.mediaWell, { width: wellWidth, height: wellHeight }]}
            accessible
            accessibilityLabel={t('noImageAvailable')}
          >
            {imageFallback}
          </View>
        </View>
      );
    }

    return (
      <View style={styles.mediaSection}>
        <View style={[styles.mediaWell, { width: wellWidth, height: wellHeight }]}>
          <ScrollView
            horizontal
            pagingEnabled
            showsHorizontalScrollIndicator={false}
            onMomentumScrollEnd={(e) => {
              const index = Math.round(e.nativeEvent.contentOffset.x / wellWidth);
              setCurrentMediaIndex(index);
            }}
          >
            {(displayMedia || []).map((item, index) => (
              <View key={item.id || `media-${index}`} style={{ width: wellWidth, height: wellHeight }}>
                {item.media_type === 'video' ? (
                  <Pressable
                    style={styles.videoTile}
                    onPress={() => {
                      if (item.media_url) {
                        Linking.openURL(item.media_url).catch(err => logger.error('Could not open video:', err));
                      }
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={t('playVideo')}
                  >
                    {item.thumbnail_url ? (
                      <Image source={{ uri: item.thumbnail_url }} style={StyleSheet.absoluteFill} resizeMode="cover" />
                    ) : (
                      imageFallback
                    )}
                    <View style={styles.playBadge}>
                      <MaterialCommunityIcons name="play" size={40} color={SF.onCocoa} />
                    </View>
                  </Pressable>
                ) : (
                  <Pressable
                    style={styles.mediaPress}
                    onPress={() => {
                      const imageIndex = displayMedia
                        .filter(item => item.media_type === 'image')
                        .findIndex(img => img.id === item.id);
                      setImageViewerIndex(imageIndex >= 0 ? imageIndex : 0);
                      setImageViewerVisible(true);
                    }}
                    accessibilityRole="imagebutton"
                    accessibilityLabel={displayProduct?.name || product.name}
                  >
                    {(!item.media_url || failedMedia[item.id || `media-${index}`]) ? (
                      imageFallback
                    ) : (
                      <Image
                        source={{ uri: item.media_url }}
                        style={styles.mediaImage}
                        resizeMode="contain"
                        onError={(error) => {
                          logger.error('Image load error:', error.nativeEvent.error, 'URL:', item.media_url);
                          setFailedMedia(prev => ({ ...prev, [item.id || `media-${index}`]: true }));
                        }}
                      />
                    )}
                  </Pressable>
                )}
                {item.caption && (
                  <Text style={styles.mediaCaption}>{item.caption}</Text>
                )}
              </View>
            ))}
          </ScrollView>
        </View>

        {displayMedia.length > 1 && (
          <View style={styles.mediaIndicators}>
            {(displayMedia || []).map((_, index) => (
              <View
                key={index}
                style={[
                  styles.indicator,
                  index === currentMediaIndex && styles.indicatorActive
                ]}
              />
            ))}
          </View>
        )}
      </View>
    );
  };

  const sellerDetails = product.profiles?.seller_details;
  const sellerName = translatedSellerName || sellerDetails?.business_name || t('unknownSeller');
  const sellerPhone = product.profiles?.phone_number;

  const renderInfoSection = () => {
    // A selected variant overrides the product's own pricing. Variants carry
    // their own optional mrp, so fall back to the product's when absent.
    const effectivePrice = selectedVariant?.price || product.price;
    const effectiveMrp = selectedVariant?.mrp ?? product.mrp ?? null;

    // This is a B2B screen: the retailer buys at `price` and resells at MRP, so
    // the number that matters to them is their own margin, not a consumer-style
    // discount. Only surface it when MRP genuinely exceeds the buying price -
    // an MRP at or below price means no margin, and showing it would mislead.
    const hasMrp = effectiveMrp != null && effectiveMrp > effectivePrice;
    const marginAmount = hasMrp ? effectiveMrp! - effectivePrice : 0;

    // Margin is quoted as a share of MRP, the standard convention in Indian
    // retail distribution: "10% margin" means buying at 90% of MRP. Dividing by
    // effectivePrice instead would give markup-on-cost, a larger number that is
    // not comparable to the margins retailers are used to hearing.
    const marginRatio = hasMrp ? (marginAmount / effectiveMrp!) * 100 : 0;

    // FMCG margins are often thin, so a plain round() can display "0%" on a
    // real margin. Fall back to one decimal below 1%.
    const marginPercentLabel = marginRatio >= 1
      ? `${Math.round(marginRatio)}%`
      : `${marginRatio.toFixed(1)}%`;

    const perUnit = pricePerBaseUnit(effectivePrice, pack);
    // Small line under the price: pack size, per-kg price, sold per unit.
    const packLine = [
      sizeText,
      perUnit ? `₹${perUnit.value}/${perUnit.unit === 'l' ? 'L' : 'kg'}` : '',
      product.unit ? `${t('per')} ${singularUnit(product.unit)}` : '',
    ].filter(Boolean).join(' · ');

    return (
    <View style={styles.infoContainer}>
      <View style={styles.headerRow}>
        <View style={styles.titleContainer}>
          {(displayProduct?.brand || product.brand) && (
            <Text style={styles.brand}>{displayProduct?.brand || product.brand}</Text>
          )}
          <DisplayText style={styles.productName}>{displayProduct?.name || product.name}</DisplayText>
        </View>
        <Pressable
          style={styles.wishlistButton}
          android_ripple={{ color: SF.cream2, borderless: true }}
          onPress={() => {
            tapHaptic();
            handleToggleWishlist();
          }}
          accessibilityRole="button"
          accessibilityLabel={t('wishlist')}
          accessibilityState={{ selected: isInWishlist(product.id) }}
        >
          <MaterialCommunityIcons
            name={isInWishlist(product.id) ? 'heart' : 'heart-outline'}
            size={26}
            color={isInWishlist(product.id) ? SF.awning : SF.ink2}
          />
        </Pressable>
      </View>

      {/* Seller, with a call button */}
      <View style={styles.sellerRow}>
        <Pressable
          style={styles.sellerLink}
          onPress={() => router.push(`/(main)/screens/category/${product.seller_id}`)}
          accessibilityRole="button"
          accessibilityLabel={sellerName}
        >
          <MaterialCommunityIcons name="storefront-outline" size={20} color={SF.ink2} />
          <Text style={styles.sellerRowName} numberOfLines={2}>{sellerName}</Text>
        </Pressable>
        {!!sellerPhone && (
          <Pressable
            onPress={() => callNumber(sellerPhone)}
            hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
            android_ripple={{ color: SF.cream2 }}
            style={styles.callButton}
            accessibilityRole="button"
            accessibilityLabel={`${t('call')} ${sellerName}`}
          >
            <MaterialCommunityIcons name="phone-outline" size={18} color={SF.cocoa} />
            <Text style={styles.callLabel}>{t('call')}</Text>
          </Pressable>
        )}
      </View>

      <View style={styles.priceRow}>
        <DisplayText style={styles.price}>{formatRupees(effectivePrice)}</DisplayText>
        {hasMrp && (
          <Text style={styles.mrpValue}>
            {t('mrpLabel')} <Text style={styles.mrpStruck}>{formatRupees(effectiveMrp!)}</Text>
          </Text>
        )}
        {hasMrp && (
          <Text style={styles.saveText}>{t('save').replace('{amount}', formatRupees(marginAmount).slice(1))}</Text>
        )}
      </View>

      {!!packLine && <Text style={styles.metaLine}>{packLine}</Text>}
      {/* The retailer's margin: what they compare across products and distributors. */}
      {hasMrp && (
        <Text style={styles.metaLine}>
          {t('marginLabel')} {marginPercentLabel}
        </Text>
      )}
      {minQuantity > 1 && (
        <Text style={styles.metaLine}>
          {t('minimumOrder').replace('{count}', String(minQuantity)).replace('{unit}', unitWord || product.unit || '')}
        </Text>
      )}
      {(isUnavailable || isOutOfStock || isOutOfArea) && (
        <Text style={styles.stockWarning}>
          {isUnavailable ? t('notAvailable') : isOutOfArea ? t('outOfAreaDetail') : t('outOfStock')}
        </Text>
      )}
      {canAdd && stockLimit !== null && stockLimit < 10 && (
        <Text style={styles.lowStockText}>
          {t('onlyLeft').replace('{count}', String(stockLimit)).replace('{unit}', product.unit || '')}
        </Text>
      )}

      {averageRating > 0 && (
        <View style={styles.ratingContainer}>
          <View style={styles.ratingPill}>
            <Text style={styles.ratingValue}>{averageRating.toFixed(1)}</Text>
            <MaterialCommunityIcons name="star" size={13} color={SF.onCocoa} />
          </View>
          <Text style={styles.ratingCount}>
            {totalReviews} {t('reviewsCount')}
          </Text>
        </View>
      )}

      {/* Category and subcategory */}
      {((displayProduct?.category || product.category) || (displayProduct?.subcategory || product.subcategory)) && (
        <View style={styles.categoryChipsContainer}>
          {(displayProduct?.category || product.category) && (
            <View style={styles.tag}>
              <Text style={styles.tagText}>{displayProduct?.category || product.category}</Text>
            </View>
          )}
          {(displayProduct?.subcategory || product.subcategory) && (
            <View style={styles.tag}>
              <Text style={styles.tagText}>{displayProduct?.subcategory || product.subcategory}</Text>
            </View>
          )}
        </View>
      )}

      {/* Variant Selector */}
      {!variantLoading && variants.length > 0 && (
        <View style={styles.variantSection}>
          <VariantSelector
            variants={variants}
            variantGroups={createVariantGroups(variants)}
            selectedVariant={selectedVariant || undefined}
            basePrice={product.price}
            onVariantSelect={(variant) => {
              setSelectedVariant(variant);
              logger.log('Selected variant:', variant);
            }}
            displayMode="chips"
            showPriceDiff={true}
          />
        </View>
      )}
    </View>
    );
  };

  const renderDescriptionSection = () => {
    const description = displayProduct?.description || product.description;
    if (!description) return null;

    return (
      <View>
        <View style={styles.band} />
        <View style={styles.section}>
          <DisplayText style={styles.sectionTitle}>{t('description')}</DisplayText>
          <Text style={styles.description}>{description}</Text>
        </View>
      </View>
    );
  };

  const renderSellerSection = () => {
    const sellerDescription = translatedSellerDescription || sellerDetails?.description;

    return (
      <View>
        <View style={styles.band} />
        <Pressable
          style={styles.section}
          android_ripple={{ color: SF.cream2 }}
          onPress={() => router.push(`/(main)/screens/category/${product.seller_id}`)}
          accessibilityRole="button"
          accessibilityLabel={`${sellerName}, ${t('viewSellerProducts')}`}
        >
          <DisplayText style={styles.sectionTitle}>{t('sellerInformation')}</DisplayText>
          <View style={styles.sellerInfo}>
            {sellerDetails?.image_url ? (
              <Image source={{ uri: sellerDetails.image_url }} style={styles.sellerImage} />
            ) : (
              <View style={styles.sellerImage}>
                <MaterialCommunityIcons name="storefront-outline" size={28} color={SF.awning} />
              </View>
            )}
            <View style={styles.sellerDetails}>
              <Text style={styles.sellerName}>{sellerName}</Text>
              {sellerDescription && (
                <Text style={styles.sellerDescription} numberOfLines={2}>
                  {sellerDescription}
                </Text>
              )}
              <Text style={styles.viewSellerText}>{t('viewSellerProducts')}</Text>
            </View>
          </View>
        </Pressable>
      </View>
    );
  };

  // Use translated reviews if available, otherwise use original
  const displayReviews = translatedReviews.length > 0 && translatedReviews.length === reviews.length
    ? translatedReviews
    : reviews;

  const renderReviewsSection = () => (
    <View>
      <View style={styles.band} />
      <View style={styles.section}>
        <View style={styles.reviewsHeader}>
          <DisplayText style={[styles.sectionTitle, styles.flexTitle]}>
            {t('reviews')} ({totalReviews})
          </DisplayText>
          {user && (
            <Pressable
              onPress={() => setShowReviewForm(!showReviewForm)}
              android_ripple={{ color: SF.cream2 }}
              style={styles.smallSecondary}
              accessibilityRole="button"
              accessibilityLabel={showReviewForm ? t('cancel') : t('writeReview')}
            >
              <Text style={styles.smallSecondaryLabel}>{showReviewForm ? t('cancel') : t('writeReview')}</Text>
            </Pressable>
          )}
        </View>

        {showReviewForm && user && (
          <View style={styles.reviewForm}>
            <Text style={styles.reviewFormTitle}>{t('writeAReview')}</Text>
            <View style={styles.starsContainer}>
              {[1, 2, 3, 4, 5].map((star) => (
                <Pressable
                  key={star}
                  onPress={() => {
                    tapHaptic();
                    setReviewRating(star);
                  }}
                  style={styles.starButton}
                  accessibilityRole="button"
                  accessibilityLabel={`${star}`}
                  accessibilityState={{ selected: star <= reviewRating }}
                >
                  <MaterialCommunityIcons
                    name={star <= reviewRating ? 'star' : 'star-outline'}
                    size={30}
                    color={SF.awning}
                  />
                </Pressable>
              ))}
            </View>
            <RNTextInput
              placeholder={t('yourReviewOptional')}
              placeholderTextColor={SF.ink2}
              value={reviewComment}
              onChangeText={setReviewComment}
              multiline
              numberOfLines={4}
              style={styles.reviewInput}
              accessibilityLabel={t('yourReviewOptional')}
            />
            <Pressable
              onPress={handleSubmitReview}
              disabled={reviewRating === 0}
              android_ripple={{ color: SF.cream2 }}
              style={[styles.primaryButton, reviewRating === 0 && styles.primaryButtonDisabled]}
              accessibilityRole="button"
              accessibilityLabel={t('submit')}
              accessibilityState={{ disabled: reviewRating === 0 }}
            >
              <DisplayText style={[styles.primaryLabel, reviewRating === 0 && styles.primaryLabelDisabled]}>
                {t('submit')}
              </DisplayText>
            </Pressable>
          </View>
        )}

        {displayReviews.length === 0 ? (
          <Text style={styles.noReviews}>{t('noReviewsYet')}</Text>
        ) : (
          displayReviews.map((review, index) => (
            <View key={review.id} style={[styles.reviewRow, index > 0 && styles.reviewDivider]}>
              <View style={styles.reviewHeader}>
                <View style={styles.reviewerInfo}>
                  <Text style={styles.reviewerName}>
                    {review.profiles?.business_details?.shopName ||
                      review.profiles?.phone_number?.slice(-4) ||
                      t('anonymous')}
                  </Text>
                  {review.is_verified_purchase && (
                    <View style={styles.verifiedRow}>
                      <MaterialCommunityIcons name="check-decagram-outline" size={16} color={SF.save} />
                      <Text style={styles.verifiedText}>{t('verifiedPurchase')}</Text>
                    </View>
                  )}
                </View>
                <View style={styles.starsSmall}>
                  {[1, 2, 3, 4, 5].map((star) => (
                    <MaterialCommunityIcons
                      key={star}
                      name={star <= review.rating ? 'star' : 'star-outline'}
                      size={16}
                      color={SF.awning}
                    />
                  ))}
                </View>
              </View>
              {review.comment && (
                <Text style={styles.reviewComment}>{review.comment}</Text>
              )}
              <Text style={styles.reviewDate}>
                {new Date(review.created_at).toLocaleDateString()}
              </Text>
            </View>
          ))
        )}
      </View>
    </View>
  );

  // Use translated similar products if available, otherwise use original
  const displaySimilarProducts = translatedSimilarProducts.length > 0 &&
    translatedSimilarProducts.length === similarProducts.length
    ? translatedSimilarProducts
    : similarProducts;

  // Use translated recommended products if available, otherwise use original
  const displayRecommendedProducts = translatedRecommendedProducts.length > 0 &&
    translatedRecommendedProducts.length === recommendedProducts.length
    ? translatedRecommendedProducts
    : recommendedProducts;

  /** A horizontal row of pack tiles, wired to the cart like Home. */
  const renderProductRow = (title: string, list: SimilarProduct[], english: SimilarProduct[]) => {
    if (list.length === 0) return null;
    return (
      <View>
        <View style={styles.band} />
        <View style={styles.rowSection}>
          <DisplayText style={[styles.sectionTitle, styles.rowTitle]}>{title}</DisplayText>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tileRow}>
            {list.map((item, index) => {
              const en = english.find(p => p.id === item.id) ?? item;
              const price = Number(item.price || 0);
              const min = Math.max(1, Number(en.min_quantity) || 1);
              const stock = en.stock_available === null || en.stock_available === undefined ? null : Number(en.stock_available);
              return (
                <PackTile
                  key={item.id}
                  width={TILE_WIDTH}
                  style={index > 0 ? styles.tileGap : undefined}
                  name={item.name}
                  packSizeFrom={en.name}
                  price={price}
                  mrp={en.mrp === null || en.mrp === undefined ? null : Number(en.mrp)}
                  unit={en.unit}
                  minQuantity={min}
                  imageUrl={item.image_url}
                  quantity={homeCart.quantityOf(item.id)}
                  unavailable={stock !== null && !isNaN(stock) && stock < min}
                  onPress={() => handleProductPress(item.id)}
                  onAdd={() =>
                    homeCart.add({
                      id: item.id,
                      name: en.name,
                      price,
                      image_url: item.image_url,
                      unit: en.unit,
                      seller_id: en.seller_id,
                      category: en.category,
                      subcategory: en.subcategory,
                      min_quantity: min,
                    })
                  }
                  onIncrement={() => homeCart.step(item.id, 1)}
                  onDecrement={() => homeCart.step(item.id, -1)}
                />
              );
            })}
          </ScrollView>
        </View>
      </View>
    );
  };

  const renderSimilarProducts = () =>
    renderProductRow(t('similarProducts'), displaySimilarProducts, similarProducts);

  const renderRecommendedProducts = () =>
    renderProductRow(t('recommendedProducts'), displayRecommendedProducts, recommendedProducts);

  const lineTotal = effectiveUnitPrice * quantity;
  const quantityUnit = unitWord || product.unit || '';

  return (
    <View style={styles.container}>
      {header}

      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {/* Media first */}
        {renderMediaSection()}

        {sectionsOrder
          .filter(section => section !== 'media') // Media is rendered at the top
          .map(section => (
            <View key={section}>{renderSection(section)}</View>
          ))}
      </ScrollView>

      {/* Sticky bottom bar: quantity and Add to cart with the total */}
      <View style={styles.bottomBar}>
        <View style={[styles.quantityContainer, !canAdd && styles.quantityContainerOff]}>
          <Pressable
            style={styles.quantityBtn}
            onPress={() => {
              tapHaptic();
              setQuantity(clampQuantity(quantity - 1));
            }}
            disabled={quantity <= minQuantity || !canAdd}
            android_ripple={{ color: SF.cream2, borderless: true }}
            accessibilityRole="button"
            accessibilityLabel={t('decrease')}
            accessibilityState={{ disabled: quantity <= minQuantity || !canAdd }}
          >
            <Text style={[styles.quantitySign, (quantity <= minQuantity || !canAdd) && styles.quantitySignOff]}>−</Text>
          </Pressable>

          <RNTextInput
            style={styles.quantityInput}
            value={quantityText}
            onChangeText={text => {
              if (text === '' || /^\d+$/.test(text)) setQuantityText(text);
            }}
            onBlur={commitQuantityText}
            onSubmitEditing={commitQuantityText}
            keyboardType="number-pad"
            returnKeyType="done"
            selectTextOnFocus
            maxLength={5}
            editable={canAdd}
            accessibilityLabel={t('quantity')}
          />

          <Pressable
            style={styles.quantityBtn}
            onPress={() => {
              tapHaptic();
              setQuantity(clampQuantity(quantity + 1));
            }}
            disabled={quantity >= maxQuantity || !canAdd}
            android_ripple={{ color: SF.cream2, borderless: true }}
            accessibilityRole="button"
            accessibilityLabel={t('increase')}
            accessibilityState={{ disabled: quantity >= maxQuantity || !canAdd }}
          >
            <Text style={[styles.quantitySign, (quantity >= maxQuantity || !canAdd) && styles.quantitySignOff]}>+</Text>
          </Pressable>
        </View>

        <Pressable
          style={[styles.addToCartBtn, !canAdd && styles.addToCartBtnDisabled]}
          onPress={() => {
            tapHaptic();
            handleAddToCart();
          }}
          android_ripple={{ color: SF.cream2 }}
          disabled={!canAdd || adding}
          accessibilityRole="button"
          accessibilityState={{ disabled: !canAdd || adding, busy: adding }}
          accessibilityLabel={canAdd ? `${t('addToCart')}, ${formatRupees(lineTotal)}` : offLabel}
        >
          {canAdd ? (
            <>
              <View style={styles.addToCartTextWrap}>
                <DisplayText style={styles.addToCartLabel} numberOfLines={1}>
                  {adding ? t('adding') : t('addToCart')}
                </DisplayText>
                {quantity > 1 && !!quantityUnit && (
                  <Text style={styles.unitText} numberOfLines={1}>{quantity} {quantityUnit}</Text>
                )}
              </View>
              {adding ? (
                <ActivityIndicator size="small" color={SF.paper} />
              ) : (
                <DisplayText style={styles.addToCartPrice}>{formatRupees(lineTotal)}</DisplayText>
              )}
            </>
          ) : (
            <Text style={styles.addToCartOffLabel}>{offLabel}</Text>
          )}
        </Pressable>
      </View>

      <Portal>
        <Snackbar
          visible={!!snackbar}
          onDismiss={() => setSnackbar(null)}
          duration={4000}
          style={styles.snackbar}
          wrapperStyle={styles.snackbarWrapper}
          action={
            snackbar?.goToCart
              ? {
                  label: t('goToCart'),
                  onPress: () => router.push('/(main)/cart'),
                  labelStyle: styles.snackbarAction,
                }
              : undefined
          }
        >
          <Text style={styles.snackbarText}>{snackbar?.message || ''}</Text>
        </Snackbar>
      </Portal>

      <CartDistanceManager
        visible={distanceVisible}
        onDismiss={() => setDistanceVisible(false)}
        errorMessage={distanceError}
      />

      {/* Full-screen Image Viewer Modal */}
      <Modal
        visible={imageViewerVisible}
        transparent={true}
        animationType={reducedMotion ? 'none' : 'fade'}
        onRequestClose={() => setImageViewerVisible(false)}
      >
        <View style={styles.imageViewerContainer}>
          <Pressable
            style={styles.imageViewerCloseButton}
            onPress={() => setImageViewerVisible(false)}
            accessibilityRole="button"
            accessibilityLabel={t('close')}
          >
            <MaterialCommunityIcons name="close" size={30} color={SF.onCocoa} />
          </Pressable>

          <ScrollView
            ref={imageViewerScrollRef}
            horizontal
            pagingEnabled
            showsHorizontalScrollIndicator={false}
            onMomentumScrollEnd={(e) => {
              const index = Math.round(e.nativeEvent.contentOffset.x / SCREEN_WIDTH);
              setImageViewerIndex(index);
            }}
            onLayout={() => {
              // Scroll to the selected image when modal opens
              if (imageViewerScrollRef.current) {
                setTimeout(() => {
                  imageViewerScrollRef.current?.scrollTo({
                    x: imageViewerIndex * SCREEN_WIDTH,
                    y: 0,
                    animated: false,
                  });
                }, 100);
              }
            }}
          >
            {displayMedia
              .filter(item => item.media_type === 'image')
              .map((item, index) => (
                <View key={item.id || `viewer-${index}`} style={styles.imageViewerItem}>
                  <Image
                    source={{ uri: item.media_url }}
                    style={styles.imageViewerImage}
                    resizeMode="contain"
                  />
                  {item.caption && (
                    <Text style={styles.imageViewerCaption}>{item.caption}</Text>
                  )}
                </View>
              ))}
          </ScrollView>

          {displayMedia.filter(item => item.media_type === 'image').length > 1 && (
            <View style={styles.imageViewerIndicators}>
              <Text style={styles.imageViewerCounter}>
                {imageViewerIndex + 1} / {displayMedia.filter(item => item.media_type === 'image').length}
              </Text>
            </View>
          )}
        </View>
      </Modal>
    </View>
  );
}

const PACK_UNIT: Record<string, string> = { kg: 'kg', g: 'g', l: 'L', ml: 'ml', pcs: 'pcs' };
const TILE_WIDTH = 300;
const STEP_HEIGHT = 48;

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: SF.paper,
  },
  // Task header: white, back on the left, cart on the right.
  header: {
    minHeight: 60,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 4,
    backgroundColor: SF.paper,
    borderBottomWidth: 1,
    borderBottomColor: SF.line,
  },
  headerSpacer: {
    flex: 1,
  },
  headerButton: {
    width: MIN_TOUCH,
    height: MIN_TOUCH,
    borderRadius: MIN_TOUCH / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cartWrap: {
    position: 'relative',
    marginRight: 4,
  },
  badge: {
    position: 'absolute',
    top: 0,
    right: 0,
    minWidth: 24,
    minHeight: 24, // not a fixed height: the count grows with the text-size setting
    borderRadius: 12,
    paddingHorizontal: 5,
    paddingVertical: 1,
    backgroundColor: SF.cocoa,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: SF.paper,
  },
  badgeText: {
    color: SF.onCocoa,
    fontSize: 14,
    lineHeight: 18,
    fontWeight: '700',
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingBottom: SPACE.xl,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  loadingText: {
    ...TYPE.body,
    marginTop: SPACE.lg,
    color: SF.ink2,
  },
  errorContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: SPACE.xl,
  },
  errorWell: {
    width: 96,
    height: 96,
    borderRadius: 48,
    backgroundColor: SF.cream,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: SPACE.lg,
  },
  errorAction: {
    alignSelf: 'stretch',
    marginBottom: SPACE.md,
  },
  errorText: {
    fontSize: 22,
    lineHeight: 28,
    color: SF.cocoa,
    marginBottom: 20,
    textAlign: 'center',
  },
  // Image well
  mediaSection: {
    paddingTop: SPACE.md,
    alignItems: 'center',
  },
  mediaWell: {
    borderRadius: RADIUS.lg,
    backgroundColor: SF.cream,
    overflow: 'hidden',
  },
  mediaPress: {
    flex: 1,
  },
  mediaImage: {
    position: 'absolute',
    top: SPACE.md,
    left: SPACE.md,
    right: SPACE.md,
    bottom: SPACE.md,
  },
  fallback: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fallbackPack: {
    ...TYPE.packSize,
    color: SF.awning,
    marginTop: SPACE.sm,
  },
  videoTile: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playBadge: {
    position: 'absolute',
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: SF.cocoa,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mediaCaption: {
    position: 'absolute',
    bottom: SPACE.md,
    left: SPACE.md,
    right: SPACE.md,
    backgroundColor: SF.cocoa,
    color: SF.onCocoa,
    padding: SPACE.sm,
    borderRadius: RADIUS.sm,
    ...TYPE.meta,
    textAlign: 'center',
  },
  mediaIndicators: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: 10,
  },
  indicator: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: SF.line,
    marginHorizontal: 3,
  },
  indicatorActive: {
    width: 20,
    backgroundColor: SF.awning,
  },
  // Info
  infoContainer: {
    paddingHorizontal: SPACE.lg,
    paddingTop: SPACE.lg,
    paddingBottom: SPACE.lg,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  titleContainer: {
    flex: 1,
    minWidth: 0,
    marginRight: SPACE.sm,
  },
  brand: {
    ...TYPE.meta,
    color: SF.ink2,
    marginBottom: 2,
  },
  productName: {
    fontSize: 22,
    lineHeight: 28,
    color: SF.cocoa,
  },
  wishlistButton: {
    width: MIN_TOUCH,
    height: MIN_TOUCH,
    borderRadius: MIN_TOUCH / 2,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: -6,
    marginRight: -8,
  },
  sellerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: SPACE.sm,
  },
  sellerLink: {
    flex: 1,
    minHeight: MIN_TOUCH,
    flexDirection: 'row',
    alignItems: 'center',
    marginRight: 10,
  },
  sellerRowName: {
    ...TYPE.label,
    flex: 1,
    color: SF.ink,
    marginLeft: 6,
  },
  callButton: {
    minHeight: 40,
    paddingHorizontal: SPACE.md,
    borderRadius: RADIUS.md,
    borderWidth: 1.5,
    borderColor: SF.line,
    backgroundColor: SF.paper,
    flexDirection: 'row',
    alignItems: 'center',
    overflow: 'hidden',
  },
  callLabel: {
    fontSize: 14.5,
    lineHeight: 19,
    fontWeight: '600',
    color: SF.cocoa,
    marginLeft: 6,
  },
  priceRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    columnGap: 10,
    marginTop: SPACE.sm,
  },
  price: {
    fontSize: 26,
    lineHeight: 32,
    color: SF.cocoa,
  },
  mrpValue: {
    fontSize: 15,
    lineHeight: 20,
    color: SF.ink2,
  },
  mrpStruck: {
    textDecorationLine: 'line-through',
  },
  saveText: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '700',
    color: SF.save,
  },
  metaLine: {
    ...TYPE.meta,
    color: SF.ink2,
    marginTop: 3,
  },
  stockWarning: {
    ...TYPE.label,
    color: SF.danger,
    marginTop: 6,
  },
  lowStockText: {
    ...TYPE.label,
    color: SF.awning,
    marginTop: 6,
  },
  ratingContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 10,
  },
  ratingPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: SF.cocoa,
    paddingHorizontal: SPACE.sm,
    paddingVertical: 2,
    borderRadius: RADIUS.pill,
    marginRight: SPACE.sm,
  },
  ratingValue: {
    color: SF.onCocoa,
    fontWeight: '700',
    fontSize: 14,
    lineHeight: 19,
    marginRight: 3,
  },
  ratingCount: {
    ...TYPE.meta,
    color: SF.ink2,
  },
  categoryChipsContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginTop: SPACE.md,
    gap: SPACE.sm,
  },
  tag: {
    backgroundColor: SF.cream,
    borderRadius: RADIUS.pill,
    paddingHorizontal: SPACE.md,
    paddingVertical: SPACE.xs,
  },
  tagText: {
    ...TYPE.meta,
    color: SF.ink,
  },
  variantSection: {
    marginTop: SPACE.md,
  },
  // Sections
  band: {
    height: 6,
    backgroundColor: SF.wash,
  },
  section: {
    paddingHorizontal: SPACE.lg,
    paddingVertical: SPACE.lg,
  },
  rowSection: {
    paddingVertical: SPACE.lg,
  },
  sectionTitle: {
    fontSize: 18,
    lineHeight: 24,
    color: SF.cocoa,
    marginBottom: SPACE.sm,
  },
  flexTitle: {
    flex: 1,
    marginBottom: 0,
  },
  rowTitle: {
    paddingHorizontal: SPACE.lg,
  },
  description: {
    ...TYPE.body,
    lineHeight: 24,
    color: SF.ink,
  },
  sellerInfo: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  sellerImage: {
    width: 56,
    height: 56,
    borderRadius: RADIUS.md,
    backgroundColor: SF.cream,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: SPACE.md,
  },
  sellerDetails: {
    flex: 1,
  },
  sellerName: {
    ...TYPE.bodyStrong,
    color: SF.cocoa,
  },
  sellerDescription: {
    ...TYPE.meta,
    color: SF.ink2,
    marginTop: 2,
  },
  viewSellerText: {
    ...TYPE.label,
    color: SF.awning,
    textDecorationLine: 'underline',
    marginTop: SPACE.xs,
  },
  // Reviews
  reviewsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: SPACE.sm,
  },
  smallSecondary: {
    minHeight: 40,
    paddingHorizontal: SPACE.md,
    borderRadius: RADIUS.md,
    borderWidth: 1.5,
    borderColor: SF.line,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  smallSecondaryLabel: {
    fontSize: 14.5,
    lineHeight: 19,
    fontWeight: '600',
    color: SF.cocoa,
  },
  reviewForm: {
    paddingVertical: SPACE.md,
    borderBottomWidth: 1,
    borderBottomColor: SF.line,
    marginBottom: SPACE.sm,
  },
  reviewFormTitle: {
    ...TYPE.label,
    color: SF.cocoa,
  },
  starsContainer: {
    flexDirection: 'row',
    marginVertical: SPACE.xs,
  },
  starButton: {
    width: MIN_TOUCH,
    height: MIN_TOUCH,
    alignItems: 'center',
    justifyContent: 'center',
  },
  starsSmall: {
    flexDirection: 'row',
  },
  reviewInput: {
    minHeight: 96,
    borderWidth: 1.5,
    borderColor: SF.line,
    borderRadius: RADIUS.md,
    padding: SPACE.md,
    fontSize: 16,
    color: SF.cocoa,
    textAlignVertical: 'top',
    marginBottom: SPACE.md,
  },
  noReviews: {
    ...TYPE.body,
    color: SF.ink2,
    paddingVertical: SPACE.sm,
  },
  reviewRow: {
    paddingVertical: SPACE.md,
  },
  reviewDivider: {
    borderTopWidth: 1,
    borderTopColor: SF.line,
  },
  reviewHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  },
  reviewerInfo: {
    flex: 1,
    marginRight: SPACE.sm,
  },
  reviewerName: {
    ...TYPE.label,
    color: SF.cocoa,
  },
  verifiedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 2,
  },
  verifiedText: {
    ...TYPE.meta,
    color: SF.save,
    fontWeight: '600',
    marginLeft: 4,
  },
  reviewComment: {
    ...TYPE.body,
    color: SF.ink,
    marginTop: 6,
  },
  reviewDate: {
    ...TYPE.meta,
    color: SF.ink2,
    marginTop: 4,
  },
  // Product rows
  tileRow: {
    paddingHorizontal: SPACE.lg,
  },
  tileGap: {
    marginLeft: SPACE.md,
  },
  // Buttons
  primaryButton: {
    minHeight: 52,
    borderRadius: RADIUS.lg,
    backgroundColor: SF.awning,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 18,
    overflow: 'hidden',
  },
  primaryButtonDisabled: {
    backgroundColor: SF.line,
  },
  primaryLabel: {
    ...TYPE.button,
    color: SF.paper,
  },
  primaryLabelDisabled: {
    color: SF.ink2,
  },
  secondaryButton: {
    minHeight: 52,
    borderRadius: RADIUS.lg,
    backgroundColor: SF.paper,
    borderWidth: 1.5,
    borderColor: SF.line,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACE.xl,
    overflow: 'hidden',
  },
  secondaryLabel: {
    ...TYPE.label,
    fontSize: 16,
    color: SF.cocoa,
  },
  // Sticky bottom bar
  bottomBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: SF.paper,
    paddingHorizontal: SPACE.lg,
    paddingTop: SPACE.md,
    paddingBottom: SPACE.lg,
    borderTopWidth: 1,
    borderTopColor: SF.line,
    elevation: 12,
    shadowColor: SF.cocoa,
    shadowOffset: { width: 0, height: -6 },
    shadowOpacity: 0.1,
    shadowRadius: 18,
    gap: SPACE.md,
  },
  quantityContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    height: STEP_HEIGHT,
    borderWidth: 1.5,
    borderColor: SF.awning,
    borderRadius: RADIUS.md,
    backgroundColor: SF.paper,
  },
  quantityContainerOff: {
    borderColor: SF.line,
  },
  quantityBtn: {
    width: 48,
    height: STEP_HEIGHT - 3,
    justifyContent: 'center',
    alignItems: 'center',
  },
  quantitySign: {
    fontSize: 24,
    lineHeight: 28,
    fontWeight: '700',
    color: SF.awning,
  },
  quantitySignOff: {
    color: SF.ink2,
  },
  quantityInput: {
    minWidth: 40,
    paddingHorizontal: 2,
    paddingVertical: 0,
    fontSize: 18,
    fontWeight: '700',
    color: SF.cocoa,
    textAlign: 'center',
  },
  addToCartBtn: {
    flex: 1,
    minHeight: 56,
    borderRadius: RADIUS.lg,
    backgroundColor: SF.awning,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACE.lg,
    paddingVertical: 6,
    overflow: 'hidden',
  },
  addToCartBtnDisabled: {
    backgroundColor: SF.line,
    justifyContent: 'center',
  },
  addToCartTextWrap: {
    flexShrink: 1,
    marginRight: SPACE.sm,
  },
  addToCartLabel: {
    ...TYPE.button,
    color: SF.paper,
  },
  unitText: {
    fontSize: 14,
    lineHeight: 18,
    color: SF.cream,
  },
  addToCartPrice: {
    fontSize: 19,
    lineHeight: 24,
    color: SF.paper,
  },
  addToCartOffLabel: {
    ...TYPE.label,
    fontSize: 16,
    color: SF.ink2,
    textAlign: 'center',
  },
  // Snackbar
  snackbarWrapper: {
    bottom: 96,
  },
  snackbar: {
    backgroundColor: SF.cocoa,
    marginHorizontal: SPACE.lg,
    borderRadius: RADIUS.md,
  },
  snackbarText: {
    ...TYPE.body,
    color: SF.onCocoa,
  },
  snackbarAction: {
    color: SF.saffron,
    fontWeight: '700',
    fontSize: 16,
  },
  // Image viewer
  imageViewerContainer: {
    flex: 1,
    backgroundColor: SF.cocoa,
    justifyContent: 'center',
  },
  imageViewerCloseButton: {
    position: 'absolute',
    top: 40,
    right: SPACE.lg,
    zIndex: 10,
    width: MIN_TOUCH,
    height: MIN_TOUCH,
    borderRadius: MIN_TOUCH / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  imageViewerItem: {
    width: SCREEN_WIDTH,
    height: SCREEN_HEIGHT,
    justifyContent: 'center',
    alignItems: 'center',
  },
  imageViewerImage: {
    width: SCREEN_WIDTH,
    height: SCREEN_HEIGHT * 0.8,
  },
  imageViewerCaption: {
    ...TYPE.body,
    position: 'absolute',
    bottom: 100,
    left: 20,
    right: 20,
    color: SF.onCocoa,
    textAlign: 'center',
  },
  imageViewerIndicators: {
    position: 'absolute',
    bottom: 50,
    alignSelf: 'center',
  },
  imageViewerCounter: {
    ...TYPE.label,
    color: SF.onCocoa,
  },
});
