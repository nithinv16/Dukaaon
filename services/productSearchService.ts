import { supabase } from './supabase/supabase';
import { translationService } from './translationService';

interface Product {
  id: string;
  name: string;
  category: string;
  subcategory: string;
  brand?: string;
  image_url?: string;
  price?: number;
  description?: string;
  seller_id?: string;
  stock_available?: number;
}

interface SearchResult {
  products: Product[];
  categories: string[];
  brands: string[];
  totalCount: number;
}

interface VoiceSearchOptions {
  query: string;
  language?: string;
  intent?: 'search' | 'order' | 'navigate';
  limit?: number;
  includeOutOfStock?: boolean;
  userLatitude?: number;
  userLongitude?: number;
  radiusKm?: number;
}

// Used when the user's location is known but no seller falls inside the
// radius. Filtering seller_id on this id matches nothing, so results come
// back empty instead of unfiltered.
const NO_NEARBY_SELLER_SENTINEL = '00000000-0000-0000-0000-000000000000';

interface ProcessedQuery {
  searchTerms: string[];
  category: string | null;
  brand: string | null;
  productNames: string[];
  originalQuery: string;
  categoryScore: number;
}

/**
 * Everyday shop words, Hindi/regional transliterations and common misspellings.
 * Each group lists equivalent search terms; the first entry is the English word
 * products are usually listed under. Used by expandSearchQuery (client-side
 * only; the search RPC itself is unchanged).
 */
export const SEARCH_SYNONYM_GROUPS: string[][] = [
  ['rice', 'chawal', 'चावल', 'chaawal', 'chaval', 'chawl', 'arisi', 'biyyam', 'akki', 'tandul', 'chal'],
  ['atta', 'wheat flour', 'aata', 'ata', 'आटा', 'gehun atta', 'gehu atta', 'godhi hittu'],
  ['maida', 'refined flour', 'all purpose flour'],
  ['besan', 'gram flour', 'chickpea flour', 'kadalai maavu'],
  ['suji', 'sooji', 'rava', 'rawa', 'semolina'],
  ['dal', 'pulses', 'daal', 'dhal', 'दाल', 'lentils', 'paruppu', 'pappu', 'bele', 'parippu'],
  ['toor dal', 'tur dal', 'arhar dal', 'tuvar dal', 'toor daal'],
  ['moong dal', 'mung dal', 'moong daal', 'green gram'],
  ['chana', 'chickpeas', 'chole', 'kabuli chana'],
  ['oil', 'tel', 'तेल', 'tael', 'ennai', 'nune', 'enna', 'cooking oil'],
  ['mustard oil', 'sarson tel', 'sarson ka tel', 'kachi ghani'],
  ['coconut oil', 'nariyal tel', 'velichenna', 'thengai ennai'],
  ['sugar', 'cheeni', 'चीनी', 'chini', 'shakkar', 'sakkarai', 'panchadara', 'sakkare'],
  ['salt', 'namak', 'नमक', 'namk', 'uppu', 'noon', 'mith'],
  ['jaggery', 'gud', 'gur', 'vellam', 'bellam', 'bella'],
  ['tea', 'chai', 'चाय', 'chai patti', 'chaha', 'tea powder', 'tea leaves'],
  ['milk', 'doodh', 'दूध', 'dudh', 'paal', 'palu', 'haalu'],
  ['ghee', 'ghi', 'घी', 'neyyi', 'nei', 'tuppa'],
  ['turmeric', 'haldi', 'हल्दी', 'haladi', 'manjal', 'pasupu', 'arishina', 'halad'],
  ['chilli', 'mirchi', 'chili', 'मिर्च', 'mirch', 'lal mirch', 'red chilli', 'milagai', 'karam'],
  ['coriander', 'dhaniya', 'dhania', 'kothamalli', 'dhaniyalu'],
  ['cumin', 'jeera', 'jira', 'zeera', 'seeragam', 'jeelakarra'],
  ['mustard', 'sarson', 'rai', 'kadugu', 'avalu'],
  ['masala', 'spices', 'spice', 'masale'],
  ['poha', 'pohe', 'aval', 'avalakki', 'flattened rice', 'beaten rice'],
  ['sabudana', 'sago', 'javvarisi'],
  ['peanut', 'groundnut', 'moongphali', 'mungfali', 'shengdana', 'verusenaga'],
  ['soap', 'sabun', 'साबुन', 'saabun', 'sopu', 'bath soap'],
  ['detergent', 'washing powder', 'detergent powder', 'kapde dhone ka powder'],
  ['shampoo', 'shampu', 'sampoo'],
  ['toothpaste', 'manjan', 'dant manjan', 'tooth paste'],
  ['biscuit', 'biscuits', 'cookies', 'biskut', 'बिस्कुट', 'cookie'],
  ['namkeen', 'namkin', 'mixture', 'snacks'],
  ['noodles', 'maggi', 'maggie', 'magi', 'instant noodles'],
  ['agarbatti', 'agarbathi', 'incense sticks', 'incense', 'dhoop'],
  ['matchbox', 'matches', 'machis', 'maachis', 'tikli'],
  ['candle', 'mombatti', 'mombati'],
  ['broom', 'jhadu', 'jharu', 'choolu'],
  ['onion', 'pyaz', 'pyaaz', 'kanda', 'vengayam', 'ullipaya'],
  ['potato', 'aloo', 'alu', 'batata'],
  ['egg', 'eggs', 'anda', 'ande', 'muttai'],
  ['bread', 'pav', 'double roti'],
  ['cold drink', 'soft drink', 'soda'],
  ['parle', 'parle-g', 'parleg', 'parle g'],
  ['britannia', 'britania', 'brittania'],
  ['nestle', 'nestlé', 'nestly'],
];

