# 12 — API specification

**Status:** DESIGN-BASELINE, not a running service. **Owner:** Agegnew. **Consumers/reviewers:** Simeion (generated client) and Nati. The machine-readable source is [OpenAPI 3.1](api/openapi.yaml). It includes operation IDs, HTTP paths, request/response schemas, security schemes, permissions, stages and error envelopes. Generate the frontend client from that file; do not maintain a second handwritten DTO catalog.

## 1. Common contract

| Item | Rule |
|---|---|
| Backend base | `/v1`; planned local base `http://localhost:4000/v1` |
| Browser base | Same-origin `/api/v1`, proxied to backend; no authoritative commerce logic in Next.js |
| Auth | HttpOnly Secure `liwa_session`; bounded `liwa_guest` for guest-owned checkout only |
| CSRF | `X-CSRF-Token` on browser mutations; initialize through `/auth/csrf` |
| Payload | JSON; camelCase; unknown request fields rejected |
| Single response | `{ "data": ... }` |
| List response | `{ "data": [...], "page": { "nextCursor": null } }` |
| Error | `{ "error": { "code", "message", "details"?, "requestId" } }` |
| Pagination | Opaque cursor, default 20 and maximum 100; stable ordering with ID tiebreaker |
| Money | Integer AED fils in `*Minor`; `20000` means AED 200.00 |
| Time | ISO 8601 UTC instants, local calendar rules from region timezone |
| Mutating concurrency | Quoted integer ETag / `If-Match` on mutable versioned resources |
| Financial/claim identity | Required `Idempotency-Key` on marked operations |
| Sensitive reads | `Cache-Control: no-store`, token redaction and `Referrer-Policy: no-referrer` |
| Runtime probes | `/health/live`, `/health/ready` outside versioned product API; minimal non-sensitive responses |

The OpenAPI security scheme is a transport description, not permission to act on any resource. Every operation's `x-permission` is evaluated together with ownership, business/branch/region scope, current state and any required recent verification. Private resource invisibility may return 404 to avoid confirming its existence.

## 2. Authentication and guest flow

The browser gets a guest/CSRF context before beginning a checkout. Public browsing remains public. OTP LOGIN can establish a verified account. LINK_IDENTITY and STEP_UP require a current authenticated user and are bound to that initiating session; step-up targets an already-linked identity. Consuming another person's OTP must never elevate a different session. Conflicting identities go to controlled recovery, not automatic account merging.

Guests can pay against a checkout specifically bound to their session. They cannot read other purchases or persist passport benefits without verified account ownership. A separate receipt claim capability can be privately issued after an unclaimed payment. Preview shows only merchant/reference; consuming it through `/orders/{orderId}/claim` requires verified login and atomically assigns the unclaimed purchase. An order ID alone never authorizes a claim.

Initialize a program through `/me/passports` or let a qualifying claimed purchase create the unique collection. Region/public program reads provide the program ID. Marketing enrollment is not part of either operation.

## 3. Idempotency and optimistic concurrency

The idempotency scope is actor/session plus operation plus key. Store a canonical request hash and outcome. Same key/same payload returns the same authoritative result. Same key/different payload is `IDEMPOTENCY_CONFLICT`. If the initial operation remains in progress, return a documented retryable pending/conflict response with a retry interval; do not perform the action again.

Keep financial domain uniqueness independent from idempotency-cache retention. Suggested HTTP retry records are retained at least 24 hours; payment attempt IDs, provider keys, applied checkout identities, refund source keys and stamp constraints remain durable. A retry after a process crash cannot mint a second order when the response cache has expired. Sensitive stored retry bodies, especially claim URLs, are encrypted and access-scoped.

For an editable versioned profile/catalog/campaign/checkout, return an ETag such as `"3"`. A stale `If-Match` produces 412 `VERSION_CONFLICT`. Re-fetch, show material changes and explicitly resubmit. Never silently accept a different checkout total after a user confirmed an earlier version. Changing the intent means a new idempotency key; retrying an unchanged network request means the original key.

## 4. Canonical state and error behavior

| HTTP | Typical domain codes | Caller behavior |
|---|---|---|
| 400 | `VALIDATION_ERROR`, `INVALID_TOKEN_FORMAT` | Correct request; do not blindly retry |
| 401 | `SESSION_REQUIRED`, `SESSION_EXPIRED` | Sign in/recover existing context |
| 403 | `PERMISSION_DENIED`, `CSRF_INVALID`, `LIVE_MODE_DISABLED` | Do not offer client-side bypass |
| 404 | `NOT_FOUND`, `PASSPORT_NOT_INITIALIZED` | Hide inaccessible resource or initialize own passport |
| 409 | `IDEMPOTENCY_CONFLICT`, `CHECKOUT_ALREADY_CLAIMED`, `PAYMENT_ALREADY_PENDING`, `STOCK_CHANGED`, `REWARD_ALREADY_USED` | Re-fetch current server state; preserve existing payment identity |
| 410 | `QR_EXPIRED`, `CLAIM_EXPIRED`, `REWARD_EXPIRED` | Show recovery path; an expired proof is not proof payment failed |
| 412 | `VERSION_CONFLICT` | Re-fetch and obtain acceptance of changed terms |
| 422 | `INELIGIBLE`, `BOX_SELECTION_INVALID`, `UNFUNDED_CAMPAIGN`, `ZERO_TOTAL_USE_REDEMPTION`, `FULFILLMENT_UNAVAILABLE` | Explain the actionable rule; no hidden alternative price |
| 429 | `RATE_LIMITED` | Respect Retry-After and show a countdown |
| 503 | `PROVIDER_UNAVAILABLE`, `ROUTE_ESTIMATE_UNAVAILABLE` | Show honest unavailable/pending state and safe retry |

