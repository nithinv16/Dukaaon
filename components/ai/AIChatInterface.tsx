import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TextInput,
  TouchableOpacity,
  Modal,
  ActivityIndicator,
  Dimensions,
  KeyboardAvoidingView,
  Platform,
  Alert,
  Image,
  ActionSheetIOS,
  Animated,
} from 'react-native';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { Card, Button, Chip, FAB } from 'react-native-paper';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLanguage } from '../../contexts/LanguageContext';
import { translationService } from '../../services/translationService';
import { useInstantTranslation } from '../../hooks/useInstantTranslation';
import { userFacingError, classifyError, withTimeout } from '../../utils/userFacingError';
import { useCartStore, isSellerTooFarError } from '../../store/cart';
import { openAppSettings } from './voiceHelpers';
import * as ImagePicker from 'expo-image-picker';
import * as FileSystem from 'expo-file-system';
import * as ImageManipulator from 'expo-image-manipulator';
import { MIN_TOUCH, RADIUS, SF, SPACE, TYPE } from '../../constants/shopfront';
import { DisplayText } from '../shopfront/DisplayText';
import OrderReviewCard from './OrderReviewCard';
import ProductSearchResultsCard, { ProductSearchResult } from './ProductSearchResultsCard';
import EnhancedVoiceSearch from '../common/EnhancedVoiceSearch';
import { getNativeVoiceService } from '../../services/voice/nativeVoiceService';
import VoiceConversationInterface from './VoiceConversationInterface';
import { bedrockAIService } from '../../services/aiAgent/bedrockAIService';
import { reactNativeAIService } from '../../services/aiAgent/reactNativeAIService';
import { ScaledTextInput } from '../common/ScaledTextInput';

// Order item for image-based ordering
interface OrderItem {
  id: string;
  product_id: string;
  name: string;
  quantity: number;
  unit_price: number;
  image_url?: string;
  unit?: string;
}

interface Message {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: Date;
  function_calls?: any[];
  suggestions?: string[];
  order_items?: OrderItem[];  // For image-based order review
  unavailable_items?: string[];  // Items not found
  search_results?: ProductSearchResult[];  // For product search results display
  search_query?: string;  // The search query used
}

interface AIChatInterfaceProps {
  userId: string;
  conversationId?: string;
  onNewConversation?: (conversationId: string) => void;
  onMessageSent?: (message: Message) => void;
  onBack?: () => void;
  style?: any;
  placeholder?: string;
  showVoiceButton?: boolean;
  compact?: boolean;
  /** Text put in the message box on open (not sent): the user checks it and taps Send. */
  initialInput?: string;
}

// UI text (translated through useInstantTranslation; bundled in constants/translations/assist.ts)
// Turns saved before the Dai fixes went live (OTA, 2026-12-21) are still
// shown on screen but not sent to the model: some of them claim actions that
// never happened ("Added to cart", "Order cancelled"), and the model kept
// imitating them in the same chat.
const DAI_HISTORY_CUTOFF_MS = Date.parse('2026-12-21T19:45:00Z');
function sentToModel(msg: { timestamp?: Date | string }): boolean {
  const t = msg.timestamp ? new Date(msg.timestamp).getTime() : Date.now();
  return !Number.isFinite(t) || t >= DAI_HISTORY_CUTOFF_MS;
}

/**
 * Text of an earlier chat message as the model should see it. Messages that
 * showed product cards are displayed as just "Here are the options I found",
 * so without this the model never knew what it had shown and guessed (named
 * sellers that do not exist) when the user asked about "the second one".
 */
function historyText(msg: { content: any; search_results?: any[]; order_items?: any[] }): any {
  if (typeof msg.content !== 'string') return msg.content;
  const rows = (msg.search_results && msg.search_results.length > 0 ? msg.search_results : msg.order_items) || [];
  if (rows.length === 0) return msg.content;
  const lines = rows.slice(0, 12).map((r: any, i: number) => {
    const price = r.price ?? r.unit_price;
    const parts = [
      `${i + 1}. ${r.name}`,
      price !== undefined ? `Rs ${price}` : '',
      r.unit ? `per ${r.unit}` : '',
      r.min_quantity > 1 ? `min ${r.min_quantity}` : '',
      r.seller_name ? `seller ${r.seller_name}` : '',
      // Cards saved before 2026-12-21 stored 0 when the distance was unknown.
      typeof r.distance_km === 'number' && r.distance_km > 0 ? `${r.distance_km} km` : '',
      r.product_id ? `product_id ${r.product_id}` : '',
    ].filter(Boolean);
    return parts.join(', ');
  });
  return `${msg.content}\n[Products shown to the user on cards:\n${lines.join('\n')}]`;
}

const AI_CHAT_TEXTS = {
  askDaiAnything: 'Ask Dai anything about products...',
  searchForRice: 'Search for rice',
  showMeVegetables: 'Show me vegetables',
  whatAreTodaysDeals: 'What are today\'s deals?',
  showMeMoreProducts: 'Show me more products like this',
  whatAreBestDeals: 'What are the best deals today?',
  addThisToCart: 'Add this to cart',
  findSimilarProducts: 'Find similar products',
  chatWithDai: 'Chat with Dai',
  daiAiAssistant: 'Dai - AI Assistant',
  yourAiAssistant: 'Your AI Assistant',
  helloImDai: 'Hello! I\'m Dai',
  daiDescription: 'I can help you find products, place orders, and answer questions about Dukaaon marketplace.',
  daiIsThinking: 'Dai is thinking...',
  errorMessage: 'Sorry, I encountered an error. Please try again.',
  errorTitle: 'Error',
  errorDescription: 'Failed to send message. Please try again.',
  takePhoto: 'Take Photo',
  chooseFromGallery: 'Choose from Gallery',
  cancel: 'Cancel',
  selectImage: 'Select Image',
  processingImage: 'Processing product list...',
  imageAttached: 'Image attached',
  // Loading and welcome screen texts
  loadingConversation: 'Loading conversation...',
  restoringChatHistory: 'Restoring your chat history',
  yourIntelligentAssistant: 'Your Intelligent Assistant',
  tryAskingMe: 'Try asking me:',
  popularProducts: 'Popular Products',
  nearbySellers: 'Nearby Sellers',
  viewCart: 'View Cart',
  orderHistory: 'Order History',
  showMePopularProducts: 'Show me popular products',
  findNearbySellers: 'Find nearby sellers',
  showMyCart: 'Show my cart',
  trackMyOrders: 'Track my orders',
  // Placeholders, status and errors
  typeYourOrder: 'Type your order here...',
  confirmOrder: 'Confirm Order',
  addNoteAboutImage: 'Add a note about this image...',
  daiSpeakingTapToStop: 'Dai is speaking... Tap to stop',
  orderByVoice: 'Order by voice',
  chatHistory: 'Chat History',
  newChat: 'New chat',
  goBack: 'Go back',
  close: 'Close',
  startNewConversation: 'Start New Conversation',
  loadingConversations: 'Loading conversations...',
  noPastConversations: 'No past conversations',
  chatHistoryWillAppear: 'Your chat history will appear here',
  messagesCount: 'messages',
  couldNotLoadHistory: 'Could not load your chat history. Please try again.',
  couldNotUseImage: 'Could not use this photo. Please try another one.',
  cameraNeeded: 'Allow camera access in Settings to take a photo of your list.',
  photosNeeded: 'Allow photo access in Settings to choose a picture of your list.',
  permissionNeeded: 'Permission needed',
  openSettings: 'Open Settings',
  orderFailed: 'Could not place your order. Please try again.',
  orderUncertain: 'We could not confirm your order. Please check My Orders before trying again.',
  orderPlacedNumber: 'Order placed successfully! Order number:',
  addFailed: 'Could not add to cart. Please try again.',
  addedToCart: 'Added to cart',
  addedOffline: 'Added to cart. It will be saved when you are back online.',
  foundFromList: 'I found products from your list. Please review and confirm your order:',
  foundOptions: 'Here are the options I found:',
  cancelThisOrder: 'Cancel this order',
  voiceOrderPlaced: 'Your voice order has been placed. Order number:',
  // Feedback modal
  helpUsImprove: 'Help us improve',
  whatWasWrong: 'What was wrong with this response?',
  wrongProduct: 'Wrong product',
  irrelevant: 'Not useful',
  tooSlow: 'Too slow',
  other: 'Other',
  tellUsMore: 'Tell us more (optional)...',
  submit: 'Submit',
  goodAnswer: 'Good answer',
  badAnswer: 'Bad answer',
  removePhoto: 'Remove photo',
  addPhoto: 'Add a photo of your list',
  send: 'Send'
};

