# 13. UI/UX design specification

**Version:** 1.0 · **Date:** 5 December 2026 · **Owner:** Nati  
**Status:** USER-CONFIRMED features with DESIGN-BASELINE interface decisions.

The product should feel like a generous invitation to explore Liwa: useful while the visitor is there, worth keeping after they leave. Its reward is discovery, good products and memorable experiences. The rejected **Personal Impact Score** must not return under a different label. Do not guilt customers into spending or present ordinary shopping as charity.

The name, logo and final visual identity remain open. **Liwa Community Platform** and **AirPay** are working labels.

## 1. Experience principles

1. **Browse first.** Maps, shops, products, offers and event information are available without registration.
2. **Ask for an account at a meaningful moment.** Save a passport, follow a business, leave a review or keep an order. Explain the benefit and retain the interrupted context.
3. **Keep merchant control visible.** Offers name their business sponsor; community campaigns name participating businesses and their terms.
4. **Make payment status unmistakable.** A loading animation, QR scan or browser redirect never means money was received.
5. **Separate collection from spendable rewards.** Stamps tell the visitor’s story; rewards show specific terms, availability and expiry.
6. **Keep trust quiet and concrete.** Show business status, actual price, fulfillment details and actionable errors. Avoid decorative “verified” labels without a defined meaning.
7. **Build for phones in a busy place.** Large primary actions, readable sunlight contrast, short forms and camera-denied alternatives.
8. **Respect the customer after the visit.** Following a shop is separate from agreeing to marketing messages. Unsubscribe should be as easy as subscribe.

## 2. Proposed visual system

These are design starting points for Nati, not a locked brand.

| Element | Starting direction | Required behavior |
|---|---|---|
| Primary color | Deep palm green | Strong text/button contrast |
| Secondary surfaces | Warm ivory and neutral sand | Quiet background, no busy texture behind text |
| Accent | Restrained gold | Accent, not the sole signal of success or warning |
| Text | Dark neutral, generous line height | Readable English and Arabic at mobile sizes |
| Stamp artwork | Recognizable local categories and merchant identity | Remains distinguishable without color |
| Motion | Short transitions, gentle stamp reveal | Respects reduced-motion preference |
| Navigation | Familiar icons with labels | Icons alone cannot carry critical actions |
| Product photography | Real merchant media or clearly labeled fixtures | No fabricated evidence of real merchants |
| Status | Text plus icon and color | Pending, reversed and refunded cannot resemble successful payment |
| Tables | Compact on desktop, cards/detail views on phone | Never require horizontal scrolling to find primary action |

Use a shared token set for spacing, type, radius, color, elevation and motion. Default body size should target approximately 16 px on mobile; verify actual readability. Touch controls should aim for at least 44 × 44 CSS pixels. These are product design targets to check, not evidence of completed accessibility certification.

Do not over-style the merchant Sell screen. The customer passport may be expressive; a cashier needs speed, certainty and a clear total.

## 3. Application navigation

| Application | Main navigation | Context shown |
|---|---|---|
| Customer | Explore, Live, Passport, Saved, Account | Region; optional current trip |
| Business | Sell, Orders, Catalog, Promote, More | Active business and branch, current staff identity |
| Admin | Overview, Businesses, Content, Campaigns, Operations | Active region and authorized role |

Customer **Explore** combines the map/list switch, nearby businesses and route builder. **Saved** includes followed shops and optionally locally saved places; saving beyond the current browser requires a signed-in account. **Account** includes orders, notification preferences, privacy and session settings.

An unauthenticated customer opening Passport sees a short explanation and a sign-in/save prompt, not a fabricated collection. A guest who just paid sees their receipt and a specific “Save this purchase to your passport” action.

Business context switching must clear data from the previous business and refresh permissions. Do not flash one merchant’s totals in another merchant’s workspace. Branch-scoped employees see only assigned branches.

## 4. Customer screen inventory