Provider callbacks can arrive late, out of order or more than once. The backend verifies the signature and exact operation, stores the event durably, and reconciles contradictions against provider truth. An internal exception never causes the UI to announce a failure as proof the card was not charged. Only the backend updates money/stock/stamps.

## 5. Critical request sequences

### In-store sale and automatic stamp

1. Merchant creates/edits DRAFT checkout with branch and SKU quantities; server calculates totals.
2. Merchant opens it with current version and idempotency key; stock/offer capacity is reserved and a QR URL is returned.
3. Customer resolves the QR, checks merchant/items/total and claims it with `confirmedMerchantAndTotal: true`. Scanning alone does nothing financial.
4. Customer selects a supported method. Cash/terminal awaits authorized merchant confirmation; hosted electronic payment awaits provider confirmation.
5. A valid confirmation creates the paid merchant order. Actual in-store handover completes it. The outbox leads to one eligible passport stamp for a bound verified customer.
6. Checkout/order REST re-fetch confirms status. An unclaimed buyer receives a private receipt proof; after verified claim, the same source order is evaluated once.

`confirmManualPayment` returns `{checkout, receiptClaim?}`. A protected reissue endpoint rotates the receipt secret for an unclaimed sale, invalidating the previous secret and recording the actor/reason. It cannot reassign a claimed order. Do not make the private proof visible in a public checkout lookup.

### Online purchase after leaving

`POST /orders` prepares `OrderIntent {checkout, quoteId, paymentRequired:true}`. A changed delivery cost, tax or product price must be accepted before payment. A positive confirmed payment creates an order; the passport shows pending fulfillment. Actual collection/delivery marks COMPLETED and awards the eligible purchase stamp. Reordering reloads current catalog/availability; it never silently reuses an obsolete receipt price.

### Refund and loyalty correction

An authorized seller requests line-allocated refund. The backend reserves refund capacity. Provider confirmation or explicit recorded cash/terminal return changes it to SUCCEEDED. The refund event recalculates retained purchase qualification, reverses ineligible stamps and unspent dependent rewards, preserves reviews/history and records any spent-entitlement exception.

For late/unapplied provider capture without an order, a scoped reconciliation refund uses the payment attempt and original payment method. It does not create a fake sale. The customer is shown pending resolution until the provider confirms the return.

### Community box

Admin creates a draft version and invites merchants. Each merchant reads its private participation proposal and accepts precise SKU, quantity and payout terms. Admin validates the worst permitted combination, committed funding, capacity and named fulfillment operator, then publishes. Customer selects exactly the required eligible count and receives a server quote. Reserving the box locks stock, quotas, cap and subsidy. Paid parent produces one child order per merchant. Only authorized assigned operators perform consolidation and final delivery; one completed merchant child can earn one qualifying stamp.

### Reward redemption and free benefits

Customer reserves their own available grant for an eligible merchant. A short-lived proof is shown; the merchant confirms actual permitted fulfillment. Two devices cannot redeem the same grant twice. A free product/experience uses this flow directly. Zero-total commerce cannot fabricate a provider payment or purchase stamp.

## 6. Projection and privacy rules

Public responses contain approved storefront/media, public prices, eligible campaign products and visible review content. They omit internal funding references, campaign cost policy, private review order IDs and verification documents. Public media URLs point only to approved derivatives.

Customer order/passport responses may include their own source order IDs, receipts and delivery data. Sellers see only their business/branch obligations. A box seller shipping to the hub sees hub instructions; only the authorized consolidator and customer receive the necessary final destination. Region reports are aggregated; an admin title does not grant a universal marketing contact export.

Never reuse a management DTO on a public endpoint simply because its fields are convenient. Sensitive fields require an explicitly different projection, not a frontend `display:none`.

## 7. Rule payload schemas and conditional validation

OpenAPI defines typed structures for offers, challenges, campaigns, selection and consent. Some business constraints are conditional and must also be enforced in domain services:

- PERCENT requires a bounded percent field; FIXED requires an amount; BOGO requires buy/free quantities; BUNDLE requires exact eligible composition and bundle price.
- Identity-limited offers require authenticated users. Rotating guest sessions cannot enforce a per-person cap, returning-customer rule or follower status.
- Challenges have `repeatable:false` in this baseline. Published terms are immutable; another cycle is a new version.
- Box campaigns require price, exact item count, accepted products, viable cost bound, cap and fulfillment plan; non-box campaigns cannot accidentally use box purchase endpoints.
- Each consent targets exactly a business for merchant marketing or a region for regional marketing, with a declared channel/purpose/wording version.
- A published event requires a verified branch or explicitly public address/coordinates; a draft may be incomplete.
- Zero budget in route input means zero intended spend; omitted budget means unspecified. Travel estimates are not guaranteed opening or price promises.
- A terminal payment/refund requires its reference; cash confirmation requires actual tender/return; only a provider may confirm its electronic transaction.
- Partial refunds are capped at both payment and line allocation. Replayed webhooks and retries preserve the same refund identity.

