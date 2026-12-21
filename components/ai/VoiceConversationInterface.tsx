/**
 * Voice Conversation Interface
 * 
 * A ChatGPT-like voice conversation interface for ordering products.
 * Users can speak naturally, AI responds with voice, and the conversation
 * continues until the order is placed.
 * 
 * Example flow:
 * User: "I want to order rice"
 * AI: "Sure! What type of rice would you like? We have Basmati, Sona Masoori, and Ponni rice."
 * User: "5kg of nirmal rice, 10 pieces"
 * AI: "I found Nirmal atta rice. Adding 10 pieces of 5kg each. Please check the list on your screen and tap Confirm Order."
 * User taps "Confirm Order" on the review card -> order is placed.
 *
 * Safety: an order is only ever placed when the user taps Confirm Order on the
 * OrderReviewCard. A spoken "yes" shows the card instead of placing the order, and
 * the AI is told never to call place_order in this mode.
 */

import React, { useState, useEffect, useRef } from 'react';
import {
    View,
    Text,
    StyleSheet,
    Modal,
    TouchableOpacity,
    ScrollView,
    Animated,
    Dimensions,
    ActivityIndicator,
} from 'react-native';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MIN_TOUCH, RADIUS, SF, SPACE, TYPE } from '../../constants/shopfront';
import { DisplayText } from '../shopfront/DisplayText';
import { isReducedMotion } from '../../hooks/useReducedMotion';
import { getNativeVoiceService } from '../../services/voice/nativeVoiceService';
import { useLanguage } from '../../contexts/LanguageContext';
import { useInstantTranslation } from '../../hooks/useInstantTranslation';
import { callSupport } from '../../constants/support';
import { classifyError, userFacingError, withTimeout } from '../../utils/userFacingError';
import OrderReviewCard, { OrderReviewItem } from './OrderReviewCard';
import {
    classifyVoiceError,
    ensureMicPermission,
    isConfirmIntent,
    openAppSettings,
} from './voiceHelpers';
import { bedrockAIService, toolTurnMessages } from '../../services/aiAgent/bedrockAIService';

interface ConversationMessage {
    id: string;
    role: 'user' | 'assistant';
    content: string;
    timestamp: Date;
    isSpeaking?: boolean;
}

interface VoiceConversationInterfaceProps {
    userId: string;
    visible: boolean;
    onClose: () => void;
    onOrderComplete?: (orderId: string, items: any[]) => void;
    language?: string;
}

type ConversationState =
    | 'idle'
    | 'listening'
    | 'processing'
    | 'speaking'
    | 'waiting_for_input'
    | 'order_complete'
    | 'error';

type VoiceProblemState = 'permission' | 'blocked' | 'unavailable' | 'other' | null;

const ORDER_FAILED_EN = 'Could not place your order. Please try again.';
const MAX_VISIBLE_MESSAGES = 60;

const TEXTS = {
    headerTitle: 'Order by voice',
    headerSubtitle: 'Talk to Dai to place your order',
    welcome: "Hi! I'm Dai. Tell me what you want to order. For example, say: I want 5 kg rice.",
    tapMicToStart: 'Tap the microphone to start',
    tapMicToSpeak: 'Tap the microphone to speak',
    daiSpeaking: 'Dai is speaking...',
    daiThinking: 'Dai is thinking...',
    listening: 'Listening... speak now',
    processing: 'Processing...',
    noSpeech: "I didn't catch that. Tap the microphone and try again.",
    troubleProcessing: 'Sorry, I could not understand that. Please try again.',
    checkAndConfirm: 'Please check the list on your screen and tap Confirm Order.',
    nothingToConfirm: 'There is nothing to order yet. Tell me what you want, for example: 5 kg rice.',
    orderPlaced: 'Order placed successfully!',
    orderNumber: 'Order number',
    orderUncertain: 'We could not confirm your order. Please check My Orders before trying again.',
    orderCancelled: 'Order cancelled. Tell me if you want anything else.',
    micDenied: 'We need the microphone to hear your order. Tap Try Again to allow it, or call us to order.',
    micBlocked: 'The microphone is turned off for Dukaaon. Open Settings and allow the microphone, or call us to order.',
    voiceUnavailable: 'Voice ordering does not work on this phone. Please type your order or call us.',
    voiceTrouble: 'Voice is not working right now. Please try again, or call us to order.',
    callUsInstead: 'Call us instead',
    openSettings: 'Open Settings',
    tryAgain: 'Try Again',
    done: 'Done',
    skip: 'Skip',
    endConversation: 'End Conversation',
    close: 'Close',
    myOrders: 'My Orders',
};
type TextKey = keyof typeof TEXTS;

// Instructions for the AI in voice mode. Sent as the first (system) message.
const buildSystemContext = (spokenLanguage: string) => `You are Dai, a helpful voice shopping assistant for Dukaaon marketplace.
You are having a voice conversation with a customer who wants to order products.
Keep your responses concise and conversational (2-3 sentences max) since they will be spoken aloud.

IMPORTANT: When the user wants to order something:
1. First, use the search_products function to find products. Include a quantity parameter if the user mentions one.
2. When products are found, mention the top 1-2 options with their prices and seller info.
3. If the user confirms or selects a product, use the add_to_cart function with the product_id and quantity.
4. NEVER call the place_order function in this voice mode. The app shows the customer an order list with a Confirm Order button, and only the customer can place the order by tapping it.
5. When the customer says they want to place the order, tell them to check the list on their screen and tap Confirm Order.

When searching for products, ALWAYS specify the requested_quantity parameter if the user mentions a quantity.
When adding to cart, use the product_id from the search results.

Current context: Voice conversation mode - keep responses brief and natural.
IMPORTANT: Respond in the SAME language the user is speaking. The user is speaking in ${spokenLanguage === 'en' ? 'English' : spokenLanguage}.`;