Browser paths below are proposed **frontend routes**, not backend endpoint definitions. Each app is independently hosted; **/businesses/** in the customer app is a public view, while merchant management exists in the business app.

| Screen / route | Essential content | Actions and special states |
|---|---|---|
| Home / **/** | Region, search, featured local categories, live activity, passport introduction | Browse without login; no geolocation required |
| Explore / **/explore** | Map/list switch, category/open-now filters, distance if allowed, temporary stall dates | Empty area, denied location, map-provider failure, closed/expired branch |
| Business / **/businesses/:id** | Business story, product preview, videos, offers, reviews, branches/hours, contact/fulfillment | Follow, directions, open catalog; suspended/unavailable storefront |
| Product / **/products/:id** | Variant, price, stock statement, merchant, fulfillment methods, description/allergen field if supplied | Select variant/quantity; sold out; price changed |
| Route builder / **/routes/new** | Interests, starting place, available time, budget, travel mode | Generate/edit itinerary; no route available; partial/fallback estimate |
| Route detail / **/routes/preview** | Ordered stops, estimated travel and visit time, opening windows, optional challenge relevance | Remove/reorder stop, directions, reroute; one business closes |
| Live / **/live** | Timed merchant posts, short video, offers, events | Mute/play, captions when supplied, report; expired content excluded |
| QR checkout / **/checkout/[token]** | Merchant/branch, itemized immutable quote, total, supported payment methods | Claim session, explicit pay/confirm; expired, already claimed, cancelled |
| Payment status / **/checkout-status/:id** | Clear pending/confirmed/failure status and recovery instruction | Poll/reconnect; no second charge while result unknown |
| Receipt / **/orders/:id** | Items, paid amount, method/assurance, order/fulfillment status, receipt reference | Save to account, review when eligible, contact merchant; refund label |
| Passport / **/passport** | Stamp collection, categories, active challenges, reward link | Filter stamps; view provenance; reversed stamps remain in history |
| Stamp detail / **/passport/stamps/:id** | Merchant, activity type, channel, earned date, qualification and current status | Open associated order if authorized; reversed reason without exposing private fraud details |
| Challenges / **/challenges** | Active/available challenges, progress, sponsor and reward terms | Join if required; see ended challenge history |
| Challenge detail / **/challenges/:id** | Required activities, eligible merchants, dates, excluded payment assurance if relevant | View map/eligible shops; sold-out reward warning before enrollment |
| Rewards / **/rewards** | Available/reserved/redeemed/expired/revoked rewards | Read terms; reserve and present short-lived redemption code |
| Online cart / **/cart** | One merchant’s items, fulfillment, promo eligibility, full price | Requote changes; do not silently discard another merchant’s cart |
| Online checkout / **/checkout** | Contact/address or pickup, final quote, explicit payment | Validation, coverage unavailable, stock conflict, payment pending |
| Orders / **/orders** | Orders grouped by status with branch and fulfillment | Open receipt, reorder with current prices/stock |
| Saved / **/saved** | Followed businesses and saved places | Unfollow; separate communication toggles |
| Return to Liwa / **/return** | Upcoming experiences, merchant events, seasonal offers | Save event, directions or visit information; no invented booking system |
| Campaign list / **/campaigns** | Published regional campaigns, availability, sponsor and date | Open campaign; paused/sold-out states |
| Liwa Box / **/campaigns/:id/box** | Exact selection rule, eligible items, current count, full delivered/pickup price | Add/remove with caps, stock changes, quote expiry, merchant filters |
| Account / **/account** | Verified identity, locale, consents, sessions, privacy actions | Update own settings; explain identity verification |
| Notifications / **/notifications** | Transaction updates and opted-in campaign messages, visually distinguished | Mark read, change preferences, unsubscribe |
| Demo wallet / **/wallet** | Clearly labeled sandbox balance/history | Demo transfer only when enabled; no cash-value implication |

The first route result is a preview held in the current UI session; a persistent saved-route API is not assumed. Use route state or local draft storage for unsent route preferences and catalog filters. Do not place addresses, receipt secrets, phone numbers or payment information in shareable URLs.

## 5. Merchant screen inventory