## 8. Domain events and live updates

| Event | Producer | Consumers / effect |
|---|---|---|
| `business.verified` / `business.suspended` | Businesses | Public discovery visibility, blocked new sales, audit |
| `checkout.opened` / `checkout.expired` | AirPay | Payer/merchant UI update, reservation handling |
| `payment.succeeded` / `payment.reconciliation_required` | Payments | Order orchestration or exception processing |
| `order.confirmed` / `order.completed` | Orders | Transactional receipt; completed-order loyalty evaluation |
| `refund.succeeded` | Payments | Financial allocation and loyalty re-evaluation, restock inspection workflow |
| `passport.stamp.awarded` / `passport.stamp.reversed` | Passport | Challenge progress, passport UI |
| `reward.granted` / `reward.redeemed` / `reward.revoked` | Rewards | Own customer UI and transactional notice |
| `campaign.published` / `campaign.paused` | Campaigns | Public discovery and approved notification eligibility |
| `consent.changed` | Notifications | Pending marketing suppression/re-evaluation |

Event envelope: `eventId`, `type`, `occurredAt`, `aggregateType`, `aggregateId`, `aggregateVersion`, minimal `payload`, `schemaVersion:1`. No OTP, card data, raw QR token or full address in an event intended for broad consumers. Store the domain change and outbox event together. Each consumer has its own inbox deduplication.

WebSocket messages are hints that a resource changed, with resource ID/version. Obtain a short-lived ticket scoped to an owned checkout/order/passport; authorize every subscription. A disconnected customer polls with bounded backoff and re-fetches after reconnect. No sale, reward or stock state is inferred solely from an animation or socket message.

## 9. Complete operation inventory

The table below is generated from the same contract as the frontend client. **P0/P1/P2 indicates the first intended delivery stage, not a claim that an endpoint already exists.** Financial/refund/tenant safety accompanies the feature whenever delivered. Read the YAML for exact payloads and conditions.

### `auth` operations

| Operation ID | HTTP operation | Stage | Purpose |
|---|---|---|---|
| `getCsrf` | `GET /v1/auth/csrf` | P0 | Create or refresh guest-bound CSRF bootstrap |
| `requestOtp` | `POST /v1/auth/otp/request` | P0 | Request generic passwordless challenge |
| `verifyOtp` | `POST /v1/auth/otp/verify` | P0 | Verify OTP and set secure session |
| `logout` | `POST /v1/auth/logout` | P0 | Revoke current session |

### `me` operations

| Operation ID | HTTP operation | Stage | Purpose |
|---|---|---|---|
| `getMe` | `GET /v1/me` | P0 | Read current verified user |
| `updateMe` | `PATCH /v1/me` | P0 | Update own display profile |
| `getMyAccess` | `GET /v1/me/memberships` | P0 | Read own active business and regional grants |
| `requestPrivacyAction` | `POST /v1/me/privacy-requests` | P1 | Request own export or deletion |
| `saveRoute` | `POST /v1/me/routes` | P1 | Save own current itinerary preview |
| `listSavedRoutes` | `GET /v1/me/routes` | P1 | Read own saved route plans |
| `listMyOrders` | `GET /v1/me/orders` | P1 | Read own paid order history |
| `getPassport` | `GET /v1/me/passport` | P0 | Read permanent collection and challenge progress |
| `listMyRewards` | `GET /v1/me/rewards` | P0 | Read own funded reward grants |
| `createVisitorProof` | `POST /v1/me/visit-proofs` | P1 | Issue customer short-lived staff pairing proof |
| `listFollows` | `GET /v1/me/follows` | P1 | Read followed businesses |
| `followBusiness` | `PUT /v1/me/follows/{businessId}` | P1 | Follow a business without marketing consent |
| `unfollowBusiness` | `DELETE /v1/me/follows/{businessId}` | P1 | Remove follow; consent separately visible and editable |
| `listConsents` | `GET /v1/me/consents` | P1 | Read communication choices |
| `setConsent` | `PUT /v1/me/consents` | P1 | Set one explicit business/region purpose and channel choice |
| `listNotifications` | `GET /v1/me/notifications` | P1 | Read private in-app notifications |
| `markNotificationRead` | `POST /v1/me/notifications/{notificationId}/read` | P1 | Mark own notification read |
| `getDemoWallet` | `GET /v1/me/demo-wallet` | P2 | Read clearly simulated wallet balance |
| `addDemoCredit` | `POST /v1/me/demo-wallet/credits` | P2 | Add capped nonredeemable demonstration credits |
| `initializePassport` | `POST /v1/me/passports` | P0 | Create or return own permanent collection for a program |

### `regions` operations

| Operation ID | HTTP operation | Stage | Purpose |
|---|---|---|---|
| `listRegions` | `GET /v1/regions` | P0 | List active regions |
| `listPassportPrograms` | `GET /v1/regions/{regionId}/passport-programs` | P0 | Read public active passport programs |

### `businesses` operations

