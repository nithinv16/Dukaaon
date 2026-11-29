import React, { useState, useEffect } from 'react';
import { View, StyleSheet, FlatList, Image, Pressable } from 'react-native';
import { Text, ActivityIndicator } from 'react-native-paper';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useInstantTranslation } from '../../hooks/useInstantTranslation';
import { useRouter } from 'expo-router';
import { dynamicCategoryService } from '../../services/dynamic/dynamicCategoryService';
import { useLanguage } from '../../contexts/LanguageContext';
import { translationService } from '../../services/translationService';
import { getCategoryImage } from '../../constants/categoryImages';
import { categoryImageSource, ALL_CATEGORIES_IMAGE } from '../../utils/categoryImage';
import { RADIUS, SF } from '../../constants/shopfront';
import { useFontScale } from '../../utils/fontScale';

const TEXTS = {
    seeAll: 'See All',
    allCategories: 'All categories',
    all: 'All',
};

interface Category {
    id: string;
    name: string;
    slug: string;
    image_url?: string;
    display_order: number;
}

interface CategoryCarouselProps {
    title?: string;
    limit?: number;
    showProductCount?: boolean;
    /** 'grid' = large 3-column grid (home screen); 'carousel' = the old 2-row horizontal list. */
    layout?: 'grid' | 'carousel';
}

