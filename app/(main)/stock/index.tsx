import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { View, Text, StyleSheet, ScrollView, Image, Alert, Pressable, ActivityIndicator, RefreshControl, BackHandler, Dimensions } from 'react-native';
import { Portal, Snackbar } from 'react-native-paper';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import * as ImageManipulator from 'expo-image-manipulator';
import { useRouter } from 'expo-router';
import { useFocusEffect } from '@react-navigation/native';
import { supabase } from '../../../services/supabase/supabase';
import { useAuthStore } from '../../../store/auth';
import { decode } from 'base64-arraybuffer';
import { SharedProduct } from '../../../types/stock';
import * as Location from 'expo-location';
import { requestLocationWithFallbacks } from '../../../utils/location';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLanguage } from '../../../contexts/LanguageContext';
import { translationService } from '../../../services/translationService';
import { translateArrayFields } from '../../../utils/translationUtils';
import { useEdgeToEdge, getSafeAreaStyles } from '../../../utils/android15EdgeToEdge';
import { GooglePlacesAutocomplete } from '../../../components/common/GooglePlacesAutocomplete';
import { SystemStatusBar } from '../../../components/SystemStatusBar';
import { RADIUS, SF, SPACE, TYPE } from '../../../constants/shopfront';
import { DisplayText } from '../../../components/shopfront/DisplayText';
import { tapHaptic } from '../../../utils/haptics';
import {
  FormField,
  NAV_CLEARANCE,
  PrimaryButton,
  ROW_RIPPLE,
  SecondaryButton,
  ShopHeader,
} from '../../../components/settings/AccountUI';

import {
  calculateDeliveryDistance,
  calculateDeliveryFee as calculateDeliveryFeeUtil,
  extractCoordinatesFromGoogleMapsUrl,
  debugCoordinateExtraction
} from '../../../utils/distanceCalculation';

interface ProductForm {
  name: string;
  brand: string;
  category: string;
  subCategory: string;
  units: string;
  price: string;
  image: {
    uri: string;
    base64: string;
  } | null;
  description: string;
}

// Colours come from constants/shopfront (SF).