| Operation ID | HTTP operation | Stage | Purpose |
|---|---|---|---|
| `listBusinesses` | `GET /v1/businesses` | P0 | Discover verified public businesses |
| `createBusiness` | `POST /v1/businesses` | P0 | Create own draft business |
| `getBusiness` | `GET /v1/businesses/{businessId}` | P0 | Read approved storefront |
| `getManagedBusiness` | `GET /v1/businesses/{businessId}/management` | P0 | Read private managed business profile |
| `updateBusiness` | `PATCH /v1/businesses/{businessId}` | P0 | Update own business profile |
| `submitBusinessVerification` | `POST /v1/businesses/{businessId}/submit-verification` | P0 | Submit private verification evidence |
| `listBusinessMemberships` | `GET /v1/businesses/{businessId}/memberships` | P0 | List own business employees |
| `inviteEmployee` | `POST /v1/businesses/{businessId}/invitations` | P0 | Invite employee with limited grants |
| `updateMembership` | `PATCH /v1/businesses/{businessId}/memberships/{membershipId}` | P0 | Change authorized employee grants |
| `listBranches` | `GET /v1/businesses/{businessId}/branches` | P0 | List public branches and hours |
| `createBranch` | `POST /v1/businesses/{businessId}/branches` | P0 | Create own business location |
| `updateBranch` | `PATCH /v1/businesses/{businessId}/branches/{branchId}` | P0 | Replace branch details with version guard |
| `setBranchException` | `POST /v1/businesses/{businessId}/branches/{branchId}/exceptions` | P0 | Set local closure/open-hour override |
| `listProducts` | `GET /v1/businesses/{businessId}/products` | P0 | List approved active products |
| `listManagedCatalog` | `GET /v1/businesses/{businessId}/catalog` | P0 | List own products including drafts/archived |
| `createProduct` | `POST /v1/businesses/{businessId}/products` | P0 | Create own draft product |
| `updateProduct` | `PATCH /v1/businesses/{businessId}/products/{productId}` | P0 | Update product with optimistic concurrency |
| `createVariant` | `POST /v1/businesses/{businessId}/products/{productId}/variants` | P0 | Create sellable SKU |
| `updateVariant` | `PATCH /v1/businesses/{businessId}/variants/{variantId}` | P0 | Change future SKU pricing and availability |
| `getInventory` | `GET /v1/businesses/{businessId}/inventory` | P0 | Read branch-scoped stock |
| `adjustInventory` | `POST /v1/businesses/{businessId}/inventory/adjustments` | P0 | Record reasoned stock adjustment |
| `createPost` | `POST /v1/businesses/{businessId}/posts` | P1 | Draft own video/product/Live Liwa post |
| `updatePost` | `PATCH /v1/businesses/{businessId}/posts/{postId}` | P1 | Edit own unpublished or scheduled post |
| `publishPost` | `POST /v1/businesses/{businessId}/posts/{postId}/publish` | P1 | Publish owned content after media and eligibility checks |
| `createMerchantEvent` | `POST /v1/businesses/{businessId}/events` | P1 | Create merchant-owned event |
| `updateMerchantEvent` | `PATCH /v1/businesses/{businessId}/events/{eventId}` | P1 | Update or cancel merchant event |
| `createCheckout` | `POST /v1/businesses/{businessId}/checkouts` | P0 | Create draft POS sale |
| `editCheckout` | `PATCH /v1/businesses/{businessId}/checkouts/{checkoutId}` | P0 | Edit DRAFT sale only |
| `getMerchantCheckout` | `GET /v1/businesses/{businessId}/checkouts/{checkoutId}` | P0 | Read merchant checkout state |
| `openCheckout` | `POST /v1/businesses/{businessId}/checkouts/{checkoutId}/open` | P0 | Freeze quote, reserve resources and issue checkout QR |
| `refreshCheckoutLink` | `POST /v1/businesses/{businessId}/checkouts/{checkoutId}/refresh-link` | P0 | Rotate expired QR for still-valid unpaid checkout |
| `confirmManualPayment` | `POST /v1/businesses/{businessId}/checkouts/{checkoutId}/confirm-manual-payment` | P0 | Merchant records cash or external-terminal payment and handover |
| `listMerchantOrders` | `GET /v1/businesses/{businessId}/orders` | P0 | Read branch-scoped merchant orders |
| `advanceFulfillment` | `POST /v1/businesses/{businessId}/orders/{orderId}/fulfillment` | P0 | Apply allowed fulfillment transition and evidence |
| `requestRefund` | `POST /v1/businesses/{businessId}/orders/{orderId}/refunds` | P0 | Create line-allocated bounded refund request |
| `listBusinessReviews` | `GET /v1/businesses/{businessId}/reviews` | P0 | Read visible reviews with transaction assurance |
| `replyToReview` | `POST /v1/businesses/{businessId}/reviews/{reviewId}/reply` | P0 | Reply to own business review |
| `createMerchantReward` | `POST /v1/businesses/{businessId}/rewards` | P1 | Create merchant-funded reward definition |
| `activateMerchantReward` | `POST /v1/businesses/{businessId}/rewards/{rewardDefinitionId}/activate` | P1 | Activate funded reward capacity and terms |
| `confirmRedemption` | `POST /v1/businesses/{businessId}/reward-redemptions/{redemptionId}/confirm` | P0 | Merchant confirms allowed single-use reward fulfillment |
| `createVisitChallenge` | `POST /v1/businesses/{businessId}/branches/{branchId}/visit-challenges` | P1 | Issue rotating on-site visit challenge |
| `confirmVisitCheckin` | `POST /v1/businesses/{businessId}/visits/{checkinId}/confirm` | P1 | Confirm or reject observed customer presence |
| `recordStaffVisit` | `POST /v1/businesses/{businessId}/visits` | P1 | Record observed visit using customer pairing proof |
| `recordExperience` | `POST /v1/businesses/{businessId}/experience-attendances` | P1 | Record attended named experience with customer proof |
| `listBusinessOffers` | `GET /v1/businesses/{businessId}/offers` | P1 | Read public active business offers |
| `createOffer` | `POST /v1/businesses/{businessId}/offers` | P1 | Draft controlled merchant promotion |
| `updateOffer` | `PATCH /v1/businesses/{businessId}/offers/{offerId}` | P1 | Edit draft offer or create revised version |
| `publishOffer` | `POST /v1/businesses/{businessId}/offers/{offerId}/publish` | P1 | Publish validated future offer version |
| `pauseOffer` | `POST /v1/businesses/{businessId}/offers/{offerId}/pause` | P1 | Stop new use of offer; preserve existing accepted purchases |
| `createMerchantNewsletter` | `POST /v1/businesses/{businessId}/newsletters` | P1 | Draft merchant campaign for consented audience |
| `sendMerchantNewsletter` | `POST /v1/businesses/{businessId}/newsletters/{newsletterId}/send` | P1 | Schedule approved newsletter with consent recheck |
| `listParticipations` | `GET /v1/businesses/{businessId}/campaign-participations` | P2 | Read own campaign invitations and commitments |
| `acceptCampaign` | `POST /v1/businesses/{businessId}/campaign-participations/{participationId}/accept` | P2 | Accept exact version, SKUs, capacity and payouts |
| `withdrawCampaign` | `POST /v1/businesses/{businessId}/campaign-participations/{participationId}/withdraw` | P2 | Withdraw future unreserved participation with obligations preserved |
| `listMerchantSettlements` | `GET /v1/businesses/{businessId}/settlements` | P2 | Read own simulated contractual payout allocations |
| `getMerchantReports` | `GET /v1/businesses/{businessId}/reports` | P1 | Report own recorded sales and returning customers |
| `createAiDraft` | `POST /v1/businesses/{businessId}/content-drafts` | P2 | Draft product text/translation for owner review |
| `issueReceiptClaim` | `POST /v1/businesses/{businessId}/checkouts/{checkoutId}/receipt-claim` | P0 | Issue or rotate private claim proof for an unclaimed paid sale |
| `confirmManualRefund` | `POST /v1/businesses/{businessId}/refunds/{refundId}/confirm-manual-return` | P0 | Confirm actual cash return or external-terminal refund evidence |
| `listManagedBranches` | `GET /v1/businesses/{businessId}/management/branches` | P0 | Read all own branches including hidden/closed |
| `getManagedProduct` | `GET /v1/businesses/{businessId}/catalog/{productId}` | P0 | Read own draft/archived product for edit |
| `listManagedPosts` | `GET /v1/businesses/{businessId}/management/posts` | P1 | Read own posts including drafts and paused items |
| `listManagedOffers` | `GET /v1/businesses/{businessId}/management/offers` | P1 | Read own offers including drafts and paused items |
| `listManagedRewards` | `GET /v1/businesses/{businessId}/management/rewards` | P1 | Read own rewards including drafts and paused items |
| `listManagedNewsletters` | `GET /v1/businesses/{businessId}/management/newsletters` | P1 | Read own newsletters including drafts and paused items |
| `listManagedEvents` | `GET /v1/businesses/{businessId}/management/events` | P1 | Read own events including drafts and paused items |
| `listMerchantChallenges` | `GET /v1/businesses/{businessId}/challenges` | P1 | Read own draft and active loyalty rules |
| `createMerchantChallenge` | `POST /v1/businesses/{businessId}/challenges` | P1 | Create merchant-controlled eligibility challenge |
| `updateMerchantChallenge` | `PATCH /v1/businesses/{businessId}/challenges/{challengeId}` | P1 | Edit draft challenge rules |
| `publishMerchantChallenge` | `POST /v1/businesses/{businessId}/challenges/{challengeId}/publish` | P1 | Publish own challenge with funded reward commitment |
| `updateMerchantRewardDraft` | `PATCH /v1/businesses/{businessId}/rewards/{rewardDefinitionId}` | P1 | Edit own draft reward definition |
| `pauseMerchantReward` | `POST /v1/businesses/{businessId}/rewards/{rewardDefinitionId}/pause` | P1 | Stop new grants while honoring existing funded entitlements |
| `cancelMerchantNewsletter` | `POST /v1/businesses/{businessId}/newsletters/{newsletterId}/cancel` | P1 | Cancel unsent/scheduled deliveries with safe suppression |
| `listOwnVerificationHistory` | `GET /v1/businesses/{businessId}/verifications` | P0 | Read own review decisions and requested corrections |
| `getParticipationTerms` | `GET /v1/businesses/{businessId}/campaign-participations/{participationId}` | P2 | Read invited merchant terms even while campaign unpublished |
| `declineCampaign` | `POST /v1/businesses/{businessId}/campaign-participations/{participationId}/decline` | P2 | Decline invitation without any financial commitment |
| `listInvitations` | `GET /v1/businesses/{businessId}/invitations` | P0 | Read own pending employee invitations |
| `revokeInvitation` | `DELETE /v1/businesses/{businessId}/invitations/{invitationId}` | P0 | Revoke unaccepted employee invitation |
| `unpublishPost` | `POST /v1/businesses/{businessId}/posts/{postId}/unpublish` | P1 | Remove own post from new discovery while retaining audit history |

