/**
 * Canonical product taxonomy.
 *
 * MUST stay in sync with the `categories` / `subcategories` tables, seeded by
 * supabase/migrations/20260827000000_seed_canonical_taxonomy.sql. The `id`
 * values here are the DB `slug` values, which is what makes the two line up.
 *
 * Background: this list, the DB tables, and the free-text products.category
 * column had all drifted apart, producing duplicate browsable categories
 * ('Groceries' vs 'food & groceries' vs 'Food & Beverages'). The DB tables are
 * the source of truth for navigation because routing needs real UUIDs; this
 * list exists for name lookup and any non-navigational rendering. Adding a
 * category here without adding it to the migration will silently do nothing.
 *
 * Naming: the audience is rural retailers, so these use plain shop-floor words
 * ('Cleaning & Washing', not 'Home Care'; 'Clothes & Footwear', not 'Apparel').
 * Keep it that way.
 *
 * Departments for lines not yet stocked (Cigarette & Tobacco, Toys & Gifts,
 * Utensils & Kitchen, ...) are intentionally present so new products have an
 * obvious home instead of prompting a brand-new top-level category, which is
 * how the original sprawl happened.
 */
export const PRODUCT_CATEGORIES = [
  {
    id: 'rice-grains',
    name: 'Rice & Grains',
    subcategories: [
      { id: 'rice', name: 'Rice' },
      { id: 'atta-wheat', name: 'Atta & Wheat' },
      { id: 'maida', name: 'Maida' },
      { id: 'sooji-rava', name: 'Sooji & Rava' },
      { id: 'aval-poha', name: 'Aval & Poha' },
      { id: 'other-flour', name: 'Other Flour' }
    ]
  },
  {
    id: 'dal-pulses',
    name: 'Dal & Pulses',
    subcategories: [
      { id: 'toor-dal', name: 'Toor Dal' },
      { id: 'gram-chana', name: 'Gram & Chana' },
      { id: 'moong-dal', name: 'Moong Dal' },
      { id: 'urad-dal', name: 'Urad Dal' },
      { id: 'masur-dal', name: 'Masur Dal' },
      { id: 'peas', name: 'Peas' },
      { id: 'other-dal', name: 'Other Dal' }
    ]
  },
  {
    id: 'oil-ghee',
    name: 'Oil & Ghee',
    subcategories: [
      { id: 'coconut-oil', name: 'Coconut Oil' },
      { id: 'gingelly-oil', name: 'Gingelly Oil' },
      { id: 'sunflower-oil', name: 'Sunflower Oil' },
      { id: 'rice-bran-oil', name: 'Rice Bran Oil' },
      { id: 'palm-oil-vanaspati', name: 'Palm Oil & Vanaspati' },
      { id: 'mustard-oil', name: 'Mustard Oil' },
      { id: 'ghee', name: 'Ghee' }
    ]
  },
  {
    id: 'masala-spices',
    name: 'Masala & Spices',
    subcategories: [
      { id: 'whole-spices', name: 'Whole Spices' },
      { id: 'spice-powder', name: 'Spice Powder' },
      { id: 'ready-masala', name: 'Ready Masala' },
      { id: 'kayam', name: 'Kayam' },
      { id: 'cooking-items', name: 'Cooking Items' }
    ]
  },
  {
    id: 'sugar-salt-jaggery',
    name: 'Sugar, Salt & Jaggery',
    subcategories: [
      { id: 'sugar', name: 'Sugar' },
      { id: 'salt', name: 'Salt' },
      { id: 'jaggery', name: 'Jaggery' }
    ]
  },
  {
    id: 'tea-coffee-drinks',
    name: 'Tea, Coffee & Drinks',
    subcategories: [
      { id: 'tea', name: 'Tea' },
      { id: 'coffee', name: 'Coffee' },
      { id: 'health-drinks', name: 'Health Drinks' },
      { id: 'cold-drinks-juice', name: 'Cold Drinks & Juice' },
      { id: 'water', name: 'Water' }
    ]
  },
  {
    id: 'milk-dairy',
    name: 'Milk & Dairy',
    subcategories: [
      { id: 'milk', name: 'Milk' },
      { id: 'milk-powder', name: 'Milk Powder' },
      { id: 'butter-cream', name: 'Butter & Cream' },
      { id: 'ice-cream', name: 'Ice Cream' }
    ]
  },
  {
    id: 'biscuits-snacks',
    name: 'Biscuits & Snacks',
    subcategories: [
      { id: 'biscuits', name: 'Biscuits' },
      { id: 'cookies', name: 'Cookies' },
      { id: 'chips-mixture', name: 'Chips & Mixture' },
      { id: 'chocolate-candy', name: 'Chocolate & Candy' },
      { id: 'sweets', name: 'Sweets' }
    ]
  },
  {
    id: 'packet-food',
    name: 'Packet Food',
    subcategories: [
      { id: 'noodles-semiya', name: 'Noodles & Semiya' },
      { id: 'puttu-podi-mixes', name: 'Puttu Podi & Mixes' },
      { id: 'pickle', name: 'Pickle' },
      { id: 'sauce-ketchup', name: 'Sauce & Ketchup' },
      { id: 'jam-spread', name: 'Jam & Spread' },
      { id: 'cereal-oats', name: 'Cereal & Oats' },
      { id: 'dry-fruits', name: 'Dry Fruits' }
    ]
  },
  {
    id: 'cleaning-washing',
    name: 'Cleaning & Washing',
    subcategories: [
      { id: 'washing-powder', name: 'Washing Powder' },
      { id: 'washing-soap', name: 'Washing Soap' },
      { id: 'dishwash', name: 'Dishwash' },
      { id: 'floor-toilet-cleaner', name: 'Floor & Toilet Cleaner' },
      { id: 'fabric-softener', name: 'Fabric Softener' },
      { id: 'room-freshener', name: 'Room Freshener' },
      { id: 'mosquito-pest', name: 'Mosquito & Pest' },
      { id: 'paper-disposable', name: 'Paper & Disposable' }
    ]
  },
  {
    id: 'soap-personal-care',
    name: 'Soap & Personal Care',
    subcategories: [
      { id: 'bath-soap-body-wash', name: 'Bath Soap & Body Wash' },
      { id: 'hair-oil-shampoo', name: 'Hair Oil & Shampoo' },
      { id: 'tooth-paste-brush', name: 'Tooth Paste & Brush' },
      { id: 'face-skin-care', name: 'Face & Skin Care' },
      { id: 'shaving-items', name: 'Shaving Items' },
      { id: 'ladies-pads', name: 'Ladies Pads' },
      { id: 'baby-care', name: 'Baby Care' },
      { id: 'perfume-deo', name: 'Perfume & Deo' }
    ]
  },
  {
    id: 'cigarette-tobacco',
    name: 'Cigarette & Tobacco',
    subcategories: [
      { id: 'cigarette', name: 'Cigarette' },
      { id: 'beedi', name: 'Beedi' },
      { id: 'chewing-tobacco', name: 'Chewing Tobacco' },
      { id: 'lighter-match', name: 'Lighter & Match' }
    ]
  },
  {
    id: 'pooja-items',
    name: 'Pooja Items',
    subcategories: [
      { id: 'candle', name: 'Candle' },
      { id: 'agarbatti', name: 'Agarbatti' },
      { id: 'lamp-oil', name: 'Lamp Oil' },
      { id: 'match-box', name: 'Match Box' },
      { id: 'other-pooja-items', name: 'Other Pooja Items' }
    ]
  },
  {
    id: 'utensils-kitchen',
    name: 'Utensils & Kitchen',
    subcategories: [
      { id: 'steel-utensils', name: 'Steel Utensils' },
      { id: 'cookware', name: 'Cookware' },
      { id: 'plastic-items', name: 'Plastic Items' },
      { id: 'storage-box', name: 'Storage Box' },
      { id: 'plates-glasses', name: 'Plates & Glasses' },
      { id: 'cleaning-tools', name: 'Cleaning Tools' }
    ]
  },
  {
    id: 'stationery-books',
    name: 'Stationery & Books',
    subcategories: [
      { id: 'notebook-register', name: 'Notebook & Register' },
      { id: 'pen-pencil', name: 'Pen & Pencil' },
      { id: 'books', name: 'Books' },
      { id: 'colors-drawing', name: 'Colors & Drawing' },
      { id: 'office-items', name: 'Office Items' },
      { id: 'school-items', name: 'School Items' }
    ]
  },
  {
    id: 'toys-gifts',
    name: 'Toys & Gifts',
    subcategories: [
      { id: 'toys', name: 'Toys' },
      { id: 'games', name: 'Games' },
      { id: 'sports-items', name: 'Sports Items' },
      { id: 'gift-items', name: 'Gift Items' },
      { id: 'party-decoration', name: 'Party & Decoration' }
    ]
  },
  {
    id: 'clothes-footwear',
    name: 'Clothes & Footwear',
    subcategories: [
      { id: 'ladies-wear', name: 'Ladies Wear' },
      { id: 'mens-wear', name: 'Men\'s Wear' },
      { id: 'kids-wear', name: 'Kids Wear' },
      { id: 'inner-wear', name: 'Inner Wear' },
      { id: 'footwear', name: 'Footwear' },
      { id: 'bags', name: 'Bags' }
    ]
  },
  {
    id: 'hardware-paint',
    name: 'Hardware & Paint',
    subcategories: [
      { id: 'gum-m-seal', name: 'Gum & M-Seal' },
      { id: 'paint-dye', name: 'Paint & Dye' },
      { id: 'tools', name: 'Tools' },
      { id: 'electrical-items', name: 'Electrical Items' }
    ]
  },
  {
    id: 'cattle-feed-farm',
    name: 'Cattle Feed & Farm',
    subcategories: [
      { id: 'cattle-feed', name: 'Cattle Feed' },
      { id: 'poultry-feed', name: 'Poultry Feed' },
      { id: 'goat-feed', name: 'Goat Feed' },
      { id: 'oil-cake-husk', name: 'Oil Cake & Husk' },
      { id: 'seeds', name: 'Seeds' },
      { id: 'farm-items', name: 'Farm Items' }
    ]
  },
  {
    id: 'vegetables-fruits',
    name: 'Vegetables & Fruits',
    subcategories: [
      { id: 'vegetables', name: 'Vegetables' },
      { id: 'fruits', name: 'Fruits' },
      { id: 'onion-potato', name: 'Onion & Potato' }
    ]
  }
];

/**
 * Canonical category slugs, for validating that a category name/slug belongs to
 * the approved set before it is created or assigned.
 */
export const CANONICAL_CATEGORY_SLUGS: readonly string[] = PRODUCT_CATEGORIES.map(c => c.id);

/**
 * Canonical category names, lowercased, for the same purpose keyed by name.
 */
export const CANONICAL_CATEGORY_NAMES: readonly string[] = PRODUCT_CATEGORIES.map(c =>
  c.name.toLowerCase()
);