function normaliseSearchText(text: string): string {
  // Strip ASCII punctuation only, so Devanagari and other scripts are kept.
  return text.toLowerCase().replace(/[.,!?;:"'()[\]{}<>/\\|@#$%^&*+=~`_]/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Levenshtein distance capped early; small inputs only (search words). */
function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      rowMin = Math.min(rowMin, cur[j]);
    }
    if (rowMin > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

function findSynonymGroup(term: string): string[] | null {
  const exact = SEARCH_SYNONYM_GROUPS.find((group) => group.includes(term));
  if (exact) return exact;
  // Misspellings: allow 1 edit for 4-6 letter words, 2 edits for longer ones.
  if (term.length < 4 || /\s/.test(term)) return null;
  const max = term.length >= 7 ? 2 : 1;
  let best: { group: string[]; d: number } | null = null;
  for (const group of SEARCH_SYNONYM_GROUPS) {
    for (const candidate of group) {
      if (/\s/.test(candidate) || candidate.length < 4) continue;
      const d = editDistance(term, candidate, max);
      if (d <= max && (!best || d < best.d)) best = { group, d };
    }
  }
  return best ? best.group : null;
}

/**
 * Expand a search query with synonyms, local-language names and spelling fixes.
 * Returns the original (normalised) query first, then alternatives in the order
 * they should be tried, e.g. "chawal 5kg" -> ["chawal 5kg", "rice 5kg", ...].
 * Works in both directions ("rice" also yields "chawal").
 */
export function expandSearchQuery(query: string, maxResults: number = 4): string[] {
  const original = normaliseSearchText(query);
  if (!original) return [];
  const out: string[] = [original];
  const add = (q: string) => {
    const n = normaliseSearchText(q);
    if (n && !out.includes(n)) out.push(n);
  };

  // Whole-phrase match first ("sarson ka tel" -> "mustard oil").
  const phraseGroup = findSynonymGroup(original);
  if (phraseGroup) {
    phraseGroup.filter((g) => g !== original).forEach(add);
  }

  // Then word-by-word replacement, English canonical word first.
  const words = original.split(' ');
  words.forEach((word, index) => {
    const group = findSynonymGroup(word);
    if (!group) return;
    group
      .filter((alt) => alt !== word)
      .forEach((alt) => {
        const replaced = [...words];
        replaced[index] = alt;
        add(replaced.join(' '));
      });
  });

  return out.slice(0, Math.max(1, maxResults));
}

class ProductSearchService {
  /**
   * Enhanced product search with multilingual support
   */
  static async searchProducts(options: VoiceSearchOptions & { userLanguage?: string; translatedQuery?: string }): Promise<SearchResult> {
    const { query, language = 'en-US', intent = 'search', limit = 50, includeOutOfStock = true, userLatitude, userLongitude, radiusKm = 50, userLanguage = 'en', translatedQuery } = options;

    try {
      // Clean and process both original and translated queries
      const processedQuery = this.processVoiceQuery(query, language);
      const processedTranslatedQuery = translatedQuery ? this.processVoiceQuery(translatedQuery, 'en-US') : null;
      console.log('Processed search queries:', { original: processedQuery, translated: processedTranslatedQuery });

      // Get nearby wholesalers and manufacturers if location is provided
      let nearbySellerIds: string[] = [];
      // True only when we could not determine the nearby sellers at all (both
      // the RPC and the direct fallback failed). An empty nearbySellerIds with
      // this flag false means "genuinely nobody within radiusKm", which must
      // still filter the results - not show everything.
      let nearbyLookupFailed = false;
      const hasUserLocation = !!(userLatitude && userLongitude);
      if (userLatitude && userLongitude) {
        try {
          // Prefer RPC, but gracefully fallback to direct queries if RPC is missing
          let wholesalerIds: string[] = [];
          let manufacturerIds: string[] = [];

          const { data: nearbyWholesalers, error: wholesalerError } = await supabase
            .rpc('find_nearby_wholesalers', {
              radius_km: radiusKm,
              user_lat: userLatitude,
              user_lng: userLongitude
            });

          if (wholesalerError || !nearbyWholesalers) {
            console.warn('RPC find_nearby_wholesalers unavailable, using direct seller_details fallback.', wholesalerError);
            const { data: wholesalerRows, error: directWErr } = await supabase
              .from('seller_details')
              .select('user_id, latitude, longitude, seller_type')
              .eq('seller_type', 'wholesaler')
              .not('latitude', 'is', null)
              .not('longitude', 'is', null);

            if (directWErr) {
              console.error('Direct wholesaler fallback query error:', directWErr);
              nearbyLookupFailed = true;
            } else if (wholesalerRows && wholesalerRows.length > 0) {
              wholesalerIds = wholesalerRows
                .filter((row: any) => ProductSearchService.haversineDistanceKm(userLatitude, userLongitude, row.latitude, row.longitude) <= radiusKm)
                .map((row: any) => row.user_id);
              console.log(`Fallback wholesalers within ${radiusKm}km: ${wholesalerIds.length}`);
            }
          } else {
            wholesalerIds = nearbyWholesalers.map((w: any) => w.user_id);
            console.log(`RPC wholesalers within ${radiusKm}km: ${wholesalerIds.length}`);
          }

          const { data: nearbyManufacturers, error: manufacturerError } = await supabase
            .rpc('find_nearby_manufacturers', {
              radius_km: radiusKm,
              user_lat: userLatitude,
              user_lng: userLongitude
            });

          if (manufacturerError || !nearbyManufacturers) {
            console.warn('RPC find_nearby_manufacturers unavailable, using direct seller_details fallback.', manufacturerError);
            const { data: manufacturerRows, error: directMErr } = await supabase
              .from('seller_details')
              .select('user_id, latitude, longitude, seller_type')
              .eq('seller_type', 'manufacturer')
              .not('latitude', 'is', null)
              .not('longitude', 'is', null);

            if (directMErr) {
              console.error('Direct manufacturer fallback query error:', directMErr);
              nearbyLookupFailed = true;
            } else if (manufacturerRows && manufacturerRows.length > 0) {
              manufacturerIds = manufacturerRows
                .filter((row: any) => ProductSearchService.haversineDistanceKm(userLatitude, userLongitude, row.latitude, row.longitude) <= radiusKm)
                .map((row: any) => row.user_id);
              console.log(`Fallback manufacturers within ${radiusKm}km: ${manufacturerIds.length}`);
            }
          } else {
            manufacturerIds = nearbyManufacturers.map((m: any) => m.user_id);
            console.log(`RPC manufacturers within ${radiusKm}km: ${manufacturerIds.length}`);
          }

          // Combine and de-duplicate
          nearbySellerIds = [...new Set([...wholesalerIds, ...manufacturerIds])];
          console.log(`Total nearby sellers (combined): ${nearbySellerIds.length}`);

          if (nearbySellerIds.length === 0 && !nearbyLookupFailed) {
            console.log(`No sellers within ${radiusKm}km - returning no products (distance filter enforced)`);
          }
        } catch (error) {
          console.error('Error fetching nearby sellers:', error);
          nearbyLookupFailed = true;
          // Continue with search even if location-based filtering fails
        }
      } else {
        console.log('No user location provided, searching all sellers');
      }

      // Build the search query
      let searchQuery = supabase
        .from('products')
        .select(`
          id,
          name,
          category,
          subcategory,
          brand,
          image_url,
          price,
          description,
          seller_id,
          stock_available,
          min_quantity
        `);

      // Apply search filters with enhanced product name matching
      if (processedQuery.searchTerms.length > 0 || processedQuery.productNames.length > 0) {
        let hasSearchConditions = false;

        // Strategy 1: Prioritize detected product names (highest priority)
        if (processedQuery.productNames.length > 0) {
          const productNameConditions = [];
          for (const productName of processedQuery.productNames) {
            productNameConditions.push(`name.ilike.%${productName}%`);
            productNameConditions.push(`description.ilike.%${productName}%`);
          }
          if (productNameConditions.length > 0) {
            searchQuery = searchQuery.or(productNameConditions.join(','));
            hasSearchConditions = true;
          }
        }

        // Strategy 2: Search each term individually across all fields
        if (processedQuery.searchTerms.length > 0) {
          const termConditions = [];
          for (const term of processedQuery.searchTerms) {
            termConditions.push(`name.ilike.%${term}%`);
            termConditions.push(`category.ilike.%${term}%`);
            termConditions.push(`subcategory.ilike.%${term}%`);
            termConditions.push(`brand.ilike.%${term}%`);
            termConditions.push(`description.ilike.%${term}%`);
          }

          // Strategy 3: Search combined terms for exact product names
          const combinedTerm = processedQuery.searchTerms.join(' ');
          termConditions.push(`name.ilike.%${combinedTerm}%`);
          termConditions.push(`description.ilike.%${combinedTerm}%`);

          // Strategy 4: Search for partial matches with different combinations
          if (processedQuery.searchTerms.length > 1) {
            for (let i = 0; i < processedQuery.searchTerms.length - 1; i++) {
              const partialTerm = processedQuery.searchTerms.slice(i, i + 2).join(' ');
              termConditions.push(`name.ilike.%${partialTerm}%`);
            }
          }

          // Strategy 5: Fuzzy matching for common misspellings and brand variations
          const fuzzyTerms = processedQuery.searchTerms.map(term => {
            // Handle common misspellings and variations
            const variations: { [key: string]: string[] } = {
              'atta': ['ata', 'wheat flour', 'flour', 'gehun'],
              'haldi': ['turmeric', 'haladi'],
              'doodh': ['milk', 'dudh'],
              'chawal': ['rice', 'chaawal'],
              'namak': ['salt', 'namk'],
              // Brand variations
              'parle': ['parle-g', 'parleg', 'parle g'],
              'britannia': ['britania', 'britannia'],
              'nestle': ['nestlé', 'nestle'],
              'maggi': ['maggie', 'magi'],
              // Product type variations
              'biscuit': ['biscuits', 'cookies', 'cookie'],
              'biscuits': ['biscuit', 'cookies', 'cookie']
            };

            const termVariations = variations[term.toLowerCase()] || [];
            return [term, ...termVariations];
          }).flat();

          // Also try hyphenated combinations of adjacent terms
          if (processedQuery.searchTerms.length >= 2) {
            for (let i = 0; i < processedQuery.searchTerms.length - 1; i++) {
              const hyphenated = `${processedQuery.searchTerms[i]}-${processedQuery.searchTerms[i + 1]}`;
              fuzzyTerms.push(hyphenated);
            }
          }

          for (const fuzzyTerm of fuzzyTerms) {
            termConditions.push(`name.ilike.%${fuzzyTerm}%`);
            termConditions.push(`brand.ilike.%${fuzzyTerm}%`);
          }

          // Apply search conditions
          if (termConditions.length > 0) {
            if (hasSearchConditions) {
              // If we already have product name conditions, combine with AND
              searchQuery = searchQuery.or(termConditions.join(','));
            } else {
              searchQuery = searchQuery.or(termConditions.join(','));
            }
          }
        }
      }

      // Filter by specific categories if detected
      if (processedQuery.category) {
        searchQuery = searchQuery.eq('category', processedQuery.category);
      }

      // Filter by brand if detected
      if (processedQuery.brand) {
        searchQuery = searchQuery.eq('brand', processedQuery.brand);
      }

      // Filter by nearby sellers (wholesalers + manufacturers) if location is provided.
      // When the location is known and the lookup succeeded we always apply the
      // filter, even if the nearby list is empty - an empty list means nothing is
      // in range, so no products should be returned.
      if (hasUserLocation && !nearbyLookupFailed) {
        searchQuery = searchQuery.in(
          'seller_id',
          nearbySellerIds.length > 0 ? nearbySellerIds : [NO_NEARBY_SELLER_SENTINEL]
        );
      } else if (nearbySellerIds.length > 0) {
        searchQuery = searchQuery.in('seller_id', nearbySellerIds);
      }

      // Filter out of stock items if needed
      if (!includeOutOfStock) {
        searchQuery = searchQuery.gt('stock_available', 0);
      }

      // Apply limit and execute query
      console.log('Executing search query with filters applied');
      const { data: products, error, count } = await searchQuery
        .limit(limit)
        .order('name');

      console.log('Product search results:', { products, error, count });

      if (error) {
        console.error('Product search error:', error);
        throw error;
      }

      if (!products || products.length === 0) {
        console.log('No products found, trying simpler search...');
        // Fallback to simpler search if no results
        const fallbackQuery = supabase
          .from('products')
          .select(`
            id,
            name,
            category,
            subcategory,
            brand,
            image_url,
            price,
            description,
            seller_id,
            stock_available,
            min_quantity
          `);

        // Simple text search across name and description
        if (processedQuery.searchTerms.length > 0) {
          const simpleConditions = [];
          for (const term of processedQuery.searchTerms) {
            simpleConditions.push(`name.ilike.%${term}%`);
            simpleConditions.push(`description.ilike.%${term}%`);
          }
          fallbackQuery.or(simpleConditions.join(','));
        }

        // Filter by nearby sellers if available (same rule as the main query:
        // a known location with a successful lookup always filters)
        if (hasUserLocation && !nearbyLookupFailed) {
          fallbackQuery.in(
            'seller_id',
            nearbySellerIds.length > 0 ? nearbySellerIds : [NO_NEARBY_SELLER_SENTINEL]
          );
        } else if (nearbySellerIds.length > 0) {
          fallbackQuery.in('seller_id', nearbySellerIds);
        }

        const { data: fallbackProducts, error: fallbackError } = await fallbackQuery
          .limit(limit)
          .order('name');

        if (!fallbackError && fallbackProducts) {
          console.log('Fallback search found:', fallbackProducts.length, 'products');
          return {
            products: fallbackProducts,
            categories: [...new Set(fallbackProducts.map(p => p.category).filter(Boolean))] as string[],
            brands: [...new Set(fallbackProducts.map(p => p.brand).filter(Boolean))] as string[],
            totalCount: fallbackProducts.length
          };
        }
      }

      // Extract unique categories and brands from results
      const categories = [...new Set(products?.map(p => p.category).filter(Boolean))] as string[];
      const brands = [...new Set(products?.map(p => p.brand).filter(Boolean))] as string[];

      return {
        products: products || [],
        categories,
        brands,
        totalCount: count || products?.length || 0
      };

    } catch (error) {
      console.error('Error in product search:', error);
      return {
        products: [],
        categories: [],
        brands: [],
        totalCount: 0
      };
    }
  }

  /**
   * Process voice query to extract meaningful search terms
   */
  private static processVoiceQuery(query: string, language: string) {
    const lowerQuery = query.toLowerCase().trim();

    // Remove common voice command words
    const stopWords = {
      'en-US': ['i', 'want', 'need', 'search', 'for', 'find', 'show', 'me', 'get', 'buy', 'order', 'a', 'an', 'the', 'some'],
      'hi-IN': ['मुझे', 'चाहिए', 'खोजो', 'दिखाओ', 'लाओ', 'ऑर्डर', 'करो'],
      'te-IN': ['నాకు', 'కావాలి', 'చూపించు', 'తెచ్చు', 'ఆర్డర్'],
      'ta-IN': ['எனக்கு', 'வேண்டும்', 'காட்டு', 'கொண்டு', 'ஆர்டர்'],
      'kn-IN': ['ನನಗೆ', 'ಬೇಕು', 'ತೋರಿಸು', 'ತಂದು', 'ಆರ್ಡರ್']
    };

    const currentStopWords = stopWords[language as keyof typeof stopWords] || stopWords['en-US'];

    // Split query into words and remove stop words
    // Keep single-letter words if they appear to be part of a brand name (like 'g' in 'parle g')
    const allWords = lowerQuery.split(/\s+/);
    const words = allWords.filter((word, index) => {
      // Skip empty words
      if (word.length === 0) return false;
      // Skip stop words
      if (currentStopWords.includes(word)) return false;
      // Keep single letters if preceded by a known brand or product word
      if (word.length === 1) {
        const prevWord = allWords[index - 1];
        const knownBrands = ['parle', 'marie', 'good', 'top'];
        if (prevWord && knownBrands.some(b => prevWord.includes(b))) {
          return true;
        }
        return false;
      }
      return true;
    });

    // Enhanced product and category keywords
    const productKeywords = {
      // Groceries and Food Items
      'groceries': [
        'grocery', 'groceries', 'food', 'rice', 'dal', 'oil', 'flour', 'sugar', 'salt',
        'atta', 'wheat', 'maida', 'besan', 'rava', 'sooji', 'poha', 'upma',
        'turmeric', 'haldi', 'chili', 'mirchi', 'coriander', 'dhania', 'cumin', 'jeera',
        'mustard', 'sarson', 'fenugreek', 'methi', 'cardamom', 'elaichi',
        'milk', 'doodh', 'curd', 'dahi', 'paneer', 'cheese', 'butter', 'ghee',
        'onion', 'pyaz', 'potato', 'aloo', 'tomato', 'tamatar', 'ginger', 'adrak',
        'garlic', 'lehsun', 'green', 'vegetables', 'sabzi'
      ],
      'personal-care': [
        'soap', 'shampoo', 'toothpaste', 'cream', 'lotion', 'perfume', 'deodorant',
        'face wash', 'body wash', 'hair oil', 'moisturizer', 'sunscreen',
        'toothbrush', 'razor', 'shaving cream'
      ],
      'household': [
        'detergent', 'cleaner', 'brush', 'cloth', 'bucket', 'mop',
        'dishwash', 'floor cleaner', 'toilet cleaner', 'phenyl',
        'washing powder', 'fabric softener'
      ],
      'beverages': [
        'water', 'juice', 'tea', 'coffee', 'soft drink', 'cola',
        'chai', 'green tea', 'black tea', 'milk tea', 'lassi',
        'cold drink', 'energy drink'
      ],
      'snacks': [
        'biscuit', 'chips', 'namkeen', 'chocolate', 'candy', 'nuts',
        'cookies', 'crackers', 'wafers', 'mixture', 'sev', 'bhujia',
        'dry fruits', 'almonds', 'cashew', 'raisins', 'dates'
      ],
      'stationery': [
        'pen', 'pencil', 'notebook', 'paper', 'eraser', 'ruler',
        'marker', 'highlighter', 'stapler', 'scissors', 'glue'
      ]
    };

    // Detect category based on product keywords
    let detectedCategory = null;
    let categoryScore = 0;

    for (const [category, keywords] of Object.entries(productKeywords)) {
      const matches = keywords.filter(keyword => lowerQuery.includes(keyword)).length;
      if (matches > categoryScore) {
        categoryScore = matches;
        detectedCategory = category;
      }
    }

    // Detect common brand names (expanded list)
    const commonBrands = [
      'tata', 'amul', 'britannia', 'parle', 'nestle', 'unilever', 'colgate', 'dabur', 'patanjali',
      'maggi', 'knorr', 'kissan', 'mdh', 'everest', 'catch', 'aashirvaad', 'fortune',
      'saffola', 'sundrop', 'gemini', 'gold winner', 'pillsbury', 'quaker',
      'mother dairy', 'nandini', 'heritage', 'aavin'
    ];
    const detectedBrand = commonBrands.find(brand => lowerQuery.includes(brand));

    // Enhanced product name detection
    const productNames = [];

    // Check for common product combinations
    const productCombinations: { [key: string]: string[] } = {
      'wheat flour': ['atta', 'wheat flour', 'gehun ka atta'],
      'turmeric powder': ['turmeric', 'haldi', 'turmeric powder'],
      'milk': ['milk', 'doodh', 'fresh milk', 'toned milk'],
      'cooking oil': ['oil', 'cooking oil', 'sunflower oil', 'mustard oil'],
      'basmati rice': ['basmati', 'rice', 'basmati rice'],
      'tea': ['tea', 'chai', 'black tea', 'green tea'],
      'sugar': ['sugar', 'cheeni', 'white sugar'],
      'salt': ['salt', 'namak', 'iodized salt'],
      // Branded products
      'parle g': ['parle g', 'parle-g', 'parleg', 'parle g biscuit'],
      'parle-g': ['parle g', 'parle-g', 'parleg'],
      'good day': ['good day', 'goodday', 'britannia good day'],
      'marie gold': ['marie gold', 'marie', 'mariegold'],
      'maggi': ['maggi', 'maggie', 'maggi noodles'],
      'amul butter': ['amul butter', 'amul', 'butter amul'],
      'tata salt': ['tata salt', 'tata namak']
    };

    for (const [productName, variations] of Object.entries(productCombinations)) {
      if (variations.some(variation => lowerQuery.includes(variation))) {
        productNames.push(productName);
      }
    }

    return {
      searchTerms: words,
      category: detectedCategory,
      brand: detectedBrand,
      productNames: productNames,
      originalQuery: query,
      categoryScore: categoryScore
    };
  }

  /**
   * Get product suggestions based on partial input
   */
  static async getProductSuggestions(query: string, limit: number = 10): Promise<string[]> {
    try {
      const { data: products, error } = await supabase
        .from('products')
        .select('name')
        .ilike('name', `%${query}%`)
        .limit(limit);

      if (error) {
        console.error('Error fetching product suggestions:', error);
        return [];
      }

      return products?.map(p => p.name) || [];
    } catch (error) {
      console.error('Error in getProductSuggestions:', error);
      return [];
    }
  }

  /**
   * Apply multilingual text search to products
   */
  private static applyMultilingualTextSearch(
    products: any[],
    originalQuery: ProcessedQuery | null,
    translatedQuery: ProcessedQuery | null,
    userLanguage: string
  ): any[] {
    if ((!originalQuery || !originalQuery.searchTerms.length) &&
      (!translatedQuery || !translatedQuery.searchTerms.length)) {
      return products;
    }

    return products.filter(product => {
      const searchableText = [
        product.name,
        product.category,
        product.subcategory,
        product.brand,
        product.description
      ].filter(Boolean).join(' ').toLowerCase();

      let hasMatch = false;
      product._relevanceScore = 0;

      // Search with original query (user's language)
      if (originalQuery && originalQuery.searchTerms.length > 0) {
        const originalMatch = this.searchWithQuery(product, searchableText, originalQuery, userLanguage === 'en' ? 1.0 : 1.2);
        if (originalMatch) {
          hasMatch = true;
        }
      }

      // Search with translated query (English)
      if (translatedQuery && translatedQuery.searchTerms.length > 0) {
        const translatedMatch = this.searchWithQuery(product, searchableText, translatedQuery, userLanguage === 'en' ? 1.2 : 1.0);
        if (translatedMatch) {
          hasMatch = true;
        }
      }

      return hasMatch;
    });
  }

  /**
   * Search with a specific query and apply relevance scoring
   */
  private static searchWithQuery(
    product: any,
    searchableText: string,
    processedQuery: ProcessedQuery,
    scoreMultiplier: number = 1.0
  ): boolean {
    let hasMatch = false;

    // Strategy 1: Prioritize products where name contains search terms
    const nameMatches = processedQuery.searchTerms.some(term =>
      product.name?.toLowerCase().includes(term.toLowerCase())
    );

    if (nameMatches) {
      product._relevanceScore = (product._relevanceScore || 0) + (10 * scoreMultiplier);
      hasMatch = true;
    }

    // Strategy 2: Search for individual terms
    const individualMatches = processedQuery.searchTerms.some(term =>
      searchableText.includes(term.toLowerCase())
    );

    if (individualMatches) {
      product._relevanceScore = (product._relevanceScore || 0) + (5 * scoreMultiplier);
      hasMatch = true;
    }

    // Strategy 3: Search for combined terms
    const combinedQuery = processedQuery.searchTerms.join(' ').toLowerCase();
    if (searchableText.includes(combinedQuery)) {
      product._relevanceScore = (product._relevanceScore || 0) + (8 * scoreMultiplier);
      hasMatch = true;
    }

    // Strategy 4: Partial matches
    const partialMatches = processedQuery.searchTerms.some(term => {
      return searchableText.split(' ').some(word =>
        word.startsWith(term.toLowerCase()) || term.toLowerCase().startsWith(word)
      );
    });

    if (partialMatches) {
      product._relevanceScore = (product._relevanceScore || 0) + (3 * scoreMultiplier);
      hasMatch = true;
    }

    // Strategy 5: Fuzzy matching for common misspellings
    const fuzzyMatches = processedQuery.searchTerms.some(term => {
      return this.fuzzyMatch(term.toLowerCase(), searchableText);
    });

    if (fuzzyMatches) {
      product._relevanceScore = (product._relevanceScore || 0) + (2 * scoreMultiplier);
      hasMatch = true;
    }

    return hasMatch;
  }

  /**
   * Apply text search to products (legacy method for backward compatibility)
   */
  private static applyTextSearch(products: any[], processedQuery: ProcessedQuery): any[] {
    return this.applyMultilingualTextSearch(products, processedQuery, null, 'en');
  }

  /**
   * Sort products by multilingual relevance score
   */
  private static sortByMultilingualRelevance(
    products: any[],
    originalQuery: ProcessedQuery | null,
    translatedQuery: ProcessedQuery | null,
    userLanguage: string
  ): any[] {
    return products.sort((a, b) => {
      const scoreA = a._relevanceScore || 0;
      const scoreB = b._relevanceScore || 0;

      if (scoreA !== scoreB) {
        return scoreB - scoreA; // Higher score first
      }

      // Secondary sort by name similarity (prioritize user's language)
      const nameA = a.name?.toLowerCase() || '';
      const nameB = b.name?.toLowerCase() || '';

      let maxSimilarityA = 0;
      let maxSimilarityB = 0;

      // Calculate similarity with original query
      if (originalQuery && originalQuery.searchTerms.length > 0) {
        const originalQueryTerms = originalQuery.searchTerms.join(' ').toLowerCase();
        const similarityA = this.calculateStringSimilarity(nameA, originalQueryTerms);
        const similarityB = this.calculateStringSimilarity(nameB, originalQueryTerms);

        maxSimilarityA = Math.max(maxSimilarityA, similarityA * (userLanguage === 'en' ? 1.0 : 1.2));
        maxSimilarityB = Math.max(maxSimilarityB, similarityB * (userLanguage === 'en' ? 1.0 : 1.2));
      }

      // Calculate similarity with translated query
      if (translatedQuery && translatedQuery.searchTerms.length > 0) {
        const translatedQueryTerms = translatedQuery.searchTerms.join(' ').toLowerCase();
        const similarityA = this.calculateStringSimilarity(nameA, translatedQueryTerms);
        const similarityB = this.calculateStringSimilarity(nameB, translatedQueryTerms);

        maxSimilarityA = Math.max(maxSimilarityA, similarityA * (userLanguage === 'en' ? 1.2 : 1.0));
        maxSimilarityB = Math.max(maxSimilarityB, similarityB * (userLanguage === 'en' ? 1.2 : 1.0));
      }

      if (maxSimilarityA !== maxSimilarityB) {
        return maxSimilarityB - maxSimilarityA;
      }

      // Tertiary sort by creation date (newer first)
      return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    });
  }

  /**
   * Sort products by relevance score (legacy method for backward compatibility)
   */
  private static sortByRelevance(products: any[], processedQuery: ProcessedQuery): any[] {
    return this.sortByMultilingualRelevance(products, processedQuery, null, 'en');
  }

  /**
   * Calculate string similarity using Levenshtein distance
   */
  private static calculateStringSimilarity(str1: string, str2: string): number {
    const len1 = str1.length;
    const len2 = str2.length;

    if (len1 === 0) return len2 === 0 ? 1 : 0;
    if (len2 === 0) return 0;

    const matrix = Array(len1 + 1).fill(null).map(() => Array(len2 + 1).fill(null));

    for (let i = 0; i <= len1; i++) matrix[i][0] = i;
    for (let j = 0; j <= len2; j++) matrix[0][j] = j;

    for (let i = 1; i <= len1; i++) {
      for (let j = 1; j <= len2; j++) {
        const cost = str1[i - 1] === str2[j - 1] ? 0 : 1;
        matrix[i][j] = Math.min(
          matrix[i - 1][j] + 1,
          matrix[i][j - 1] + 1,
          matrix[i - 1][j - 1] + cost
        );
      }
    }

    const maxLen = Math.max(len1, len2);
    return (maxLen - matrix[len1][len2]) / maxLen;
  }

  /**
   * Fuzzy matching for common misspellings and variations
   */
  private static fuzzyMatch(term: string, text: string): boolean {
    // Handle common misspellings and variations
    const variations: { [key: string]: string[] } = {
      'atta': ['ata', 'wheat flour', 'flour'],
      'haldi': ['turmeric', 'haladi'],
      'doodh': ['milk', 'dudh'],
      'chawal': ['rice', 'chaawal'],
      'namak': ['salt', 'namk'],
      'mirchi': ['chili', 'chilli', 'pepper'],
      'jeera': ['cumin', 'jira'],
      'dhania': ['coriander', 'cilantro']
    };

    // Check if term has variations
    const termVariations = variations[term] || [];

    // Check direct match
    if (text.includes(term)) return true;

    // Check variations
    return termVariations.some(variation => text.includes(variation));
  }

  /**
   * Find exact product match for ordering
   */
  static async findProductForOrder(productName: string): Promise<Product | null> {
    try {
      // First try exact match
      let { data: products, error } = await supabase
        .from('products')
        .select('*')
        .ilike('name', productName)
        .limit(1);

      if (error) throw error;

      // If no exact match, try partial match
      if (!products || products.length === 0) {
        ({ data: products, error } = await supabase
          .from('products')
          .select('*')
          .ilike('name', `%${productName}%`)
          .limit(1));

        if (error) throw error;
      }

      return products && products.length > 0 ? products[0] : null;
    } catch (error) {
      console.error('Error finding product for order:', error);
      return null;
    }
  }

  /**
   * Add product to cart (for voice ordering)
   */
  static async addToCartViaVoice(userId: string, productId: string, quantity: number = 1): Promise<boolean> {
    try {
      const { error } = await supabase
        .from('cart_items')
        .upsert({
          user_id: userId,
          product_id: productId,
          quantity: quantity,
          updated_at: new Date().toISOString()
        }, {
          onConflict: 'user_id,product_id'
        });

      if (error) throw error;

      return true;
    } catch (error) {
      console.error('Error adding to cart via voice:', error);
      return false;
    }
  }

  // Haversine distance (km) helper for fallback path calculations
  private static haversineDistanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
    const R = 6371; // km
    const toRad = (deg: number) => (deg * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a = Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(a));
  }
}

export default ProductSearchService;
export type { Product, SearchResult, VoiceSearchOptions };