### `invitations` operations

| Operation ID | HTTP operation | Stage | Purpose |
|---|---|---|---|
| `acceptInvitation` | `POST /v1/invitations/{token}/accept` | P0 | Accept invitation for verified matching identity |

### `products` operations

| Operation ID | HTTP operation | Stage | Purpose |
|---|---|---|---|
| `getProduct` | `GET /v1/products/{productId}` | P0 | Read public product and variants |

### `media` operations

| Operation ID | HTTP operation | Stage | Purpose |
|---|---|---|---|
| `createUploadIntent` | `POST /v1/media/upload-intents` | P0 | Create scoped private upload intent |
| `completeUpload` | `POST /v1/media/{assetId}/complete` | P0 | Validate uploaded object and start processing |
| `getMediaStatus` | `GET /v1/media/{assetId}` | P0 | Read own upload/moderation status |
| `getPrivateMediaLink` | `GET /v1/media/{assetId}/private-link` | P0 | Issue short-lived private evidence access after authorization |

### `map` operations

| Operation ID | HTTP operation | Stage | Purpose |
|---|---|---|---|
| `listMapLocations` | `GET /v1/map/locations` | P0 | Discover active branches in viewport |

### `feed` operations

| Operation ID | HTTP operation | Stage | Purpose |
|---|---|---|---|
| `listFeed` | `GET /v1/feed` | P1 | Read public or explicitly scoped followed-business feed |