// Map short language codes to speech recognition codes
const getSpeechCode = (langCode: string): string => {
    const speechCodeMap: Record<string, string> = {
        'en': 'en-US',
        'hi': 'hi-IN',
        'ml': 'ml-IN',
        'ta': 'ta-IN',
        'te': 'te-IN',
        'kn': 'kn-IN',
        'mr': 'mr-IN',
        'bn': 'bn-IN',
        'pa': 'pa-IN',
    };
    return speechCodeMap[langCode] || langCode;
};

// Simple language detection based on character patterns
const detectLanguage = (text: string): string => {
    if (!text) return 'en';

    // Check for non-ASCII characters (regional languages)
    const hasDevanagari = /[\u0900-\u097F]/.test(text); // Hindi, Marathi
    const hasMalayalam = /[\u0D00-\u0D7F]/.test(text);
    const hasTamil = /[\u0B80-\u0BFF]/.test(text);
    const hasTelugu = /[\u0C00-\u0C7F]/.test(text);
    const hasKannada = /[\u0C80-\u0CFF]/.test(text);
    const hasBengali = /[\u0980-\u09FF]/.test(text);
    const hasGurmukhi = /[\u0A00-\u0A7F]/.test(text); // Punjabi

    if (hasMalayalam) return 'ml';
    if (hasTamil) return 'ta';
    if (hasTelugu) return 'te';
    if (hasKannada) return 'kn';
    if (hasBengali) return 'bn';
    if (hasGurmukhi) return 'pa';
    if (hasDevanagari) return 'hi'; // Could also be Marathi

    // Default to English if no regional script detected
    return 'en';
};

// Remove markdown, JSON and emojis so TTS reads only words.
const cleanForSpeech = (raw: string): string => {
    let content = raw;
    // Truncate long responses for voice
    if (content.length > 400) {
        const sentences = content.split(/[.!?]+/).filter(s => s.trim());
        content = sentences.slice(0, 4).join('. ') + '.';
    }
    return content
        .replace(/\*\*/g, '')
        .replace(/\*/g, '')
        .replace(/```[\s\S]*?```/g, '')
        .replace(/\{[\s\S]*?\}/g, '')
        .replace(/\[[\s\S]*?\]/g, '')
        .replace(/\n\n+/g, ' ')
        .replace(/[\u{1F600}-\u{1F64F}]/gu, '') // Emoticons
        .replace(/[\u{1F300}-\u{1F5FF}]/gu, '') // Misc Symbols and Pictographs
        .replace(/[\u{1F680}-\u{1F6FF}]/gu, '') // Transport and Map
        .replace(/[\u{1F700}-\u{1F77F}]/gu, '') // Alchemical Symbols
        .replace(/[\u{1F780}-\u{1F7FF}]/gu, '') // Geometric Shapes Extended
        .replace(/[\u{1F800}-\u{1F8FF}]/gu, '') // Supplemental Arrows-C
        .replace(/[\u{1F900}-\u{1F9FF}]/gu, '') // Supplemental Symbols and Pictographs
        .replace(/[\u{1FA00}-\u{1FA6F}]/gu, '') // Chess Symbols
        .replace(/[\u{1FA70}-\u{1FAFF}]/gu, '') // Symbols and Pictographs Extended-A
        .replace(/[\u{2600}-\u{26FF}]/gu, '')   // Misc symbols (sun, cloud, etc.)
        .replace(/[\u{2700}-\u{27BF}]/gu, '')   // Dingbats (✓, ✗, etc.)
        .replace(/[\u{2300}-\u{23FF}]/gu, '')   // Misc Technical
        .replace(/[\u{2B50}-\u{2B55}]/gu, '')   // Stars
        .replace(/[\u{200D}]/gu, '')            // Zero width joiner
        .replace(/[\u{FE0F}]/gu, '')            // Variation selector
        .replace(/\s+/g, ' ')                   // Collapse multiple spaces
        .trim();
};

