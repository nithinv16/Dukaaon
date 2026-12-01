# Design: Shopfront

Visual system for the Dukaaon retailer app. Product truth lives in `PRODUCT.md`; this file owns visual decisions. Approved by the product owner on 2026-11-18 from `docs/design/shopfront-direction.html`.

## Direction
**Pinned by the user:** the old Dukaaon look (warm orange identity, floating rounded bottom navigation, glass on floating parts), raised to the craft bar of Zepto and Swiggy Instamart, feeling "trusted, quick, warm" and "premium, calm, simple". No direction roll was run: the direction was pinned whole.

**World:** the dukaaOn logo itself, a shopfront. Every colour is a logo colour. The one signature is the logo's **scalloped awning**: saffron headers end in a scalloped edge that hangs over the content, so every screen reads as the front of a shop. Everything below the awning is quiet white so prices carry the screen.

**Spend boldness once.** The awning is the only decorative element. Do not add other ornaments, gradients, glows or patterns.

## Tokens
Code: `constants/shopfront.ts` (`SF`, `RADIUS`, `SPACE`, `TYPE`, `MOTION`, `SHADOW`, `MIN_TOUCH`).

| Token | Hex | Use | Text on it |
|---|---|---|---|
| saffron | #F86E12 | Header ground, awning, call button, "View cart" chip | cocoa only (5.35:1) |
| awning | #C43A00 | Actions: Add, steppers, primary buttons, links, active nav | white (5.3:1) |
| cream | #FFF0D9 | Pack panels, chips, icon wells, active nav pill | cocoa/ink/awning |
| cocoa | #2E211D | Headings, prices, cart bar ground | on white 15.5:1; cream on it |
| ink | #4E3C38 | Body text | 10.4:1 on white |
| ink2 | #6E5A52 | Secondary text (lightest allowed text) | 6.5:1 on white |
| wash / line | #F7F1EA / #EFE4D8 | Section separators / hairlines | — |
| save | #1E7A3A | Savings, paid | 5.4:1 on white |