### `routes` operations

| Operation ID | HTTP operation | Stage | Purpose |
|---|---|---|---|
| `previewRoute` | `POST /v1/routes/preview` | P1 | Build bounded itinerary from actual open branches |

### `events` operations

| Operation ID | HTTP operation | Stage | Purpose |
|---|---|---|---|
| `listEvents` | `GET /v1/events` | P1 | Discover upcoming return-to-Liwa events |
| `getEvent` | `GET /v1/events/{eventId}` | P1 | Read public event details |

### `checkout-links` operations

| Operation ID | HTTP operation | Stage | Purpose |
|---|---|---|---|
| `resolveCheckoutLink` | `GET /v1/checkout-links/{token}` | P0 | Read non-sensitive checkout preview |
| `claimCheckout` | `POST /v1/checkout-links/{token}/claim` | P0 | Bind checkout to authenticated or guest payer session |

### `checkouts` operations

| Operation ID | HTTP operation | Stage | Purpose |
|---|---|---|---|
| `getPayerCheckout` | `GET /v1/checkouts/{checkoutId}` | P0 | Read own bound checkout state |
| `cancelCheckout` | `POST /v1/checkouts/{checkoutId}/cancel` | P0 | Cancel unpaid checkout and release eligible holds |
| `createPaymentAttempt` | `POST /v1/checkouts/{checkoutId}/payment-attempts` | P0 | Explicitly confirm method and start one payment attempt |

### `payment-attempts` operations

| Operation ID | HTTP operation | Stage | Purpose |
|---|---|---|---|
| `getPaymentAttempt` | `GET /v1/payment-attempts/{paymentAttemptId}` | P0 | Read scoped payment state |

### `webhooks` operations

| Operation ID | HTTP operation | Stage | Purpose |
|---|---|---|---|
| `ingestPaymentWebhook` | `POST /v1/webhooks/payments/{provider}` | P0 | Receive and durably deduplicate signed provider event |

### `realtime` operations

| Operation ID | HTTP operation | Stage | Purpose |
|---|---|---|---|
| `createRealtimeTicket` | `POST /v1/realtime/ticket` | P0 | Issue short-lived room-scoped connection ticket |

### `orders` operations

| Operation ID | HTTP operation | Stage | Purpose |
|---|---|---|---|
| `prepareOnlineOrder` | `POST /v1/orders` | P1 | Prepare single-merchant online checkout intent |
| `getOrder` | `GET /v1/orders/{orderId}` | P0 | Read authorized merchant order |
| `getReceipt` | `GET /v1/orders/{orderId}/receipt` | P0 | Read immutable digital receipt and refund history |
| `claimReceipt` | `POST /v1/orders/{orderId}/claim` | P0 | Attach unclaimed checkout purchase to verified user |
| `createReview` | `POST /v1/orders/{orderId}/reviews` | P0 | Write one own completed-order review |

### `refunds` operations

| Operation ID | HTTP operation | Stage | Purpose |
|---|---|---|---|
| `getRefund` | `GET /v1/refunds/{refundId}` | P0 | Read scoped refund progress |

### `reviews` operations

| Operation ID | HTTP operation | Stage | Purpose |
|---|---|---|---|
| `editReview` | `PATCH /v1/reviews/{reviewId}` | P0 | Edit own review with retained revision history |

### `challenges` operations

| Operation ID | HTTP operation | Stage | Purpose |
|---|---|---|---|
| `listChallenges` | `GET /v1/challenges` | P0 | List active public challenge terms |
| `getChallenge` | `GET /v1/challenges/{challengeId}` | P0 | Read versioned challenge eligibility and reward terms |

