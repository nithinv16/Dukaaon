import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Dimensions,
  Image,
  Alert,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Button, Chip, Badge } from 'react-native-paper';
import { useInstantTranslation } from '../../hooks/useInstantTranslation';
import { userFacingError, withTimeout } from '../../utils/userFacingError';
import { MIN_TOUCH, RADIUS, SF, SPACE, TYPE } from '../../constants/shopfront';
import { DisplayText } from '../shopfront/DisplayText';
import { reactNativeAIService } from '../../services/aiAgent/reactNativeAIService';

// Technical metadata and the action-less suggestion chips are not shown to users.
const SHOW_TECH_DETAILS = false as boolean;
const SHOW_SUGGESTION_CHIPS = false as boolean;

// UI text (bundled in constants/translations/assist.ts)
const RECO_TEXTS = {
  personalized: 'Recommended for You',
  similar: 'Similar Products',
  trending: 'Trending Now',
  category: 'Popular in Category',
  cartBased: 'Frequently Bought Together',
  recommendations: 'Recommendations',
  outOfStock: 'Out of Stock',
  off: 'OFF',
  add: 'Add',
  added: 'Added',
  items: 'items',
  loading: 'Loading...',
  loadFailed: 'Could not load suggestions. Please try again.',
  retry: 'Try Again',
  noRecommendations: 'No suggestions right now',
  browseCatalog: 'Please browse the categories to find products.',
  addedToCart: 'Added to cart',
  addFailed: 'Could not add to cart. Please try again.',
};

interface ProductRecommendation {
  product_id: string;
  name: string;
  description: string;
  price: number;
  category: string;
  subcategory?: string;
  image_url?: string;
  rating?: number;
  availability: boolean;
  confidence_score: number;
  reason: string;
  tags?: string[];
  discount?: {
    percentage: number;
    original_price: number;
  };
}

interface RecommendationsData {
  recommendations: ProductRecommendation[];
  reasoning: string;
  confidence: number;
  type: string;
  metadata: {
    totalFound: number;
    processingTime: number;
    aiModel: string;
    contextUsed: string[];
  };
  suggestions?: string[];
}

interface AIRecommendationsProps {
  userId: string;
  type: 'personalized' | 'similar' | 'trending' | 'category' | 'cart_based';
  productId?: string;
  categoryId?: string;
  limit?: number;
  context?: {
    currentCart?: any[];
    recentOrders?: any[];
    preferences?: string[];
    location?: string;
    budget?: number;
  };
  onProductSelect?: (product: ProductRecommendation) => void;
  /** Resolve false (or throw) when adding failed, so the card can say so. */
  onAddToCart?: (product: ProductRecommendation) => Promise<boolean | void> | boolean | void;
  style?: any;
  showHeader?: boolean;
  compact?: boolean;
}