Rules: never put white text on saffron (2.9:1). Do not use greys; secondary text is ink2, tinted from cocoa. The old `COLORS.orange` (#FF7D00) is replaced by saffron for fills and awning for anything carrying text.

## Type
- **Display:** Baloo, 700 only, in the version for the app language's script (Baloo 2 for en/hi/mr, Chettan 2 ml, Thambi 2 ta, Tammudu 2 te, Tamma 2 kn, Da 2 bn). Use `<DisplayText>` (`components/shopfront/DisplayText.tsx`) for headings, prices, pack sizes, totals and primary button labels. Never set `fontWeight` on it.
- **Body:** the system font (Roboto/Noto on Android), sizes from `TYPE`: body 16, meta 14, labels 15 semibold.
- Prices 18–22, totals 22, pack sizes 27–30. Sentence case everywhere; no ALL CAPS labels, no eyebrow labels above headings.
- Layouts must hold at the 1.3× text setting and in Indic scripts: use `minHeight`, never fixed heights, on anything containing text.

## Layout and components
- **Header (saffron) + `<Awning>`** on Home and category screens. Plain white header with a 48dp back button on task screens (cart, checkout, order detail, forms).
- **Product card** (`components/shopfront/PackTile.tsx`): horizontal card, white with a 1px line border, radius 16. Left: a 104dp cream image well showing the seller's photo when it loads, otherwise the category `Pictogram`. Right: name (15.5 semibold, 2 lines), one small line with the pack size in awning bold plus "₹45.5/kg" (`utils/packSize.ts`), seller and distance, "Min. N", then price (display face 20) with MRP struck through and "Save ₹X" in save-green, with `AddStepper` at the bottom right level with the price. Pack size is small text, never a headline (product owner's request). Width 300 in horizontal rows; full width in lists.
- **Add / stepper** (`components/shopfront/AddStepper.tsx`): white button with a 2px awning border; becomes an awning-filled "− N +" stepper.
- **Cart bar** (`components/shopfront/CartBar.tsx`): cocoa bar sitting just above the nav on browsing screens, showing item count, running total and a saffron "View cart" chip. Its bottom edge runs through the Call button's centre: the button's top half sits in a semicircular notch with a 4dp transparent gap (product owner's request, saves height). Mounted once, in `BottomNav`.
- **Bottom nav:** floating, fully rounded pill (radius 34, 12dp side gap, 8dp bottom gap), tabs Home, Stock Sharing, Dai Agent (raised saffron button with white ring; cocoa chat bubble with a small smiling robot (`robot-happy`, like the Dai intro video) inside and a four-point sparkle on its top-right corner cut out by a saffron ring; label "Dai Agent" sits directly under the button, untranslated; ONE tap opens the Dai chat at once, no intro video), Loans, Profile. The phone call button (opens the Order by Call screen with Call Now and WhatsApp) lives in the Home header, left of the cart. The old press-and-hold and flipping button are gone. Active tab: cream pill behind the icon, awning icon and bold label. Glass: real blur on iOS; near-opaque white on Android.
- **Home layout is database-driven:** sections render in `home_sections.display_order` (and respect `target_user_types`); the app never re-ranks them. `personalized`/`order_again` render the Order again row from the retailer's own past orders. Current order: banner, nearby wholesalers, nearby manufacturers, Order again, trending, new arrivals, categories. The top banner changes by itself (product owner's request) following its config `auto_scroll`/`interval`, but never faster than 4s per slide, paused while touched, off screen or in the background; under Reduce Motion it still changes but jumps instead of sliding. It is 230dp tall by default (96-360dp, `home_sections.config.height`) and shows each image whole (contain) over a blurred copy of itself, never cropped, because the real banner art is square/portrait.
- **Category images** come from `utils/categoryImage.ts` `categoryImageSource()`: the DB `image_url` first, else the closest existing bundled or `category-images` bucket photo, else "more". Use it everywhere a category is shown. Pictograms are only the fallback inside product cards.
- **Active-order tracker** (Home): white card 10dp above the cart bar (or above the call button when there is no cart bar); a small awning "View all orders (N)" pill straddles its top edge, half outside.
- **Lists, not cards:** group with spacing, hairlines (line) and 6dp wash separators between sections. Never nest bordered or shadowed boxes.
- **Pictograms** (`components/shopfront/Pictogram.tsx`): one stroke family, 1.8–2px, round caps, awning colour on cream. Icons elsewhere: MaterialCommunityIcons outline set; never emoji.
- Touch targets ≥ 48dp (visual 40dp controls use hitSlop). Android ripple in cream on every pressable.

## Motion
Timings in `MOTION`. Short, decelerating (`Easing.out(Easing.cubic)`), never bouncing; exits 25% faster than entrances; native driver only. Nothing loops except loading indicators, and those stop off screen.

| Moment | What moves | Time |
|---|---|---|
| Top banner | Changes to the next banner every ≥4s; pauses on touch/off screen; jumps (no slide) under Reduce Motion | 4s+ |
| **Signature: the shop opens** | Awning scallops drop in left to right, once per app start (`<Awning unroll />`) | 360ms |
| Add → stepper | Stepper grows out of the Add button's right edge; quantity ticks on change; light haptic | 200 / 120ms |
| Cart bar | Rises 24dp and fades in when the first item is added; total ticks on change | 260ms |
| Screen change | Native slide from right (`(main)` stack) | 260ms |
| Order placed | Tick draws in once, success haptic | ≤500ms |
| Status change (pending → paid) | Colour change only | 200ms |
| Press | Android ripple in cream | native |

**Haptics** (`utils/haptics.ts`): `tapHaptic` on Add/stepper/toggles, `successHaptic` on order placed or payment confirmed, `warningHaptic` on errors.

**Reduce Motion** (`hooks/useReducedMotion.ts`): when the phone's setting is on, skip the awning unroll, slides, rises and flying items (screen changes fade instead); keep colour changes and haptics.

**Removed and not to return:** auto-scrolling product carousels, flipping or pulsing idle buttons, hide-on-scroll headers or nav, infinite decorative loops (e.g. the phone-order "comet"), staggered fade-ins on page load.