### `rewards` operations

| Operation ID | HTTP operation | Stage | Purpose |
|---|---|---|---|
| `reserveReward` | `POST /v1/rewards/{rewardGrantId}/reserve` | P0 | Reserve one own eligible reward for selected merchant |

### `reward-redemptions` operations

| Operation ID | HTTP operation | Stage | Purpose |
|---|---|---|---|
| `cancelRedemption` | `POST /v1/reward-redemptions/{redemptionId}/cancel` | P0 | Release own unconfirmed reward reservation |

### `visits` operations

| Operation ID | HTTP operation | Stage | Purpose |
|---|---|---|---|
| `requestVisitCheckin` | `POST /v1/visits/checkins` | P1 | Request visit verification after scanning on-site challenge |

### `unsubscribe` operations

| Operation ID | HTTP operation | Stage | Purpose |
|---|---|---|---|
| `unsubscribe` | `POST /v1/unsubscribe/{token}` | P1 | Revoke signed-token marketing subscription without login |

### `campaigns` operations

| Operation ID | HTTP operation | Stage | Purpose |
|---|---|---|---|
| `listCampaigns` | `GET /v1/campaigns` | P2 | List active voluntary community campaigns |
| `getCampaign` | `GET /v1/campaigns/{campaignId}` | P2 | Read exact eligible products and campaign terms |
| `quoteBox` | `POST /v1/campaigns/{campaignId}/quote` | P2 | Validate selection and calculate exact box price |
| `prepareBoxOrder` | `POST /v1/campaigns/{campaignId}/orders` | P2 | Reserve accepted box selection and prepare payment checkout |

### `admin` operations

| Operation ID | HTTP operation | Stage | Purpose |
|---|---|---|---|
| `listPendingVerifications` | `GET /v1/admin/regions/{regionId}/verifications` | P0 | Read regional businesses awaiting review |
| `decideVerification` | `POST /v1/admin/regions/{regionId}/businesses/{businessId}/verification` | P0 | Approve/reject scoped business evidence with reason |
| `suspendBusiness` | `POST /v1/admin/regions/{regionId}/businesses/{businessId}/suspend` | P0 | Suspend new activity with audited reason and obligation handling |
| `createRegionalEvent` | `POST /v1/admin/regions/{regionId}/events` | P1 | Publish regional Return-to-Liwa event draft |
| `createRegionalChallenge` | `POST /v1/admin/regions/{regionId}/challenges` | P1 | Draft regional challenge with consenting participants |
| `publishRegionalChallenge` | `POST /v1/admin/regions/{regionId}/challenges/{challengeId}/publish` | P1 | Publish validated challenge and funded reward terms |
| `createCampaign` | `POST /v1/admin/regions/{regionId}/campaigns` | P2 | Create community campaign proposal |
| `updateCampaign` | `PATCH /v1/admin/regions/{regionId}/campaigns/{campaignId}` | P2 | Edit draft or introduce new campaign version |
| `inviteCampaignBusinesses` | `POST /v1/admin/regions/{regionId}/campaigns/{campaignId}/invitations` | P2 | Invite businesses to exact proposed campaign version |
| `commitCampaignFunding` | `POST /v1/admin/regions/{regionId}/campaigns/{campaignId}/funding` | P2 | Record verified or simulated sponsor budget commitment |
| `validateCampaignEconomics` | `POST /v1/admin/regions/{regionId}/campaigns/{campaignId}/validate` | P2 | Check accepted terms, worst permitted cost and caps |
| `publishCampaign` | `POST /v1/admin/regions/{regionId}/campaigns/{campaignId}/publish` | P2 | Publish only current accepted and funded version |
| `pauseCampaign` | `POST /v1/admin/regions/{regionId}/campaigns/{campaignId}/pause` | P2 | Pause future sales while honoring paid obligations |
| `listRegionSettlements` | `GET /v1/admin/regions/{regionId}/settlements` | P2 | Read regional simulated settlement obligations |
| `simulateSettlementRelease` | `POST /v1/admin/regions/{regionId}/settlements/{settlementId}/simulate-release` | P2 | Record eligible simulated settlement only |
| `createRegionalNewsletter` | `POST /v1/admin/regions/{regionId}/newsletters` | P1 | Draft consented regional newsletter |
| `sendRegionalNewsletter` | `POST /v1/admin/regions/{regionId}/newsletters/{newsletterId}/send` | P1 | Schedule consented regional newsletter |
| `getRegionalReports` | `GET /v1/admin/regions/{regionId}/analytics` | P2 | Read scoped aggregate community metrics |
| `moderateContent` | `POST /v1/admin/regions/{regionId}/moderation/{reportId}/decision` | P1 | Apply reasoned moderation decision |
| `listReconciliation` | `GET /v1/admin/regions/{regionId}/reconciliation-cases` | P0 | Read scoped payment exceptions |
| `recheckPayment` | `POST /v1/admin/regions/{regionId}/reconciliation-cases/{caseId}/recheck` | P0 | Trigger authenticated provider reconciliation |
| `listAudit` | `GET /v1/admin/regions/{regionId}/audit` | P0 | Read redacted region-scoped audit trail |
| `listAssignedBoxFulfillments` | `GET /v1/admin/regions/{regionId}/order-groups` | P2 | Read region boxes assigned to authorized fulfillment operator |
| `advanceBoxFulfillment` | `POST /v1/admin/regions/{regionId}/order-groups/{orderGroupId}/fulfillment` | P2 | Apply actual consolidation/shipping/delivery evidence |
| `assignCampaignOperator` | `POST /v1/admin/regions/{regionId}/campaigns/{campaignId}/operators` | P2 | Assign verified regional staff to campaign fulfillment |
| `refundUnappliedCapture` | `POST /v1/admin/regions/{regionId}/reconciliation-cases/{caseId}/refund` | P0 | Refund captured money that could not form an order |
| `getVerificationEvidence` | `GET /v1/admin/regions/{regionId}/verifications/{verificationId}` | P0 | Read scoped application and private evidence references |
| `listManagedCampaigns` | `GET /v1/admin/regions/{regionId}/campaigns` | P2 | Read regional campaigns including drafts |
| `getManagedCampaign` | `GET /v1/admin/regions/{regionId}/campaigns/{campaignId}` | P2 | Read private campaign version, controls and economics |
| `listCampaignParticipations` | `GET /v1/admin/regions/{regionId}/campaigns/{campaignId}/participations` | P2 | Read scoped merchant acceptance and capacity status |
| `listModerationQueue` | `GET /v1/admin/regions/{regionId}/moderation` | P1 | Read scoped reported content queue |
| `getModerationCase` | `GET /v1/admin/regions/{regionId}/moderation/{reportId}` | P1 | Read content report and decision history |
| `listRegionalSupportCases` | `GET /v1/admin/regions/{regionId}/support-cases` | P1 | Read purpose-bound regional support queue |
| `updateSupportCase` | `PATCH /v1/admin/regions/{regionId}/support-cases/{caseId}` | P1 | Assign/update scoped support resolution |
| `reinstateBusiness` | `POST /v1/admin/regions/{regionId}/businesses/{businessId}/reinstate` | P0 | Restore verified business after reviewed suspension resolution |
| `cancelRegionalNewsletter` | `POST /v1/admin/regions/{regionId}/newsletters/{newsletterId}/cancel` | P1 | Cancel remaining unsent regional newsletter deliveries |
| `createRegion` | `POST /v1/admin/platform/regions` | P2 | Create configured region under platform authority |
| `listRegionalGrants` | `GET /v1/admin/platform/regions/{regionId}/memberships` | P2 | Read regional admin grants |
| `assignRegionalGrant` | `POST /v1/admin/platform/regions/{regionId}/memberships` | P2 | Assign limited permissions to verified regional operator |
| `revokeRegionalGrant` | `DELETE /v1/admin/platform/regions/{regionId}/memberships/{userId}` | P2 | Revoke regional authority with audit reason |
| `listManagedRegionalEvents` | `GET /v1/admin/regions/{regionId}/events` | P1 | Read regional event drafts and status |
| `updateRegionalEvent` | `PATCH /v1/admin/regions/{regionId}/events/{eventId}` | P1 | Update or cancel own regional event |
| `listManagedRegionalNewsletters` | `GET /v1/admin/regions/{regionId}/newsletters` | P1 | Read regional newsletter drafts and send status |

