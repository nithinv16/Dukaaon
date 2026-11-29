# Product
<!-- impeccable:product-schema 1 -->

## Platform
android

Expo / React Native app (Expo SDK 53, RN 0.79, expo-router, react-native-paper). Android first; iOS builds exist but the users are on budget Android phones.

## Users
- **Primary: kirana (neighbourhood grocery) shop owners in India, aged 30–70, skewing older.** They restock their shop from nearby wholesalers and manufacturers, usually from inside the shop between customers, on a budget Android phone with a small screen, patchy 3G/4G and the screen brightness turned down. Many have reduced near vision, tap imprecisely, and prefer their own language (Hindi, Malayalam, Tamil, Telugu, Kannada, Marathi, Bengali, or English). They are comfortable with phone calls and WhatsApp, less so with apps, and often get help from a family member.
- **Secondary: wholesalers / sellers** who receive and fulfil those orders (separate seller screens under `app/(main)/wholesaler`). Not the focus of retailer design work.

## Product Purpose
Let a shop owner restock quickly from sellers near them, at wholesale prices, in their own language, and trust that the order and the money went through. Success: a retailer reorders their usual stock in a few taps, can read every price and total without glasses strain, and never wonders whether they paid twice or whether the order reached the seller.

## Positioning
A B2B ordering app built around nearby sellers for small shops, not a consumer quick-commerce app. Products come from wholesalers and manufacturers within the retailer's chosen distance (1–100 km), sold in pack sizes and minimum quantities, with cash on delivery, online payment, credit (loans) and stock sharing between shops. A human is always one tap away ("Call to Order").

## Operating Context
- Ordering happens in short bursts inside a busy shop, often one-handed, often in bright daylight or a dim shop.
- Retailers think in pack sizes and margins: "1 bag = 25 kg", MRP vs. their buying price, minimum order quantity.
- Common ways in: search (typed or spoken, often in transliterated Hindi such as "chawal", "atta"), category browsing, reorder of past orders, and calling the office to place an order by phone.
- Payment is mostly cash on delivery; online payment via Razorpay; credit through the Loans section.
- Retailer navigation (binding, see Brand Commitments): floating bottom bar with Home, Stock Sharing, Call to Order (centre), Loans, Profile.

## Capabilities and Constraints
- Eight UI languages (en, hi, ml, ta, te, kn, mr, bn). UI strings use bundled offline translations (`constants/translations/`); product names and seller text come from the database, mostly in English.
- App-wide text size setting (small to extra large) scales all text at runtime (`utils/fontScale.ts`), so layouts must not use fixed heights for text.
- Light theme only.
- Budget Android: avoid heavy real-time blur, large images and constant animation; real blur may need a solid fallback.
- Product photos are uploaded by sellers and are missing or poor for many products. **Designs must work fully without product photos**; a photo, when present, may enhance a tile but nothing may depend on it.
- No delivery-time data exists. Do not promise delivery times ("10 minutes", "by 6 pm") anywhere.
- Seller distance, pack size/unit, minimum quantity, price, MRP (when present) and stock status are available per product.

## Brand Commitments
- **Name and logo stay:** "dukaaOn" wordmark with the shopfront icon (scalloped awning), `assets/images/logo.png` and `assets/logo.png`. The logo's colours: saffron #F86E12, awning red-orange #D64000, cream #F8E0BA, cocoa #4E3C38.
- **Look:** the user pinned "the old Dukaaon" look as the starting point: warm orange identity, glass on floating elements, and above all the **floating, fully rounded bottom navigation pill**. Refine and raise it; do not replace it with another world.
- **Craft bar:** Zepto and Swiggy Instamart (references for speed, density and finish, not for their colours or identity).
- **Feel:** a balance of "trusted, quick, warm" and "premium, calm, simple".
- **Explicit dislike:** anything that "looks AI-generated" or templated.

## Evidence on Hand
- Logo assets listed above.
- Real category names in `constants/categories.ts` (Rice & Grains, Atta & Wheat, Dal & Pulses, Oil & Ghee, …).
- Existing category illustrations in `assets/images/categories/*.png` are generic clip-art; the user considers that style AI-looking. Do not build the design around them.
- No customer testimonials, ratings, delivery times or savings statistics exist. Do not invent any.

## Product Principles
1. **Every price is readable at arm's length.** Price, pack size and total outrank everything else on a product or order.
2. **Nothing moves unless the user moved it.** No auto-scrolling, rotating or hiding UI.
3. **A person is always one tap away.** Calling or WhatsApp-ing Dukaaon or the seller is never buried.
4. **Say what happened.** Every action confirms in plain words in the user's language; money states (paid, pending, cash on delivery) are never ambiguous.
5. **Works on the worst phone in the market.** Budget hardware, slow network, large text setting, no product photo.

## Accessibility & Inclusion
- Text contrast ≥ 4.5:1 (prices and key numbers aim higher); body text ≥ 16, secondary ≥ 14.
- Touch targets ≥ 48dp.
- Layout must hold at the "Extra Large" (1.3×) text size and in Indic scripts, which run taller than Latin.
- Destructive actions need confirmation or undo.