export default function StockSharing() {
  const router = useRouter();
  const user = useAuthStore(state => state.user);
  const { currentLanguage } = useLanguage();
  const { insets } = useEdgeToEdge({ statusBarStyle: 'dark' });

  // Original texts for translation
  const originalTexts = {
    stockSharing: 'Stock Sharing',
    deliveryService: 'Delivery Service',
    shareYourStock: 'Share Stock',
    shareYourExcessStock: 'Share Your Excess Stock',
    deliverToCustomers: 'Deliver to Customers',
    yourSharedProducts: 'Your Shared Products',
    addProduct: 'Add New Product',
    productName: 'Product Name',
    brand: 'Brand',
    category: 'Category',
    subCategory: 'Sub Category',
    subcategory: 'Sub Category',
    units: 'Units',
    price: 'Price (₹)',
    description: 'Description',
    selectImage: 'Select Product Image',
    shareProduct: 'Share Now',
    edit: 'Edit',
    delete: 'Delete',
    startSharing: 'Start Sharing',
    noProductsShared: 'No products shared yet',
    startSharingDescription: 'Share your products with nearby customers and grow your business.',
    loading: 'Loading...',
    submitting: 'Submitting...',
    updating: 'Updating...',
    deleting: 'Deleting...',
    selectCategory: 'Category',
    selectSubCategory: 'Sub Category',
    enterProductName: 'Enter product name',
    enterBrand: 'Brand Name',
    enterUnits: 'e.g. 5 kg, 10 pcs',
    enterPrice: '0.00',
    enterDescription: 'Product details...',
    imageRequired: 'Please select an image',
    allFieldsRequired: 'Please fill all required fields',
    productSharedSuccess: 'Product shared successfully!',
    productUpdatedSuccess: 'Product updated successfully!',
    productDeletedSuccess: 'Product deleted successfully!',
    errorOccurred: 'An error occurred',
    deleteConfirmTitle: 'Delete Product',
    deleteConfirmMessage: 'Are you sure you want to delete this product?',
    cancel: 'Cancel',
    confirm: 'Confirm',
    nearbyStock: 'Nearby Stock',
    mySharedProducts: 'My Shared Products',
    shareStock: 'Share',
    selectTabToViewContent: 'Select a tab above to view content',

    // Customer and delivery related
    customerDetails: 'Customer Details',
    customerName: 'Customer Name',
    customerNameRequired: 'Customer name is required',
    customerPhoneRequired: 'Customer phone is required',
    phone: 'Phone',
    manualAddress: 'Manual Address',

    // Product related
    brandOptional: 'Brand (Optional)',
    unitsAvailable: 'Units Available',
    pricePerUnit: 'Price per Unit (₹)',
    descriptionOptional: 'Description (Optional)',
    updateProduct: 'Update Product',
    tapToAddImage: 'Tap to add image',
    productNameRequired: 'Product name is required',
    validQuantityRequired: 'Valid quantity is required',
    validPriceRequired: 'Valid price is required',

    // Product display
    notSpecified: 'Not Specified',
    availableUnits: 'Available Units',
    kmAway: 'km away',
    distance: 'Distance',
    seller: 'Seller',

    // Loading and status messages
    loadingYourSharedProducts: 'Loading your shared products...',
    noSharedProductsYet: 'No shared products yet',
    shareYourFirstProduct: 'Share your first product',
    nearbyAvailableStock: 'Nearby Available Stock',
    locationAccessRequired: 'Location access required to show nearby stock',
    noNearbyStockAvailable: 'No nearby stock available',

    // Actions
    contactSeller: 'Contact Seller',
    deliveryBookedSuccessfully: 'Delivery booked successfully',
    failedToBookDelivery: 'Failed to book delivery',

    // Categories
    'categories.groceries': 'Groceries',
    'categories.personal_care': 'Personal Care',
    'categories.household': 'Household',
    'categories.beverages': 'Beverages',
    'categories.snacks': 'Snacks',
    'categories.rice_grains': 'Rice & Grains',
    'categories.oil_ghee': 'Oil & Ghee',
    'categories.spices': 'Spices',
    'categories.hair_care': 'Hair Care',
    'categories.skin_care': 'Skin Care',
    'categories.oral_care': 'Oral Care',
    'categories.cleaning': 'Cleaning',
    'categories.kitchen': 'Kitchen',
    'categories.bathroom': 'Bathroom',
    'categories.tea_coffee': 'Tea & Coffee',
    'categories.soft_drinks': 'Soft Drinks',
    'categories.juices': 'Juices',
    'categories.chips': 'Chips',
    'categories.biscuits': 'Biscuits',
    'categories.sweets': 'Sweets',

    // Alert messages
    permissionDenied: 'Permission denied',
    locationPermissionRequired: 'Location permission is required to find nearby stock',
    permissionRequired: 'Permission Required',
    cameraRollPermissionsNeeded: 'Sorry, we need camera roll permissions to upload images.',
    error: 'Error',
    failedToPickImage: 'Failed to pick image. Please try again.',
    validUnitsRequired: 'Valid units are required',
    categoryRequired: 'Category is required',
    couldNotGetLocationCoordinates: 'Could not get location coordinates for this place',
    manualAddressRequired: 'Manual address is required',
    smartAddressRequired: 'Smart address (location search) is required',
    contactSellerMessage: 'Would you like to contact the seller about "[PRODUCT_NAME]"?',
    contact: 'Contact',
    addressDetails: 'Address Details',
    smartAddressSearch: 'Smart Address Search',
    smartAddressPlaceholder: 'Search address or paste Google Maps link',
    manualAddressPlaceholder: 'Type the complete address manually (for delivery partner reference)',
    distanceLabel: 'Distance',
    addressNote: 'Both smart search and manual address are required. Smart address is used for distance calculation and delivery fee, while manual address serves as backup reference for delivery partners.',
    deliveryOptions: 'Delivery Options',
    vehicleType: 'Vehicle Type',
    twoWheeler: '2-Wheeler',
    threeWheeler: '3-Wheeler',
    fourWheeler: '4-Wheeler',
    paymentMethod: 'Payment Method',
    cashOnDelivery: 'Cash on Delivery',
    prepaid: 'Prepaid',
    deliveryInstructionsOptional: 'Delivery Instructions (Optional)',
    productDetails: 'Product Details',
    failedToSelectImage: 'Failed to select image',
    failedToShareProduct: 'Could not share the product. Please try again.',
    failedToDeleteProduct: 'Failed to delete product',
    noDescription: 'No description available'
  };

  const [translations, setTranslations] = useState(originalTexts);

  // Load translations when language changes
  useEffect(() => {
    const loadTranslations = async () => {
      try {
        console.log('[StockSharing] Loading translations for language:', currentLanguage);

        if (currentLanguage === 'en') {
          setTranslations(originalTexts);
          return;
        }

        // One batched request for all strings (bundled/cached ones are not sent).
        const keys = Object.keys(originalTexts) as (keyof typeof originalTexts)[];
        const results = await translationService.translateBatch(
          keys.map((key) => originalTexts[key]),
          currentLanguage
        );
        const newTranslations = Object.fromEntries(
          keys.map((key, i) => [key, results[i]?.translatedText || originalTexts[key]])
        ) as typeof originalTexts;
        setTranslations(newTranslations);
      } catch (error) {
        console.error('[StockSharing] Error loading translations:', error);
        setTranslations(originalTexts); // Fallback to original texts
      }
    };

    loadTranslations();
  }, [currentLanguage]);

  // Create a synchronous translation function for UI text
  const t = (key: string) => {
    const fallbackTranslations: Record<string, string> = {
      phone: 'Phone Number',
      manualAddress: 'Enter address manually',
      name: 'Product Name',
      quantity: 'Quantity',
      shareStock: 'Share Stock',
      nearbyStock: 'Nearby Stock',
      mySharedProducts: 'My Shared Products',
      selectTabToViewContent: 'Select a tab above to view content'
    };

    return translations[key] || fallbackTranslations[key] || key;
  };

  // Define categories and subcategories inside the component to access translation function
  // State for categories and subcategories
  const [categories, setCategories] = useState<Array<{ label: string; value: string }>>([]);
  const [subCategories, setSubCategories] = useState<Record<string, Array<{ label: string; value: string }>>>({});

  // Initialize categories and subcategories with translations
  useEffect(() => {
    const initializeCategories = () => {
      const translatedCategories = [
        { label: t('categories.groceries'), value: 'groceries' },
        { label: t('categories.personal_care'), value: 'personal-care' },
        { label: t('categories.household'), value: 'household' },
        { label: t('categories.beverages'), value: 'beverages' },
        { label: t('categories.snacks'), value: 'snacks' },
      ];

      const translatedSubCategories = {
        groceries: [
          { label: t('categories.rice_grains'), value: 'rice-grains' },
          { label: t('categories.oil_ghee'), value: 'oil-ghee' },
          { label: t('categories.spices'), value: 'spices' },
        ],
        'personal-care': [
          { label: t('categories.hair_care'), value: 'hair-care' },
          { label: t('categories.skin_care'), value: 'skin-care' },
          { label: t('categories.oral_care'), value: 'oral-care' },
        ],
        household: [
          { label: t('categories.cleaning'), value: 'cleaning' },
          { label: t('categories.kitchen'), value: 'kitchen' },
          { label: t('categories.bathroom'), value: 'bathroom' },
        ],
        beverages: [
          { label: t('categories.tea_coffee'), value: 'tea-coffee' },
          { label: t('categories.soft_drinks'), value: 'soft-drinks' },
          { label: t('categories.juices'), value: 'juices' },
        ],
        snacks: [
          { label: t('categories.chips'), value: 'chips' },
          { label: t('categories.biscuits'), value: 'biscuits' },
          { label: t('categories.sweets'), value: 'sweets' },
        ],
      };

      setCategories(translatedCategories);
      setSubCategories(translatedSubCategories);
    };

    initializeCategories();
  }, [currentLanguage]);
  const [activeTab, setActiveTab] = useState<'share' | 'nearby' | 'delivery' | null>('share');
  const [translatedSharedProducts, setTranslatedSharedProducts] = useState<SharedProduct[]>([]);
  const [translatedNearbyProducts, setTranslatedNearbyProducts] = useState<SharedProduct[]>([]);
  const [form, setForm] = useState<ProductForm>({
    name: '',
    brand: '',
    category: '',
    subCategory: '',
    units: '',
    price: '',
    image: null,
    description: '',
  });
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [snackbarVisible, setSnackbarVisible] = useState(false);
  const [snackbarMessage, setSnackbarMessage] = useState('');
  const [menuVisible, setMenuVisible] = useState(false);
  const [sharedProducts, setSharedProducts] = useState<SharedProduct[]>([]);
  const [nearbyProducts, setNearbyProducts] = useState<SharedProduct[]>([]);
  const [userLocation, setUserLocation] = useState<{ latitude: number, longitude: number } | null>(null);
  const [editingProductId, setEditingProductId] = useState<string | null>(null);
  const [showSharedProducts, setShowSharedProducts] = useState(false);
  const [showingSharedTab, setShowingSharedTab] = useState(false);
  const [showFormContent, setShowFormContent] = useState(false);
  const [deliveryForm, setDeliveryForm] = useState({
    customerName: '',
    customerPhone: '',
    customerAddress: '',
    manualAddress: '',
    smartAddress: '',
    deliveryInstructions: '',
    productName: '',
    quantity: '',
    pricePerUnit: '',
    vehicleType: '2wheeler' as '2wheeler' | '3wheeler' | '4wheeler',
    paymentMethod: 'cod' as 'cod' | 'prepaid',
    googleMapsUrl: '',
    deliveryLocation: null as { lat: number; lng: number } | null,
    distance: 0
  });

  useEffect(() => {
    fetchUserLocation();
    fetchSharedProducts();
  }, []);

  // Back on the Stock tab: normal pop (tabs sit on top of Home), or Home when
  // opened with nothing underneath. Only while this screen is focused, so it
  // never hijacks Back on a screen opened on top of Stock.
  useFocusEffect(
    useCallback(() => {
      const backHandler = BackHandler.addEventListener('hardwareBackPress', () => {
        if (router.canGoBack()) return false;
        router.replace('/(main)/home');
        return true;
      });
      return () => backHandler.remove();
    }, [router])
  );

  const fetchUserLocation = async () => {
    try {
      // First try to get retailer's location from profiles table
      const { data: profileData, error: profileError } = await supabase
        .from('profiles')
        .select('latitude, longitude')
        .eq('id', user?.id)
        .single();

      if (!profileError && profileData && profileData.latitude && profileData.longitude) {
        console.log('Got retailer location from profiles table:', profileData);
        setUserLocation({
          latitude: Number(profileData.latitude),
          longitude: Number(profileData.longitude)
        });
        return;
      }

      // Fallback to device location if profile location not available
      const coords = await requestLocationWithFallbacks({ maximumAge: 60000 });
      if (coords) {
        setUserLocation({
          latitude: coords.latitude,
          longitude: coords.longitude
        });
      }
    } catch (error) {
      console.error('Error getting location:', error);
    }
  };

  const fetchSharedProducts = async () => {
    try {
      setLoading(true);

      // Fetch products shared by the current user - using the correct table structure
      const { data: userProducts, error: userError } = await supabase
        .from('shared_stock')
        .select('*')
        .eq('user_id', user.id);

      if (userError) {
        console.error('Error fetching shared products:', userError);
        // If there's an error, just set an empty array
        setSharedProducts([]);
        setTranslatedSharedProducts([]);
      } else {
        const products = userProducts || [];
        setSharedProducts(products);

        // Translate product data
        if (products.length > 0) {
          const translated = await translateArrayFields(
            products,
            ['name', 'brand', 'description'],
            currentLanguage
          );
          setTranslatedSharedProducts(translated);
        } else {
          setTranslatedSharedProducts([]);
        }
      }

      // Fetch nearby products if location is available
      if (userLocation) {
        // Fetch all available products from other users
        const { data: nearby, error: nearbyError } = await supabase
          .from('shared_stock')
          .select('*')
          .neq('user_id', user.id)
          .eq('is_available', true);

        if (nearbyError) {
          console.error('Error fetching nearby products:', nearbyError);
          setNearbyProducts([]);
          setTranslatedNearbyProducts([]);
        } else {
          // Calculate distances client-side
          const productsWithDistance = (nearby || []).map(product => {
            if (product?.latitude && product?.longitude && userLocation) {
              const distance = calculateDistance(
                userLocation.latitude,
                userLocation.longitude,
                product.latitude,
                product.longitude
              );
              return { ...product, distance };
            }
            return { ...product, distance: null };
          });

          // Sort by distance
          const sortedProducts = productsWithDistance.sort((a, b) => {
            if (a.distance === null) return 1;
            if (b.distance === null) return -1;
            return a.distance - b.distance;
          });

          setNearbyProducts(sortedProducts);

          // Translate nearby product data
          if (sortedProducts.length > 0) {
            const translatedNearby = await translateArrayFields(
              sortedProducts,
              ['name', 'brand', 'description'],
              currentLanguage
            );
            setTranslatedNearbyProducts(translatedNearby);
          } else {
            setTranslatedNearbyProducts([]);
          }
        }
      }
    } catch (error) {
      console.error('Error in fetchSharedProducts:', error);
      // Set empty arrays to prevent UI errors
      setSharedProducts([]);
      setNearbyProducts([]);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  const calculateDistance = (lat1: number, lon1: number, lat2: number, lon2: number) => {
    const R = 6371; // Radius of the earth in km
    const dLat = deg2rad(lat2 - lat1);
    const dLon = deg2rad(lon2 - lon1);
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(deg2rad(lat1)) * Math.cos(deg2rad(lat2)) *
      Math.sin(dLon / 2) * Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    const distance = R * c; // Distance in km
    return distance;
  };

  const deg2rad = (deg: number) => {
    return deg * (Math.PI / 180);
  };

  const handleRefresh = () => {
    setRefreshing(true);
    fetchSharedProducts();
  };

  const pickImage = async () => {
    try {
      // Request permissions
      const permissionResult = await ImagePicker.requestMediaLibraryPermissionsAsync();

      if (permissionResult.granted === false) {
        Alert.alert(translations.permissionRequired, translations.cameraRollPermissionsNeeded);
        return;
      }

      // Launch image picker
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsEditing: true,
        aspect: [4, 3],
        quality: 0.8,
      });

      if (!result.canceled && result.assets[0]) {
        const asset = result.assets[0];

        // Resize image using ImageManipulator
        const manipulatedImage = await ImageManipulator.manipulateAsync(
          asset.uri,
          [{ resize: { width: 2000, height: 2000 } }],
          { compress: 0.8, format: ImageManipulator.SaveFormat.JPEG, base64: true }
        );

        setForm({ ...form, image: manipulatedImage.base64 || '' });
      }
    } catch (error) {
      console.error('Error picking image:', error);
      Alert.alert(translations.error, translations.failedToPickImage);
    }
  };

  const handleSelectImage = async () => {
    try {
      // Request permissions
      const permissionResult = await ImagePicker.requestMediaLibraryPermissionsAsync();

      if (permissionResult.granted === false) {
        Alert.alert(translations.permissionRequired, translations.cameraRollPermissionsNeeded);
        return;
      }

      // Launch image picker
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsEditing: true,
        aspect: [4, 3],
        quality: 0.8,
      });

      if (!result.canceled && result.assets[0]) {
        const asset = result.assets[0];

        // Resize image using ImageManipulator
        const manipulatedImage = await ImageManipulator.manipulateAsync(
          asset.uri,
          [{ resize: { width: 2000, height: 2000 } }],
          { compress: 0.8, format: ImageManipulator.SaveFormat.JPEG, base64: true }
        );

        // Store the URI and base64 separately
        setForm({
          ...form,
          image: {
            uri: manipulatedImage.uri,
            base64: manipulatedImage.base64 || ''
          }
        });
      }
    } catch (error) {
      console.error('Error selecting image:', error);
      setSnackbarMessage(t('failedToSelectImage'));
      setSnackbarVisible(true);
    }
  };

  const handleInputChange = (field: keyof ProductForm, value: string) => {
    setForm({ ...form, [field]: value });
  };

  const validateForm = () => {
    if (!form.name.trim()) {
      Alert.alert(translations.error, translations.productNameRequired);
      return false;
    }
    if (!form.units.trim() || isNaN(Number(form.units)) || Number(form.units) <= 0) {
      Alert.alert(translations.error, translations.validUnitsRequired);
      return false;
    }
    if (!form.price.trim() || isNaN(Number(form.price)) || Number(form.price) < 0) {
      Alert.alert(translations.error, translations.validPriceRequired);
      return false;
    }
    if (!form.category) {
      Alert.alert(translations.error, translations.categoryRequired);
      return false;
    }
    return true;
  };

  const handleShareProduct = async () => {
    try {
      if (!form.name || !form.category || !form.units || !form.price) {
        setSnackbarMessage(t('allFieldsRequired'));
        setSnackbarVisible(true);
        return;
      }

      setLoading(true);

      // Prepare the data to be inserted or updated
      const productData = {
        user_id: user.id,
        name: form.name,
        brand: form.brand || null,
        category: form.category,
        sub_category: form.subCategory || null,
        units: parseInt(form.units),
        price: parseFloat(form.price),
        description: form.description || null,
        is_available: true,
        latitude: userLocation?.latitude || null,
        longitude: userLocation?.longitude || null,
        location_address: userLocation ? 'Current location' : null,
      };

      // If there's an image, upload it first
      let imageUrl = null;
      if (form.image && form.image.base64) {
        try {
          const fileName = `${user.id}_${Date.now()}.jpg`;

          const { data: uploadData, error: uploadError } = await supabase.storage
            .from('shared-stock-images')
            .upload(fileName, decode(form.image.base64), {
              contentType: 'image/jpeg',
              upsert: true
            });

          if (uploadError) throw uploadError;

          // Get the public URL
          const { data: urlData } = supabase.storage
            .from('shared-stock-images')
            .getPublicUrl(fileName);

          imageUrl = urlData.publicUrl;
        } catch (imageError) {
          console.error('Image upload error:', imageError);
          // Continue without the image if upload fails
        }
      }

      // Add the image URL to the product data
      const finalProductData = {
        ...productData,
        image_url: imageUrl,
      };

      let error;

      if (editingProductId) {
        // Update existing product
        const { error: updateError } = await supabase
          .from('shared_stock')
          .update(finalProductData)
          .eq('id', editingProductId);

        error = updateError;
      } else {
        // Insert new product
        const { error: insertError } = await supabase
          .from('shared_stock')
          .insert([finalProductData]);

        error = insertError;
      }

      if (error) throw error;

      // Reset form and editing state
      setForm({
        name: '',
        brand: '',
        category: '',
        subCategory: '',
        units: '',
        price: '',
        image: null,
        description: '',
      });
      setEditingProductId(null);
      setShowFormContent(false);

      // Switch to the shared tab to see the updated product
      setShowingSharedTab(true);

      setSnackbarMessage(editingProductId ? t('productUpdatedSuccess') : t('productSharedSuccess'));
      setSnackbarVisible(true);

      // Refresh the shared products list
      fetchSharedProducts();
    } catch (error) {
      console.error('Error sharing product:', error);
      setSnackbarMessage(t('failedToShareProduct'));
      setSnackbarVisible(true);
    } finally {
      setLoading(false);
    }
  };

  const handleEditProduct = (product: SharedProduct) => {
    // Set the form with the product details
    setForm({
      name: product?.name || '',
      brand: product?.brand || '',
      category: product?.category || '',
      subCategory: product?.sub_category || '',
      units: product?.units?.toString() || '0',
      price: product?.price?.toString() || '0',
      image: null, // We can't edit the image directly
      description: product?.description || '',
    });

    // Set the editing product ID
    setEditingProductId(product?.id || '');

    // Show form content when editing
    setShowFormContent(true);

    // Switch to the share tab for editing
    setShowingSharedTab(false);
    setActiveTab('share');
  };

  const handleDeleteProduct = async (productId: string) => {
    try {
      const { error } = await supabase
        .from('shared_stock')
        .delete()
        .eq('id', productId);

      if (error) throw error;

      // Refresh the list after deletion
      fetchSharedProducts();

      setSnackbarMessage(t('productDeletedSuccess'));
      setSnackbarVisible(true);
    } catch (error) {
      console.error('Error deleting product:', error);
      setSnackbarMessage(t('failedToDeleteProduct'));
      setSnackbarVisible(true);
    }
  };

  const calculateDeliveryFee = (distance: number, vehicleType: '2wheeler' | '3wheeler' | '4wheeler') => {
    return calculateDeliveryFeeUtil(distance, vehicleType);
  };

  // Enhanced function to calculate distance and update delivery form
  const updateDeliveryDistance = async () => {
    if (!userLocation) return;

    let distance = 0;

    if (deliveryForm.addressType === 'smart') {
      // For smart address, use coordinates or Google Maps URL
      if (deliveryForm.deliveryLocation) {
        distance = calculateDeliveryDistance(
          userLocation.latitude,
          userLocation.longitude,
          deliveryForm.deliveryLocation
        );
      } else if (deliveryForm.googleMapsUrl) {
        distance = calculateDeliveryDistance(
          userLocation.latitude,
          userLocation.longitude,
          deliveryForm.googleMapsUrl
        );
      }
    }
    // For manual address, distance remains 0 as we can't calculate without coordinates

    setDeliveryForm(prev => ({ ...prev, distance }));
  };

  // Function to handle manual address changes
  const handleManualAddressChange = (value: string) => {
    setDeliveryForm(prev => ({
      ...prev,
      manualAddress: value,
      customerAddress: value
    }));
  };

  // Function to handle smart address selection
  const handleSmartAddressSelection = async (place: any) => {
    console.log('Smart address selected:', place);

    // Validate that we have proper coordinates
    if (!place.lat || !place.lng) {
      console.error('Invalid coordinates from Places API:', place);
      Alert.alert(translations.error, translations.couldNotGetLocationCoordinates);
      return;
    }

    const coordinates = {
      lat: place.lat,
      lng: place.lng
    };

    console.log('Places API coordinates:', coordinates);

    const newForm = {
      ...deliveryForm,
      smartAddress: place.address,
      customerAddress: place.address,
      googleMapsUrl: place.place_id ? `https://maps.google.com/?place_id=${place.place_id}` : '',
      deliveryLocation: coordinates
    };
    setDeliveryForm(newForm);

    // Calculate distance using retailer location from profiles table
    try {
      const retailerLocation = await getRetailerLocation();
      if (retailerLocation) {
        const distance = calculateDeliveryDistance(
          retailerLocation.lat,
          retailerLocation.lng,
          coordinates.lat,
          coordinates.lng
        );
        console.log('Distance calculated from Places API coordinates:', distance, 'km');
        setDeliveryForm(prev => ({ ...prev, distance }));
      } else {
        console.warn('Could not get retailer location for distance calculation');
      }
    } catch (error) {
      console.error('Error calculating distance from Places API selection:', error);
    }
  };

  // Debug helper function - can be called from console
  const debugGoogleMapsUrl = async (url: string) => {
    console.log('\n=== DEBUGGING GOOGLE MAPS URL ===');
    return await debugCoordinateExtraction(url);
  };

  // Make debug function available globally for console access
  React.useEffect(() => {
    if (typeof window !== 'undefined') {
      (window as any).debugGoogleMapsUrl = debugGoogleMapsUrl;
      console.log('\n🔧 Debug helper available! Use: debugGoogleMapsUrl("your-google-maps-url")');
    }
  }, []);

  // Function to handle Google Maps URL detection
  const getRetailerLocation = async () => {
    try {
      const { data: profileData, error: profileError } = await supabase
        .from('profiles')
        .select('latitude, longitude')
        .eq('id', user?.id)
        .single();

      if (!profileError && profileData && profileData.latitude && profileData.longitude) {
        return {
          latitude: Number(profileData.latitude),
          longitude: Number(profileData.longitude)
        };
      }
      return null;
    } catch (error) {
      console.error('Error getting retailer location:', error);
      return null;
    }
  };

  const handleGoogleMapsUrlDetection = async (url: string) => {
    console.log('Detecting Google Maps URL:', url);
    try {
      // Check if it's a shortened URL (maps.app.goo.gl format)
      const isShortenedUrl = url.includes('maps.app.goo.gl') || url.includes('goo.gl/maps');

      if (isShortenedUrl) {
        console.log('Shortened URL detected, using minimum delivery fee without distance calculation');
        // For shortened URLs, accept as-is and use minimum delivery fee
        setDeliveryForm(prev => ({
          ...prev,
          googleMapsUrl: url,
          deliveryLocation: null, // No specific coordinates needed
          distance: 0 // Use minimum fee
        }));
        return;
      }

      const coords = await extractCoordinatesFromGoogleMapsUrl(url);

      if (coords) {
        console.log('Successfully extracted coordinates:', coords);

        // Get retailer location from profiles table
        const retailerLocation = await getRetailerLocation();

        if (retailerLocation) {
          const distance = await calculateDeliveryDistance(
            retailerLocation.latitude,
            retailerLocation.longitude,
            coords
          );
          console.log('Calculated distance using retailer location:', distance, 'km');

          setDeliveryForm(prev => ({
            ...prev,
            googleMapsUrl: url,
            deliveryLocation: coords,
            distance
          }));
        } else {
          console.log('Retailer location not available, setting coordinates without distance');
          setDeliveryForm(prev => ({
            ...prev,
            googleMapsUrl: url,
            deliveryLocation: coords,
            distance: 0
          }));
        }
      } else {
        console.warn('Failed to extract coordinates from URL:', url);
        setDeliveryForm(prev => ({
          ...prev,
          googleMapsUrl: url,
          deliveryLocation: null,
          distance: 0
        }));
      }
    } catch (error) {
      console.error('Error extracting coordinates from URL:', error);
      setDeliveryForm(prev => ({
        ...prev,
        googleMapsUrl: url,
        deliveryLocation: null,
        distance: 0
      }));
    }
  };

  // Removed local extractLocationFromGoogleMapsUrl function
  // Now using the centralized extractCoordinatesFromGoogleMapsUrl from utils
  const handleAddressChange = async (address: string) => {
    setDeliveryForm(prev => ({ ...prev, customerAddress: address }));

    // If it looks like a Google Maps URL, try to extract coordinates
    if (address.includes('maps.google.com') || address.includes('goo.gl/maps') || address.includes('maps.app.goo.gl')) {
      try {
        const coords = await extractCoordinatesFromGoogleMapsUrl(address);
        if (coords) {
          console.log('Coordinates extracted from URL:', coords);
          // Get retailer location from profiles table
          const retailerLocation = await getRetailerLocation();

          if (retailerLocation) {
            const distance = calculateDeliveryDistance(
              retailerLocation.lat,
              retailerLocation.lng,
              coords.lat,
              coords.lng
            );
            console.log('Distance calculated from URL coordinates:', distance, 'km');
            setDeliveryForm(prev => ({
              ...prev,
              googleMapsUrl: address,
              deliveryLocation: coords,
              distance: distance
            }));
          }
        } else {
          console.warn('Could not extract coordinates from URL:', address);
        }
      } catch (error) {
        console.error('Error extracting coordinates or calculating distance:', error);
      }
    } else {
      // Reset for non-URL addresses
      setDeliveryForm(prev => ({
        ...prev,
        googleMapsUrl: '',
        deliveryLocation: null,
        distance: 0
      }));
    }
  };

  const handleBookDelivery = async () => {
    try {
      // Validate form
      if (!deliveryForm.customerName.trim()) {
        Alert.alert(translations.error, translations.customerNameRequired);
        return;
      }
      if (!deliveryForm.customerPhone.trim()) {
        Alert.alert(translations.error, translations.customerPhoneRequired);
        return;
      }
      if (!deliveryForm.manualAddress.trim()) {
        Alert.alert(translations.error, translations.manualAddressRequired);
        return;
      }
      if (!deliveryForm.smartAddress.trim()) {
        Alert.alert(translations.error, translations.smartAddressRequired);
        return;
      }
      if (!deliveryForm.productName.trim()) {
        Alert.alert(translations.error, translations.productNameRequired);
        return;
      }
      if (!deliveryForm.quantity.trim() || isNaN(Number(deliveryForm.quantity)) || Number(deliveryForm.quantity) <= 0) {
        Alert.alert(translations.error, translations.validQuantityRequired);
        return;
      }
      if (!deliveryForm.pricePerUnit.trim() || isNaN(Number(deliveryForm.pricePerUnit)) || Number(deliveryForm.pricePerUnit) <= 0) {
        Alert.alert(translations.error, translations.validPriceRequired);
        return;
      }

      setLoading(true);

      // Calculate delivery fee based on distance and vehicle type
      let effectiveDistance = deliveryForm.distance;

      // If no distance calculated yet but we have delivery coordinates, calculate it now
      if (effectiveDistance === 0 && deliveryForm.deliveryLocation) {
        const retailerLocation = await getRetailerLocation();
        if (retailerLocation) {
          effectiveDistance = await calculateDeliveryDistance(
            retailerLocation.latitude,
            retailerLocation.longitude,
            deliveryForm.deliveryLocation
          );
          console.log('Calculated distance for delivery fee:', effectiveDistance, 'km');
        }
      }

      // Use actual distance if available, otherwise use minimum base fee
      // For shortened Google Maps URLs, always use minimum fee (distance = 1)
      const isShortUrl = deliveryForm.googleMapsUrl &&
        (deliveryForm.googleMapsUrl.includes('maps.app.goo.gl') ||
          deliveryForm.googleMapsUrl.includes('goo.gl/maps'));
      const finalDistance = isShortUrl ? 1 : (effectiveDistance > 0 ? effectiveDistance : 1);
      const deliveryFee = calculateDeliveryFeeUtil(finalDistance, deliveryForm.vehicleType);

      console.log('Delivery fee calculation:', {
        originalDistance: deliveryForm.distance,
        effectiveDistance,
        finalDistance,
        deliveryFee,
        vehicleType: deliveryForm.vehicleType
      });

      // Calculate subtotal and total amount
      const subtotal = parseInt(deliveryForm.quantity) * parseFloat(deliveryForm.pricePerUnit);
      const totalAmount = subtotal + deliveryFee;

      // Create delivery booking using the SQL function
      const { data, error } = await supabase.rpc('create_stock_delivery_booking', {
        p_customer_name: deliveryForm.customerName.trim(),
        p_customer_phone: deliveryForm.customerPhone.trim(),
        p_customer_address: deliveryForm.customerAddress.trim(),
        p_delivery_instructions: deliveryForm.deliveryInstructions.trim() || null,
        p_product_name: deliveryForm.productName.trim(),
        p_quantity: parseInt(deliveryForm.quantity),
        p_price_per_unit: parseFloat(deliveryForm.pricePerUnit),
        p_subtotal: subtotal,
        p_delivery_fee: deliveryFee,
        p_total_amount: totalAmount,
        p_vehicle_type: deliveryForm.vehicleType,
        p_payment_method: deliveryForm.paymentMethod,
        p_google_maps_url: deliveryForm.googleMapsUrl || null,
        p_delivery_location: deliveryForm.deliveryLocation ? JSON.stringify({
          lat: deliveryForm.deliveryLocation.lat,
          lng: deliveryForm.deliveryLocation.lng,
          address: deliveryForm.customerAddress.trim()
        }) : JSON.stringify({
          address: deliveryForm.customerAddress.trim()
        }),
        p_distance_km: effectiveDistance || null,
        p_delivery_latitude: deliveryForm.deliveryLocation?.lat,
        p_delivery_longitude: deliveryForm.deliveryLocation?.lng,
        p_address_type: 'both',
        p_manual_address: deliveryForm.manualAddress.trim(),
        p_smart_address: deliveryForm.smartAddress.trim()
      });

      if (error) {
        console.error('Error creating delivery booking:', error);
        throw error;
      }

      // Reset form
      setDeliveryForm({
        customerName: '',
        customerPhone: '',
        customerAddress: '',
        manualAddress: '',
        smartAddress: '',
        deliveryInstructions: '',
        productName: '',
        quantity: '',
        pricePerUnit: '',
        vehicleType: '2wheeler',
        paymentMethod: 'cod',
        googleMapsUrl: '',
        deliveryLocation: null,
        distance: 0
      });

      setSnackbarMessage(t('deliveryBookedSuccessfully'));
      setSnackbarVisible(true);

    } catch (error) {
      console.error('Error booking delivery:', error);
      setSnackbarMessage(t('failedToBookDelivery'));
      setSnackbarVisible(true);
    } finally {
      setLoading(false);
    }
  };

  const handleContactSeller = (product: SharedProduct) => {
    // Implement contact functionality - could open chat or show contact info
    const message = translations.contactSellerMessage.replace('[PRODUCT_NAME]', product?.name || 'this product');
    Alert.alert(
      translations.contactSeller,
      message,
      [
        { text: translations.cancel, style: 'cancel' },
        { text: translations.contact, onPress: () => console.log('Contact seller for', product?.id || 'unknown') }
      ]
    );
  };

  const renderShareForm = () => {
    // Get subcategories based on selected category
    const subcategories = form.category ? subCategories[form.category] || [] : [];

    return (
      <View style={styles.formContainer}>
        <DisplayText style={styles.formTitle}>{t('shareYourExcessStock')}</DisplayText>

        {!showFormContent ? (
          <View style={styles.buttonOnlyContainer}>
            <PrimaryButton
              label={t('startSharing')}
              icon="plus"
              onPress={() => setShowFormContent(true)}
              style={styles.startSharingButton}
            />
          </View>
        ) : (
          <>
            <Pressable
              onPress={handleSelectImage}
              style={styles.imageUpload}
              android_ripple={ROW_RIPPLE}
              accessibilityRole="button"
              accessibilityLabel={t('tapToAddImage')}
            >
              {form.image ? (
                <Image source={{ uri: form.image.uri }} style={styles.previewImage} />
              ) : (
                <View style={styles.imagePlaceholder}>
                  <MaterialCommunityIcons name="camera-plus-outline" size={36} color={SF.awning} />
                  <Text style={styles.imagePlaceholderText}>{t('tapToAddImage')}</Text>
                </View>
              )}
            </Pressable>

            <FormField
              label={t('productName')}
              value={form.name}
              onChangeText={(text) => setForm({ ...form, name: text })}
            />

            <FormField
              label={t('brandOptional')}
              value={form.brand}
              onChangeText={(text) => setForm({ ...form, brand: text })}
            />

            {/* Category Selection */}
            <Text style={styles.label}>{t('category')}</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={styles.categoryScroll}
              contentContainerStyle={styles.chipRow}
            >
              {categories.map((category) => {
                const selected = form.category === category.value;
                return (
                  <Pressable
                    key={category.value}
                    style={[
                      styles.categoryChip,
                      selected && styles.selectedCategoryChip
                    ]}
                    android_ripple={ROW_RIPPLE}
                    accessibilityRole="radio"
                    accessibilityState={{ selected, checked: selected }}
                    onPress={() => {
                      tapHaptic();
                      setForm({
                        ...form,
                        category: category.value,
                        subCategory: '' // Reset subcategory when category changes
                      });
                    }}
                  >
                    <Text
                      style={[
                        styles.categoryChipText,
                        selected && styles.selectedCategoryChipText
                      ]}
                    >
                      {category.label}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            {/* Subcategory Selection - only show if a category is selected */}
            {form.category && subcategories.length > 0 && (
              <>
                <Text style={styles.label}>{t('subcategory')}</Text>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  style={styles.categoryScroll}
                  contentContainerStyle={styles.chipRow}
                >
                  {subcategories.map((subcat) => {
                    const selected = form.subCategory === subcat.value;
                    return (
                      <Pressable
                        key={subcat.value}
                        style={[
                          styles.categoryChip,
                          selected && styles.selectedCategoryChip
                        ]}
                        android_ripple={ROW_RIPPLE}
                        accessibilityRole="radio"
                        accessibilityState={{ selected, checked: selected }}
                        onPress={() => {
                          tapHaptic();
                          setForm({ ...form, subCategory: subcat.value });
                        }}
                      >
                        <Text
                          style={[
                            styles.categoryChipText,
                            selected && styles.selectedCategoryChipText
                          ]}
                        >
                          {subcat.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              </>
            )}

            <View style={styles.row}>
              <FormField
                label={t('unitsAvailable')}
                value={form.units}
                onChangeText={(text) => setForm({ ...form, units: text })}
                containerStyle={styles.halfInput}
                keyboardType="numeric"
              />

              <FormField
                label={t('pricePerUnit')}
                value={form.price}
                onChangeText={(text) => setForm({ ...form, price: text })}
                containerStyle={styles.halfInput}
                keyboardType="numeric"
                icon="currency-inr"
              />
            </View>

            <FormField
              label={t('descriptionOptional')}
              value={form.description}
              onChangeText={(text) => setForm({ ...form, description: text })}
              multiline
              numberOfLines={3}
            />

            <PrimaryButton
              label={editingProductId ? t('updateProduct') : t('shareProduct')}
              onPress={handleShareProduct}
              style={styles.submitButton}
              loading={loading}
              disabled={loading}
            />
          </>
        )}
      </View>
    );
  };

  const renderSharedProducts = () => {
    if (loading && !refreshing) {
      return (
        <View style={styles.loaderContainer}>
          <ActivityIndicator size="large" color={SF.awning} />
          <Text style={styles.loaderText}>{t('loadingYourSharedProducts')}</Text>
        </View>
      );
    }

    if (sharedProducts.length === 0) {
      return (
        <View style={styles.emptyContainer}>
          <Text style={styles.noProductsText}>
            {t('noSharedProductsYet')}
          </Text>
          <PrimaryButton
            label={t('shareYourFirstProduct')}
            onPress={() => {
              setShowingSharedTab(false);
              setActiveTab('share');
            }}
            style={styles.addButton}
          />
        </View>
      );
    }

    return (
      <View style={styles.productsContainer}>
        <DisplayText style={styles.sectionTitle}>
          {t('yourSharedProducts')}
        </DisplayText>

        {(translatedSharedProducts.length > 0 ? translatedSharedProducts : sharedProducts).map((product, index) => (
          <View key={product?.id || Math.random()} style={[styles.productCard, index > 0 && styles.productDivider]}>
            <View style={styles.productRow}>
              <View style={styles.productThumbWell}>
                {product?.image_url ? (
                  <Image source={{ uri: product.image_url }} style={styles.productCardImage} />
                ) : (
                  <MaterialCommunityIcons name="package-variant" size={30} color={SF.awning} />
                )}
              </View>
              <View style={styles.productInfo}>
                <View style={styles.productHeader}>
                  <Text style={styles.productName}>{String(product?.name || 'Product Name')}</Text>
                  <DisplayText style={styles.productPrice}>₹{String(product?.price || '0')}</DisplayText>
                </View>

                <Text style={styles.productMeta}>{t('brand')}: {String(product?.brand || t('notSpecified'))}</Text>
                <Text style={styles.productMeta}>{t('category')}: {String(product?.category || t('notSpecified'))}</Text>
                <Text style={styles.productMeta}>{t('availableUnits')}: {String(product?.units || '0')}</Text>

                {product?.description && (
                  <Text style={styles.description}>
                    {String(product?.description || t('noDescription'))}
                  </Text>
                )}
              </View>
            </View>

            <View style={styles.productActions}>
              <SecondaryButton
                label={t('edit')}
                icon="pencil-outline"
                onPress={() => handleEditProduct(product)}
                style={styles.productActionButton}
              />
              <Pressable
                onPress={() => handleDeleteProduct(product?.id || '')}
                style={[styles.productActionButton, styles.deleteButton]}
                android_ripple={ROW_RIPPLE}
                accessibilityRole="button"
                accessibilityLabel={t('delete')}
              >
                <MaterialCommunityIcons name="delete-outline" size={22} color={SF.danger} />
                <Text style={styles.deleteText}>{t('delete')}</Text>
              </Pressable>
            </View>
          </View>
        ))}
      </View>
    );
  };

  const renderNearbyProducts = () => (
    <View style={styles.productsContainer}>
      <DisplayText style={styles.sectionTitle}>{t('nearbyAvailableStock')}</DisplayText>

      {!userLocation ? (
        <Text style={styles.noProductsText}>{t('locationAccessRequired')}</Text>
      ) : loading && nearbyProducts.length === 0 ? (
        <ActivityIndicator style={styles.loader} color={SF.awning} />
      ) : nearbyProducts.length === 0 ? (
        <Text style={styles.noProductsText}>{t('noNearbyStockAvailable')}</Text>
      ) : (
        <ScrollView
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={handleRefresh} colors={[SF.awning]} />
          }
        >
          {(translatedNearbyProducts.length > 0 ? translatedNearbyProducts : nearbyProducts).map((product, index) => (
            <View key={product?.id || Math.random()} style={[styles.productCard, index > 0 && styles.productDivider]}>
              <View style={styles.productRow}>
                <View style={styles.productThumbWell}>
                  {product?.image_url ? (
                    <Image source={{ uri: product.image_url }} style={styles.productCardImage} />
                  ) : (
                    <MaterialCommunityIcons name="package-variant" size={30} color={SF.awning} />
                  )}
                </View>
                <View style={styles.productInfo}>
                  <Text style={styles.productName}>{String(product?.name || 'Product Name')}</Text>
                  <DisplayText style={styles.productPrice}>₹{String(product?.price || '0')}</DisplayText>
                  <Text style={styles.productMeta}>{t('units')}: {String(product?.units || '0')}</Text>
                  {product?.brand && <Text style={styles.productMeta}>{t('brand')}: {String(product.brand || 'Unknown Brand')}</Text>}
                  {product?.category && <Text style={styles.productMeta}>{t('category')}: {String(product.category || 'Unknown Category')}</Text>}
                  {product?.distance !== null && (
                    <Text style={styles.productMeta}>{t('distance')}: {String((() => {
                      const distanceValue = typeof product?.distance === 'number'
                        ? product.distance
                        : typeof product?.distance === 'string'
                          ? parseFloat(product.distance)
                          : typeof product?.distance === 'object' && product?.distance !== null
                            ? (product.distance?.distance || product.distance?.value || 0)
                            : 0;
                      return (distanceValue || 0).toFixed(1);
                    })() || '0.0')} {t('kmAway')}</Text>
                  )}
                  {product.profiles?.business_details?.shopName && (
                    <Text style={styles.productMeta}>{t('seller')}: {String(product.profiles.business_details.shopName || 'Unknown Seller')}</Text>
                  )}
                  {product?.description && (
                    <Text style={styles.description}>{String(product.description || t('noDescription'))}</Text>
                  )}
                </View>
              </View>
              <PrimaryButton
                label={t('contactSeller')}
                icon="phone-outline"
                onPress={() => handleContactSeller(product)}
                style={styles.buyButton}
              />
            </View>
          ))}
        </ScrollView>
      )}
    </View>
  );

  // Choice chips used in place of SegmentedButtons.
  const renderChoices = <V extends string>(
    value: V,
    options: { value: V; label: string }[],
    onChange: (value: V) => void
  ) => (
    <View style={styles.choiceRow} accessibilityRole="radiogroup">
      {options.map((option) => {
        const selected = value === option.value;
        return (
          <Pressable
            key={option.value}
            onPress={() => {
              tapHaptic();
              onChange(option.value);
            }}
            style={[styles.choice, selected && styles.choiceSelected]}
            android_ripple={ROW_RIPPLE}
            accessibilityRole="radio"
            accessibilityState={{ selected, checked: selected }}
          >
            <Text style={[styles.choiceText, selected && styles.choiceTextSelected]}>{option.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );

  const renderDeliveryBooking = () => {
    const subtotal = deliveryForm.quantity && deliveryForm.pricePerUnit
      ? parseFloat(deliveryForm.quantity) * parseFloat(deliveryForm.pricePerUnit)
      : 0;
    // For manual addresses, use base fee; for smart addresses, use calculated distance
    // Check if it's a shortened URL (maps.app.goo.gl format) - use minimum fee
    const isShortenedUrl = deliveryForm.googleMapsUrl &&
      (deliveryForm.googleMapsUrl.includes('maps.app.goo.gl') || deliveryForm.googleMapsUrl.includes('goo.gl/maps'));

    const effectiveDistance = deliveryForm.addressType === 'manual' ? 1 :
      isShortenedUrl ? 1 : // Use minimum fee for shortened URLs
        (deliveryForm.distance || 1);

    const deliveryFee = calculateDeliveryFee(effectiveDistance, deliveryForm.vehicleType);
    const total = subtotal + deliveryFee;

    return (
      <View style={styles.container}>
        <DisplayText style={styles.sectionTitle}>{t('deliverToCustomers')}</DisplayText>
        <View style={styles.formCard}>
          <DisplayText style={styles.formSectionTitle}>{t('customerDetails')}</DisplayText>

          <FormField
            label={t('customerName')}
            value={deliveryForm.customerName}
            onChangeText={(value) => setDeliveryForm({ ...deliveryForm, customerName: value })}
          />

          <FormField
            label={t('phone')}
            value={deliveryForm.customerPhone}
            onChangeText={(value) => setDeliveryForm({ ...deliveryForm, customerPhone: value })}
            keyboardType="phone-pad"
          />

          <View style={styles.formBand} />
          <DisplayText style={styles.formSectionTitle}>{t('addressDetails')}</DisplayText>

          <Text style={styles.fieldLabel}>{t('smartAddressSearch')} *</Text>
          <GooglePlacesAutocomplete
            placeholder={t('smartAddressPlaceholder')}
            initialValue={deliveryForm.smartAddress}
            onPlaceSelected={handleSmartAddressSelection}
            onAddressChange={(address) => {
              setDeliveryForm(prev => ({
                ...prev,
                smartAddress: address,
                customerAddress: address
              }));
            }}
            onGoogleMapsUrlDetected={handleGoogleMapsUrlDetection}
            style={styles.input}
            mode="outlined"
          />
          {deliveryForm.distance > 0 && (
            <View style={styles.distanceRow}>
              <MaterialCommunityIcons name="map-marker-distance" size={18} color={SF.awning} />
              <Text style={styles.distanceText}>
                {t('distanceLabel')}: {(() => {
                  const distanceValue = typeof deliveryForm.distance === 'number'
                    ? deliveryForm.distance
                    : typeof deliveryForm.distance === 'string'
                      ? parseFloat(deliveryForm.distance)
                      : typeof deliveryForm.distance === 'object' && deliveryForm.distance !== null
                        ? (deliveryForm.distance.distance || deliveryForm.distance.value || 0)
                        : 0;
                  return (distanceValue || 0).toFixed(2);
                })()} km
              </Text>
            </View>
          )}

          <FormField
            label={`${t('manualAddress')} *`}
            accessibilityLabel={t('manualAddress')}
            placeholder={t('manualAddressPlaceholder')}
            value={deliveryForm.manualAddress}
            onChangeText={handleManualAddressChange}
            multiline
            numberOfLines={3}
            containerStyle={styles.manualAddressField}
          />
          <View style={styles.noteRow}>
            <MaterialCommunityIcons name="information-outline" size={18} color={SF.ink2} />
            <Text style={styles.manualAddressNote}>
              {t('addressNote')}
            </Text>
          </View>

          <View style={styles.formBand} />
          <DisplayText style={styles.formSectionTitle}>{t('deliveryOptions')}</DisplayText>

          <Text style={styles.fieldLabel}>{t('vehicleType')}</Text>
          {renderChoices(
            deliveryForm.vehicleType,
            [
              { value: '2wheeler', label: t('twoWheeler') },
              { value: '3wheeler', label: t('threeWheeler') },
              { value: '4wheeler', label: t('fourWheeler') },
            ],
            (value) => setDeliveryForm({ ...deliveryForm, vehicleType: value as '2wheeler' | '3wheeler' | '4wheeler' })
          )}

          <Text style={styles.fieldLabel}>{t('paymentMethod')}</Text>
          {renderChoices(
            deliveryForm.paymentMethod,
            [
              { value: 'cod', label: t('cashOnDelivery') },
              { value: 'prepaid', label: t('prepaid') },
            ],
            (value) => setDeliveryForm({ ...deliveryForm, paymentMethod: value as 'cod' | 'prepaid' })
          )}

          <FormField
            label={t('deliveryInstructionsOptional')}
            value={deliveryForm.deliveryInstructions}
            onChangeText={(value) => setDeliveryForm({ ...deliveryForm, deliveryInstructions: value })}
            multiline
            numberOfLines={2}
            containerStyle={styles.instructionsField}
          />

          <View style={styles.formBand} />
          <DisplayText style={styles.formSectionTitle}>{t('productDetails')}</DisplayText>

          <FormField
            label={t('name')}
            value={deliveryForm.productName}
            onChangeText={(value) => setDeliveryForm({ ...deliveryForm, productName: value })}
          />

          <FormField
            label={t('quantity')}
            value={deliveryForm.quantity}
            onChangeText={(value) => setDeliveryForm({ ...deliveryForm, quantity: value })}
            keyboardType="numeric"
          />

          <FormField
            label={t('price')}
            value={deliveryForm.pricePerUnit}
            onChangeText={(value) => setDeliveryForm({ ...deliveryForm, pricePerUnit: value })}
            keyboardType="numeric"
            icon="currency-inr"
          />

          <View style={styles.deliveryFeeContainer}>
            <Text style={styles.deliveryFeeLabel}>Subtotal: ₹{String((subtotal || 0).toFixed(2))}</Text>
            <Text style={styles.deliveryFeeLabel}>
              Delivery Fee ({String(deliveryForm.vehicleType || 'bike')}): ₹{String((deliveryFee || 0).toFixed(2))}
            </Text>
            {deliveryForm.paymentMethod === 'prepaid' && (
              <Text style={styles.prepaidNote}>
                Note: For prepaid orders, payment should be made in advance
              </Text>
            )}
            <DisplayText style={styles.totalAmount}>
              Total Amount: ₹{String((total || 0).toFixed(2))}
            </DisplayText>
          </View>

          <PrimaryButton
            label={String(loading ? 'Booking...' : 'Book Delivery')}
            onPress={handleBookDelivery}
            style={styles.bookButton}
            loading={loading}
            disabled={loading}
          />
        </View>
      </View>
    );
  };

  const deliveryActive = activeTab === 'delivery';

  return (
    <View style={styles.mainContainer}>
      <SystemStatusBar style="dark" />
      <View style={styles.safeArea}>
        <View style={styles.container}>
          {/* Shopfront header: saffron with the awning (this tab draws under the status bar). */}
          <ShopHeader title={t('stockSharing')} topInset={insets.top} />

          {/* Tab buttons */}
          <View style={styles.tabsContainer}>
            {/* Prominent Delivery Button */}
            <View style={styles.deliveryButtonContainer}>
              <Pressable
                style={[
                  styles.prominentDeliveryButton,
                  deliveryActive && styles.prominentDeliveryButtonActive
                ]}
                android_ripple={ROW_RIPPLE}
                accessibilityRole="button"
                accessibilityState={{ selected: deliveryActive }}
                onPress={() => {
                  tapHaptic();
                  setActiveTab('delivery');
                  setShowingSharedTab(false);
                }}
              >
                <View style={styles.deliveryButtonContent}>
                  <View style={styles.deliveryIconContainer}>
                    <MaterialCommunityIcons name="truck-delivery-outline" size={26} color={deliveryActive ? SF.paper : SF.awning} />
                  </View>
                  <Text style={[
                    styles.prominentDeliveryButtonText,
                    deliveryActive && styles.prominentDeliveryButtonTextActive
                  ]}>
                    {t('deliverToCustomers')}
                  </Text>
                  <MaterialCommunityIcons name="chevron-right" size={24} color={SF.ink2} />
                </View>
              </Pressable>
            </View>

            {renderChoices(
              (activeTab === 'delivery' ? '' : activeTab || '') as string,
              [
                { value: 'share', label: t('shareStock') },
                { value: 'nearby', label: t('nearbyStock') },
              ],
              (value) => {
                setActiveTab(value as any);
                setShowingSharedTab(false);
              }
            )}

            {/* My Shared tab - only show when not in delivery mode and a tab is selected */}
            {activeTab !== 'delivery' && activeTab !== null && (
              <Pressable
                onPress={() => {
                  tapHaptic();
                  setShowingSharedTab(!showingSharedTab);
                  if (!showingSharedTab) {
                    fetchSharedProducts();
                  }
                }}
                style={[styles.sharedTab, showingSharedTab && styles.sharedTabActive]}
                android_ripple={ROW_RIPPLE}
                accessibilityRole="button"
                accessibilityState={{ selected: showingSharedTab }}
              >
                <MaterialCommunityIcons name="package-variant-closed" size={20} color={showingSharedTab ? SF.awning : SF.cocoa} />
                <Text style={[styles.sharedTabText, showingSharedTab && styles.sharedTabTextActive]}>
                  {t('mySharedProducts')} ({String(sharedProducts.length || '0')})
                </Text>
              </Pressable>
            )}
          </View>

          {/* Scrollable content area */}
          <ScrollView
            style={styles.scrollContainer}
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={true}
            refreshControl={
              <RefreshControl refreshing={refreshing} onRefresh={handleRefresh} colors={[SF.awning]} />
            }
          >
            {activeTab === null ? (
              <View style={styles.emptyStateContainer}>
                <Text style={styles.emptyStateText}>
                  {t('selectTabToViewContent')}
                </Text>
              </View>
            ) : showingSharedTab ? (
              renderSharedProducts()
            ) : activeTab === 'delivery' ? (
              renderDeliveryBooking()
            ) : activeTab === 'share' ? (
              renderShareForm()
            ) : (
              renderNearbyProducts()
            )}

            {/* Add extra padding at the bottom to ensure the submit button is accessible */}
            <View style={styles.bottomPadding} />
          </ScrollView>

          <Portal>
            <Snackbar
              visible={snackbarVisible}
              onDismiss={() => setSnackbarVisible(false)}
              duration={3000}
              style={styles.snackbar}
            >
              <Text style={styles.snackbarText}>{snackbarMessage}</Text>
            </Snackbar>
          </Portal>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  mainContainer: {
    flex: 1,
    backgroundColor: SF.paper,
  },
  safeArea: {
    flex: 1,
  },
  container: {
    flex: 1,
  },
  tabsContainer: {
    // The awning hangs 13dp over this area.
    paddingTop: 13 + SPACE.md,
    paddingHorizontal: SPACE.lg,
    paddingBottom: SPACE.md,
    gap: SPACE.sm,
    borderBottomWidth: 6,
    borderBottomColor: SF.wash,
  },
  deliveryButtonContainer: {},
  prominentDeliveryButton: {
    minHeight: 64,
    borderRadius: RADIUS.lg,
    backgroundColor: SF.cream,
    paddingHorizontal: SPACE.md,
    paddingVertical: SPACE.sm,
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: SF.cream,
    overflow: 'hidden',
  },
  prominentDeliveryButtonActive: {
    borderColor: SF.awning,
  },
  deliveryButtonContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACE.md,
  },
  deliveryIconContainer: {
    width: 44,
    height: 44,
    borderRadius: RADIUS.md,
    backgroundColor: SF.paper,
    alignItems: 'center',
    justifyContent: 'center',
  },
  prominentDeliveryButtonText: {
    ...TYPE.bodyStrong,
    fontSize: 17,
    color: SF.cocoa,
    flex: 1,
  },
  prominentDeliveryButtonTextActive: {
    color: SF.awning,
  },
  sharedTab: {
    minHeight: 48,
    borderRadius: RADIUS.md,
    borderWidth: 1.5,
    borderColor: SF.line,
    backgroundColor: SF.paper,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACE.sm,
    paddingHorizontal: SPACE.md,
    overflow: 'hidden',
  },
  sharedTabActive: {
    backgroundColor: SF.cream,
    borderColor: SF.awning,
    borderWidth: 2,
  },
  sharedTabText: {
    ...TYPE.label,
    color: SF.cocoa,
    textAlign: 'center',
  },
  sharedTabTextActive: {
    color: SF.awning,
  },
  choiceRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: SPACE.sm,
    marginBottom: SPACE.xs,
  },
  choice: {
    flexGrow: 1,
    flexBasis: '30%',
    minHeight: 48,
    borderRadius: RADIUS.md,
    borderWidth: 1.5,
    borderColor: SF.line,
    backgroundColor: SF.paper,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACE.sm,
    paddingVertical: 6,
    overflow: 'hidden',
  },
  choiceSelected: {
    backgroundColor: SF.cream,
    borderColor: SF.awning,
    borderWidth: 2,
  },
  choiceText: {
    ...TYPE.label,
    color: SF.cocoa,
    textAlign: 'center',
  },
  choiceTextSelected: {
    color: SF.awning,
    fontWeight: '700',
  },
  scrollContainer: {
    flex: 1,
  },
  scrollContent: {
    paddingTop: SPACE.lg,
  },
  bottomPadding: {
    // Clear the floating bottom nav and cart bar.
    height: NAV_CLEARANCE,
  },
  emptyStateContainer: {
    padding: SPACE.xl,
    alignItems: 'center',
  },
  emptyStateText: {
    ...TYPE.body,
    color: SF.ink2,
    textAlign: 'center',
  },
  // Share form
  formContainer: {
    paddingHorizontal: SPACE.lg,
  },
  formTitle: {
    fontSize: 20,
    lineHeight: 26,
    color: SF.cocoa,
    marginBottom: SPACE.md,
  },
  buttonOnlyContainer: {
    paddingVertical: SPACE.sm,
  },
  startSharingButton: {
    alignSelf: 'stretch',
  },
  imageUpload: {
    minHeight: 160,
    borderRadius: RADIUS.lg,
    backgroundColor: SF.cream,
    marginBottom: SPACE.lg,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewImage: {
    width: '100%',
    height: 200,
    resizeMode: 'cover',
  },
  imagePlaceholder: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: SPACE.lg,
  },
  imagePlaceholderText: {
    ...TYPE.label,
    color: SF.cocoa,
    marginTop: SPACE.sm,
    textAlign: 'center',
  },
  input: {
    marginBottom: SPACE.md,
    backgroundColor: SF.paper,
  },
  label: {
    ...TYPE.label,
    color: SF.cocoa,
    marginBottom: 6,
  },
  categoryScroll: {
    marginBottom: SPACE.lg,
    flexGrow: 0,
  },
  chipRow: {
    gap: SPACE.sm,
  },
  categoryChip: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: RADIUS.md,
    borderWidth: 1.5,
    borderColor: SF.line,
    backgroundColor: SF.paper,
    justifyContent: 'center',
    overflow: 'hidden',
  },
  selectedCategoryChip: {
    backgroundColor: SF.cream,
    borderColor: SF.awning,
    borderWidth: 2,
  },
  categoryChipText: {
    ...TYPE.label,
    color: SF.cocoa,
  },
  selectedCategoryChipText: {
    color: SF.awning,
    fontWeight: '700',
  },
  row: {
    flexDirection: 'row',
    gap: SPACE.md,
  },
  halfInput: {
    flex: 1,
  },
  submitButton: {
    marginTop: SPACE.sm,
  },
  // Product lists
  loaderContainer: {
    padding: SPACE.xl,
    alignItems: 'center',
  },
  loaderText: {
    ...TYPE.body,
    color: SF.ink2,
    marginTop: SPACE.md,
  },
  loader: {
    marginVertical: SPACE.xl,
  },
  emptyContainer: {
    padding: SPACE.xl,
    alignItems: 'center',
  },
  noProductsText: {
    ...TYPE.body,
    color: SF.ink2,
    textAlign: 'center',
    paddingHorizontal: SPACE.lg,
    paddingVertical: SPACE.md,
  },
  addButton: {
    marginTop: SPACE.md,
    alignSelf: 'stretch',
  },
  productsContainer: {
    // Full width: rows carry their own side padding.
  },
  sectionTitle: {
    fontSize: 20,
    lineHeight: 26,
    color: SF.cocoa,
    paddingHorizontal: SPACE.lg,
    marginBottom: SPACE.sm,
  },
  productCard: {
    paddingHorizontal: SPACE.lg,
    paddingVertical: SPACE.md,
    backgroundColor: SF.paper,
  },
  productDivider: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: SF.line,
  },
  productRow: {
    flexDirection: 'row',
    gap: SPACE.md,
  },
  productThumbWell: {
    width: 80,
    height: 80,
    borderRadius: RADIUS.md,
    backgroundColor: SF.cream,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  productCardImage: {
    width: '100%',
    height: '100%',
  },
  productInfo: {
    flex: 1,
  },
  productHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: SPACE.sm,
  },
  productName: {
    ...TYPE.bodyStrong,
    color: SF.cocoa,
    flexShrink: 1,
  },
  productPrice: {
    fontSize: 20,
    lineHeight: 25,
    color: SF.cocoa,
  },
  productMeta: {
    ...TYPE.meta,
    color: SF.ink2,
  },
  description: {
    ...TYPE.meta,
    color: SF.ink,
    marginTop: 4,
  },
  productActions: {
    flexDirection: 'row',
    gap: SPACE.sm,
    marginTop: SPACE.md,
  },
  productActionButton: {
    flex: 1,
  },
  deleteButton: {
    minHeight: 52,
    borderRadius: RADIUS.lg,
    borderWidth: 1.5,
    borderColor: SF.line,
    backgroundColor: SF.paper,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACE.sm,
    overflow: 'hidden',
  },
  deleteText: {
    ...TYPE.label,
    fontSize: 16,
    color: SF.danger,
  },
  buyButton: {
    marginTop: SPACE.md,
  },
  // Delivery booking
  formCard: {
    paddingHorizontal: SPACE.lg,
  },
  formBand: {
    height: 6,
    backgroundColor: SF.wash,
    marginHorizontal: -SPACE.lg,
    marginTop: SPACE.sm,
    marginBottom: SPACE.lg,
  },
  formSectionTitle: {
    fontSize: 18,
    lineHeight: 24,
    color: SF.cocoa,
    marginBottom: SPACE.md,
  },
  fieldLabel: {
    ...TYPE.label,
    color: SF.cocoa,
    marginBottom: 6,
    marginTop: SPACE.xs,
  },
  distanceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: SPACE.md,
  },
  distanceText: {
    ...TYPE.label,
    color: SF.awning,
  },
  manualAddressField: {
    marginTop: SPACE.sm,
    marginBottom: SPACE.sm,
  },
  noteRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
    marginBottom: SPACE.md,
  },
  manualAddressNote: {
    ...TYPE.meta,
    color: SF.ink2,
    flex: 1,
  },
  instructionsField: {
    marginTop: SPACE.md,
  },
  deliveryFeeContainer: {
    backgroundColor: SF.wash,
    borderRadius: RADIUS.md,
    padding: SPACE.md,
    marginTop: SPACE.xs,
    marginBottom: SPACE.lg,
    gap: 4,
  },
  deliveryFeeLabel: {
    ...TYPE.body,
    color: SF.ink,
  },
  prepaidNote: {
    ...TYPE.meta,
    color: SF.awning,
  },
  totalAmount: {
    fontSize: 22,
    lineHeight: 28,
    color: SF.cocoa,
    marginTop: 4,
  },
  bookButton: {
    marginBottom: SPACE.sm,
  },
  snackbar: {
    backgroundColor: SF.cocoa,
    borderRadius: RADIUS.md,
    marginBottom: NAV_CLEARANCE - 60,
  },
  snackbarText: {
    ...TYPE.body,
    color: SF.onCocoa,
  },
});