### `reports` operations

| Operation ID | HTTP operation | Stage | Purpose |
|---|---|---|---|
| `reportContent` | `POST /v1/reports` | P1 | Report visible content for moderation |

### `support-cases` operations

| Operation ID | HTTP operation | Stage | Purpose |
|---|---|---|---|
| `openSupportCase` | `POST /v1/support-cases` | P1 | Open own order or business support case |
| `getSupportCase` | `GET /v1/support-cases/{caseId}` | P1 | Read own or assigned support case |

### `order-groups` operations

| Operation ID | HTTP operation | Stage | Purpose |
|---|---|---|---|
| `getOrderGroup` | `GET /v1/order-groups/{orderGroupId}` | P2 | Read own community box and merchant child status |

### `receipt-claims` operations

| Operation ID | HTTP operation | Stage | Purpose |
|---|---|---|---|
| `previewReceiptClaim` | `GET /v1/receipt-claims/{token}` | P0 | Preview only merchant/receipt reference before verified claim |

## 10. Contract change and integration process

1. Agegnew updates the owning business rule, OpenAPI request/response and relevant schema/migration together.
2. Nati and Simeion review payload usability, empty/error/loading states and privacy projections before integration.
3. Generate the client and mock fixtures from the contract. Keep UI form-validation schemas separate from authoritative backend policy.
4. Implement tests for meaningful happy/adverse cases, especially authorization, payment identity, stock conflicts, refund limits and consent.
5. Update the relevant task and integration gate with actual evidence. An endpoint stub does not make a task DONE.
6. Deprecate or version breaking contracts; never silently change a money field from fils to dirhams or reuse a status with a different meaning.

Not all OpenAPI business rules are enforceable by generic schema validation. The service must enforce relationship ownership, current terms, conditional request requirements and allowed transitions. The reference schema does not replace backend authorization and integration tests.

See [team handoffs](17-TEAM-RESPONSIBILITIES.md), [frontend tasks](19-FRONTEND-TASKS.md), [backend tasks](20-BACKEND-TASKS.md), [integration](21-INTEGRATION-PLAN.md) and [demo fixtures](examples/demo-fixtures.json).