const AIRecommendations: React.FC<AIRecommendationsProps> = ({
  userId,
  type,
  productId,
  categoryId,
  limit = 10,
  context = {},
  onProductSelect,
  onAddToCart,
  style,
  showHeader = true,
  compact = false
}) => {
  const [recommendations, setRecommendations] = useState<RecommendationsData | null>(null);
  const [isLoading, setIsLoading] = useState(true); // Start true so the empty state doesn't flash before the first load finishes.
  const [error, setError] = useState<string | null>(null);
  const [selectedProduct, setSelectedProduct] = useState<string | null>(null);
  const { t } = useInstantTranslation(RECO_TEXTS);

  useEffect(() => {
    loadRecommendations();
  }, [userId, type, productId, categoryId, limit]);

  const loadRecommendations = async () => {
    try {
      setIsLoading(true);
      setError(null);

      // Use React Native compatible AI service
      // (static import above: dynamic import() failed at runtime with "Requiring unknown module")
      
      // Get recommendations from AI service
      const recommendations = await withTimeout(
        reactNativeAIService.getRecommendations(
          type,
          {
            userId,
            productId,
            categoryId,
            limit,
            context
          }
        ),
        20000
      );

      const recommendationsData: RecommendationsData = {
        recommendations,
        reasoning: `Generated ${recommendations.length} ${type} recommendations based on your preferences and activity.`,
        confidence: 0.85,
        type,
        metadata: {
          totalFound: recommendations.length,
          processingTime: 0,
          aiModel: 'openai-gpt-3.5-turbo',
          contextUsed: ['user_preferences', 'product_catalog']
        },
        suggestions: [
          "Tell me more about the first recommendation",
          "What are some alternatives?",
          "Show me cheaper options",
          "Find premium alternatives"
        ]
      };

      setRecommendations(recommendationsData);

    } catch (error) {
      console.error('Error loading recommendations:', error);
      // Plain message + Retry. No made-up "fallback" products: they could be added to the cart.
      setError(userFacingError(error, RECO_TEXTS.loadFailed));
      setRecommendations(null);
    } finally {
      setIsLoading(false);
    }
  };

  const handleProductPress = (product: ProductRecommendation) => {
    setSelectedProduct(product.product_id);
    onProductSelect?.(product);
  };

  const handleAddToCart = async (product: ProductRecommendation) => {
    if (!onAddToCart) return;
    try {
      // Wait for the parent; only say "Added" when it really worked.
      const result = await onAddToCart(product);
      if (result === false) throw new Error('add to cart failed');
      setSelectedProduct(product.product_id);
      Alert.alert('', `${t.addedToCart}: ${product.name}`);
      setTimeout(() => setSelectedProduct(null), 1500);
    } catch (error) {
      console.error('Error adding to cart:', error);
      Alert.alert('', userFacingError(error, RECO_TEXTS.addFailed));
    }
  };

  const getTypeTitle = () => {
    const titles: Record<string, string> = {
      personalized: t.personalized,
      similar: t.similar,
      trending: t.trending,
      category: t.category,
      cart_based: t.cartBased
    };
    return titles[type] || t.recommendations;
  };

  const getTypeIcon = () => {
    const icons: Record<string, React.ComponentProps<typeof Ionicons>['name']> = {
      personalized: 'person',
      similar: 'copy',
      trending: 'trending-up',
      category: 'grid',
      cart_based: 'basket'
    };
    return icons[type] || 'star';
  };

  const renderConfidenceIndicator = (confidence: number) => {
    const color = confidence > 0.8 ? SF.save : confidence > 0.6 ? SF.awning : SF.danger;
    const label = confidence > 0.8 ? 'High' : confidence > 0.6 ? 'Medium' : 'Low';
    
    return (
      <View style={[styles.confidenceIndicator, { backgroundColor: color }]}>
        <Text style={styles.confidenceText}>{label}</Text>
      </View>
    );
  };

  const renderProductCard = (product: ProductRecommendation, index: number) => {
    const isSelected = selectedProduct === product.product_id;
    
    return (
      <TouchableOpacity
        key={product.product_id}
        style={[
          compact ? styles.compactProductCard : styles.productCard,
          isSelected && styles.selectedProductCard
        ]}
        onPress={() => handleProductPress(product)}
        activeOpacity={0.7}
      >
        <View style={styles.card}>
          <View style={styles.cardContent}>
            {/* Product Image */}
            <View style={compact ? styles.compactImageContainer : styles.imageContainer}>
              {product.image_url ? (
                <Image
                  source={{ uri: product.image_url }}
                  style={compact ? styles.compactProductImage : styles.productImage}
                  resizeMode="cover"
                />
              ) : (
                <View style={[
                  compact ? styles.compactProductImage : styles.productImage,
                  styles.placeholderImage
                ]}>
                  <Ionicons name="image-outline" size={compact ? 20 : 40} color={SF.awning} />
                </View>
              )}
              
              {/* Availability Badge */}
              {!product.availability && (
                <Badge style={styles.unavailableBadge}>{t.outOfStock}</Badge>
              )}
              
              {/* Discount Badge */}
              {product.discount && (
                <Badge style={styles.discountBadge}>
                  {`${product.discount.percentage}% ${t.off}`}
                </Badge>
              )}
            </View>

            {/* Product Info */}
            <View style={styles.productInfo}>
              <Text style={compact ? styles.compactProductName : styles.productName} numberOfLines={2}>
                {product.name}
              </Text>
              
              {!compact && (
                <Text style={styles.productDescription} numberOfLines={2}>
                  {product.description}
                </Text>
              )}
              
              <View style={styles.priceContainer}>
                {product.discount ? (
                  <>
                    <DisplayText style={styles.discountedPrice}>₹{product.price}</DisplayText>
                    <Text style={styles.originalPrice}>₹{product.discount.original_price}</Text>
                  </>
                ) : (
                  <DisplayText style={styles.price}>₹{product.price}</DisplayText>
                )}
              </View>
              
              {/* Rating */}
              {product.rating && (
                <View style={styles.ratingContainer}>
                  <Ionicons name="star" size={14} color={SF.saffron} />
                  <Text style={styles.rating}>{product.rating.toFixed(1)}</Text>
                </View>
              )}
              
              {/* Reason */}
              <Text style={styles.reason} numberOfLines={1}>
                {product.reason}
              </Text>
              
              {/* Tags */}
              {!compact && product.tags && product.tags.length > 0 && (
                <View style={styles.tagsContainer}>
                  {product.tags.slice(0, 2).map((tag, idx) => (
                    <Chip key={`tag-${product.product_id}-${idx}`} style={styles.tag} textStyle={styles.tagText}>
                      {tag}
                    </Chip>
                  ))}
                </View>
              )}
            </View>

            {/* Actions */}
            <View style={styles.actionsContainer}>
              <TouchableOpacity
                style={[
                  styles.addToCartButton,
                  !product.availability && styles.disabledButton
                ]}
                onPress={() => handleAddToCart(product)}
                disabled={!product.availability}
                accessibilityRole="button"
                accessibilityLabel={`${t.add}: ${product.name}`}
              >
                <Ionicons 
                  name={isSelected ? "checkmark" : "add"} 
                  size={22} 
                  color={!product.availability ? SF.ink2 : SF.paper} 
                />
                {!compact && (
                  <Text style={[
                    styles.addToCartText,
                    !product.availability && styles.disabledText
                  ]}>
                    {isSelected ? t.added : t.add}
                  </Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </TouchableOpacity>
    );
  };

  const renderHeader = () => {
    if (!showHeader || !recommendations) return null;

    return (
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <View style={styles.headerWell}>
            <Ionicons name={getTypeIcon()} size={22} color={SF.awning} />
          </View>
          <DisplayText style={styles.headerTitle} accessibilityRole="header">{getTypeTitle()}</DisplayText>
        </View>
        
        <View style={styles.headerRight}>
          <Text style={styles.countText}>
            {recommendations.recommendations.length} {t.items}
          </Text>
        </View>
      </View>
    );
  };

  const renderMetadata = () => {
    // Technical details (AI model, timing, "context used") are not for shopkeepers.
    if (!SHOW_TECH_DETAILS || compact || !recommendations) return null;

    return (
      <View style={styles.metadata}>
        <Text style={styles.reasoning}>{recommendations.reasoning}</Text>
        
        <View style={styles.metadataRow}>
          <Text style={styles.metadataText}>
            Processed in {recommendations.metadata.processingTime}ms
          </Text>
          <Text style={styles.metadataText}>
            AI Model: {recommendations.metadata.aiModel}
          </Text>
        </View>
        
        {recommendations.metadata.contextUsed.length > 0 && (
          <View style={styles.contextContainer}>
            <Text style={styles.contextLabel}>Context used:</Text>
            {recommendations.metadata.contextUsed.map((context, index) => (
              <Chip key={`context-${index}-${context}`} style={styles.contextChip} textStyle={styles.contextChipText}>
                {context}
              </Chip>
            ))}
          </View>
        )}
      </View>
    );
  };

  const renderSuggestions = () => {
    // These chips had no action (tapping did nothing), so they are not shown.
    if (!SHOW_SUGGESTION_CHIPS || compact || !recommendations?.suggestions || recommendations.suggestions.length === 0) {
      return null;
    }

    return (
      <View style={styles.suggestionsContainer}>
        <Text style={styles.suggestionsTitle}>You might also like:</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          {recommendations.suggestions.map((suggestion, index) => (
            <TouchableOpacity key={`suggestion-${index}-${suggestion.slice(0, 10)}`} style={styles.suggestionChip}>
              <Text style={styles.suggestionText}>{suggestion}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>
    );
  };

  if (isLoading) {
    return (
      <View style={[styles.container, styles.loadingContainer, style]}>
        <ActivityIndicator size="large" color={SF.awning} />
        <Text style={styles.loadingText}>{t.loading}</Text>
      </View>
    );
  }

  if (error) {
    return (
      <View style={[styles.container, styles.errorContainer, style]}>
        <Ionicons name="alert-circle" size={48} color={SF.danger} />
        <Text style={styles.errorText}>{error}</Text>
        <Button mode="contained" onPress={loadRecommendations} style={styles.retryButton} contentStyle={{ minHeight: 52 }} buttonColor={SF.awning} textColor={SF.paper}>
          {t.retry}
        </Button>
      </View>
    );
  }

  if (!recommendations || recommendations.recommendations.length === 0) {
    return (
      <View style={[styles.container, styles.emptyContainer, style]}>
        <Ionicons name="search" size={48} color={SF.ink2} />
        <Text style={styles.emptyText}>{t.noRecommendations}</Text>
        <Text style={styles.emptySubtext}>{t.browseCatalog}</Text>
      </View>
    );
  }

  return (
    <View style={[styles.container, style]}>
      {renderHeader()}
      {renderMetadata()}
      
      <ScrollView
        style={styles.scrollContainer}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        horizontal={compact}
        showsHorizontalScrollIndicator={false}
      >
        {recommendations.recommendations.map((product, index) => renderProductCard(product, index))}
      </ScrollView>
      
      {renderSuggestions()}
    </View>
  );
};

const { width } = Dimensions.get('window');

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: SF.wash,
  },
  loadingContainer: {
    justifyContent: 'center',
    alignItems: 'center',
    padding: 40,
  },
  loadingText: {
    marginTop: 16,
    fontSize: 16,
    color: SF.ink2,
  },
  errorContainer: {
    justifyContent: 'center',
    alignItems: 'center',
    padding: 40,
  },
  errorText: {
    marginTop: 16,
    fontSize: 16,
    color: SF.danger,
    textAlign: 'center',
  },
  retryButton: {
    marginTop: 16,
  },
  emptyContainer: {
    justifyContent: 'center',
    alignItems: 'center',
    padding: 40,
  },
  emptyText: {
    marginTop: 16,
    fontSize: 18,
    fontWeight: '600',
    color: SF.cocoa,
  },
  emptySubtext: {
    marginTop: 8,
    fontSize: 15,
    color: SF.ink2,
    textAlign: 'center',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: SF.paper,
    borderBottomWidth: 1,
    borderBottomColor: SF.line,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  headerTitle: {
    marginLeft: 10,
    fontSize: 20,
    lineHeight: 26,
    color: SF.cocoa,
  },
  headerWell: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: SF.cream,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerRight: {
    alignItems: 'flex-end',
  },
  confidenceIndicator: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 12,
    marginBottom: 4,
  },
  confidenceText: {
    fontSize: 14,
    color: SF.paper,
    fontWeight: '600',
  },
  countText: {
    fontSize: 14,
    color: SF.ink2,
  },
  metadata: {
    padding: 16,
    backgroundColor: SF.paper,
    borderBottomWidth: 1,
    borderBottomColor: SF.line,
  },
  reasoning: {
    fontSize: 14,
    color: SF.cocoa,
    lineHeight: 20,
    marginBottom: 8,
  },
  metadataRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  metadataText: {
    fontSize: 14,
    color: SF.ink2,
  },
  contextContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 4,
  },
  contextLabel: {
    fontSize: 14,
    color: SF.ink2,
    marginRight: 8,
  },
  contextChip: {
    backgroundColor: SF.cream,
    height: 24,
  },
  contextChipText: {
    fontSize: 14,
    color: SF.awning,
  },
  scrollContainer: {
    flex: 1,
  },
  scrollContent: {
    padding: 16,
  },
  productCard: {
    marginBottom: 16,
  },
  compactProductCard: {
    width: width * 0.7,
    marginRight: 12,
  },
  selectedProductCard: {
    opacity: 0.96,
  },
  card: {
    backgroundColor: SF.paper,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: SF.line,
    overflow: 'hidden',
  },
  cardContent: {
    flexDirection: 'row',
    padding: 12,
  },
  imageContainer: {
    width: 80,
    height: 80,
    marginRight: 12,
  },
  compactImageContainer: {
    width: 60,
    height: 60,
    marginRight: 8,
  },
  productImage: {
    width: 80,
    height: 80,
    borderRadius: 8,
  },
  compactProductImage: {
    width: 60,
    height: 60,
    borderRadius: 6,
  },
  placeholderImage: {
    backgroundColor: SF.cream,
    justifyContent: 'center',
    alignItems: 'center',
  },
  unavailableBadge: {
    position: 'absolute',
    top: 4,
    right: 4,
    backgroundColor: SF.danger,
    fontSize: 14,
  },
  discountBadge: {
    position: 'absolute',
    top: 4,
    left: 4,
    backgroundColor: SF.save,
    fontSize: 14,
  },
  productInfo: {
    flex: 1,
    justifyContent: 'space-between',
  },
  productName: {
    fontSize: 16,
    fontWeight: '600',
    color: SF.cocoa,
    marginBottom: 4,
  },
  compactProductName: {
    fontSize: 15,
    fontWeight: '600',
    color: SF.cocoa,
    marginBottom: 2,
  },
  productDescription: {
    fontSize: 14,
    color: SF.ink2,
    lineHeight: 20,
    marginBottom: 8,
  },
  priceContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 4,
  },
  price: {
    ...TYPE.priceSm,
    color: SF.cocoa,
  },
  discountedPrice: {
    ...TYPE.priceSm,
    color: SF.cocoa,
    marginRight: 8,
  },
  originalPrice: {
    fontSize: 14,
    color: SF.ink2,
    textDecorationLine: 'line-through',
  },
  ratingContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 4,
  },
  rating: {
    marginLeft: 4,
    fontSize: 14,
    color: SF.ink2,
  },
  reason: {
    fontSize: 14,
    color: SF.awning,
    fontStyle: 'italic',
    marginBottom: 8,
  },
  tagsContainer: {
    flexDirection: 'row',
    gap: 4,
  },
  tag: {
    backgroundColor: SF.cream,
    minHeight: 28,
  },
  tagText: {
    fontSize: 14,
    color: SF.ink2,
  },
  actionsContainer: {
    justifyContent: 'center',
    alignItems: 'center',
    marginLeft: 8,
  },
  addToCartButton: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: SF.awning,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: RADIUS.md,
    minHeight: MIN_TOUCH,
    minWidth: MIN_TOUCH,
    justifyContent: 'center',
  },
  disabledButton: {
    backgroundColor: SF.line,
  },
  addToCartText: {
    marginLeft: 4,
    fontSize: 16,
    color: SF.paper,
    fontWeight: '600',
  },
  disabledText: {
    color: SF.ink2,
  },
  suggestionsContainer: {
    padding: 16,
    backgroundColor: SF.paper,
    borderTopWidth: 1,
    borderTopColor: SF.line,
  },
  suggestionsTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: SF.cocoa,
    marginBottom: 12,
  },
  suggestionChip: {
    backgroundColor: SF.wash,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    marginRight: 8,
    borderWidth: 1,
    borderColor: SF.line,
  },
  suggestionText: {
    fontSize: 14,
    color: SF.awning,
  },
});

export default AIRecommendations;