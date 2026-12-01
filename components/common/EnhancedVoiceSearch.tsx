import { SF } from '../../constants/shopfront';
import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Alert,
  Modal,
  Animated,
  Dimensions,
  ActivityIndicator,
  Platform,
  Linking,
  Pressable,
} from 'react-native';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { Button, Card, Chip } from 'react-native-paper';
import LanguageDetectionService, { DetectedLanguage } from '../../services/azureAI/languageDetectionService';
import { useTranslation, useLanguage } from '../../contexts/LanguageContext';
import { useInstantTranslation } from '../../hooks/useInstantTranslation';
import { getNativeVoiceService, NativeVoiceService } from '../../services/voice/nativeVoiceService';

// Import Expo Speech for React Native compatibility
import * as Speech from 'expo-speech';
import { ensureMicPermission, openAppSettings } from '../ai/voiceHelpers';
import { translateNow } from '../../utils/userFacingError';
import { useReducedMotion } from '../../hooks/useReducedMotion';

// For web platform, we'll use a different approach
let SpeechRecognition: any = null;
let useSpeechRecognition: any = null;

if (Platform.OS === 'web') {
  try {
    // Dynamic import for web-only speech recognition
    const speechModule = require('react-speech-recognition');
    SpeechRecognition = speechModule.default;
    useSpeechRecognition = speechModule.useSpeechRecognition;
  } catch (error) {
    console.warn('react-speech-recognition not available:', error);
  }
}

interface VoiceSearchProps {
  onSearchResult: (query: string, detectedLanguage: string, intent?: string, entities?: any) => void;
  onOrderResult?: (productName: string, quantity?: number, detectedLanguage?: string) => void;
  style?: any;
  placeholder?: string;
  compact?: boolean;
  /** Icon colour for the compact button (defaults to dark grey). */
  iconColor?: string;
  /** Extra touch area around the compact button. */
  hitSlop?: number;
}



interface VoiceIntent {
  intent: string;
  confidence: number;
  entities: {
    productName?: string;
    quantity?: number;
    category?: string;
    action?: string;
  };
}

const { width } = Dimensions.get('window');

// App languages the user can speak in. Recognition starts in the app language.
const VOICE_LANGUAGES: { code: string; label: string }[] = [
  { code: 'en-IN', label: 'English' },
  { code: 'hi-IN', label: 'हिंदी' },
  { code: 'ml-IN', label: 'മലയാളം' },
  { code: 'ta-IN', label: 'தமிழ்' },
  { code: 'te-IN', label: 'తెలుగు' },
  { code: 'kn-IN', label: 'ಕನ್ನಡ' },
  { code: 'mr-IN', label: 'मराठी' },
  { code: 'bn-IN', label: 'বাংলা' },
];

/** App language code ('en', 'hi', ...) -> speech recognition locale ('en-IN', 'hi-IN', ...). */
function voiceLocaleFor(appLanguage: string | null | undefined): string {
  const base = (appLanguage || 'en').split('-')[0].toLowerCase();
  return VOICE_LANGUAGES.some((l) => l.code === `${base}-IN`) ? `${base}-IN` : 'en-IN';
}

const VOICE_TEXTS = {
  searchByVoice: 'Search by voice',
  speakingIn: 'Speaking in',
  change: 'Change',
  listening: 'Listening... Speak now',
  working: 'Working…',
  tapToSpeak: 'Tap to speak',
  done: 'Done',
  didNotHear: "We didn't hear anything. Please try again.",
  couldNotHear: 'Could not hear you. Please try again.',
  youSaid: 'You said:',
  speakClearly: 'Speak clearly, close to the phone',
  inEnglish: 'In English:',
  language: 'Language:',
  cancel: 'Cancel',
  stop: 'Stop',
  tryAgain: 'Try again',
  ok: 'OK',
  openSettings: 'Open Settings',
  notAvailable: 'Voice search is not available right now. Please type your search.',
  micPermission: 'Please allow microphone access to search by voice.',
  couldNotStart: 'Could not start voice search. Please try again.',
  couldNotUnderstand: 'Could not understand. Please try again.',
};

// Internal step codes (set during processing) -> the short, plain status shown.
function statusKeyFor(step: string): keyof typeof VOICE_TEXTS {
  const s = step.toLowerCase();
  if (s.includes('no speech')) return 'didNotHear';
  if (s.includes('fail') || s.includes('error')) return 'couldNotHear';
  if (s.includes('complete')) return 'done';
  if (s.includes('listening')) return 'listening';
  return 'working';
}