export function CategoryCarousel({
    title = 'Shop by Category',
    limit = 20, // Increased limit for 2 rows
    showProductCount = false,
    layout = 'carousel',
}: CategoryCarouselProps) {
    const router = useRouter();
    const { t } = useInstantTranslation(TEXTS);
    const { currentLanguage } = useLanguage();
    const largeText = useFontScale() > 1;
    const gridTileStyle = largeText ? [styles.gridTile, styles.gridTileWide] : styles.gridTile;
    const nameLines = largeText ? 3 : 2;
    // OPTIMIZATION: Initialize with cached categories SYNCHRONOUSLY
    const [categories, setCategories] = useState<Category[]>(() => {
        const cached = dynamicCategoryService.getCategoriesSync();
        return cached.slice(0, limit);
    });
    const [loading, setLoading] = useState(false); // Start as false - show cached content immediately
    const [translatedTitle, setTranslatedTitle] = useState(title);

    // Translate title (non-blocking)
    useEffect(() => {
        if (currentLanguage === 'en') {
            setTranslatedTitle(title);
            return;
        }
        // Check cache first for instant display
        const cached = translationService.getCachedTranslationSync(title, currentLanguage);
        if (cached) {
            setTranslatedTitle(cached);
        }
        // Translate in background if not cached
        translationService.translateText(title, currentLanguage)
            .then(result => setTranslatedTitle(result.translatedText))
            .catch(() => { }); // Keep original on error
    }, [title, currentLanguage]);

    // Store original (English) categories for re-translation when language changes
    const [originalCategories, setOriginalCategories] = React.useState<Category[]>([]);
    // English names by id: pictograms are matched on the English name, not the translation.
    const englishNames = React.useMemo(() => {
        const map: Record<string, string> = {};
        for (const cat of originalCategories) map[cat.id] = cat.name;
        return map;
    }, [originalCategories]);

    // Fetch categories ONCE - do NOT depend on currentLanguage
    useEffect(() => {
        let isMounted = true;

        const fetchCategories = async () => {
            try {
                // Only show loading if we don't have ANY cached data
                const cachedData = dynamicCategoryService.getCategoriesSync();
                if (cachedData.length === 0) {
                    setLoading(true);
                }

                const data = await dynamicCategoryService.getCategories();

                if (!isMounted) return;

                if (data && data.length > 0) {
                    // Apply limit
                    const limitedData = data.slice(0, limit);

                    // Store original data for re-translation
                    setOriginalCategories(limitedData);

                    // Show categories immediately (in English)
                    setCategories(limitedData);
                    setLoading(false);
                } else {
                    setCategories([]);
                    setOriginalCategories([]);
                    setLoading(false);
                }
            } catch (error) {
                console.error('Error fetching categories for carousel:', error);
                if (isMounted) {
                    setLoading(false);
                }
            }
        };

        fetchCategories();

        return () => {
            isMounted = false;
        };
    }, [limit]); // Only depend on limit, NOT currentLanguage

    // Translate categories when language changes (uses already-fetched data)
    useEffect(() => {
        if (originalCategories.length === 0) return;

        if (currentLanguage === 'en') {
            // Reset to English
            setCategories(originalCategories);
            return;
        }

        let isMounted = true;

        const translateCategories = async () => {
            try {
                // Use batch translation for efficiency (single API call)
                const names = originalCategories.map(cat => cat.name);
                const results = await translationService.translateBatch(names, currentLanguage);

                if (!isMounted) return;

                // Update with translated names
                const translatedCats = originalCategories.map((cat, i) => ({
                    ...cat,
                    name: results[i]?.translatedText || cat.name
                }));
                setCategories(translatedCats);
            } catch (error) {
                console.error('Error translating categories:', error);
            }
        };

        translateCategories();

        return () => {
            isMounted = false;
        };
    }, [currentLanguage, originalCategories]);

    const handleCategoryPress = (category: Category) => {
        const categoryParams = new URLSearchParams({
            type: 'category',
            name: category.name
        });
        router.push(`/(main)/screens/category/${category.id}?${categoryParams.toString()}`);
    };

    const getImageSource = (item: Category) => {
        if (item.image_url) return { uri: item.image_url };
        return getCategoryImage(item.slug);
    };

    // Chunk data into groups of 2 for the vertical column layout
    const chunkedCategories = React.useMemo(() => {
        const chunks = [];
        for (let i = 0; i < categories.length; i += 2) {
            chunks.push(categories.slice(i, i + 2));
        }
        return chunks;
    }, [categories]);

    const header = (
        <View style={styles.header}>
            <Text variant="titleLarge" style={styles.title}>{translatedTitle}</Text>
            <Pressable
                onPress={() => router.push('/(main)/screens/categories')}
                style={styles.seeAllButton}
                accessibilityRole="button"
                hitSlop={4}
            >
                <Text style={styles.seeAll}>{t.seeAll}</Text>
                <MaterialCommunityIcons name="chevron-right" size={22} color={SF.awning} />
            </Pressable>
        </View>
    );

    if (layout === 'grid') {
        // Shopfront grid (DESIGN.md): 4 columns of cream wells showing each
        // category's own image (DB image_url, else the bundled category image),
        // the last tile "All". Product owner's choice: keep the original images here.
        // At Large / Extra Large text, four columns cut names mid-word, so use
        // three wider columns and a third line, and fill the last row.
        const columns = largeText ? 3 : 4;
        const tileCount = Math.ceil(Math.max(1, limit) / columns) * columns;
        const gridItems = categories.slice(0, Math.max(1, tileCount - 1));
        if (gridItems.length === 0) {
            if (!loading) return null; // No data and not loading - hide completely
            // Static placeholder wells in the grid's shape (nothing moves).
            return (
                <View style={styles.grid} accessible={false} importantForAccessibility="no-hide-descendants">
                    {Array.from({ length: tileCount }, (_, i) => (
                        <View key={i} style={gridTileStyle}>
                            <View style={[styles.well, styles.wellPlaceholder]} />
                        </View>
                    ))}
                </View>
            );
        }
        return (
            <View style={styles.grid}>
                {gridItems.map((category) => {
                    return (
                        <Pressable
                            key={category.id}
                            style={gridTileStyle}
                            android_ripple={{ color: SF.cream2 }}
                            onPress={() => handleCategoryPress(category)}
                            accessibilityRole="button"
                            accessibilityLabel={category.name}
                        >
                            <View style={styles.well}>
                                <Image
                                    source={categoryImageSource(category, englishNames[category.id])}
                                    style={styles.wellImage}
                                    resizeMode="contain"
                                    accessible={false}
                                />
                            </View>
                            <Text style={styles.gridName} numberOfLines={nameLines}>
                                {category.name}
                            </Text>
                        </Pressable>
                    );
                })}
                <Pressable
                    style={gridTileStyle}
                    android_ripple={{ color: SF.cream2 }}
                    onPress={() => router.push('/(main)/screens/categories')}
                    accessibilityRole="button"
                    accessibilityLabel={t.allCategories}
                >
                    <View style={styles.well}>
                        <Image source={ALL_CATEGORIES_IMAGE} style={styles.wellImage} resizeMode="contain" accessible={false} />
                    </View>
                    <Text style={styles.gridName} numberOfLines={nameLines}>
                        {t.all}
                    </Text>
                </Pressable>
            </View>
        );
    }

    // Show minimal skeleton while loading (title + small indicator)
    // This provides visual feedback without blocking the entire UI
    if (categories.length === 0) {
        if (loading) {
            return (
                <View style={styles.container}>
                    <View style={styles.header}>
                        <Text variant="titleLarge" style={styles.title}>{translatedTitle}</Text>
                    </View>
                    <View style={styles.loadingContainer}>
                        <ActivityIndicator size="small" color={SF.awning} />
                    </View>
                </View>
            );
        }
        return null; // No data and not loading - hide completely
    }

    return (
        <View style={styles.container}>
            {header}

            <FlatList
                data={chunkedCategories}
                keyExtractor={(_, index) => `chunk-${index}`}
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.listContent}
                renderItem={({ item: chunk }) => (
                    <View style={styles.column}>
                        {chunk.map((category) => (
                            <Pressable
                                key={category.id}
                                style={styles.cardContainer}
                                onPress={() => handleCategoryPress(category)}
                                accessibilityRole="button"
                            >
                                <View style={styles.imageWrapper}>
                                    <Image
                                        source={getImageSource(category)}
                                        style={styles.image}
                                        resizeMode="cover"
                                    />
                                </View>
                                <Text style={styles.categoryName} numberOfLines={2}>
                                    {category.name}
                                </Text>
                            </Pressable>
                        ))}
                    </View>
                )}
            />
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        marginVertical: 12,
    },
    loadingContainer: {
        height: 150,
        justifyContent: 'center',
        alignItems: 'center',
    },
    header: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        paddingHorizontal: 16,
        marginBottom: 12,
    },
    title: {
        fontWeight: '700',
        fontSize: 20,
        color: SF.cocoa,
        letterSpacing: -0.5,
    },
    seeAllButton: {
        flexDirection: 'row',
        alignItems: 'center',
        minHeight: 48,
        paddingLeft: 12,
    },
    seeAll: {
        color: SF.awning,
        fontSize: 16,
        fontWeight: '700',
    },
    grid: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        paddingHorizontal: 12,
        marginTop: 20,
        rowGap: 6,
    },
    gridTileWide: {
        width: '33.333%',
    },
    gridTile: {
        width: '25%',
        alignItems: 'center',
        paddingHorizontal: 4,
        paddingTop: 2,
        paddingBottom: 6,
        borderRadius: RADIUS.lg,
        overflow: 'hidden',
    },
    wellImage: {
        width: '86%',
        height: '86%',
        borderRadius: RADIUS.md,
    },
    well: {
        alignSelf: 'stretch',
        height: 66,
        borderRadius: RADIUS.xl,
        backgroundColor: SF.cream,
        alignItems: 'center',
        justifyContent: 'center',
    },
    wellPlaceholder: {
        backgroundColor: SF.wash,
    },
    gridName: {
        marginTop: 6,
        fontSize: 13.5,
        lineHeight: 17,
        color: SF.cocoa,
        textAlign: 'center',
        fontWeight: '600',
    },
    listContent: {
        paddingHorizontal: 8,
    },
    column: {
        width: 92,
        marginRight: 12,
        gap: 16, // Space between rows
    },
    cardContainer: {
        alignItems: 'center',
        justifyContent: 'flex-start',
        minHeight: 112,
    },
    imageWrapper: {
        width: 64,
        height: 64,
        borderRadius: 32, // Circular
        backgroundColor: SF.wash,
        overflow: 'hidden',
        marginBottom: 8,
        borderWidth: 1,
        borderColor: SF.line,
    },
    image: {
        width: '100%',
        height: '100%',
    },
    categoryName: {
        fontSize: 14,
        color: SF.ink,
        textAlign: 'center',
        fontWeight: '500',
        lineHeight: 18,
    },
});