const VoiceConversationInterface: React.FC<VoiceConversationInterfaceProps> = ({
    userId,
    visible,
    onClose,
    onOrderComplete,
}) => {
    const { currentLanguage } = useLanguage();
    const { t } = useInstantTranslation(TEXTS);
    const [conversationState, setConversationState] = useState<ConversationState>('idle');
    // Messages live in a ref so the auto-listen loop (whose callbacks were created on an
    // earlier render) always sends the full conversation; state mirrors it for rendering.
    const [messages, setMessages] = useState<ConversationMessage[]>([]);
    const messagesRef = useRef<ConversationMessage[]>([]);
    const [currentTranscript, setCurrentTranscript] = useState('');
    const transcriptRef = useRef('');
    const [isListening, setIsListening] = useState(false);
    const [isSpeaking, setIsSpeaking] = useState(false);
    const [statusKey, setStatusKey] = useState<TextKey>('tapMicToStart');
    const [voiceProblem, setVoiceProblem] = useState<VoiceProblemState>(null);
    const [voiceService] = useState(() => getNativeVoiceService());

    // Items the user has chosen; shown on the review card. Placing the order needs a tap.
    const [reviewItems, setReviewItems] = useState<OrderReviewItem[]>([]);
    const reviewItemsRef = useRef<OrderReviewItem[]>([]);
    const [reviewVersion, setReviewVersion] = useState(0);
    const [isPlacingOrder, setIsPlacingOrder] = useState(false);
    const searchIndexRef = useRef<Map<string, any>>(new Map());

    // Latest values for async callbacks created on earlier renders.
    const tRef = useRef(t);
    tRef.current = t;
    const speechCode = getSpeechCode(currentLanguage);
    const speechCodeRef = useRef(speechCode);
    speechCodeRef.current = speechCode;
    const activeRef = useRef(false);
    const conversationIdRef = useRef<string>('');
    const listenTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    // Animation values
    const pulseAnimation = useRef(new Animated.Value(1)).current;
    const waveAnimation = useRef(new Animated.Value(0)).current;
    const scrollViewRef = useRef<ScrollView>(null);

    const appendMessage = (message: ConversationMessage) => {
        messagesRef.current = [...messagesRef.current, message];
        setMessages(messagesRef.current);
    };

    const updateReviewItems = (items: OrderReviewItem[]) => {
        reviewItemsRef.current = items;
        setReviewItems(items);
        setReviewVersion(v => v + 1);
    };

    // Auto-scroll to bottom when messages change
    useEffect(() => {
        if (scrollViewRef.current && (messages.length > 0 || reviewItems.length > 0)) {
            const timer = setTimeout(() => {
                scrollViewRef.current?.scrollToEnd({ animated: true });
            }, 100);
            return () => clearTimeout(timer);
        }
    }, [messages, reviewItems]);

    // Cleanup on unmount or close
    useEffect(() => {
        return () => {
            activeRef.current = false;
            stopAllAudio();
        };
    }, []);

    // Start conversation when modal becomes visible
    useEffect(() => {
        if (visible) {
            activeRef.current = true;
            conversationIdRef.current = `voice_${userId}_${Date.now()}`;
            startConversation();
        } else {
            activeRef.current = false;
            resetConversation();
        }
    }, [visible]);

    // Listening indicators: they loop only while listening, and not at all under Reduce Motion.
    const startPulseAnimation = () => {
        if (isReducedMotion()) return;
        Animated.loop(
            Animated.sequence([
                Animated.timing(pulseAnimation, {
                    toValue: 1.3,
                    duration: 800,
                    useNativeDriver: true,
                }),
                Animated.timing(pulseAnimation, {
                    toValue: 1,
                    duration: 800,
                    useNativeDriver: true,
                }),
            ])
        ).start();
    };

    const stopPulseAnimation = () => {
        pulseAnimation.stopAnimation();
        pulseAnimation.setValue(1);
    };

    const startWaveAnimation = () => {
        if (isReducedMotion()) {
            waveAnimation.setValue(0.5);
            return;
        }
        Animated.loop(
            Animated.timing(waveAnimation, {
                toValue: 1,
                duration: 1500,
                useNativeDriver: true,
            })
        ).start();
    };

    const stopWaveAnimation = () => {
        waveAnimation.stopAnimation();
        waveAnimation.setValue(0);
    };

    const clearListenTimer = () => {
        if (listenTimerRef.current) {
            clearTimeout(listenTimerRef.current);
            listenTimerRef.current = null;
        }
    };

    const stopAllAudio = async () => {
        clearListenTimer();
        try {
            await voiceService.stopSpeaking();
            await voiceService.cancel();
        } catch (error) {
            console.error('[VoiceConversation] Error stopping audio:', error);
        }
        setIsListening(false);
        setIsSpeaking(false);
        stopPulseAnimation();
        stopWaveAnimation();
    };

    const resetConversation = () => {
        messagesRef.current = [];
        setMessages([]);
        transcriptRef.current = '';
        setCurrentTranscript('');
        setConversationState('idle');
        setStatusKey('tapMicToStart');
        setVoiceProblem(null);
        reviewItemsRef.current = [];
        setReviewItems([]);
        searchIndexRef.current = new Map();
        setIsPlacingOrder(false);
        stopAllAudio();
    };

    const speak = async (text: string, code: string = speechCodeRef.current) => {
        if (!text) return;
        setIsSpeaking(true);
        try {
            await voiceService.speak(cleanForSpeech(text), code);
        } catch (error) {
            console.error('[VoiceConversation] Error speaking:', error);
        } finally {
            setIsSpeaking(false);
        }
    };

    const startConversation = async () => {
        // Welcome is spoken in the app language, so it must be translated first.
        const welcomeText = tRef.current.welcome;
        appendMessage({
            id: `ai_welcome_${Date.now()}`,
            role: 'assistant',
            content: welcomeText,
            timestamp: new Date(),
        });
        setConversationState('speaking');
        setStatusKey('daiSpeaking');

        await speak(welcomeText);
        if (!activeRef.current) return;

        // Automatically start listening after welcome
        await startListening();
    };

    const showVoiceProblem = (problem: Exclude<VoiceProblemState, null>) => {
        setVoiceProblem(problem);
        setConversationState('waiting_for_input');
        setStatusKey('tapMicToSpeak');
    };

    const startListening = async () => {
        if (!activeRef.current) return;
        setVoiceProblem(null);
        try {
            if (!voiceService.isAvailable()) {
                showVoiceProblem('unavailable');
                return;
            }

            const permission = await ensureMicPermission();
            if (permission !== 'granted') {
                showVoiceProblem(permission === 'blocked' ? 'blocked' : 'permission');
                return;
            }
            if (!activeRef.current) return;

            // Stop any ongoing speech first
            await voiceService.stopSpeaking();
            setIsSpeaking(false);

            setConversationState('listening');
            setIsListening(true);
            transcriptRef.current = '';
            setCurrentTranscript('');
            setStatusKey('listening');
            startPulseAnimation();
            startWaveAnimation();

            console.log('[VoiceConversation] Starting to listen with language:', speechCodeRef.current);

            let errorReported = false;
            const started = await voiceService.startListening(
                speechCodeRef.current,
                // onResult callback
                (result) => {
                    transcriptRef.current = result.text;
                    setCurrentTranscript(result.text);

                    if (result.isFinal && result.text.trim()) {
                        // Stop listening and process the result
                        clearListenTimer();
                        setIsListening(false);
                        stopPulseAnimation();
                        stopWaveAnimation();
                        handleUserInput(result.text.trim());
                    }
                },
                // onError callback
                (error) => {
                    errorReported = true;
                    clearListenTimer();
                    console.log('[VoiceConversation] Speech recognition ended:', error);
                    setIsListening(false);
                    stopPulseAnimation();
                    stopWaveAnimation();

                    const kind = classifyVoiceError(error);
                    if (kind === 'no_match') {
                        // Normal: the user didn't speak or wasn't understood
                        setConversationState('waiting_for_input');
                        setStatusKey('noSpeech');
                    } else {
                        console.error('[VoiceConversation] Speech error:', error);
                        showVoiceProblem(kind);
                    }
                }
            );

            if (!started) {
                setIsListening(false);
                stopPulseAnimation();
                stopWaveAnimation();
                if (!errorReported) showVoiceProblem('other');
                return;
            }

            // Auto-stop after 15 seconds if no final result
            clearListenTimer();
            listenTimerRef.current = setTimeout(() => {
                if (voiceService.isCurrentlyListening()) {
                    console.log('[VoiceConversation] Auto-stopping after timeout');
                    stopListeningAndProcess();
                }
            }, 15000);

        } catch (error) {
            console.error('[VoiceConversation] Error starting listening:', error);
            setIsListening(false);
            stopPulseAnimation();
            stopWaveAnimation();
            const kind = classifyVoiceError(error);
            showVoiceProblem(kind === 'no_match' ? 'other' : kind);
        }
    };

    const stopListeningAndProcess = async () => {
        clearListenTimer();
        try {
            setStatusKey('processing');
            const finalText = await voiceService.stopListening();
            setIsListening(false);
            stopPulseAnimation();
            stopWaveAnimation();

            if (finalText && finalText.trim()) {
                handleUserInput(finalText.trim());
            } else if (transcriptRef.current.trim()) {
                handleUserInput(transcriptRef.current.trim());
            } else {
                setConversationState('waiting_for_input');
                setStatusKey('noSpeech');
            }
        } catch (error) {
            console.error('[VoiceConversation] Error stopping:', error);
            setConversationState('waiting_for_input');
            setStatusKey('tapMicToSpeak');
        }
    };

    const handleUserInput = async (text: string) => {
        if (!activeRef.current) return;
        // Detect language from the user's speech
        const spokenLanguage = detectLanguage(text);

        appendMessage({
            id: `user_${Date.now()}`,
            role: 'user',
            content: text,
            timestamp: new Date(),
        });
        transcriptRef.current = '';
        setCurrentTranscript('');

        // A spoken "yes" never places an order: point the user at the review card
        // (or say there is nothing to confirm yet).
        if (isConfirmIntent(text) && (reviewItemsRef.current.length > 0 || messagesRef.current.length <= 2)) {
            const reply = reviewItemsRef.current.length > 0 ? tRef.current.checkAndConfirm : tRef.current.nothingToConfirm;
            appendMessage({ id: `ai_confirm_${Date.now()}`, role: 'assistant', content: reply, timestamp: new Date() });
            setConversationState('speaking');
            setStatusKey('daiSpeaking');
            await speak(reply);
            if (reviewItemsRef.current.length > 0) {
                setConversationState('waiting_for_input');
                setStatusKey('checkAndConfirm');
            } else {
                await startListening();
            }
            return;
        }

        setConversationState('processing');
        setStatusKey('daiThinking');

        try {
            const aiResponse = await getAIResponse(spokenLanguage);
            if (!activeRef.current) return;

            appendMessage({
                id: `ai_${Date.now()}`,
                role: 'assistant',
                content: aiResponse.content,
                timestamp: new Date(),
            });

            // Speak the AI response in the detected spoken language
            setConversationState('speaking');
            setStatusKey('daiSpeaking');
            await speak(aiResponse.content, getSpeechCode(spokenLanguage));
            if (!activeRef.current) return;

            // Continue the conversation - start listening again
            await startListening();

        } catch (error) {
            console.error('[VoiceConversation] Error processing:', error);
            if (!activeRef.current) return;

            const errorText = userFacingError(error, TEXTS.troubleProcessing);
            appendMessage({
                id: `ai_error_${Date.now()}`,
                role: 'assistant',
                content: errorText,
                timestamp: new Date(),
            });
            setConversationState('waiting_for_input');
            setStatusKey('tapMicToSpeak');
            await speak(errorText);
        }
    };

    // Turn add_to_cart calls / order_items from the AI into review-card items.
    const collectReviewItems = (response: any) => {
        const searchResults: any[] = response?.search_results || [];
        searchResults.forEach(item => {
            if (item?.product_id) searchIndexRef.current.set(item.product_id, item);
        });

        const next = [...reviewItemsRef.current];
        const upsert = (item: OrderReviewItem) => {
            const existing = next.findIndex(i => i.product_id === item.product_id);
            if (existing >= 0) next[existing] = { ...next[existing], quantity: item.quantity };
            else next.push(item);
        };

        for (const call of response?.function_calls || []) {
            if (call?.name !== 'add_to_cart') continue;
            const productId = call.parameters?.product_id;
            const product = productId ? searchIndexRef.current.get(productId) : null;
            if (!product) {
                console.log('[VoiceConversation] add_to_cart for unknown product, not shown:', productId);
                continue;
            }
            const minQty = product.min_quantity || 1;
            upsert({
                id: `voice_${productId}`,
                product_id: productId,
                name: product.name,
                quantity: Math.max(Number(call.parameters?.quantity) || minQty, minQty),
                unit_price: product.price || product.unit_price || 0,
                unit: product.unit,
                image_url: product.image_url,
                min_quantity: minQty,
                seller_name: product.seller_name,
            });
        }

        for (const item of response?.order_items || []) {
            if (!item?.product_id) continue;
            upsert({
                id: item.id || `voice_${item.product_id}`,
                product_id: item.product_id,
                name: item.name,
                quantity: item.quantity || item.min_quantity || 1,
                unit_price: item.unit_price || item.price || 0,
                unit: item.unit,
                image_url: item.image_url,
                min_quantity: item.min_quantity || 1,
                seller_name: item.seller_name,
            });
        }

        const changed =
            next.length !== reviewItemsRef.current.length ||
            next.some((item, i) => item.product_id !== reviewItemsRef.current[i]?.product_id || item.quantity !== reviewItemsRef.current[i]?.quantity);
        if (changed) updateReviewItems(next);
    };

    // Index raw search_products / get_products_by_category rows so add_to_cart calls can be shown.
    const indexRawProducts = (rows: any) => {
        if (!Array.isArray(rows)) return;
        rows.forEach((product: any) => {
            const productId = product?.id || product?.product_id;
            if (!productId) return;
            searchIndexRef.current.set(productId, {
                product_id: productId,
                name: product.name,
                price: product.price ?? product.unit_price ?? 0,
                unit: product.unit,
                image_url: product.image_url || product.images?.[0] || '',
                min_quantity: product.min_quantity || 1,
                seller_name: product.profiles?.seller_details?.business_name || product.seller_name,
            });
        });
    };

    const getAIResponse = async (spokenLanguage: string = 'en'): Promise<{ content: string }> => {
        // Talk to the model directly and run its function calls here, so that
        // place_order is NEVER executed from speech. (reactNativeAIService.sendMessage
        // executes every call the model asks for, including place_order.)
        // (static import above: dynamic import() failed at runtime with "Requiring unknown module")

        // Full conversation so far (the user's latest message is already in the ref).
        // The system message goes first; bedrockAIService passes it on to the model.
        let aiMessages: any[] = [
            { role: 'system', content: buildSystemContext(spokenLanguage), timestamp: new Date() },
            ...messagesRef.current.map(msg => ({
                role: msg.role,
                content: msg.content,
                timestamp: msg.timestamp,
            })),
        ];
        const conversationId = conversationIdRef.current || undefined;

        // Use the spoken language, not the app language, so the AI answers in the
        // language the user is actually speaking.
        let response = await withTimeout(
            bedrockAIService.chat(aiMessages, userId, conversationId, false, spokenLanguage),
            45000
        );
        const executedCalls: any[] = [];
        let placeOrderBlocked = false;

        for (let round = 0; round < 5 && response.function_calls && response.function_calls.length > 0; round++) {
            const calls = response.function_calls;
            const allowed = calls.filter((call: any) => call?.name !== 'place_order');
            const blocked = calls.length - allowed.length;
            if (blocked > 0) placeOrderBlocked = true;

            let resultsText = '';
            let perCallText: string[] = [];
            if (allowed.length > 0) {
                const { formattedResult, rawResultsList, formattedList } = await withTimeout(
                    bedrockAIService.executeFunctionCallsWithRaw(allowed, userId),
                    45000
                );
                // One raw result per call (two searches in a round both count).
                allowed.forEach((call: any, i: number) => {
                    const raw = rawResultsList?.[i];
                    if (call.name === 'search_products' || call.name === 'get_products_by_category') {
                        indexRawProducts(raw);
                    }
                    // Only count add_to_cart calls that did not fail.
                    if (call.name !== 'add_to_cart' || !raw?.error) executedCalls.push(call);
                });
                resultsText = formattedResult
                    .replace(/data:image\/[^;]+;base64,[A-Za-z0-9+/=]+/g, '[IMAGE]')
                    .substring(0, 15000);
                perCallText = formattedList;
            }
            if (blocked > 0) {
                resultsText += '\n\nplace_order: NOT DONE. In voice mode only the customer can place the order, by tapping Confirm Order on the list shown on their screen. Tell them to check the list and tap Confirm Order.';
            }

            // Native tool_use / tool_result turn when every call has an id.
            let nextAllowed = 0;
            const nativeTurn = toolTurnMessages(response.content || '', calls, calls.map((call: any) => {
                if (call?.name === 'place_order') {
                    return { text: 'NOT DONE. In voice mode only the customer can place the order, by tapping Confirm Order on the list shown on their screen. Tell them to check the list and tap Confirm Order.', isError: true };
                }
                const text = perCallText[nextAllowed++] ?? '';
                return { text, isError: text.startsWith('Error in ') };
            }));
            aiMessages = nativeTurn ? [...aiMessages, ...nativeTurn] : [
                ...aiMessages,
                {
                    role: 'assistant',
                    content: response.content && response.content.trim()
                        ? response.content
                        : `Executing ${calls.map((call: any) => call.name).join(', ')}...`,
                    timestamp: new Date(),
                },
                {
                    role: 'user',
                    content: `[Function Results]\n${resultsText}\n\nBased on these results, please provide a helpful response to the user.`,
                    timestamp: new Date(),
                },
            ];
            response = await withTimeout(
                bedrockAIService.chat(aiMessages, userId, conversationId, false, spokenLanguage),
                45000
            );
        }

        console.log('[VoiceConversation] AI Response:', {
            content: response.content?.substring(0, 100),
            functionCalls: executedCalls.map(call => call.name),
            placeOrderBlocked,
        });

        collectReviewItems({ function_calls: executedCalls, order_items: response.order_items });

        // If the model still wants to order, point the user at the review card.
        const content = cleanForSpeech(response.content || '')
            || (placeOrderBlocked ? tRef.current.checkAndConfirm : tRef.current.troubleProcessing);

        // Nothing was placed: place_order is never executed here.
        return { content };
    };

    // The only path that places an order: the user tapped Confirm Order.
    const handleConfirmOrder = async (items: OrderReviewItem[]) => {
        if (items.length === 0 || isPlacingOrder) return;
        clearListenTimer();
        await stopAllAudio();
        setIsPlacingOrder(true);
        setConversationState('processing');
        setStatusKey('processing');
        try {
            // (static import above: dynamic import() failed at runtime with "Requiring unknown module")
            const { rawResults } = await withTimeout(
                bedrockAIService.executeFunctionCallsWithRaw(
                    [{
                        name: 'place_order',
                        parameters: {
                            items: items.map(item => ({
                                product_id: item.product_id,
                                quantity: item.quantity,
                                unit_price: item.unit_price,
                            })),
                        },
                    }],
                    userId
                ),
                60000
            );
            const result = rawResults?.place_order;
            if (!result || result.error || !Array.isArray(result.order_ids) || result.order_ids.length === 0) {
                throw new Error(result?.error || 'place_order returned no order');
            }

            const numbers: string[] = ((result.order_numbers?.length ? result.order_numbers : result.order_ids) || []).map(String);
            const successText = `${tRef.current.orderPlaced} ${tRef.current.orderNumber}: ${numbers.join(', ')}`;
            appendMessage({ id: `ai_order_${Date.now()}`, role: 'assistant', content: successText, timestamp: new Date() });
            updateReviewItems([]);
            setConversationState('order_complete');
            setStatusKey('orderPlaced');
            onOrderComplete?.(String(numbers[0]), items);
            await speak(tRef.current.orderPlaced);
        } catch (error) {
            console.error('[VoiceConversation] Place order failed:', error);
            // On a timeout the order may still have gone through: don't invite a blind retry.
            const message = classifyError(error) === 'timeout'
                ? tRef.current.orderUncertain
                : userFacingError(error, ORDER_FAILED_EN);
            appendMessage({ id: `ai_order_error_${Date.now()}`, role: 'assistant', content: message, timestamp: new Date() });
            setConversationState('waiting_for_input');
            setStatusKey('tapMicToSpeak');
        } finally {
            setIsPlacingOrder(false);
        }
    };

    const handleCancelReview = () => {
        updateReviewItems([]);
        appendMessage({ id: `ai_cancel_${Date.now()}`, role: 'assistant', content: tRef.current.orderCancelled, timestamp: new Date() });
    };

    const handleMicPress = async () => {
        if (isListening) {
            await stopListeningAndProcess();
        } else {
            await startListening();
        }
    };

    const handleClose = () => {
        activeRef.current = false;
        stopAllAudio();
        onClose();
    };

    const renderMessage = (message: ConversationMessage) => {
        const isUser = message.role === 'user';

        return (
            <View
                key={message.id}
                style={[
                    styles.messageContainer,
                    isUser ? styles.userMessageContainer : styles.aiMessageContainer,
                ]}
            >
                {!isUser && (
                    <View style={styles.avatarContainer}>
                        <View style={styles.avatar}
                        >
                            <MaterialCommunityIcons name="robot-outline" size={16} color={SF.awning} />
                        </View>
                    </View>
                )}

                <View
                    style={[
                        styles.messageBubble,
                        isUser ? styles.userBubble : styles.aiBubble,
                    ]}
                >
                    <Text style={[styles.messageText, isUser ? styles.userText : styles.aiText]}>
                        {message.content}
                    </Text>
                </View>

                {isUser && (
                    <View style={styles.avatarContainer}>
                        <View style={styles.userAvatar}>
                            <Ionicons name="person" size={16} color={SF.onCocoa} />
                        </View>
                    </View>
                )}
            </View>
        );
    };

    const renderWaveform = () => {
        const waves = Array.from({ length: 5 }, (_, i) => {
            // Use scaleY transform instead of height (native driver compatible)
            const baseHeight = 20;
            const scale = waveAnimation.interpolate({
                inputRange: [0, 0.5, 1],
                outputRange: [0.2, 1 + (i * 0.2), 0.2],
            });

            return (
                <Animated.View
                    key={i}
                    style={[
                        styles.wave,
                        {
                            height: baseHeight,
                            transform: [{ scaleY: scale }],
                            backgroundColor: isListening ? SF.awning : SF.ink2,
                        },
                    ]}
                />
            );
        });

        return <View style={styles.waveContainer}>{waves}</View>;
    };

    const renderVoiceProblem = () => {
        if (!voiceProblem) return null;
        const message =
            voiceProblem === 'blocked' ? t.micBlocked
                : voiceProblem === 'permission' ? t.micDenied
                    : voiceProblem === 'unavailable' ? t.voiceUnavailable
                        : t.voiceTrouble;
        return (
            <View style={styles.problemBox} accessibilityLiveRegion="polite">
                <Text style={styles.problemText}>{message}</Text>
                <View style={styles.problemActions}>
                    {voiceProblem === 'blocked' && (
                        <TouchableOpacity style={styles.problemButtonPrimary} onPress={openAppSettings} accessibilityRole="button">
                            <Ionicons name="settings-outline" size={20} color={SF.paper} />
                            <DisplayText style={styles.problemButtonPrimaryText}>{t.openSettings}</DisplayText>
                        </TouchableOpacity>
                    )}
                    {(voiceProblem === 'permission' || voiceProblem === 'other') && (
                        <TouchableOpacity style={styles.problemButtonPrimary} onPress={startListening} accessibilityRole="button">
                            <Ionicons name="refresh" size={20} color={SF.paper} />
                            <DisplayText style={styles.problemButtonPrimaryText}>{t.tryAgain}</DisplayText>
                        </TouchableOpacity>
                    )}
                    <TouchableOpacity style={styles.problemButtonSecondary} onPress={callSupport} accessibilityRole="button">
                        <Ionicons name="call-outline" size={20} color={SF.awning} />
                        <Text style={styles.problemButtonSecondaryText}>{t.callUsInstead}</Text>
                    </TouchableOpacity>
                </View>
            </View>
        );
    };

    if (!visible) return null;

    const micDisabled =
        conversationState === 'processing' ||
        conversationState === 'order_complete' ||
        isPlacingOrder ||
        voiceProblem === 'unavailable' ||
        voiceProblem === 'blocked';

    return (
        <Modal
            visible={visible}
            animationType="slide"
            presentationStyle="fullScreen"
            onRequestClose={handleClose}
        >
            <SafeAreaView style={styles.container}>
                {/* Header */}
                <View style={styles.header}
                >
                    <TouchableOpacity
                        onPress={handleClose}
                        style={styles.closeButton}
                        accessibilityRole="button"
                        accessibilityLabel={t.close}
                    >
                        <Ionicons name="close" size={28} color={SF.cocoa} />
                    </TouchableOpacity>

                    <View style={styles.headerContent}>
                        <View style={styles.headerWell}>
                            <MaterialCommunityIcons name="robot-outline" size={26} color={SF.awning} />
                        </View>
                        <DisplayText style={styles.headerTitle} accessibilityRole="header">{t.headerTitle}</DisplayText>
                        <Text style={styles.headerSubtitle}>{t.headerSubtitle}</Text>
                    </View>

                    <View style={styles.headerPlaceholder} />
                </View>

                {/* Messages */}
                <ScrollView
                    ref={scrollViewRef}
                    style={styles.messagesContainer}
                    contentContainerStyle={styles.messagesContent}
                    showsVerticalScrollIndicator={false}
                >
                    {/* A voice session is short; only the latest turns are kept on
                        screen so a long session doesn't render hundreds of rows. */}
                    {messages.slice(-MAX_VISIBLE_MESSAGES).map(renderMessage)}

                    {/* Current transcript while listening */}
                    {isListening && !!currentTranscript && (
                        <View style={[styles.messageContainer, styles.userMessageContainer]}>
                            <View style={[styles.messageBubble, styles.userBubble, styles.listeningBubble]}>
                                <Text style={[styles.messageText, styles.userText, styles.listeningText]}>
                                    {currentTranscript}
                                </Text>
                                <ActivityIndicator size="small" color={SF.onCocoa} style={styles.listeningIndicator} />
                            </View>
                            <View style={styles.avatarContainer}>
                                <View style={styles.userAvatar}>
                                    <Ionicons name="person" size={16} color={SF.onCocoa} />
                                </View>
                            </View>
                        </View>
                    )}

                    {/* Processing indicator */}
                    {conversationState === 'processing' && (
                        <View style={[styles.messageContainer, styles.aiMessageContainer]}>
                            <View style={styles.avatarContainer}>
                                <View style={styles.avatar}
                                >
                                    <MaterialCommunityIcons name="robot-outline" size={16} color={SF.awning} />
                                </View>
                            </View>
                            <View style={[styles.messageBubble, styles.aiBubble]}>
                                <View style={styles.processingDots}>
                                    <View style={[styles.dot, { backgroundColor: SF.awning }]} />
                                    <View style={[styles.dot, { backgroundColor: SF.cream2 }]} />
                                    <View style={[styles.dot, { backgroundColor: SF.awning }]} />
                                </View>
                            </View>
                        </View>
                    )}

                    {/* Order review: the order is placed only when the user taps Confirm Order */}
                    {reviewItems.length > 0 && conversationState !== 'order_complete' && (
                        <OrderReviewCard
                            key={`voice_review_${reviewVersion}`}
                            items={reviewItems}
                            onConfirmOrder={handleConfirmOrder}
                            onCancel={handleCancelReview}
                            isLoading={isPlacingOrder}
                        />
                    )}
                </ScrollView>

                {/* Input Area */}
                <View style={styles.inputArea}>
                    {/* Status Text */}
                    <Text style={styles.statusText} accessibilityLiveRegion="polite">{t[statusKey]}</Text>

                    {renderVoiceProblem()}

                    {/* Waveform */}
                    {isListening && renderWaveform()}

                    {/* Microphone Button */}
                    <TouchableOpacity
                        style={styles.micButtonContainer}
                        onPress={handleMicPress}
                        disabled={micDisabled}
                        activeOpacity={0.7}
                        accessibilityRole="button"
                        accessibilityLabel={isListening ? t.done : t.tapMicToSpeak}
                    >
                        <Animated.View
                            style={[
                                styles.micButton,
                                { transform: [{ scale: pulseAnimation }] },
                                isListening && styles.micButtonActive,
                                isSpeaking && styles.micButtonSpeaking,
                                micDisabled && styles.micButtonDisabled,
                            ]}
                        >
                            <Ionicons
                                name={isListening ? 'mic' : isSpeaking ? 'volume-high' : 'mic-outline'}
                                size={36}
                                color={SF.paper}
                            />
                        </Animated.View>
                    </TouchableOpacity>

                    {/* Control Buttons */}
                    <View style={styles.controlButtons}>
                        {isListening && (
                            <TouchableOpacity
                                style={styles.controlButton}
                                onPress={stopListeningAndProcess}
                                accessibilityRole="button"
                            >
                                <Ionicons name="checkmark-circle" size={28} color={SF.save} />
                                <Text style={styles.controlButtonText}>{t.done}</Text>
                            </TouchableOpacity>
                        )}

                        {isSpeaking && (
                            <TouchableOpacity
                                style={styles.controlButton}
                                onPress={() => {
                                    voiceService.stopSpeaking();
                                    setIsSpeaking(false);
                                    startListening();
                                }}
                                accessibilityRole="button"
                            >
                                <Ionicons name="hand-left" size={28} color={SF.awning} />
                                <Text style={styles.controlButtonText}>{t.skip}</Text>
                            </TouchableOpacity>
                        )}

                        {conversationState === 'waiting_for_input' && !voiceProblem && (
                            <TouchableOpacity
                                style={styles.controlButton}
                                onPress={startListening}
                                accessibilityRole="button"
                            >
                                <Ionicons name="refresh" size={28} color={SF.ink2} />
                                <Text style={styles.controlButtonText}>{t.tryAgain}</Text>
                            </TouchableOpacity>
                        )}
                    </View>

                    {/* Exit Button */}
                    <TouchableOpacity style={styles.exitButton} onPress={handleClose} accessibilityRole="button">
                        <Text style={styles.exitButtonText}>{t.endConversation}</Text>
                    </TouchableOpacity>
                </View>
            </SafeAreaView>
        </Modal>
    );
};