const EnhancedVoiceSearch: React.FC<VoiceSearchProps> = ({
  onSearchResult,
  onOrderResult,
  style,
  placeholder = 'Tap to speak in any language...',
  compact = false,
  iconColor,
  hitSlop,
}) => {
  const { translate } = useTranslation();
  const { currentLanguage } = useLanguage();
  const { t: vt } = useInstantTranslation(VOICE_TEXTS);
  // Recognition language: starts in the app language; the user can change it
  // from the chip in the listening dialog.
  const [voiceLocale, setVoiceLocale] = useState<string>(() => voiceLocaleFor(currentLanguage));
  const [showLanguagePicker, setShowLanguagePicker] = useState(false);
  useEffect(() => {
    setVoiceLocale(voiceLocaleFor(currentLanguage));
  }, [currentLanguage]);
  const [isListening, setIsListening] = useState(false);
  const [isModalVisible, setIsModalVisible] = useState(false);
  const [recognizedText, setRecognizedText] = useState('');
  const [translatedText, setTranslatedText] = useState('');
  const [isProcessing, setIsProcessing] = useState(false);
  const [detectedLanguages, setDetectedLanguages] = useState<DetectedLanguage[]>([]);
  const [selectedLanguage, setSelectedLanguage] = useState<string>('');
  const [showTranslation, setShowTranslation] = useState(false);
  const [voiceService] = useState(() => getNativeVoiceService());
  const [pulseAnimation] = useState(new Animated.Value(1));
  const [waveAnimation] = useState(new Animated.Value(0));
  const [processingStep, setProcessingStep] = useState('');
  const [serviceError, setServiceError] = useState<string | null>(null);
  // Phone's Remove animations setting: no pulse/wave loops, static listening state.
  const reducedMotion = useReducedMotion();

  // Supported languages for automatic detection
  const supportedLanguages = [
    { code: 'en-US', name: 'English', displayName: 'English (US)' },
    { code: 'hi-IN', name: 'Hindi', displayName: 'हिंदी (Hindi)' },
    { code: 'te-IN', name: 'Telugu', displayName: 'తెలుగు (Telugu)' },
    { code: 'ta-IN', name: 'Tamil', displayName: 'தமிழ் (Tamil)' },
    { code: 'kn-IN', name: 'Kannada', displayName: 'ಕನ್ನಡ (Kannada)' },
    { code: 'ml-IN', name: 'Malayalam', displayName: 'മലയാളം (Malayalam)' },
    { code: 'bn-IN', name: 'Bengali', displayName: 'বাংলা (Bengali)' },
    { code: 'gu-IN', name: 'Gujarati', displayName: 'ગુજરાતી (Gujarati)' },
    { code: 'mr-IN', name: 'Marathi', displayName: 'मराठी (Marathi)' },
    { code: 'pa-IN', name: 'Punjabi', displayName: 'ਪੰਜਾਬੀ (Punjabi)' },
  ];

  useEffect(() => {
    // Native voice service is always available on device
    setServiceError(null);

    return () => {
      // Cancel any ongoing operations on unmount (don't destroy - it's a singleton)
      voiceService.cancel();
    };
  }, [voiceService]);

  const startPulseAnimation = () => {
    if (reducedMotion) return;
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
    if (reducedMotion) return;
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



  const analyzeIntent = (text: string, language: string): VoiceIntent => {
    const lowerText = text.toLowerCase();

    // Order intent keywords by language
    const orderKeywords = {
      'en-US': ['order', 'buy', 'purchase', 'add to cart', 'i want', 'i need'],
      'hi-IN': ['ऑर्डर', 'खरीदना', 'चाहिए', 'लेना', 'मंगवाना'],
      'te-IN': ['ఆర్డర్', 'కొనాలి', 'కావాలి', 'తీసుకోవాలి'],
      'ta-IN': ['ஆர்டர்', 'வாங்க', 'வேண்டும்', 'கொள்ள'],
      'kn-IN': ['ಆರ್ಡರ್', 'ಖರೀದಿಸು', 'ಬೇಕು', 'ತೆಗೆದುಕೊಳ್ಳು'],
    };

    // Search intent keywords
    const searchKeywords = {
      'en-US': ['search', 'find', 'look for', 'show me', 'where is'],
      'hi-IN': ['खोजना', 'ढूंढना', 'दिखाओ', 'कहाँ है'],
      'te-IN': ['వెతకు', 'కనుగొను', 'చూపించు', 'ఎక్కడ ఉంది'],
      'ta-IN': ['தேடு', 'கண்டுபிடி', 'காட்டு', 'எங்கே இருக்கிறது'],
      'kn-IN': ['ಹುಡುಕು', 'ಕಂಡುಹಿಡಿ', 'ತೋರಿಸು', 'ಎಲ್ಲಿದೆ'],
    };

    const langOrderKeywords = orderKeywords[language as keyof typeof orderKeywords] || orderKeywords['en-US'];
    const langSearchKeywords = searchKeywords[language as keyof typeof searchKeywords] || searchKeywords['en-US'];

    // Check for order intent
    const hasOrderKeyword = langOrderKeywords.some(keyword => lowerText.includes(keyword));
    if (hasOrderKeyword) {
      // Extract product name and quantity
      const words = text.split(' ');
      const productName = words.slice(1).join(' '); // Assume product name comes after intent
      const quantityMatch = text.match(/(\d+)/);
      const quantity = quantityMatch ? parseInt(quantityMatch[1]) : 1;

      return {
        intent: 'order',
        confidence: 0.8,
        entities: { productName, quantity }
      };
    }

    // Check for search intent
    const hasSearchKeyword = langSearchKeywords.some(keyword => lowerText.includes(keyword));
    if (hasSearchKeyword) {
      return {
        intent: 'search',
        confidence: 0.8,
        entities: { productName: text }
      };
    }

    // Default to search
    return {
      intent: 'search',
      confidence: 0.6,
      entities: { productName: text }
    };
  };

  const startVoiceSearch = async () => {
    // Check for service errors first
    if (serviceError) {
      console.error('[VoiceSearch] Service error:', serviceError);
      Alert.alert('', vt.notAvailable, [{ text: vt.ok }]);
      return;
    }

    // Explain and ask for the microphone first; the recognizer would otherwise
    // fail with a cryptic permission error.
    if (Platform.OS !== 'web') {
      const mic = await ensureMicPermission();
      if (mic !== 'granted') {
        if (mic === 'blocked') {
          Alert.alert(
            translateNow('Allow microphone'),
            translateNow('Microphone is turned off for Dukaaon. Turn it on in Settings to search by voice.'),
            [
              { text: translateNow('Cancel'), style: 'cancel' },
              { text: translateNow('Open Settings'), onPress: openAppSettings },
            ]
          );
        }
        return;
      }
    }
    try {
      setIsModalVisible(true);
      setIsListening(true);
      setRecognizedText('');
      setTranslatedText('');
      setShowTranslation(false);
      setDetectedLanguages([]);
      setProcessingStep('Initializing...');
      startPulseAnimation();
      startWaveAnimation();

      if (Platform.OS === 'web' && SpeechRecognition) {
        // Use Web Speech API for web platform
        await startWebSpeechRecognition();
      } else {
        // Use React Native compatible approach
        await startReactNativeSpeechRecognition();
      }
    } catch (error) {
      console.error('Failed to start voice search:', error);
      setProcessingStep('Error occurred');

      const errorMessage = error instanceof Error ? error.message : 'Unknown error occurred';

      // Never show the raw error; the console has it.
      const unsupported = errorMessage.includes('Web Audio API') ||
        errorMessage.includes('AudioContext') ||
        errorMessage.includes('privAudioSource') ||
        errorMessage.includes('microphone');
      Alert.alert('', unsupported ? vt.notAvailable : vt.couldNotStart, [{ text: vt.ok }]);

      // Cleanup and reset state
      setTimeout(() => {
        cancelVoiceSearch();
      }, 2000);
    }
  };

  const startWebSpeechRecognition = async () => {
    if (!SpeechRecognition) {
      throw new Error('Speech recognition not available on this platform');
    }

    setProcessingStep('Starting web speech recognition...');

    try {
      // Configure speech recognition
      SpeechRecognition.startListening({
        continuous: true,
        interimResults: true,
        language: voiceLocale
      });

      setProcessingStep('Listening...');
      console.log('Web speech recognition started successfully');
    } catch (error) {
      console.error('Web speech recognition failed:', error);
      throw error;
    }
  };

  const startReactNativeSpeechRecognition = async (localeOverride?: string) => {
    setProcessingStep('Starting recording...');

    try {
      console.log('Using Native Device Speech Recognition...');
      // Start in the user's language (e.g. hi-IN), not always English.
      const language = localeOverride || voiceLocale;
      console.log('Starting speech recognition with language:', language);

      setProcessingStep('Listening... Speak now');

      // Start native speech recognition with callback
      const started = await voiceService.startListening(
        language,
        // onResult callback - called when speech is recognized
        (result) => {
          console.log('Speech result:', result);
          setRecognizedText(result.text);

          if (result.isFinal && result.text.trim()) {
            setProcessingStep('Processing result...');
            setIsListening(false);
            stopPulseAnimation();
            stopWaveAnimation();
            handleVoiceSearchResult(result.text);
          }
        },
        // onError callback
        (error) => {
          // Expected (silence, noise, "7/No match"): warn, so dev builds do not
          // show the raw error bar; the dialog already says "Could not hear you".
          console.warn('Speech recognition error:', error);
          setProcessingStep('Recognition failed');
          setIsListening(false);
          stopPulseAnimation();
          stopWaveAnimation();
        }
      );

      if (!started) {
        throw new Error('Failed to start speech recognition');
      }

      console.log('Speech recognition started successfully');

      // Set a timeout to automatically stop after 30 seconds
      setTimeout(() => {
        if (voiceService.isCurrentlyListening() && isListening) {
          console.log('Auto-stopping speech recognition after timeout');
          stopVoiceSearch();
        }
      }, 30000);

    } catch (error) {
      console.error('Failed to start speech recognition:', error);
      setProcessingStep('Failed to start');

      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      const isPermissionError = errorMessage.toLowerCase().includes('permission');

      Alert.alert(
        '',
        isPermissionError ? vt.micPermission : vt.couldNotStart,
        isPermissionError
          ? [
            { text: vt.cancel, onPress: () => cancelVoiceSearch(), style: 'cancel' },
            {
              text: vt.openSettings, onPress: () => {
                Linking.openSettings();
                cancelVoiceSearch();
              }
            }
          ]
          : [{ text: vt.ok, onPress: () => cancelVoiceSearch() }]
      );
    }
  };

  // Web Speech Recognition hook integration
  const webSpeechHook = Platform.OS === 'web' && useSpeechRecognition ? useSpeechRecognition() : null;

  useEffect(() => {
    if (Platform.OS === 'web' && webSpeechHook) {
      const { transcript, listening, resetTranscript } = webSpeechHook;

      if (transcript && transcript.trim()) {
        setRecognizedText(transcript);
        setProcessingStep('Processing speech...');

        // Process the final transcript when listening stops
        if (!listening && transcript) {
          processRecognizedText(transcript);
        }
      }

      setIsListening(listening);

      if (!listening && isListening) {
        // Speech recognition stopped
        stopPulseAnimation();
        stopWaveAnimation();
      }
    }
  }, [webSpeechHook?.transcript, webSpeechHook?.listening, isListening]);

  const processRecognizedText = async (text: string) => {
    try {
      console.log('Processing recognized text:', text);
      setProcessingStep('Analyzing language...');

      // Use our enhanced language detection service
      const enhancedDetection = await LanguageDetectionService.detectLanguage(text);

      setDetectedLanguages(enhancedDetection);

      if (enhancedDetection.length > 0) {
        const primaryLanguage = enhancedDetection[0];
        setSelectedLanguage(primaryLanguage.language);

        setProcessingStep('Analyzing intent...');

        // Analyze user intent
        const intent = analyzeIntent(text, primaryLanguage.language);
        console.log('Detected intent:', intent);

        // Handle translation if needed
        if (primaryLanguage.language !== 'en-US') {
          setProcessingStep('Translating...');
          try {
            const translatedResult = await translate(text, 'en');
            setTranslatedText(translatedResult);
            setShowTranslation(true);
          } catch (translationError) {
            console.error('Translation failed:', translationError);
            setShowTranslation(false);
          }
        }

        setProcessingStep('Complete!');

        // Execute the appropriate callback based on intent
        if (intent.intent === 'order' && onOrderResult && intent.entities.productName) {
          onOrderResult(
            intent.entities.productName,
            intent.entities.quantity,
            primaryLanguage.language
          );
        } else {
          onSearchResult(
            text,
            primaryLanguage.language,
            intent.intent,
            intent.entities
          );
        }

        // Auto-close modal after processing
        setTimeout(() => {
          setIsModalVisible(false);
          resetVoiceSearch();
        }, 2000);
      }
    } catch (error) {
      console.error('Error processing recognized text:', error);
      setProcessingStep('Processing failed');
      Alert.alert('', vt.couldNotUnderstand, [{ text: vt.ok }]);
    }
  };

  const resetVoiceSearch = () => {
    setRecognizedText('');
    setTranslatedText('');
    setShowTranslation(false);
    setDetectedLanguages([]);
    setSelectedLanguage('en-US');
    setProcessingStep('');
    setIsListening(false);
    stopPulseAnimation();
  };

  const stopVoiceSearch = async () => {
    if (Platform.OS === 'web' && SpeechRecognition) {
      try {
        SpeechRecognition.stopListening();
        console.log('Web speech recognition stopped');
      } catch (error) {
        console.error('Error stopping web speech recognition:', error);
      }
    } else if (voiceService.isCurrentlyListening()) {
      // Stop native speech recognition (results are handled by callback)
      setProcessingStep('Stopping...');
      setIsListening(false);
      stopPulseAnimation();
      stopWaveAnimation();

      try {
        const finalText = await voiceService.stopListening();

        if (finalText && finalText.trim()) {
          setProcessingStep('Processing result...');
          console.log('Final transcription:', finalText);
          setRecognizedText(finalText);
          await handleVoiceSearchResult(finalText);
        } else if (!recognizedText) {
          console.warn('No speech recognized');
          setProcessingStep('No speech recognized');
        }
      } catch (error) {
        console.error('Error stopping speech recognition:', error);
        setProcessingStep('Processing failed');
        Alert.alert('', vt.couldNotUnderstand, [{ text: vt.ok }]);
      }
    }

    setIsListening(false);
    stopPulseAnimation();
    stopWaveAnimation();

    setTimeout(() => {
      setIsModalVisible(false);
      setRecognizedText('');
      setDetectedLanguages([]);
      setSelectedLanguage('');
      setProcessingStep('');
    }, 1500);
  };

  const processVoiceResult = async (text: string, detectedLang: string) => {
    try {
      setProcessingStep('Processing language...');

      // Translate to English if needed for better search results
      let translatedText = text;
      if (detectedLang !== 'en') {
        try {
          translatedText = await translate(text, 'en');
        } catch (error) {
          console.error('Translation failed:', error);
        }
      }

      console.log('Translation result:', { originalText: text, translatedText, language: detectedLang });

      // Update UI with translation if needed
      if (detectedLang !== 'en' && translatedText !== text) {
        setTranslatedText(translatedText);
        setShowTranslation(true);
      } else {
        setShowTranslation(false);
      }

      // Analyze intent using both original and translated text
      const voiceIntent = analyzeIntent(text, detectedLang);

      setProcessingStep('Understanding request...');

      // Use translated text for search if available, otherwise use original
      const searchText = translatedText || text;

      // Enhanced entities with translation info
      const enhancedEntities = {
        ...voiceIntent.entities,
        originalText: text,
        translatedText: translatedText || text,
        searchQuery: searchText,
        detectedLanguage: detectedLang,
        translationConfidence: detectedLang !== 'en' ? 0.9 : 1.0
      };

      // Handle different intents
      switch (voiceIntent.intent) {
        case 'order':
          if (onOrderResult && voiceIntent.entities.productName) {
            // Use translated product name for better matching
            const productName = detectedLang !== 'en' ?
              translatedText : voiceIntent.entities.productName;

            onOrderResult(
              productName,
              voiceIntent.entities.quantity,
              detectedLang
            );
          } else {
            onSearchResult(searchText, detectedLang, 'order', enhancedEntities);
          }
          break;

        case 'search':
        default:
          onSearchResult(searchText, detectedLang, voiceIntent.intent, enhancedEntities);
          break;
      }

      setProcessingStep('Complete!');
    } catch (error) {
      console.error('Error processing voice result:', error);
      Alert.alert('', vt.couldNotUnderstand, [{ text: vt.ok }]);
    }
  };

  const handleVoiceSearchResult = async (recognizedText: string) => {
    try {
      setProcessingStep('Processing voice command...');

      // Detect language if not already detected
      if (detectedLanguages.length === 0) {
        const detected = await LanguageDetectionService.detectLanguage(recognizedText);
        setDetectedLanguages(detected);

        if (detected.length > 0) {
          setSelectedLanguage(detected[0].language);
        }
      }

      // Translate if needed
      let finalText = recognizedText;
      const primaryLang = detectedLanguages[0];
      if (primaryLang && primaryLang.language !== 'en-US' && primaryLang.confidence > 0.7) {
        setProcessingStep('Translating...');
        try {
          const translated = await translate(recognizedText, 'en');
          setTranslatedText(translated);
          setShowTranslation(true);
          finalText = translated;
        } catch (error) {
          console.error('Translation failed:', error);
          finalText = recognizedText; // Fallback to original text
        }
      }

      setProcessingStep('Executing search...');

      // Trigger the appropriate callback with correct parameters
      if (onSearchResult) {
        onSearchResult(
          finalText,
          primaryLang?.language || 'en-US',
          'search',
          {
            originalText: recognizedText,
            translatedText: finalText,
            confidence: primaryLang?.confidence || 1.0
          }
        );
      }

      // Auto-close after successful processing
      setTimeout(() => {
        cancelVoiceSearch();
      }, 1500);

    } catch (error) {
      console.error('Error handling voice search result:', error);
      setProcessingStep('Processing failed');
      Alert.alert('', vt.couldNotUnderstand, [{ text: vt.ok, onPress: () => cancelVoiceSearch() }]);
    }
  };

  // Switch the recognition language. If we are listening, restart in the new one.
  const changeVoiceLanguage = async (locale: string) => {
    setVoiceLocale(locale);
    setShowLanguagePicker(false);
    if (Platform.OS !== 'web' && isListening) {
      try {
        await voiceService.cancel();
      } catch (error) {
        console.log('Error restarting speech recognition:', error);
      }
      setRecognizedText('');
      startReactNativeSpeechRecognition(locale).catch((err) =>
        console.error('Failed to restart speech recognition:', err)
      );
    }
  };

  // After "Could not hear you" the dialog offered only Cancel; let people speak again.
  const failedStatus = processingStep ? statusKeyFor(processingStep) : null;
  const canRetry =
    !isListening && (failedStatus === 'couldNotHear' || failedStatus === 'didNotHear' || failedStatus === 'couldNotUnderstand');

  // The old recognizer can still report a late error ("11/Didn't understand")
  // just after a restart, which flipped the dialog back to "Could not hear you"
  // while the mic was listening. Shut it down and let that event pass first.
  const retryVoiceSearch = async () => {
    if (Platform.OS !== 'web') {
      try {
        await voiceService.cancel();
      } catch (error) {
        console.log('Error cancelling before retry:', error);
      }
      await new Promise((resolve) => setTimeout(resolve, 600));
    }
    await startVoiceSearch();
  };

  const cancelVoiceSearch = async () => {
    if (Platform.OS === 'web' && SpeechRecognition) {
      try {
        SpeechRecognition.abortListening();
        if (webSpeechHook?.resetTranscript) {
          webSpeechHook.resetTranscript();
        }
      } catch (error) {
        console.error('Error canceling web speech recognition:', error);
      }
    } else if (voiceService.isCurrentlyListening()) {
      // Cancel any ongoing speech recognition
      try {
        await voiceService.cancel();
        console.log('Speech recognition cancelled');
      } catch (error) {
        console.log('Error cancelling speech recognition:', error);
      }
    }

    setIsModalVisible(false);
    setIsListening(false);
    resetVoiceSearch();
    stopPulseAnimation();
    stopWaveAnimation();
  };

  return (
    <>
      <TouchableOpacity
        style={[compact ? styles.compactVoiceButton : styles.voiceButton, style]}
        // Stays tappable when voice is unavailable: startVoiceSearch explains
        // why and asks the user to type instead.
        onPress={startVoiceSearch}
        accessibilityRole="button"
        accessibilityLabel={vt.searchByVoice}
        accessibilityHint={serviceError ? vt.notAvailable : undefined}
        hitSlop={hitSlop}
      >
        <MaterialCommunityIcons
          name={serviceError ? 'microphone-off' : 'microphone-outline'}
          size={24}
          color={serviceError ? "#6E5A52" : (compact ? (iconColor ?? "#424242") : "#FFFFFF")}
        />
        {!compact && (
          <Text style={[styles.buttonText, serviceError && styles.disabledText]}>
            {placeholder}
          </Text>
        )}
      </TouchableOpacity>

      <Modal
        visible={isModalVisible}
        transparent={true}
        animationType="fade"
        onRequestClose={cancelVoiceSearch}
      >
        <View style={styles.modalOverlay}>
          <Card style={styles.modalCard}>
            <Card.Content style={styles.modalContent}>
              {/* Microphone Animation */}
              <View style={styles.micContainer}>
                <Animated.View
                  style={[
                    styles.micButton,
                    {
                      transform: [{ scale: pulseAnimation }],
                      backgroundColor: isListening ? SF.awning : SF.wash,
                    },
                  ]}
                >
                  <MaterialCommunityIcons
                    name={isListening ? 'microphone-outline' : 'microphone-off'}
                    size={32}
                    color={isListening ? SF.paper : SF.ink2}
                  />
                </Animated.View>

                {/* Wave Animation */}
                {isListening && (
                  <Animated.View
                    style={[
                      styles.waveCircle,
                      {
                        opacity: waveAnimation.interpolate({
                          inputRange: [0, 1],
                          outputRange: [0.7, 0],
                        }),
                        transform: [
                          {
                            scale: waveAnimation.interpolate({
                              inputRange: [0, 1],
                              outputRange: [1, 2],
                            }),
                          },
                        ],
                      },
                    ]}
                  />
                )}
              </View>

              {/* Status Text */}
              <Text style={styles.statusText}>
                {processingStep ? vt[statusKeyFor(processingStep)] : isListening ? vt.listening : vt.tapToSpeak}
              </Text>

              {/* Recognition language (starts in the app language; tap to change) */}
              <Pressable
                style={styles.voiceLangChip}
                onPress={() => setShowLanguagePicker((v) => !v)}
                accessibilityRole="button"
                accessibilityLabel={`${vt.speakingIn} ${VOICE_LANGUAGES.find((l) => l.code === voiceLocale)?.label || ''}. ${vt.change}`}
              >
                <Ionicons name="language" size={20} color="#9A4800" />
                <Text style={styles.voiceLangChipText}>
                  {vt.speakingIn}: {VOICE_LANGUAGES.find((l) => l.code === voiceLocale)?.label || 'English'}
                </Text>
                <Ionicons name={showLanguagePicker ? 'chevron-up' : 'chevron-down'} size={20} color="#9A4800" />
              </Pressable>
              {showLanguagePicker && (
                <View style={styles.voiceLangList}>
                  {VOICE_LANGUAGES.map((lang) => {
                    const active = lang.code === voiceLocale;
                    return (
                      <Pressable
                        key={lang.code}
                        onPress={() => changeVoiceLanguage(lang.code)}
                        style={[styles.voiceLangOption, active && styles.voiceLangOptionActive]}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                      >
                        <Text style={[styles.voiceLangOptionText, active && styles.voiceLangOptionTextActive]}>
                          {lang.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              )}

              {/* Transcription */}
              {(recognizedText || isListening) && (
                <View style={styles.transcriptionContainer}>
                  <Text style={styles.transcriptionLabel}>
                    {vt.youSaid}
                  </Text>
                  <View style={[styles.textContainer, isListening && styles.listeningContainer]}>
                    <Text style={[styles.recognizedText, isListening && styles.listeningText]}>
                      {recognizedText || ''}
                    </Text>
                    {isListening && !recognizedText && (
                      <Text style={styles.hintText}>{vt.speakClearly}</Text>
                    )}
                  </View>
                </View>
              )}

              {/* Translation */}
              {showTranslation && translatedText && (
                <View style={styles.translationContainer}>
                  <Text style={styles.translationLabel}>{vt.inEnglish}</Text>
                  <View style={styles.textContainer}>
                    <Text style={styles.translatedText}>
                      {translatedText}
                    </Text>

                  </View>
                </View>
              )}

              {/* Detected Languages */}
              {detectedLanguages.length > 0 && (
                <View style={styles.languageContainer}>
                  <Text style={styles.languageLabel}>{vt.language}</Text>
                  {detectedLanguages.map((lang, index) => (
                    <Chip
                      key={index}
                      style={styles.languageChip}
                      textStyle={styles.languageChipText}
                    >
                      {lang.displayName}
                    </Chip>
                  ))}
                </View>
              )}

              {/* Processing Indicator */}
              {isProcessing && (
                <View style={styles.processingContainer}>
                  <ActivityIndicator size="small" color={SF.awning} />
                </View>
              )}

              {/* Action Buttons */}
              <View style={styles.buttonContainer}>
                <Button
                  mode="outlined"
                  onPress={cancelVoiceSearch}
                  style={styles.cancelButton}
                  contentStyle={styles.modalButtonContent}
                  labelStyle={styles.modalButtonLabel}
                  textColor="#9A4800"
                >
                  {vt.cancel}
                </Button>
                {canRetry && (
                  <Button
                    mode="contained"
                    onPress={retryVoiceSearch}
                    style={styles.stopButton}
                    contentStyle={styles.modalButtonContent}
                    labelStyle={styles.modalButtonLabel}
                    buttonColor="#B35400"
                    icon="microphone"
                  >
                    {vt.tryAgain}
                  </Button>
                )}
                {isListening && (
                  <Button
                    mode="contained"
                    onPress={stopVoiceSearch}
                    style={styles.stopButton}
                    contentStyle={styles.modalButtonContent}
                    labelStyle={styles.modalButtonLabel}
                    buttonColor="#B35400"
                  >
                    {vt.stop}
                  </Button>
                )}
              </View>
            </Card.Content>
          </Card>
        </View>
      </Modal>
    </>
  );
};

const styles = StyleSheet.create({
  voiceLangChip: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'center',
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: 22,
    borderWidth: 1.5,
    borderColor: '#9A4800',
    backgroundColor: '#FFF1E3',
    gap: 6,
    marginBottom: 8,
  },
  voiceLangChipText: {
    fontSize: 15,
    fontWeight: '700',
    color: '#9A4800',
  },
  voiceLangList: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 8,
    marginBottom: 12,
  },
  voiceLangOption: {
    minHeight: 44,
    minWidth: 72,
    paddingHorizontal: 12,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: '#BDBDBD',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
  },
  voiceLangOptionActive: {
    backgroundColor: '#B35400',
    borderColor: '#B35400',
  },
  voiceLangOptionText: {
    fontSize: 15,
    color: '#1A1A1A',
  },
  voiceLangOptionTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  modalButtonContent: {
    minHeight: 48,
  },
  modalButtonLabel: {
    fontSize: 16,
    fontWeight: '700',
  },
  voiceButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#C43A00',
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderWidth: 0,
    elevation: 2,
    shadowColor: '#000',
    shadowOffset: {
      width: 0,
      height: 2,
    },
    shadowOpacity: 0.1,
    shadowRadius: 3.84,
  },
  compactVoiceButton: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 24,
    width: 48,
    height: 48,
    borderWidth: 1,
    borderColor: '#E0E0E0',
    elevation: 2,
    shadowColor: '#000',
    shadowOffset: {
      width: 0,
      height: 2,
    },
    shadowOpacity: 0.1,
    shadowRadius: 3.84,
  },
  buttonText: {
    marginLeft: 8,
    fontSize: 16,
    color: '#FFFFFF',
    fontWeight: '500',
  },
  disabledText: {
    color: '#ccc',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  modalCard: {
    width: width * 0.9,
    maxWidth: 400,
    borderRadius: 16,
    elevation: 8,
  },
  modalContent: {
    alignItems: 'center',
    padding: 24,
  },
  micContainer: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 24,
  },
  micButton: {
    width: 80,
    height: 80,
    borderRadius: 40,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 4,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    shadowRadius: 4,
  },
  waveCircle: {
    position: 'absolute',
    width: 80,
    height: 80,
    borderRadius: 40,
    borderWidth: 2,
    borderColor: SF.awning,
  },
  statusText: {
    fontSize: 18,
    fontWeight: '600',
    color: '#333',
    marginBottom: 16,
    textAlign: 'center',
  },
  transcriptionContainer: {
    width: '100%',
    marginBottom: 16,
  },
  transcriptionLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: '#1A1A1A',
    marginBottom: 8,
    textAlign: 'left',
  },
  translationContainer: {
    width: '100%',
    marginBottom: 16,
  },
  translationLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: '#4CAF50',
    marginBottom: 8,
    textAlign: 'left',
  },
  translatedText: {
    fontSize: 16,
    color: '#333',
    textAlign: 'left',
    lineHeight: 24,
    fontWeight: '500',
  },
  translationNote: {
    fontSize: 12,
    color: '#4CAF50',
    fontStyle: 'italic',
    marginTop: 8,
    textAlign: 'center',
  },
  textContainer: {
    backgroundColor: '#f8f9fa',
    borderRadius: 12,
    padding: 16,
    width: '100%',
    minHeight: 50,
    borderLeftWidth: 3,
    borderLeftColor: SF.awning,
  },
  recognizedText: {
    fontSize: 16,
    color: '#333',
    textAlign: 'left',
    lineHeight: 24,
    fontStyle: 'normal',
  },
  listeningContainer: {
    borderLeftColor: '#4CAF50',
    backgroundColor: '#f8fff8',
  },
  listeningText: {
    color: '#2E7D32',
    fontWeight: '500',
  },
  hintText: {
    fontSize: 14,
    color: '#555555',
    fontStyle: 'italic',
    marginTop: 4,
    textAlign: 'center',
  },
  languageContainer: {
    alignItems: 'center',
    marginBottom: 16,
  },
  languageLabel: {
    fontSize: 14,
    color: '#555555',
    marginBottom: 8,
  },
  languageChip: {
    backgroundColor: '#e3f2fd',
    marginBottom: 4,
  },
  languageChipText: {
    fontSize: 14,
    color: '#1976d2',
  },
  processingContainer: {
    marginBottom: 16,
  },
  buttonContainer: {
    flexDirection: 'row',
    gap: 12,
    width: '100%',
  },
  cancelButton: {
    flex: 1,
    borderColor: '#dc3545',
  },
  stopButton: {
    flex: 1,
    backgroundColor: SF.awning,
  },
});

export default EnhancedVoiceSearch;