const AIChatInterface: React.FC<AIChatInterfaceProps> = ({
  userId,
  conversationId,
  onNewConversation,
  onMessageSent,
  onBack,
  style,
  placeholder,
  showVoiceButton = true,
  compact = false,
  initialInput,
}) => {
  const { currentLanguage } = useLanguage();

  const { t: translations } = useInstantTranslation(AI_CHAT_TEXTS);
  const originalTexts = AI_CHAT_TEXTS;

  const [messages, setMessages] = useState<Message[]>([]);
  const [inputText, setInputText] = useState('');
  // A list sent from photo search lands in the box; the user reviews it and taps Send.
  useEffect(() => {
    if (initialInput && initialInput.trim()) setInputText(initialInput.trim());
  }, [initialInput]);
  const [isLoading, setIsLoading] = useState(false);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);
  const [currentConversationId, setCurrentConversationId] = useState<string | undefined>(conversationId);
  // The ID in use right now. State updates land after the next render, so a
  // save straight after making a new ID would still see undefined and fail.
  const conversationIdRef = useRef<string | undefined>(conversationId);
  // An ID this screen just made: nothing is saved under it yet, so the prop
  // echo from the parent must not trigger a history load.
  const createdConversationIdRef = useRef<string | undefined>(undefined);
  const setConversation = (id: string | undefined) => {
    conversationIdRef.current = id;
    setCurrentConversationId(id);
  };
  const ensureConversationId = (): string => {
    if (conversationIdRef.current) return conversationIdRef.current;
    const newConversationId = `conv_${Date.now()}_${userId}`;
    createdConversationIdRef.current = newConversationId;
    setConversation(newConversationId);
    onNewConversation?.(newConversationId);
    return newConversationId;
  };
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [isModalVisible, setIsModalVisible] = useState(false);

  // Image picker state
  const [selectedImage, setSelectedImage] = useState<{
    uri: string;
    base64: string;
    mediaType: 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp';
  } | null>(null);
  const [isProcessingImage, setIsProcessingImage] = useState(false);
  const [showImageActionSheet, setShowImageActionSheet] = useState(false);

  // Feedback state
  const [messageFeedback, setMessageFeedback] = useState<{ [messageId: string]: 'positive' | 'negative' }>({});
  const [feedbackModalVisible, setFeedbackModalVisible] = useState(false);
  const [feedbackMessage, setFeedbackMessage] = useState<Message | null>(null);
  const [feedbackRating, setFeedbackRating] = useState<'positive' | 'negative' | null>(null);
  const [feedbackText, setFeedbackText] = useState('');
  const [feedbackCategory, setFeedbackCategory] = useState<string | null>(null);

  // Chat history state
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [conversationList, setConversationList] = useState<{
    id: string;
    thread_id: string;
    title: string;
    last_message?: string;
    message_count: number;
    created_at: Date;
    updated_at: Date;
  }[]>([]);
  const [isLoadingConversations, setIsLoadingConversations] = useState(false);

  // Voice mode state - AI responds with voice
  const [isVoiceMode, setIsVoiceMode] = useState(false);
  const [isRecordingVoice, setIsRecordingVoice] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [voiceService] = useState(() => getNativeVoiceService());

  // Voice conversation mode - full conversational interface
  const [showVoiceConversation, setShowVoiceConversation] = useState(false);

  // Voice Live mode - Azure real-time voice AI

  const scrollViewRef = useRef<ScrollView>(null);
  const inputRef = useRef<TextInput>(null);


  // Create a synchronous translation function for UI text
  const t = (key: string) => {
    return (translations as Record<string, string>)[key] || (originalTexts as Record<string, string>)[key] || key;
  };

  // Initialize/update suggestions when translations are loaded
  useEffect(() => {
    // Always update default suggestions when translations change
    const defaultSuggestions = [
      translations.searchForRice || originalTexts.searchForRice,
      translations.showMeVegetables || originalTexts.showMeVegetables,
      translations.whatAreTodaysDeals || originalTexts.whatAreTodaysDeals
    ];
    setSuggestions(defaultSuggestions);
    console.log('[AIChatInterface] Updated suggestions to:', defaultSuggestions);
  }, [translations]);

  // Translate existing AI messages when language changes
  useEffect(() => {
    const translateExistingMessages = async () => {
      if (messages.length === 0) return;

      const translatedMessages = await Promise.all(
        messages.map(async (message) => {
          if (message.role === 'assistant') {
            // Translate AI message content
            const translatedContent = await translateAIContent(message.content);

            // Translate suggestions if they exist
            let translatedSuggestions = message.suggestions;
            if (message.suggestions && message.suggestions.length > 0) {
              translatedSuggestions = await translateSuggestions(message.suggestions);
            }

            return {
              ...message,
              content: translatedContent,
              suggestions: translatedSuggestions
            };
          }
          return message; // Keep user messages unchanged
        })
      );

      setMessages(translatedMessages);
    };

    // Only translate if we have messages and language is not English
    if (messages.length > 0 && currentLanguage !== 'en') {
      translateExistingMessages();
    }
  }, [currentLanguage]);

  useEffect(() => {
    if (conversationId) {
      setConversation(conversationId);
      if (conversationId !== createdConversationIdRef.current) {
        loadConversationHistory(conversationId);
      }
    }
  }, [conversationId]);

  useEffect(() => {
    // Auto-scroll to bottom when new messages are added
    if (scrollViewRef.current && messages.length > 0) {
      setTimeout(() => {
        scrollViewRef.current?.scrollToEnd({ animated: true });
      }, 100);
    }
  }, [messages]);

  const loadConversationHistory = async (convId: string) => {
    try {
      setIsLoadingHistory(true);
      console.log('[AIChatInterface] Loading conversation history for:', convId);

      // Import the AI service dynamically
      // (static import above: dynamic import() failed at runtime with "Requiring unknown module")

      // Load conversation history using the service directly
      const conversation = await bedrockAIService.getConversation(convId, userId);

      if (conversation && conversation.messages) {
        // Convert AIMessage format to Message format, restoring search_results and order_items from metadata
        const loadedMessages: Message[] = conversation.messages.map((msg: any, idx: number) => {
          const metadata = msg.metadata || {};
          return {
            id: `loaded_${Date.now()}_${idx}`,
            role: msg.role as 'user' | 'assistant',
            content: typeof msg.content === 'string' ? msg.content : JSON.stringify(msg.content),
            timestamp: msg.timestamp || new Date(),
            function_calls: msg.function_calls,
            // Restore search_results, order_items, and unavailable_items from metadata
            search_results: metadata.search_results,
            search_query: metadata.search_query,
            order_items: metadata.order_items,
            unavailable_items: metadata.unavailable_items
          };
        });
        setMessages(loadedMessages);
        const restoredCards = loadedMessages.filter(m => m.search_results || m.order_items).length;
        console.log('[AIChatInterface] Loaded', loadedMessages.length, 'messages from history,', restoredCards, 'with cards');
      } else {
        console.log('[AIChatInterface] No conversation history found for:', convId);
      }
    } catch (error) {
      console.error('Error loading conversation:', error);
      Alert.alert('', userFacingError(error, AI_CHAT_TEXTS.couldNotLoadHistory));
    } finally {
      setIsLoadingHistory(false);
    }
  };

  // Save message to database
  const saveMessageToDatabase = async (message: Message) => {
    try {
      const convId = ensureConversationId();

      // (static import above: dynamic import() failed at runtime with "Requiring unknown module")

      // Convert Message to AIMessage format, including search_results and order_items
      // Store them in metadata so they can be restored when loading history
      const metadata: Record<string, any> = {};
      if (message.search_results && message.search_results.length > 0) {
        metadata.search_results = message.search_results;
        metadata.search_query = message.search_query;
      }
      if (message.order_items && message.order_items.length > 0) {
        metadata.order_items = message.order_items;
      }
      if (message.unavailable_items && message.unavailable_items.length > 0) {
        metadata.unavailable_items = message.unavailable_items;
      }

      const aiMessage = {
        role: message.role,
        content: message.content,
        timestamp: message.timestamp,
        function_calls: message.function_calls,
        metadata: Object.keys(metadata).length > 0 ? metadata : undefined
      };

      await bedrockAIService.saveMessage(convId, userId, aiMessage);
      console.log('[AIChatInterface] Saved message to database:', message.role,
        metadata.search_results ? `with ${metadata.search_results.length} search results` : '',
        metadata.order_items ? `and ${metadata.order_items.length} order items` : '');
    } catch (error) {
      console.error('[AIChatInterface] Error saving message to database:', error);
      // Don't show error to user - saving is non-critical
    }
  };

  // Load user's conversation history
  const loadUserConversations = async () => {
    try {
      setIsLoadingConversations(true);
      // (static import above: dynamic import() failed at runtime with "Requiring unknown module")
      const conversations = await bedrockAIService.getUserConversations(userId);
      setConversationList(conversations);
      console.log('[AIChatInterface] Loaded', conversations.length, 'conversations');
    } catch (error) {
      console.error('[AIChatInterface] Error loading conversations:', error);
      Alert.alert('', userFacingError(error, AI_CHAT_TEXTS.couldNotLoadHistory));
    } finally {
      setIsLoadingConversations(false);
    }
  };

  // Handle selecting a conversation from history
  const handleSelectConversation = async (threadId: string) => {
    setShowHistoryModal(false);
    setMessages([]); // Clear current messages
    setConversation(threadId);
    onNewConversation?.(threadId);
    await loadConversationHistory(threadId);
  };

  // Start a new conversation
  const handleNewConversation = () => {
    setShowHistoryModal(false);
    const newConvId = `conv_${Date.now()}_${userId}`;
    createdConversationIdRef.current = newConvId;
    setMessages([]);
    setConversation(newConvId);
    onNewConversation?.(newConvId);
    console.log('[AIChatInterface] Started new conversation:', newConvId);
  };

  const generateSuggestions = (content: string, functionCalls?: any[]): string[] => {
    const defaultSuggestions = [
      t('searchForRice'),
      t('showMeVegetables'),
      t('whatAreTodaysDeals')
    ];

    // Generate contextual suggestions based on AI response
    if (functionCalls && functionCalls.length > 0) {
      const contextualSuggestions = [];
      for (const call of functionCalls) {
        if (call.name === 'search_products') {
          contextualSuggestions.push(t('showMeMoreProducts'));
          contextualSuggestions.push(t('whatAreBestDeals'));
        } else if (call.name === 'get_product_details') {
          contextualSuggestions.push(t('addThisToCart'));
          contextualSuggestions.push(t('findSimilarProducts'));
        }
      }
      return contextualSuggestions.length > 0 ? contextualSuggestions : defaultSuggestions;
    }

    return defaultSuggestions;
  };

  // Add translation function for AI responses and suggestions
  const translateAIContent = async (content: string): Promise<string> => {
    if (currentLanguage === 'en') return content;

    try {
      const result = await translationService.translateText(content, currentLanguage, 'en');
      return result.translatedText;
    } catch (error) {
      console.error('Translation error:', error);
      return content; // Fallback to original content
    }
  };

  const translateSuggestions = async (suggestions: string[]): Promise<string[]> => {
    if (currentLanguage === 'en') return suggestions;

    try {
      const results = await translationService.translateBatch(suggestions, currentLanguage, 'en');
      return results.map(result => result.translatedText);
    } catch (error) {
      console.error('Suggestions translation error:', error);
      return suggestions; // Fallback to original suggestions
    }
  };

  const sendMessage = async (messageText?: string) => {
    const text = messageText || inputText.trim();

    // Allow sending if there's text OR an image
    if ((!text && !selectedImage) || isLoading) return;

    // Create user message content
    let displayContent = text || '';
    if (selectedImage) {
      displayContent = text ? `📷 ${t('imageAttached')}: ${text}` : `📷 ${t('imageAttached')}`;
    }

    const userMessage: Message = {
      id: `user_${Date.now()}`,
      role: 'user',
      content: displayContent,
      timestamp: new Date()
    };

    setMessages(prev => [...prev, userMessage]);
    setInputText('');
    setIsLoading(true);

    // Save user message to database
    await saveMessageToDatabase(userMessage);

    // Store image info before clearing
    const imageToSend = selectedImage;
    setSelectedImage(null);

    try {
      // Use React Native compatible AI service
      // (static import above: dynamic import() failed at runtime with "Requiring unknown module")

      let aiResponse;

      if (imageToSend) {
        // Send image with multimodal message
        setIsProcessingImage(true);

        // Create multimodal message content for Claude
        const multimodalContent = [
          {
            type: 'image' as const,
            source: {
              type: 'base64' as const,
              media_type: imageToSend.mediaType,
              data: imageToSend.base64
            }
          },
          {
            type: 'text' as const,
            text: text || 'Please analyze this product list image and extract all products with their quantities. Search for each product in nearby seller inventory (within 50km) and show me which products are available with seller details, prices, and which are not available.'
          }
        ];

        // Prepare message with image
        const aiMessages = messages.filter(sentToModel).map(msg => ({
          role: msg.role,
          content: historyText(msg) as any,
          timestamp: msg.timestamp
        })).concat({
          role: userMessage.role,
          content: multimodalContent as any,
          timestamp: userMessage.timestamp
        });

        aiResponse = await reactNativeAIService.sendMessage(aiMessages, userId, conversationIdRef.current);
        setIsProcessingImage(false);
      } else {
        // Regular text message
        const aiMessages = messages.filter(sentToModel).concat(userMessage).map(msg => ({
          role: msg.role,
          content: historyText(msg),
          timestamp: msg.timestamp
        }));

        aiResponse = await reactNativeAIService.sendMessage(aiMessages, userId, conversationIdRef.current);
      }

      // Translate AI response content if needed
      let contentToShow = aiResponse.content;
      let orderItems: OrderItem[] = [];
      let unavailableItems: string[] = [];
      let isJsonOrderResponse = false;

      // Check if response is a JSON order_review format
      try {
        let trimmedContent = aiResponse.content.trim();

        // Strip markdown code block if present (```json ... ``` or ``` ... ```)
        if (trimmedContent.startsWith('```')) {
          // Remove opening ``` or ```json
          trimmedContent = trimmedContent.replace(/^```(?:json)?\s*\n?/, '');
          // Remove closing ```
          trimmedContent = trimmedContent.replace(/\n?```\s*$/, '');
        }

        if (trimmedContent.startsWith('{') && trimmedContent.includes('"type"')) {
          const jsonResponse = JSON.parse(trimmedContent);

          if (jsonResponse.type === 'order_review') {
            isJsonOrderResponse = true;
            contentToShow = jsonResponse.message || 'Order review ready';

            // Parse available items
            if (jsonResponse.available_items && Array.isArray(jsonResponse.available_items)) {
              orderItems = jsonResponse.available_items.map((item: any, idx: number) => ({
                id: `order_item_${Date.now()}_${idx}`,
                product_id: item.product_id,
                name: item.name,
                quantity: Math.max(item.requested_qty || 1, item.min_quantity || 1), // Apply min qty logic
                unit_price: item.unit_price || 0,
                unit: item.unit,
                min_quantity: item.min_quantity || 1,
                seller_name: item.seller_name,
                image_url: item.image_url
              }));
            }

            // Parse unavailable items
            if (jsonResponse.unavailable_items && Array.isArray(jsonResponse.unavailable_items)) {
              unavailableItems = jsonResponse.unavailable_items.map((item: any) =>
                typeof item === 'string' ? item : `${item.name} (${item.reason || 'not found'})`
              );
            }

            console.log('[AIChatInterface] Parsed JSON order review:', orderItems.length, 'items,', unavailableItems.length, 'unavailable');
          }
        }
      } catch (e) {
        console.log('[AIChatInterface] Not a JSON response:', e);
      }

      // Use order_items from aiResponse (parsed by reactNativeAIService)
      if ((aiResponse as any).order_items && (aiResponse as any).order_items.length > 0) {
        orderItems = (aiResponse as any).order_items.map((item: any, idx: number) => ({
          id: item.id || `order_item_${Date.now()}_${idx}`,
          product_id: item.product_id,
          name: item.name,
          quantity: item.quantity || 1,
          unit_price: item.unit_price || 0,
          unit: item.unit,
          image_url: item.image_url,
          min_quantity: item.min_quantity || 1,
          seller_name: item.seller_name
        }));
        console.log('[AIChatInterface] Using order_items from aiResponse:', orderItems.length);
      }

      if ((aiResponse as any).unavailable_items && (aiResponse as any).unavailable_items.length > 0) {
        unavailableItems = (aiResponse as any).unavailable_items;
        console.log('[AIChatInterface] Unavailable items:', unavailableItems);
      }

      // Dai already answers in the user's language and the service translates
      // its suggestion chips, so neither is translated again here (a second
      // English-to-X pass garbled Hindi replies and cost two more calls).
      const translatedContent = contentToShow;
      const translatedSuggestions = aiResponse.suggestions && aiResponse.suggestions.length > 0
        ? aiResponse.suggestions
        : await translateSuggestions(generateSuggestions(aiResponse.content, aiResponse.function_calls));

      // Extract search results if available
      let searchResults: ProductSearchResult[] = [];
      let searchQuery = '';

      if ((aiResponse as any).search_results && (aiResponse as any).search_results.length > 0) {
        searchResults = (aiResponse as any).search_results.map((item: any) => ({
          id: item.id,
          product_id: item.product_id,
          name: item.name,
          price: item.price || item.unit_price || 0,
          unit: item.unit,
          min_quantity: item.min_quantity,
          stock_available: item.stock_available,
          seller_name: item.seller_name,
          seller_id: item.seller_id,
          distance_km: item.distance_km,
          image_url: item.image_url
        }));
        searchQuery = (aiResponse as any).search_query || '';
        console.log('[AIChatInterface] Search results found:', searchResults.length, 'for query:', searchQuery);
      }

      // Determine display content based on results type
      // order_items: used for image-based orders (OrderReviewCard)
      // search_results: used for text searches (ProductSearchResultsCard)
      let displayContent = translatedContent;
      if (orderItems.length > 0) {
        displayContent = t('foundFromList');
      } else if (searchResults.length > 0) {
        // Simplify message when showing search results card
        displayContent = t('foundOptions');
      }

      const aiMessage: Message = {
        id: `ai_${Date.now()}`,
        role: 'assistant',
        content: displayContent,
        timestamp: new Date(),
        function_calls: aiResponse.function_calls,
        suggestions: translatedSuggestions,
        order_items: orderItems.length > 0 ? orderItems : undefined,
        unavailable_items: unavailableItems.length > 0 ? unavailableItems : undefined,
        search_results: searchResults.length > 0 ? searchResults : undefined,
        search_query: searchQuery || undefined
      };

      console.log('[AIChatInterface] Message sent:', JSON.stringify({
        content: aiMessage.content.substring(0, 100),
        function_calls: aiMessage.function_calls?.map(c => c.name),
        order_items_count: aiMessage.order_items?.length,
        search_results_count: aiMessage.search_results?.length,
        search_query: aiMessage.search_query,
        unavailable_items: aiMessage.unavailable_items
      }, null, 2));

      setMessages(prev => [...prev, aiMessage]);

      // Save assistant message to database
      await saveMessageToDatabase(aiMessage);

      // Speak AI response if voice mode is enabled
      if (isVoiceMode && displayContent) {
        setIsSpeaking(true);
        try {
          // Strip any JSON or code from the response for speaking
          const textToSpeak = displayContent
            .replace(/```[\s\S]*?```/g, '') // Remove code blocks
            .replace(/\{[\s\S]*?\}/g, '') // Remove JSON
            .replace(/\[[\s\S]*?\]/g, '') // Remove arrays
            .replace(/\*/g, '') // Remove asterisks
            .trim();

          if (textToSpeak) {
            await voiceService.speak(textToSpeak, currentLanguage || 'en-US');
          }
        } catch (speakError) {
          console.error('[AIChatInterface] Error speaking response:', speakError);
        } finally {
          setIsSpeaking(false);
        }
      }

      // Update suggestions with translated versions
      setSuggestions(translatedSuggestions);

      // Notify parent component
      onMessageSent?.(aiMessage);

    } catch (error: any) {
      console.error('Error sending message:', error);
      setIsProcessingImage(false);

      // Plain, translated text only; the raw error is logged above.
      const friendly = userFacingError(error, AI_CHAT_TEXTS.errorMessage);
      const errorMessage: Message = {
        id: `error_${Date.now()}`,
        role: 'assistant',
        content: friendly,
        timestamp: new Date()
      };
      setMessages(prev => [...prev, errorMessage]);

      // Save error message to database
      await saveMessageToDatabase(errorMessage);

      Alert.alert('', userFacingError(error, AI_CHAT_TEXTS.errorDescription));
    } finally {
      setIsLoading(false);
    }
  };

  // Image picker functions
  const requestCameraPermission = async () => {
    const { status } = await ImagePicker.requestCameraPermissionsAsync();
    return status === 'granted';
  };

  const requestMediaLibraryPermission = async () => {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    return status === 'granted';
  };

  const getMediaType = (uri: string): 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp' => {
    const extension = uri.split('.').pop()?.toLowerCase();
    switch (extension) {
      case 'png':
        return 'image/png';
      case 'gif':
        return 'image/gif';
      case 'webp':
        return 'image/webp';
      default:
        return 'image/jpeg';
    }
  };

  const processPickedImage = async (result: ImagePicker.ImagePickerResult) => {
    if (!result.canceled && result.assets && result.assets.length > 0) {
      const asset = result.assets[0];

      try {
        // Shrink first: a full-size phone photo is several MB as base64, over
        // the AI function's request limit and Bedrock's image limit, and it is
        // re-sent on every step of a search. 1600 px on the long side keeps a
        // written list readable.
        const longSide = Math.max(asset.width || 0, asset.height || 0);
        const resized = await ImageManipulator.manipulateAsync(
          asset.uri,
          longSide > 1600
            ? [{ resize: (asset.width || 0) >= (asset.height || 0) ? { width: 1600 } : { height: 1600 } }]
            : [],
          { compress: 0.7, format: ImageManipulator.SaveFormat.JPEG, base64: true }
        );

        setSelectedImage({
          uri: resized.uri,
          base64: resized.base64 || '',
          mediaType: 'image/jpeg'
        });
      } catch (error) {
        console.error('Error processing image:', error);
        Alert.alert('', t('couldNotUseImage'));
      }
    }
  };

  const takePhoto = async () => {
    const hasPermission = await requestCameraPermission();
    if (!hasPermission) {
      Alert.alert(t('permissionNeeded'), t('cameraNeeded'), [
        { text: t('cancel'), style: 'cancel' },
        { text: t('openSettings'), onPress: openAppSettings },
      ]);
      return;
    }

    const result = await ImagePicker.launchCameraAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: true,
      quality: 0.8,
      base64: false, // We'll read it separately for better control
    });

    await processPickedImage(result);
    setShowImageActionSheet(false);
  };

  const pickImage = async () => {
    const hasPermission = await requestMediaLibraryPermission();
    if (!hasPermission) {
      Alert.alert(t('permissionNeeded'), t('photosNeeded'), [
        { text: t('cancel'), style: 'cancel' },
        { text: t('openSettings'), onPress: openAppSettings },
      ]);
      return;
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: true,
      quality: 0.8,
      base64: false,
    });

    await processPickedImage(result);
    setShowImageActionSheet(false);
  };

  const showImagePicker = () => {
    if (Platform.OS === 'ios') {
      ActionSheetIOS.showActionSheetWithOptions(
        {
          options: [t('cancel'), t('takePhoto'), t('chooseFromGallery')],
          cancelButtonIndex: 0,
        },
        (buttonIndex) => {
          if (buttonIndex === 1) {
            takePhoto();
          } else if (buttonIndex === 2) {
            pickImage();
          }
        }
      );
    } else {
      // For Android, show our custom action sheet
      setShowImageActionSheet(true);
    }
  };

  const removeSelectedImage = () => {
    setSelectedImage(null);
  };

  const startNewConversation = () => {
    setMessages([]);
    setConversation(undefined);
    setSelectedImage(null);
    setSuggestions([
      t('searchForRice'),
      t('showMeVegetables'),
      t('whatAreTodaysDeals')
    ]);
  };

  const handleSuggestionPress = (suggestion: string) => {
    sendMessage(suggestion);
  };

  const openFullChat = () => {
    setIsModalVisible(true);
  };

  // =====================================================
  // FEEDBACK HANDLERS
  // =====================================================

  // Handle quick feedback (thumbs up/down)
  const handleQuickFeedback = async (message: Message, rating: 'positive' | 'negative') => {
    // If already has same feedback, ignore
    if (messageFeedback[message.id] === rating) return;

    // Update local state immediately for UI responsiveness
    setMessageFeedback(prev => ({ ...prev, [message.id]: rating }));

    // If negative feedback, show modal for more details
    if (rating === 'negative') {
      setFeedbackMessage(message);
      setFeedbackRating(rating);
      setFeedbackModalVisible(true);
      return;
    }

    // For positive feedback, save immediately
    await saveFeedbackToDatabase(message, rating);
  };

  // Save feedback to database
  const saveFeedbackToDatabase = async (
    message: Message,
    rating: 'positive' | 'negative',
    category?: string,
    text?: string
  ) => {
    try {
      // (static import above: dynamic import() failed at runtime with "Requiring unknown module")

      // Find the previous user message (the query that led to this response)
      const messageIndex = messages.findIndex(m => m.id === message.id);
      const previousMessage = messageIndex > 0 ? messages[messageIndex - 1] : null;
      const userQuery = previousMessage?.role === 'user' ? previousMessage.content : undefined;

      const result = await bedrockAIService.saveFeedback({
        messageId: message.id,
        conversationId: currentConversationId || 'unknown',
        userId: userId,
        rating: rating,
        feedbackText: text,
        feedbackCategory: category as any,
        responseContent: message.content,
        userQuery: userQuery,
        functionCalls: message.function_calls,
        searchResultsCount: message.search_results?.length || 0,
        orderItemsCount: message.order_items?.length || 0,
        metadata: {
          hasSearchResults: !!message.search_results,
          hasOrderItems: !!message.order_items,
          timestamp: new Date().toISOString()
        }
      });

      if (result.success) {
        console.log('[AIChatInterface] Feedback saved successfully:', result.feedbackId);
      } else {
        console.error('[AIChatInterface] Failed to save feedback:', result.error);
      }
    } catch (error) {
      console.error('[AIChatInterface] Error saving feedback:', error);
    }
  };

  // Submit detailed feedback from modal
  const submitDetailedFeedback = async () => {
    if (!feedbackMessage || !feedbackRating) return;

    await saveFeedbackToDatabase(
      feedbackMessage,
      feedbackRating,
      feedbackCategory || undefined,
      feedbackText || undefined
    );

    // Close modal and reset
    setFeedbackModalVisible(false);
    setFeedbackMessage(null);
    setFeedbackRating(null);
    setFeedbackText('');
    setFeedbackCategory(null);
  };

  // Cancel feedback modal
  const cancelFeedback = () => {
    // Remove the negative feedback from state since user cancelled
    if (feedbackMessage) {
      setMessageFeedback(prev => {
        const newState = { ...prev };
        delete newState[feedbackMessage.id];
        return newState;
      });
    }
    setFeedbackModalVisible(false);
    setFeedbackMessage(null);
    setFeedbackRating(null);
    setFeedbackText('');
    setFeedbackCategory(null);
  };

  const renderMessage = (message: Message, index: number) => {
    const isUser = message.role === 'user';

    return (
      <View key={message.id} style={styles.messageWrapper}>
        {/* Message Row */}
        <View style={[
          styles.messageContainer,
          isUser ? styles.userMessageContainer : styles.aiMessageContainer
        ]}>
          {/* AI Avatar for assistant messages */}
          {!isUser && (
            <View style={styles.messageAvatarContainer}>
              <View style={styles.messageAvatar}
              >
                <MaterialCommunityIcons name="robot-outline" size={16} color={SF.awning} />
              </View>
            </View>
          )}

          <View style={[
            styles.messageBubble,
            isUser ? styles.userBubble : styles.aiBubble
          ]}>
            <Text style={[
              styles.messageText,
              isUser ? styles.userText : styles.aiText
            ]}>
              {message.content}
            </Text>

            {/* Function-call chips (internal names like "search_products") are not shown to users. */}

            {/* Feedback Buttons for AI Messages */}
            {!isUser && (
              <View style={styles.feedbackContainer}>
                <TouchableOpacity
                  style={[
                    styles.feedbackButton,
                    messageFeedback[message.id] === 'positive' && styles.feedbackButtonActive
                  ]}
                  onPress={() => handleQuickFeedback(message, 'positive')}
                  accessibilityRole="button"
                  accessibilityLabel={t('goodAnswer')}
                >
                  <Ionicons
                    name={messageFeedback[message.id] === 'positive' ? 'thumbs-up' : 'thumbs-up-outline'}
                    size={22}
                    color={messageFeedback[message.id] === 'positive' ? SF.save : SF.ink2}
                  />
                </TouchableOpacity>
                <TouchableOpacity
                  style={[
                    styles.feedbackButton,
                    messageFeedback[message.id] === 'negative' && styles.feedbackButtonActiveNegative
                  ]}
                  onPress={() => handleQuickFeedback(message, 'negative')}
                  accessibilityRole="button"
                  accessibilityLabel={t('badAnswer')}
                >
                  <Ionicons
                    name={messageFeedback[message.id] === 'negative' ? 'thumbs-down' : 'thumbs-down-outline'}
                    size={22}
                    color={messageFeedback[message.id] === 'negative' ? SF.danger : SF.ink2}
                  />
                </TouchableOpacity>
              </View>
            )}
          </View>

          {/* User Avatar for user messages */}
          {isUser && (
            <View style={styles.messageAvatarContainer}>
              <View style={styles.userAvatar}>
                <Ionicons name="person" size={16} color={SF.onCocoa} />
              </View>
            </View>
          )}
        </View>

        {/* Product Search Results Card - Full Width Below Message */}
        {!isUser && message.search_results && message.search_results.length > 0 && !message.order_items && (
          <View style={styles.orderReviewContainer}>
            <ProductSearchResultsCard
              products={message.search_results}
              searchQuery={message.search_query}
              onSelectProduct={handleProductSelect}
              onPlaceOrder={handlePlaceOrderFromSearch}
              onViewMore={() => {
                if (message.search_query) {
                  sendMessage(`Show more ${message.search_query} options`);
                }
              }}
              isLoading={isLoading}
            />
          </View>
        )}

        {/* Order Review Card - Full Width Below Message */}
        {!isUser && message.order_items && message.order_items.length > 0 && (
          <View style={styles.orderReviewContainer}>
            <OrderReviewCard
              items={message.order_items}
              unavailableItems={message.unavailable_items}
              onConfirmOrder={handleConfirmOrder}
              onCancel={() => {
                const cancelMessage: Message = {
                  id: `user_${Date.now()}`,
                  role: 'user',
                  content: t('cancelThisOrder'),
                  timestamp: new Date()
                };
                setMessages(prev => [...prev, cancelMessage]);
              }}
              isLoading={isLoading}
            />
          </View>
        )}
      </View>
    );
  };

  const addAssistantMessage = (content: string) => {
    const message: Message = {
      id: `ai_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      role: 'assistant',
      content,
      timestamp: new Date()
    };
    setMessages(prev => [...prev, message]);
    saveMessageToDatabase(message);
  };

  // Places the order directly with exactly the items the user confirmed on screen.
  // Returns true only when an order id came back.
  const placeOrderDirect = async (
    items: Array<{ product_id: string; quantity: number; unit_price: number }>
  ): Promise<boolean> => {
    if (items.length === 0) return false;
    setIsLoading(true);
    try {
      // (static import above: dynamic import() failed at runtime with "Requiring unknown module")
      const { rawResults } = await withTimeout(
        bedrockAIService.executeFunctionCallsWithRaw(
          [{ name: 'place_order', parameters: { items } }],
          userId
        ),
        60000
      );
      const result = rawResults?.place_order;
      if (!result || result.error || !Array.isArray(result.order_ids) || result.order_ids.length === 0) {
        throw new Error(result?.error || 'place_order returned no order');
      }
      const numbers: string[] = (result.order_numbers?.length ? result.order_numbers : result.order_ids).map(String);
      addAssistantMessage(`${t('orderPlacedNumber')} ${numbers.join(', ')}`);
      // The ordered items were removed from the cart on the server; refresh the
      // app's cart so the cart bar and badge match.
      useCartStore.getState().fetchCartItems().catch(() => {});
      return true;
    } catch (error) {
      console.error('Place order error:', error);
      // On a timeout the order may still have gone through: don't invite a blind retry.
      const message = classifyError(error) === 'timeout'
        ? t('orderUncertain')
        : userFacingError(error, AI_CHAT_TEXTS.orderFailed);
      addAssistantMessage(message);
      Alert.alert('', message);
      return false;
    } finally {
      setIsLoading(false);
    }
  };

  // Handle order confirmation from OrderReviewCard (the user tapped Confirm Order)
  const handleConfirmOrder = async (items: OrderItem[]) => {
    if (items.length === 0) return;

    const confirmMessage: Message = {
      id: `user_${Date.now()}`,
      role: 'user',
      content: `${t('confirmOrder')}: ${items.length} (₹${items.reduce((sum, item) => sum + item.quantity * item.unit_price, 0).toFixed(2)})`,
      timestamp: new Date()
    };
    setMessages(prev => [...prev, confirmMessage]);

    await placeOrderDirect(items.map(item => ({
      product_id: item.product_id,
      quantity: item.quantity,
      unit_price: item.unit_price
    })));
  };

  // Handle add to cart from search results. Resolves false when it did not work,
  // so the card never says "Added" for something that is not in the cart.
  const handleProductSelect = async (product: ProductSearchResult, quantity: number): Promise<boolean> => {
    try {
      const { synced } = await useCartStore.getState().addToCart({
        uniqueId: '',
        product_id: product.product_id,
        name: product.name,
        price: String(product.price),
        quantity,
        image_url: product.image_url || '',
        unit: product.unit || '',
        seller_id: product.seller_id || '',
        min_quantity: product.min_quantity,
        seller_name: product.seller_name,
      });
      // Wait (bounded) for the save so "Added" is only said once it is true.
      const outcome = await Promise.race([
        synced,
        new Promise<'slow'>(resolve => setTimeout(() => resolve('slow'), 8000)),
      ]);
      if (outcome === 'failed') return false;
      addAssistantMessage(
        outcome === 'queued'
          ? t('addedOffline')
          : `${t('addedToCart')}: ${quantity} × ${product.name}`
      );
      return true;
    } catch (error: any) {
      console.error('Add to cart error:', error);
      const message = isSellerTooFarError(error) && error?.userMessage
        ? error.userMessage
        : userFacingError(error, AI_CHAT_TEXTS.addFailed);
      Alert.alert('', message);
      return false;
    }
  };

  // Handle place order from search results (the card asks the user to confirm first)
  const handlePlaceOrderFromSearch = async (items: Array<{ product: ProductSearchResult; quantity: number }>): Promise<boolean> => {
    if (items.length === 0) return false;

    const confirmMessage: Message = {
      id: `user_${Date.now()}`,
      role: 'user',
      content: `${t('confirmOrder')}: ${items.length} (₹${items.reduce((sum, item) => sum + item.quantity * item.product.price, 0).toFixed(2)})`,
      timestamp: new Date()
    };
    setMessages(prev => [...prev, confirmMessage]);

    return placeOrderDirect(items.map(item => ({
      product_id: item.product.product_id,
      quantity: item.quantity,
      unit_price: item.product.price
    })));
  };

  const renderCompactView = () => (
    <View style={[styles.compactContainer, style]}>
      <TouchableOpacity
        style={styles.compactButton}
        onPress={openFullChat}
        activeOpacity={0.7}
      >
        <View style={styles.compactButtonGradient}
        >
          <MaterialCommunityIcons name="robot-happy-outline" size={20} color={SF.awning} />
        </View>
        <Text style={styles.compactButtonText}>{t('chatWithDai')}</Text>
        {messages.length > 0 && (
          <View style={styles.messageCount}>
            <Text style={styles.messageCountText}>{messages.length}</Text>
          </View>
        )}
        <Ionicons name="chevron-forward" size={22} color={SF.ink2} />
      </TouchableOpacity>
    </View>
  );

  const renderFullInterface = () => (
    <View style={[styles.container, style]}>
      {/* Premium Header with Gradient */}
      <View style={styles.header}
      >
        <View style={styles.headerLeft}>
          {/* Back Button */}
          {onBack && (
            <TouchableOpacity onPress={onBack} style={styles.backButton} accessibilityRole="button" accessibilityLabel={t('goBack')}>
              <Ionicons name="arrow-back" size={26} color={SF.cocoa} />
            </TouchableOpacity>
          )}
          <View style={styles.aiAvatarContainer}>
            <MaterialCommunityIcons name="robot-happy-outline" size={24} color={SF.awning} />
          </View>
          <View style={styles.headerTitleContainer}>
            <DisplayText style={styles.headerTitle} numberOfLines={1} accessibilityRole="header">{t('daiAiAssistant')}</DisplayText>
            <Text style={styles.headerSubtitle} numberOfLines={1}>{t('yourAiAssistant')}</Text>
          </View>
        </View>
        <View style={styles.headerRight}>
          {/* The Azure Voice Live entry point was removed with the Azure migration.
              Real-time bidirectional voice needs a streaming backend, which an edge
              function cannot host; the conversational voice button below uses the
              device-native speech path and covers the same user intent. */}
          {/* Chat History Button */}
          <TouchableOpacity
            onPress={() => {
              loadUserConversations();
              setShowHistoryModal(true);
            }}
            style={styles.historyButton}
            accessibilityRole="button"
            accessibilityLabel={t('chatHistory')}
          >
            <Ionicons name="time-outline" size={24} color={SF.cocoa} />
          </TouchableOpacity>
          {/* New Chat Button */}
          <TouchableOpacity
            onPress={startNewConversation}
            style={styles.newChatButton}
            accessibilityRole="button"
            accessibilityLabel={t('newChat')}
          >
            <Ionicons name="add-circle-outline" size={28} color={SF.cocoa} />
          </TouchableOpacity>
        </View>
      </View>

      {/* Conversational voice ordering - a big labelled button, not a bare icon */}
      <TouchableOpacity
        onPress={() => setShowVoiceConversation(true)}
        style={styles.voiceOrderBar}
        activeOpacity={0.8}
        accessibilityRole="button"
        accessibilityLabel={t('orderByVoice')}
      >
        <MaterialCommunityIcons name="microphone" size={26} color={SF.paper} />
        <DisplayText style={styles.voiceOrderBarText}>{t('orderByVoice')}</DisplayText>
      </TouchableOpacity>

      {/* Messages */}
      <ScrollView
        ref={scrollViewRef}
        style={styles.messagesContainer}
        contentContainerStyle={styles.messagesContent}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {/* Loading Conversation History Indicator */}
        {isLoadingHistory ? (
          <View style={styles.loadingHistoryContainer}>
            <View style={styles.loadingHistoryGradient}
            >
              <ActivityIndicator size="large" color={SF.awning} />
            </View>
            <Text style={styles.loadingHistoryText}>{t('loadingConversation')}</Text>
            <Text style={styles.loadingHistorySubtext}>{t('restoringChatHistory')}</Text>
          </View>
        ) : messages.length === 0 ? (
          <View style={styles.welcomeContainer}>
            {/* AI Avatar Circle */}
            <View style={styles.welcomeAvatarContainer}>
              <View style={styles.welcomeAvatarGradient}
              >
                <MaterialCommunityIcons name="robot-happy-outline" size={56} color={SF.awning} />
              </View>
            </View>

            <DisplayText style={styles.welcomeTitle}>{t('helloImDai')}</DisplayText>
            <Text style={styles.welcomeSubtitle}>{t('yourIntelligentAssistant')}</Text>
            <Text style={styles.welcomeText}>
              {t('daiDescription')}
            </Text>

            {/* Quick Actions */}
            <View style={styles.quickActionsContainer}>
              <Text style={styles.quickActionsTitle}>{t('tryAskingMe')}</Text>
              <View style={styles.quickActionsGrid}>
                <TouchableOpacity style={styles.quickActionCard} onPress={() => sendMessage(t('showMePopularProducts'))}>
                  <Ionicons name="trending-up" size={20} color={SF.awning} />
                  <Text style={styles.quickActionText}>{t('popularProducts')}</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.quickActionCard} onPress={() => sendMessage(t('findNearbySellers'))}>
                  <Ionicons name="location" size={20} color={SF.awning} />
                  <Text style={styles.quickActionText}>{t('nearbySellers')}</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.quickActionCard} onPress={() => sendMessage(t('showMyCart'))}>
                  <Ionicons name="cart" size={20} color={SF.awning} />
                  <Text style={styles.quickActionText}>{t('viewCart')}</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.quickActionCard} onPress={() => sendMessage(t('trackMyOrders'))}>
                  <Ionicons name="receipt" size={20} color={SF.awning} />
                  <Text style={styles.quickActionText}>{t('orderHistory')}</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        ) : (
          messages.map(renderMessage)
        )}

        {isLoading && (
          <View style={styles.loadingContainer}>
            <View style={styles.loadingDots}>
              <View style={[styles.loadingDot, { backgroundColor: SF.awning }]} />
              <View style={[styles.loadingDot, { backgroundColor: SF.cream2, marginHorizontal: 4 }]} />
              <View style={[styles.loadingDot, { backgroundColor: SF.awning }]} />
            </View>
            <Text style={styles.loadingText}>{t('daiIsThinking')}</Text>
          </View>
        )}

        {/* Speaking Indicator */}
        {isSpeaking && (
          <TouchableOpacity
            style={styles.speakingContainer}
            onPress={() => {
              voiceService.stopSpeaking();
              setIsSpeaking(false);
            }}
          >
            <View style={styles.speakingDots}>
              <Ionicons name="volume-high" size={20} color={SF.awning} />
            </View>
            <Text style={styles.speakingText}>{t('daiSpeakingTapToStop')}</Text>
          </TouchableOpacity>
        )}
      </ScrollView>

      {/* Suggestions */}
      {suggestions.length > 0 && (
        <ScrollView
          horizontal
          style={styles.suggestionsContainer}
          contentContainerStyle={styles.suggestionsContent}
          showsHorizontalScrollIndicator={false}
        >
          {suggestions.map((suggestion, index) => (
            <TouchableOpacity
              key={index}
              style={styles.suggestionChip}
              onPress={() => handleSuggestionPress(suggestion)}
            >
              <Text style={styles.suggestionText}>{suggestion}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      )}

      {/* Image Preview */}
      {selectedImage && (
        <View style={styles.imagePreviewContainer}>
          <Image source={{ uri: selectedImage.uri }} style={styles.imagePreview} />
          <TouchableOpacity
            style={styles.removeImageButton}
            onPress={removeSelectedImage}
            hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
            accessibilityRole="button"
            accessibilityLabel={t('removePhoto')}
          >
            <Ionicons name="close-circle" size={28} color={SF.danger} />
          </TouchableOpacity>
          <Text style={styles.imagePreviewText}>{t('imageAttached')}</Text>
        </View>
      )}

      {/* Processing Image Indicator */}
      {isProcessingImage && (
        <View style={styles.processingContainer}>
          <ActivityIndicator size="small" color={SF.awning} />
          <Text style={styles.processingText}>{t('processingImage')}</Text>
        </View>
      )}

      {/* Input */}
      <View style={styles.inputContainer}>
        {/* Image Picker Button */}
        <TouchableOpacity
          style={styles.imagePickerButton}
          onPress={showImagePicker}
          disabled={isLoading}
          activeOpacity={0.7}
          accessibilityRole="button"
          accessibilityLabel={t('addPhoto')}
        >
          <Ionicons name="camera" size={24} color={isLoading ? SF.ink2 : SF.awning} />
        </TouchableOpacity>

        <ScaledTextInput
          ref={inputRef}
          key="chat-input"
          style={styles.textInput}
          value={inputText}
          onChangeText={(text) => setInputText(text)}
          placeholder={selectedImage ? t('addNoteAboutImage') : (placeholder || t('typeYourOrder'))}
          placeholderTextColor={SF.ink2}
          multiline
          maxLength={500}
          onSubmitEditing={() => sendMessage()}
          blurOnSubmit={false}
          editable={true}
          autoCapitalize="sentences"
          returnKeyType="send"
        />

        <View style={styles.inputActions}>
          {showVoiceButton && (
            <EnhancedVoiceSearch
              compact={true}
              onSearchResult={(query, detectedLanguage, intent, entities) => {
                // Set the recognized text as input and send message
                setInputText(query);
                sendMessage(query);
              }}
              onOrderResult={(productName, quantity, detectedLanguage) => {
                // Handle voice order in AI chat
                const orderMessage = `I want to order ${quantity || 1} ${productName}`;
                setInputText(orderMessage);
                sendMessage(orderMessage);
              }}
              style={styles.voiceButton}
            />
          )}

          <TouchableOpacity
            style={[
              styles.sendButton,
              ((!inputText.trim() && !selectedImage) || isLoading) && styles.sendButtonDisabled
            ]}
            onPress={() => sendMessage()}
            disabled={(!inputText.trim() && !selectedImage) || isLoading}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel={t('send')}
          >
            <Ionicons
              name="send"
              size={22}
              color={((!inputText.trim() && !selectedImage) || isLoading) ? SF.ink2 : SF.paper}
            />
          </TouchableOpacity>
        </View>
      </View>

      {/* Android Action Sheet Modal */}
      {Platform.OS === 'android' && (
        <Modal
          visible={showImageActionSheet}
          transparent
          animationType="slide"
          onRequestClose={() => setShowImageActionSheet(false)}
        >
          <TouchableOpacity
            style={styles.actionSheetOverlay}
            activeOpacity={1}
            onPress={() => setShowImageActionSheet(false)}
          >
            <View style={styles.actionSheetContainer}>
              <Text style={styles.actionSheetTitle}>{t('selectImage')}</Text>

              <TouchableOpacity
                style={styles.actionSheetButton}
                onPress={takePhoto}
                activeOpacity={0.7}
              >
                <Ionicons name="camera" size={24} color={SF.awning} />
                <Text style={styles.actionSheetButtonText}>{t('takePhoto')}</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.actionSheetButton}
                onPress={pickImage}
                activeOpacity={0.7}
              >
                <Ionicons name="images" size={24} color={SF.awning} />
                <Text style={styles.actionSheetButtonText}>{t('chooseFromGallery')}</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.actionSheetButton, styles.actionSheetCancelButton]}
                onPress={() => setShowImageActionSheet(false)}
                activeOpacity={0.7}
              >
                <Text style={styles.actionSheetCancelText}>{t('cancel')}</Text>
              </TouchableOpacity>
            </View>
          </TouchableOpacity>
        </Modal>
      )}

      {/* Feedback Modal */}
      <Modal
        visible={feedbackModalVisible}
        transparent
        animationType="fade"
        onRequestClose={cancelFeedback}
      >
        <TouchableOpacity
          style={styles.feedbackModalOverlay}
          activeOpacity={1}
          onPress={cancelFeedback}
        >
          <View style={styles.feedbackModalContent} onStartShouldSetResponder={() => true}>
            <View style={styles.feedbackModalHeader}>
              <Ionicons name="chatbubble-ellipses" size={24} color={SF.awning} />
              <Text style={styles.feedbackModalTitle}>{t('helpUsImprove')}</Text>
              <TouchableOpacity onPress={cancelFeedback} style={styles.feedbackModalClose} accessibilityRole="button" accessibilityLabel={t('close')}>
                <Ionicons name="close" size={26} color={SF.ink2} />
              </TouchableOpacity>
            </View>

            <Text style={styles.feedbackModalSubtitle}>
              {t('whatWasWrong')}
            </Text>

            {/* Category Selection */}
            <View style={styles.feedbackCategoryContainer}>
              {[
                { id: 'wrong_product', label: t('wrongProduct'), icon: 'cube-outline' },
                { id: 'irrelevant', label: t('irrelevant'), icon: 'help-circle-outline' },
                { id: 'slow', label: t('tooSlow'), icon: 'time-outline' },
                { id: 'other', label: t('other'), icon: 'ellipsis-horizontal' },
              ].map((cat) => (
                <TouchableOpacity
                  key={cat.id}
                  style={[
                    styles.feedbackCategoryButton,
                    feedbackCategory === cat.id && styles.feedbackCategoryButtonActive
                  ]}
                  onPress={() => setFeedbackCategory(cat.id)}
                >
                  <Ionicons
                    name={cat.icon as any}
                    size={18}
                    color={feedbackCategory === cat.id ? SF.paper : SF.ink2}
                  />
                  <Text style={[
                    styles.feedbackCategoryText,
                    feedbackCategory === cat.id && styles.feedbackCategoryTextActive
                  ]}>
                    {cat.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            {/* Optional Text Input */}
            <ScaledTextInput
              style={styles.feedbackTextInput}
              placeholder={t('tellUsMore')}
              placeholderTextColor={SF.ink2}
              value={feedbackText}
              onChangeText={setFeedbackText}
              multiline
              maxLength={500}
            />

            {/* Action Buttons */}
            <View style={styles.feedbackModalActions}>
              <TouchableOpacity
                style={styles.feedbackCancelButton}
                onPress={cancelFeedback}
              >
                <Text style={styles.feedbackCancelButtonText}>{t('cancel')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.feedbackSubmitButton}
                onPress={submitDetailedFeedback}
              >
                <Text style={styles.feedbackSubmitButtonText}>{t('submit')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </TouchableOpacity>
      </Modal>

      {/* Chat History Modal */}
      <Modal
        visible={showHistoryModal}
        transparent
        animationType="slide"
        onRequestClose={() => setShowHistoryModal(false)}
      >
        <TouchableOpacity
          activeOpacity={1}
          style={styles.historyModalOverlay}
          onPress={() => setShowHistoryModal(false)}
        >
          <TouchableOpacity activeOpacity={1} style={styles.historyModalContent}>
            <View style={styles.historyModalHeader}>
              <Ionicons name="time" size={24} color={SF.awning} />
              <Text style={styles.historyModalTitle}>{t('chatHistory')}</Text>
              <TouchableOpacity
                onPress={() => setShowHistoryModal(false)}
                style={styles.historyModalClose}
                accessibilityRole="button"
                accessibilityLabel={t('close')}
              >
                <Ionicons name="close" size={26} color={SF.ink2} />
              </TouchableOpacity>
            </View>

            {/* New Conversation Button */}
            <TouchableOpacity
              style={styles.newConversationButton}
              onPress={handleNewConversation}
            >
              <Ionicons name="add-circle" size={20} color={SF.paper} />
              <Text style={styles.newConversationButtonText}>{t('startNewConversation')}</Text>
            </TouchableOpacity>

            {/* Conversation List */}
            <ScrollView style={styles.historyList} showsVerticalScrollIndicator={false}>
              {isLoadingConversations ? (
                <View style={styles.historyLoading}>
                  <ActivityIndicator size="large" color={SF.awning} />
                  <Text style={styles.historyLoadingText}>{t('loadingConversations')}</Text>
                </View>
              ) : conversationList.length === 0 ? (
                <View style={styles.historyEmpty}>
                  <MaterialCommunityIcons name="chat-outline" size={48} color={SF.ink2} />
                  <Text style={styles.historyEmptyText}>{t('noPastConversations')}</Text>
                  <Text style={styles.historyEmptySubtext}>{t('chatHistoryWillAppear')}</Text>
                </View>
              ) : (
                conversationList.map((conv) => (
                  <TouchableOpacity
                    key={conv.id}
                    style={styles.historyItem}
                    onPress={() => handleSelectConversation(conv.thread_id)}
                  >
                    <View style={styles.historyItemIcon}>
                      <MaterialCommunityIcons name="message-text" size={24} color={SF.awning} />
                    </View>
                    <View style={styles.historyItemContent}>
                      <Text style={styles.historyItemTitle} numberOfLines={1}>
                        {conv.title}
                      </Text>
                      {conv.last_message && (
                        <Text style={styles.historyItemPreview} numberOfLines={1}>
                          {conv.last_message}
                        </Text>
                      )}
                      <View style={styles.historyItemMeta}>
                        <Text style={styles.historyItemDate}>
                          {new Date(conv.updated_at).toLocaleDateString()}
                        </Text>
                        <Text style={styles.historyItemMessageCount}>
                          {conv.message_count} {t('messagesCount')}
                        </Text>
                      </View>
                    </View>
                    <Ionicons name="chevron-forward" size={22} color={SF.ink2} />
                  </TouchableOpacity>
                ))
              )}
            </ScrollView>
          </TouchableOpacity>
        </TouchableOpacity>
      </Modal>

      {/* Voice Conversation Interface - Full conversational voice ordering */}
      <VoiceConversationInterface
        userId={userId}
        visible={showVoiceConversation}
        onClose={() => setShowVoiceConversation(false)}
        onOrderComplete={(orderId: string, items: any[]) => {
          console.log('[AIChatInterface] Voice order complete:', orderId, items);
          // Optionally add a message about the completed order
          const completedMessage: Message = {
            id: `ai_voice_order_${Date.now()}`,
            role: 'assistant',
            content: `${t('voiceOrderPlaced')} ${orderId}`,
            timestamp: new Date(),
          };
          setMessages(prev => [...prev, completedMessage]);
        }}
        language={currentLanguage}
      />

    </View>
  );

  if (compact) {
    return (
      <>
        {renderCompactView()}
        <Modal
          visible={isModalVisible}
          animationType="slide"
          presentationStyle="pageSheet"
          onRequestClose={() => setIsModalVisible(false)}
        >
          <SafeAreaView style={styles.modalContainer}>
            <View style={styles.modalHeader}>
              <TouchableOpacity
                onPress={() => setIsModalVisible(false)}
                style={styles.closeButton}
                accessibilityRole="button"
                accessibilityLabel={t('close')}
              >
                <Ionicons name="close" size={24} color={SF.cocoa} />
              </TouchableOpacity>
            </View>
            <KeyboardAvoidingView
              style={styles.modalContent}
              behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
            >
              {renderFullInterface()}
            </KeyboardAvoidingView>
          </SafeAreaView>
        </Modal>
      </>
    );
  }

  // Non-compact mode - return full interface directly
  // Note: Parent component should wrap with KeyboardAvoidingView if needed
  return renderFullInterface();
};

const { width, height } = Dimensions.get('window');

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: SF.paper,
  },
  keyboardContainer: {
    flex: 1,
  },
  compactContainer: {
    padding: 16,
  },
  compactButton: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: SF.paper,
    paddingHorizontal: 16,
    paddingVertical: 12,
    minHeight: 56,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: SF.line,
  },
  compactButtonGradient: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: SF.cream,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12,
  },
  compactButtonText: {
    marginLeft: 12,
    fontSize: 16,
    color: SF.cocoa,
    fontWeight: '600',
    flex: 1,
  },
  messageCount: {
    backgroundColor: SF.awning,
    borderRadius: 12,
    minWidth: 24,
    height: 24,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 8,
  },
  messageCountText: {
    color: SF.paper,
    fontSize: 14,
    fontWeight: 'bold',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACE.xs,
    paddingVertical: SPACE.xs,
    minHeight: 60,
    backgroundColor: SF.paper,
    borderBottomWidth: 1,
    borderBottomColor: SF.line,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    overflow: 'hidden',
  },
  backButton: {
    marginRight: 4,
    minWidth: MIN_TOUCH,
    minHeight: MIN_TOUCH,
    alignItems: 'center',
    justifyContent: 'center',
  },
  aiAvatarContainer: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: SF.cream,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 10,
  },
  headerTitleContainer: {
    flex: 1,
    marginRight: 8,
  },
  headerTitle: {
    fontSize: 21,
    lineHeight: 27,
    color: SF.cocoa,
  },
  headerSubtitle: {
    ...TYPE.meta,
    color: SF.ink2,
  },
  voiceOrderBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    minHeight: 56,
    marginHorizontal: SPACE.lg,
    marginTop: SPACE.md,
    paddingHorizontal: SPACE.lg,
    borderRadius: RADIUS.lg,
    backgroundColor: SF.awning,
    overflow: 'hidden',
  },
  voiceOrderBarText: {
    ...TYPE.button,
    color: SF.paper,
  },
  newChatButton: {
    minWidth: MIN_TOUCH,
    minHeight: MIN_TOUCH,
    alignItems: 'center',
    justifyContent: 'center',
  },
  messagesContainer: {
    flex: 1,
    backgroundColor: SF.paper,
  },
  messagesContent: {
    padding: 16,
    paddingBottom: 120,
    flexGrow: 1,
  },
  loadingHistoryContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 60,
    paddingHorizontal: 20,
  },
  loadingHistoryGradient: {
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: SF.cream,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 20,
  },
  loadingHistoryText: {
    fontSize: 18,
    fontWeight: '600',
    color: SF.cocoa,
    marginBottom: 4,
  },
  loadingHistorySubtext: {
    fontSize: 14,
    color: SF.ink2,
  },
  welcomeContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 32,
    paddingHorizontal: 20,
  },
  welcomeAvatarContainer: {
    marginBottom: 20,
  },
  welcomeAvatarGradient: {
    width: 100,
    height: 100,
    borderRadius: 50,
    backgroundColor: SF.cream,
    justifyContent: 'center',
    alignItems: 'center',
  },
  welcomeTitle: {
    fontSize: 26,
    lineHeight: 32,
    color: SF.cocoa,
    textAlign: 'center',
    marginBottom: 4,
  },
  welcomeSubtitle: {
    ...TYPE.label,
    fontSize: 16,
    color: SF.awning,
    marginBottom: 12,
    textAlign: 'center',
  },
  welcomeText: {
    fontSize: 16,
    color: SF.ink2,
    textAlign: 'center',
    lineHeight: 24,
    paddingHorizontal: 10,
  },
  quickActionsContainer: {
    width: '100%',
    marginTop: 28,
  },
  quickActionsTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: SF.ink2,
    marginBottom: 12,
    textAlign: 'center',
  },
  quickActionsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 10,
  },
  quickActionCard: {
    width: (width - 80) / 2,
    backgroundColor: SF.paper,
    borderRadius: RADIUS.lg,
    padding: 14,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: SF.line,
    minHeight: 72,
    justifyContent: 'center',
  },
  quickActionText: {
    fontSize: 15,
    fontWeight: '500',
    color: SF.cocoa,
    marginTop: 8,
    textAlign: 'center',
  },
  messageWrapper: {
    marginBottom: 8,
  },
  orderReviewContainer: {
    marginLeft: 36,  // Align with message bubble (avatar width + margin)
    marginRight: 16,
    marginTop: 8,
  },
  messageContainer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    marginBottom: 8,
  },
  userMessageContainer: {
    justifyContent: 'flex-end',
  },
  aiMessageContainer: {
    justifyContent: 'flex-start',
  },
  messageAvatarContainer: {
    marginHorizontal: 8,
  },
  messageAvatar: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: SF.cream,
    justifyContent: 'center',
    alignItems: 'center',
  },
  userAvatar: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: SF.cocoa,
    justifyContent: 'center',
    alignItems: 'center',
  },
  messageBubble: {
    maxWidth: width * 0.75,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: RADIUS.lg,
  },
  userBubble: {
    backgroundColor: SF.cocoa,
    borderBottomRightRadius: 4,
  },
  aiBubble: {
    backgroundColor: SF.cream,
    borderBottomLeftRadius: 4,
  },
  messageText: {
    ...TYPE.body,
    lineHeight: 23,
  },
  userText: {
    color: SF.onCocoa,
  },
  aiText: {
    color: SF.cocoa,
  },
  functionCallsContainer: {
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: SF.line,
  },
  functionCallItem: {
    marginBottom: 6,
  },
  functionChipContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: SF.cream,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    alignSelf: 'flex-start',
  },
  functionChipText: {
    fontSize: 14,
    color: SF.save,
    fontWeight: '500',
    marginLeft: 4,
  },
  functionResultText: {
    fontSize: 14,
    color: SF.ink2,
    marginTop: 6,
    padding: 10,
    backgroundColor: SF.wash,
    borderRadius: 8,
    borderLeftWidth: 3,
    borderLeftColor: SF.awning,
  },
  // Feedback Styles
  feedbackContainer: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    marginTop: 6,
    paddingTop: 4,
    borderTopWidth: 1,
    borderTopColor: SF.cream2,
    gap: 4,
  },
  feedbackButton: {
    borderRadius: MIN_TOUCH / 2,
    backgroundColor: 'transparent',
    minWidth: MIN_TOUCH,
    minHeight: MIN_TOUCH,
    alignItems: 'center',
    justifyContent: 'center',
  },
  feedbackButtonActive: {
    backgroundColor: SF.paper,
  },
  feedbackButtonActiveNegative: {
    backgroundColor: SF.paper,
  },
  // Feedback Modal Styles
  feedbackModalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(46,33,29,0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  feedbackModalContent: {
    backgroundColor: SF.paper,
    borderRadius: 20,
    padding: 24,
    width: '100%',
    maxWidth: 400,
    shadowColor: SF.cocoa,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.2,
    shadowRadius: 10,
    elevation: 8,
  },
  feedbackModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 16,
  },
  feedbackModalTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: SF.cocoa,
    marginLeft: 10,
    flex: 1,
  },
  feedbackModalClose: {
    minWidth: MIN_TOUCH,
    minHeight: MIN_TOUCH,
    alignItems: 'center',
    justifyContent: 'center',
  },
  feedbackModalSubtitle: {
    fontSize: 16,
    color: SF.ink2,
    marginBottom: 16,
  },
  feedbackCategoryContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 16,
  },
  feedbackCategoryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 20,
    backgroundColor: SF.wash,
    borderWidth: 1,
    borderColor: SF.line,
    gap: 6,
    minHeight: MIN_TOUCH,
  },
  feedbackCategoryButtonActive: {
    backgroundColor: SF.awning,
    borderColor: SF.awning,
  },
  feedbackCategoryText: {
    fontSize: 15,
    color: SF.cocoa,
    fontWeight: '500',
  },
  feedbackCategoryTextActive: {
    color: SF.paper,
  },
  feedbackTextInput: {
    backgroundColor: SF.wash,
    borderRadius: 12,
    padding: 14,
    fontSize: 16,
    color: SF.cocoa,
    minHeight: 80,
    textAlignVertical: 'top',
    marginBottom: 16,
    borderWidth: 1,
    borderColor: SF.line,
  },
  feedbackModalActions: {
    flexDirection: 'row',
    gap: 12,
  },
  feedbackCancelButton: {
    flex: 1,
    paddingVertical: 14,
    borderRadius: 12,
    backgroundColor: SF.wash,
    alignItems: 'center',
    minHeight: MIN_TOUCH,
    justifyContent: 'center',
  },
  feedbackCancelButtonText: {
    fontSize: 16,
    fontWeight: '600',
    color: SF.cocoa,
  },
  feedbackSubmitButton: {
    flex: 1,
    paddingVertical: 14,
    borderRadius: 12,
    backgroundColor: SF.awning,
    alignItems: 'center',
    minHeight: MIN_TOUCH,
    justifyContent: 'center',
  },
  feedbackSubmitButtonText: {
    fontSize: 16,
    fontWeight: '600',
    color: SF.paper,
  },
  loadingContainer: {
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 16,
    marginHorizontal: 16,
    marginBottom: 16,
  },
  loadingDots: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 8,
  },
  loadingDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  loadingText: {
    fontSize: 16,
    color: SF.ink2,
    fontWeight: '500',
  },
  speakingContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    paddingHorizontal: 16,
    backgroundColor: SF.cream,
    marginHorizontal: 16,
    borderRadius: 12,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: SF.awning,
    minHeight: MIN_TOUCH,
  },
  speakingDots: {
    marginRight: 8,
  },
  speakingText: {
    fontSize: 16,
    color: SF.awning,
    fontWeight: '500',
    flexShrink: 1,
  },
  suggestionsContainer: {
    maxHeight: 72,
    backgroundColor: SF.paper,
    borderTopWidth: 1,
    borderTopColor: SF.line,
  },
  suggestionsContent: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    alignItems: 'center',
  },
  suggestionChip: {
    backgroundColor: SF.cream,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: RADIUS.pill,
    marginRight: 10,
    minHeight: MIN_TOUCH,
    justifyContent: 'center',
  },
  suggestionText: {
    fontSize: 15,
    color: SF.awning,
    fontWeight: '500',
  },
  inputContainer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    paddingHorizontal: 12,
    paddingVertical: 12,
    backgroundColor: SF.paper,
    borderTopWidth: 1,
    borderTopColor: SF.line,
    minHeight: 64,
    zIndex: 100,
  },
  textInput: {
    flex: 1,
    borderWidth: 1.5,
    borderColor: SF.line,
    borderRadius: 24,
    paddingHorizontal: 18,
    paddingVertical: 12,
    ...TYPE.body,
    maxHeight: 120,
    backgroundColor: SF.paper,
    color: SF.cocoa,
    minHeight: MIN_TOUCH,
  },
  inputActions: {
    flexDirection: 'row',
    alignItems: 'center',
    marginLeft: 8,
  },
  voiceButton: {
    borderRadius: MIN_TOUCH / 2,
    backgroundColor: SF.cream,
    marginRight: 6,
    minWidth: MIN_TOUCH,
    minHeight: MIN_TOUCH,
    alignItems: 'center',
    justifyContent: 'center',
  },
  voiceConversationButton: {
    padding: 10,
    borderRadius: 22,
    backgroundColor: SF.wash,
    marginRight: 6,
    borderWidth: 1,
    borderColor: SF.awning,
  },
  sendButton: {
    borderRadius: MIN_TOUCH / 2,
    backgroundColor: SF.awning,
    minWidth: MIN_TOUCH,
    minHeight: MIN_TOUCH,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendButtonDisabled: {
    backgroundColor: SF.line,
  },
  modalContainer: {
    flex: 1,
    backgroundColor: SF.wash,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    paddingHorizontal: 16,
    paddingVertical: 8,
    backgroundColor: SF.paper,
    borderBottomWidth: 1,
    borderBottomColor: SF.line,
  },
  closeButton: {
    minWidth: MIN_TOUCH,
    minHeight: MIN_TOUCH,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalContent: {
    flex: 1,
  },
  // Image picker styles
  imagePreviewContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: SF.cream,
    borderTopWidth: 1,
    borderTopColor: SF.cream2,
  },
  imagePreview: {
    width: 64,
    height: 64,
    borderRadius: 12,
    marginRight: 12,
    borderWidth: 2,
    borderColor: SF.awning,
  },
  removeImageButton: {
    position: 'absolute',
    top: 4,
    left: 68,
    backgroundColor: SF.paper,
    borderRadius: 12,
    shadowColor: SF.cocoa,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.2,
    shadowRadius: 2,
    elevation: 2,
  },
  imagePreviewText: {
    flex: 1,
    fontSize: 14,
    color: SF.awning,
    fontWeight: '600',
  },
  processingContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    backgroundColor: SF.cream,
    borderTopWidth: 1,
    borderTopColor: SF.cream2,
  },
  processingText: {
    marginLeft: 10,
    fontSize: 14,
    color: SF.awning,
    fontWeight: '600',
  },
  imagePickerButton: {
    borderRadius: MIN_TOUCH / 2,
    backgroundColor: SF.cream,
    marginRight: 6,
    minWidth: MIN_TOUCH,
    minHeight: MIN_TOUCH,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Action sheet styles (Android)
  actionSheetOverlay: {
    flex: 1,
    backgroundColor: 'rgba(46,33,29,0.5)',
    justifyContent: 'flex-end',
  },
  actionSheetContainer: {
    backgroundColor: SF.paper,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingTop: 20,
    paddingBottom: 40,
    paddingHorizontal: 20,
  },
  actionSheetTitle: {
    fontSize: 18,
    fontWeight: '700',
    textAlign: 'center',
    marginBottom: 24,
    color: SF.cocoa,
  },
  actionSheetButton: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 16,
    paddingHorizontal: 20,
    borderRadius: 14,
    backgroundColor: SF.wash,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: SF.line,
    minHeight: 56,
  },
  actionSheetButtonText: {
    fontSize: 16,
    marginLeft: 16,
    color: SF.cocoa,
    fontWeight: '500',
  },
  actionSheetCancelButton: {
    backgroundColor: SF.paper,
    borderWidth: 1.5,
    borderColor: SF.danger,
    marginTop: 8,
    justifyContent: 'center',
    minHeight: MIN_TOUCH,
  },
  actionSheetCancelText: {
    fontSize: 16,
    color: SF.danger,
    textAlign: 'center',
    fontWeight: '600',
  },
  // Header Right Section
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flexShrink: 0,
  },
  historyButton: {
    width: MIN_TOUCH,
    height: MIN_TOUCH,
    borderRadius: MIN_TOUCH / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Chat History Modal Styles
  historyModalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(46,33,29,0.5)',
    justifyContent: 'flex-end',
  },
  historyModalContent: {
    backgroundColor: SF.paper,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingTop: 20,
    paddingBottom: 40,
    paddingHorizontal: 20,
    maxHeight: '80%',
  },
  historyModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 16,
  },
  historyModalTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: SF.cocoa,
    marginLeft: 10,
    flex: 1,
  },
  historyModalClose: {
    minWidth: MIN_TOUCH,
    minHeight: MIN_TOUCH,
    alignItems: 'center',
    justifyContent: 'center',
  },
  newConversationButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: SF.awning,
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 20,
    marginBottom: 16,
    gap: 8,
    minHeight: MIN_TOUCH,
  },
  newConversationButtonText: {
    color: SF.paper,
    fontSize: 16,
    fontWeight: '600',
  },
  historyList: {
    maxHeight: 400,
  },
  historyLoading: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 40,
  },
  historyLoadingText: {
    marginTop: 12,
    fontSize: 16,
    color: SF.ink2,
  },
  historyEmpty: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 40,
  },
  historyEmptyText: {
    fontSize: 16,
    fontWeight: '600',
    color: SF.ink2,
    marginTop: 12,
  },
  historyEmptySubtext: {
    fontSize: 14,
    color: SF.ink2,
    marginTop: 4,
  },
  historyItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: SF.line,
    minHeight: 64,
  },
  historyItemIcon: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: SF.wash,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12,
  },
  historyItemContent: {
    flex: 1,
  },
  historyItemTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: SF.cocoa,
  },
  historyItemPreview: {
    fontSize: 14,
    color: SF.ink2,
    marginTop: 2,
  },
  historyItemMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 4,
    gap: 12,
  },
  historyItemDate: {
    fontSize: 14,
    color: SF.ink2,
  },
  historyItemMessageCount: {
    fontSize: 14,
    color: SF.awning,
    fontWeight: '500',
  },
});

export default AIChatInterface;