const { width } = Dimensions.get('window');

const styles = StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: SF.paper,
    },
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: SPACE.xs,
        paddingVertical: SPACE.sm,
        backgroundColor: SF.paper,
        borderBottomWidth: 1,
        borderBottomColor: SF.line,
    },
    headerWell: {
        width: 44,
        height: 44,
        borderRadius: 22,
        backgroundColor: SF.cream,
        alignItems: 'center',
        justifyContent: 'center',
    },
    closeButton: {
        minWidth: MIN_TOUCH,
        minHeight: MIN_TOUCH,
        alignItems: 'center',
        justifyContent: 'center',
    },
    headerContent: {
        alignItems: 'center',
        flex: 1,
    },
    headerTitle: {
        fontSize: 21,
        lineHeight: 27,
        color: SF.cocoa,
        marginTop: 4,
        textAlign: 'center',
    },
    headerSubtitle: {
        ...TYPE.meta,
        color: SF.ink2,
        textAlign: 'center',
    },
    headerPlaceholder: {
        width: MIN_TOUCH,
    },
    messagesContainer: {
        flex: 1,
    },
    messagesContent: {
        padding: 16,
        paddingBottom: 24,
    },
    messageContainer: {
        flexDirection: 'row',
        marginBottom: 12,
        alignItems: 'flex-end',
    },
    userMessageContainer: {
        justifyContent: 'flex-end',
    },
    aiMessageContainer: {
        justifyContent: 'flex-start',
    },
    avatarContainer: {
        marginHorizontal: 8,
    },
    avatar: {
        width: 32,
        height: 32,
        borderRadius: 16,
        backgroundColor: SF.cream,
        justifyContent: 'center',
        alignItems: 'center',
    },
    userAvatar: {
        width: 32,
        height: 32,
        borderRadius: 16,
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
    listeningBubble: {
        opacity: 0.9,
        flexDirection: 'row',
        alignItems: 'center',
    },
    messageText: {
        fontSize: 17,
        lineHeight: 24,
    },
    userText: {
        color: SF.onCocoa,
    },
    aiText: {
        color: SF.cocoa,
    },
    listeningText: {
        fontStyle: 'italic',
    },
    listeningIndicator: {
        marginLeft: 8,
    },
    processingDots: {
        flexDirection: 'row',
        padding: 4,
    },
    dot: {
        width: 8,
        height: 8,
        borderRadius: 4,
        marginHorizontal: 2,
    },
    inputArea: {
        backgroundColor: SF.paper,
        paddingVertical: 20,
        paddingHorizontal: 16,
        borderTopWidth: 1,
        borderTopColor: SF.line,
        alignItems: 'center',
    },
    statusText: {
        fontSize: 16,
        color: SF.cocoa,
        fontWeight: '500',
        marginBottom: 16,
        textAlign: 'center',
    },
    problemBox: {
        width: '100%',
        backgroundColor: SF.cream,
        borderRadius: RADIUS.md,
        padding: 14,
        marginBottom: 16,
    },
    problemText: {
        fontSize: 16,
        lineHeight: 22,
        color: SF.cocoa,
        marginBottom: 12,
    },
    problemActions: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 10,
    },
    problemButtonPrimary: {
        flexGrow: 1,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        minHeight: 52,
        paddingHorizontal: 16,
        borderRadius: RADIUS.lg,
        backgroundColor: SF.awning,
    },
    problemButtonPrimaryText: {
        ...TYPE.button,
        color: SF.paper,
    },
    problemButtonSecondary: {
        flexGrow: 1,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        minHeight: 52,
        paddingHorizontal: 16,
        borderRadius: RADIUS.lg,
        borderWidth: 1.5,
        borderColor: SF.line,
        backgroundColor: SF.paper,
    },
    problemButtonSecondaryText: {
        ...TYPE.label,
        fontSize: 16,
        color: SF.cocoa,
    },
    waveContainer: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        height: 40,
        marginBottom: 16,
        gap: 4,
    },
    wave: {
        width: 4,
        borderRadius: 2,
    },
    micButtonContainer: {
        marginBottom: 16,
    },
    micButton: {
        width: 84,
        height: 84,
        borderRadius: 42,
        backgroundColor: SF.awning,
        justifyContent: 'center',
        alignItems: 'center',
    },
    micButtonActive: {
        backgroundColor: SF.cocoa,
    },
    micButtonSpeaking: {
        backgroundColor: SF.ink,
    },
    micButtonDisabled: {
        opacity: 0.4,
    },
    controlButtons: {
        flexDirection: 'row',
        justifyContent: 'center',
        marginBottom: 12,
        gap: 24,
    },
    controlButton: {
        alignItems: 'center',
        justifyContent: 'center',
        minWidth: 72,
        minHeight: 56,
        padding: 8,
    },
    controlButtonText: {
        fontSize: 16,
        fontWeight: '600',
        color: SF.cocoa,
        marginTop: 4,
    },
    exitButton: {
        minHeight: MIN_TOUCH,
        justifyContent: 'center',
        paddingVertical: 12,
        paddingHorizontal: 24,
    },
    exitButtonText: {
        fontSize: 16,
        color: SF.danger,
        fontWeight: '700',
    },
});

export default VoiceConversationInterface;