| Screen | Required functions | Important restrictions |
|---|---|---|
| Onboarding | Verify contact, business identity, category, branch/stall, verification submission | Can draft while pending; cannot claim verified visibility |
| Review status | Submitted requirements, status, clear reason for rejection | Resubmission preserves relevant history |
| Business profile | Names/descriptions, story, photos, contact methods, public status | Owner sees suspension reason/action route |
| Branches and stalls | Coordinates, address, hours, date window, directions preview | A temporary stall disappears from active discovery after expiry |
| Catalog | Products/variants, prices, descriptions, available stock, media | Currency and scope clear; unavailable items retained in history |
| Inventory | Stock counts, reservations, adjustments with reason | Do not let a local display override server stock |
| Sell | Search/select variants, quantity, applicable merchant offers, total | Server quote controls totals; unavailable stock blocks opening |
| QR display | Business/branch, final amount, QR, expiry, cancellation | Do not edit the basket behind an already scanned quote |
| Checkout monitor | Claimed/not claimed, method, pending/paid state | Manual confirmation only for permitted staff and applicable methods |
| Orders | Status filter, item details, pickup/handover/shipping workflow | Show permitted transitions only; backend remains decisive |
| Refunds | Eligible lines/amount, previous refunds, reason, method/progress | Pending is not refunded; cash handling remains an explicit merchant action |
| Promote | Offers, videos, Live Liwa posts, future events | Terms, expiry and publication state required |
| Passport rewards | Merchant-defined reward, cost/stock/caps, qualifying terms | Merchant funds its promise; no arbitrary customer stamp button |
| Visit verification | Current visit proof/challenge and confirm result | Explain visit versus purchase; avoid continuous GPS requirement |
| Community campaigns | Invitation, proposed products, quantities, payout and terms version | Explicit accept/decline; changes require renewed acceptance |
| Communications | Audience definition using opt-in scope, preview and schedule | No export of every visitor’s contact data |
| Analytics | Own orders, repeat customers, actual recorded sales, payment assurance breakdown | No customer-facing “impact score” |
| Team | Invitations, role/permission assignment, branch grants, removal | Owner protections and forbidden delegation clearly shown |
| Settings | Contact, locale, notifications, provider connection status | Bank/provider changes follow a secure provider flow |
| AI draft assistant | Optional listing/translation suggestions | Human reviews and publishes; no invented product facts |

The primary Sell action should remain reachable with one tap from merchant navigation. Staff permissions may expose Sell and Orders while hiding owner settings, finance reports and campaign payout terms.

## 6. Administrator screen inventory

Admin tools should be operational and plain. They coordinate the community; they do not take over merchant ownership.

| Screen | Purpose |
|---|---|
| Region overview | Aggregate activity, operational exceptions and merchant status |
| Verification queue | Review merchant evidence, approve/reject with reason and audit entry |
| Business detail | Verification history and current public status; scoped support actions |
| Moderation queue | Review reported videos, products, posts and reviews using a reasoned decision |
| Events | Publish community event information with dates and attribution |
| Challenges | Configure regional activity rules and funded reward terms |
| Campaign builder | Price/count/eligible catalog/caps/funding/fulfillment and invitation workflow |
| Merchant responses | Accepted terms versions, quantities, declines, missing commitments |
| Campaign validation | Show affordability/stock/funding problems and block publish when unresolved |
| Box operations | Parent order, merchant children, packing/pickup/shipping status and exceptions |
| Reports | Aggregate verified activity and repeat orders; no universal marketing list |
| Support case | Scoped transaction investigation with auditable actions |
| Access management | Authorized administrative assignments; no self-escalation |

Support detail must distinguish **merchant-confirmed** cash/terminal records from **provider-verified** digital payment. Do not use the same badge to imply that both have identical external evidence.

## 7. Critical interaction: Sell to stamp

~~~mermaid
flowchart TD
  A["Merchant selects items"] --> B["Server quote and checkout QR"]
  B --> C["Customer reviews and confirms"]
  C --> D{"Payment method"}
  D --> E["Cash or external terminal confirmation"]
  D --> F["Hosted provider payment"]
  E --> G["Backend confirms paid order"]
  F --> H["Webhook or reconciliation"]
  H --> G
  G --> I{"Goods completed?"}
  I -->|Yes| J["Receipt and eligible stamp"]
  I -->|Not yet| K["Receipt with stamp pending"]
~~~

### Merchant

1. Select branch and products.
2. Review quantity, stock, discount and final server total.
3. Open checkout. The basket becomes a snapshot.
4. Show the QR with the amount and merchant identity.
5. For cash/physical terminal, confirm receipt of payment only after the real-world action has occurred. Include the necessary reference.
6. Confirm handover when applicable.
7. See completed sale and receipt; begin a new sale without overwriting the previous one.

### Customer

1. Scan or enter the permitted short-link alternative.
2. See who is selling, what is included and the exact total.
3. Claim the checkout using the signed guest session or logged-in identity.
4. Choose a supported method and explicitly confirm.
5. Wait for authoritative status. “Checking payment” must be distinct from success.
6. See a receipt. If the order is completed and qualifies, show the new stamp.
7. If guest, offer a protected account-claim flow. A review or marketing opt-in remains a separate action.

Never show a success stamp animation before the backend has persisted the entitlement. If the outbox is still processing after a confirmed sale, say **“Your purchase is confirmed. Your stamp is being added.”** The sale need not be repeated.

## 8. Passport and reward interaction

The passport home can look like a modern travel booklet, but it must still work as an accessible list.

Each stamp displays:

- Merchant or place.
- Activity type: visit, purchase or experience.
- Channel where relevant: in person or online.
- Earned date.
- Active/reversed state.
- Related challenge progress, calculated by the backend.

An online purchase after the visitor leaves adds to the same collection after qualifying completion. It does not create both an “online” and a second “purchase” entitlement for the same order.

Challenge cards show **3 of 4 qualifying activities**, not an unexplained points total. Detail explains which actions count, reward sponsor, expiry, stock cap and any minimum spend. A reward that has no confirmed funding must not appear as promised.

A redemption flow is: view terms → reserve reward → present code → merchant confirms → show redeemed. The reserved state has a countdown. If it expires, the UI refreshes eligibility; it does not leave a permanent “used” state. A redeemed reward is never shown as a wallet balance.

After a refund, preserve the stamp in history with a **reversed** label if qualification is lost. Explain the reason plainly. A previously published review may remain with a refunded-purchase label.

## 9. Smart Explorer Route interaction

The visitor provides a starting point manually or grants location access, chooses interests, available time, travel mode and optional spending budget. The route result shows proposed stops with travel time, visit duration, open windows and estimated optional spending.

Do not claim that a route is guaranteed to match traffic, opening hours or costs. Clearly label estimates and let the user edit stops. If the routing service is unavailable, provide a list itinerary with directions links and a visible limitation. Do not draw a straight line and label it a road route.

If no itinerary fits, explain the limiting constraint and offer to increase time, reduce stops or change the starting point. A route must not force paid stops or expensive purchases to count as exploration.

## 10. Live Liwa, video and discovery

Video is merchant-authored content linked to a business, product, offer or event. Show merchant identity and the relevant next action. Videos begin muted; playback controls and poster images remain useful on slow connections. Provide captions where available and a text description.

Timed posts show an actual end time in UAE local time. Expired offers disappear from active discovery, while an already accepted order retains the terms snapshot. “Open now” uses the branch schedule and temporary stall window.

Do not require users to watch videos to reach prices or directions. Ranking can initially use transparent proximity, category relevance and recency. Paid promotion is a later operational choice that must be disclosed if introduced.

## 11. Liwa Box interaction

The customer sees the campaign rule before selecting items: for example **“Choose exactly 10 eligible items for AED 200”**, with delivery charges and exclusions separately clear. Example numbers are not an approved launch offer.

The builder shows:

- Selected count, allowed quantity per product and any merchant-diversity rule.
- Only accepted eligible variants with available campaign stock.
- Product name, merchant, unit/pack size, image and relevant details.
- Pickup or delivery method and full payable total.
- Reward/stamp treatment, where applicable.
- Campaign end time and remaining availability where reliable.

When a product sells out, identify the affected selection and ask the customer to replace it. Never silently substitute a different product or increase the price. The final server quote determines eligibility and cost. Creating a normal online or box purchase first returns an OrderIntent containing checkout and quoteId. Confirmed merchant orders are created only after payment succeeds; pending payment remains a checkout state.

Merchant participation has a separate acceptance screen showing eligible SKU, committed quantity, per-unit payout, campaign terms version and fulfillment duties. Admin publication remains disabled until accepted terms, affordability and operational requirements are satisfied.

## 12. Global state and recovery matrix

| State | Customer/merchant message | Next action |
|---|---|---|
| Initial loading | Skeleton preserving layout; descriptive busy state | Automatic load |
| Empty discovery | No businesses match these filters | Clear filters or choose another area |
| Location denied | Explore by choosing a starting place | Manual location |
| Camera unavailable | Camera access is unavailable | Open supplied link or enter permitted code |
| QR expired | This checkout link has expired | Ask merchant to refresh; do not retry old payment |
| Claimed elsewhere | This checkout is already in use | Ask merchant to review before any reset |
| Payment unknown | We are checking the payment result | Keep checking/contact merchant; no duplicate payment prompt |
| Confirmed, stamp pending | Purchase confirmed; stamp is being added | Refresh passport later; no repurchase |
| Stock conflict | An item is no longer available | Review basket and re-quote |
| Price/terms changed | The offer has changed since the last quote | View differences and explicitly accept |
| Reward exhausted | This reward is no longer available | Keep stamp collection; show other eligible rewards |
| Permission lost | Your access has changed | Return to permitted workspace |
| Merchant suspended | This business is temporarily unavailable | Browse alternatives; existing orders retain support access |
| Offline | Saved public information may be outdated | Browse cached content; reconnect for transactions |
| Refund pending | Refund requested; awaiting confirmation | Track status and merchant contact |
| Service unavailable | This action cannot be completed now | Safe retry with same idempotency context |

Do not expose internal stack traces, fraud signals or other users’ identifiers. Retain a support reference/request ID for reporting a problem.

## 13. English, Arabic and RTL

All application chrome is available in English and Arabic. Use semantic translation keys and complete phrases; do not concatenate translated fragments. Merchant content may have one or both languages. When Arabic content is missing, show the original with a clear language indication rather than a fabricated translation.

Set page direction based on locale. Use logical layout properties such as inline-start/end. Mirror directional navigation arrows where appropriate; do not mirror logos, QR codes, product photos or map geometry. Isolate phone numbers, codes, amounts and mixed-script identifiers so that reading order remains correct.

Currency uses locale-aware formatting from integer minor units. Dates use Asia/Dubai for visitor-facing event times and day-based rewards, with the timezone visible where ambiguity matters. Confirm Arabic copy with a competent reviewer before calling it production-ready.

## 14. Accessibility and responsive checks

Target keyboard-operable navigation, visible focus, descriptive form labels, semantic headings and meaningful button text. Dialogs manage focus and return it to the trigger. Screen readers should hear payment and error state changes, but not every polling update.

Maps have a list equivalent. Stamps have text descriptions. QR payment has a safe non-camera alternative. Video has controls and a text description. Color is never the only difference between active, pending and reversed.

Check narrow mobile widths, large text, landscape phone, tablet and desktop. Merchant Sell must stay usable when an on-screen keyboard opens. Critical totals and confirmation actions must not be covered by sticky navigation.

## 15. Offline and performance limits

Cache the shell and approved public content where allowed. A cached business page shows when it was last updated. Map tiles may only be cached if provider terms and the implementation allow it; otherwise use a list fallback.

Payment initiation, cash confirmation, inventory edits, stamp issuance, redemption and campaign publication require connectivity. Do not queue a financial action for silent later execution. Unsaved product drafts may be kept locally with a clear warning, excluding secrets and sensitive customer data.

Compress/resize images through the backend media pipeline, lazy-load video and maps, and avoid loading all three portals into one bundle. Agree a measurable performance budget during FE-041 using representative devices and network conditions; record results rather than claiming universal speed.

## 16. Design handoff

For each screen, its owner (Nati or Simeion, see [team responsibilities](17-TEAM-RESPONSIBILITIES.md)) delivers the route, component composition, responsive behavior, EN/AR state, permissions, input validation, loading/empty/error states and contract references. Agegnew supplies real status transitions and error codes.

The minimum design review should include:

- A guest discovering a business.
- An owner creating a sale.
- A customer paying by the supported demo methods.
- A stamp appearing exactly once.
- An online purchase showing pending versus earned stamp correctly.
- A refund reversing eligibility without erasing history.
- A reward being reserved and redeemed once.
- An explicit, optional merchant marketing opt-in.
- A box selection rejected cleanly when stock or terms change.

These flows are specified here. Implementation and user validation remain task outcomes, not assumptions.

