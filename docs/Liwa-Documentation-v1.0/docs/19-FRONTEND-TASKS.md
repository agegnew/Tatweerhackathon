# 19. Frontend task plan — Nati and Simeion

**Version:** 1.1 · **Date:** 6 December 2026 · **Owners:** Nati (UI/UX and most screens) and Simeion (frontend logic), per [team responsibilities §2](17-TEAM-RESPONSIBILITIES.md)  
**Status:** All tasks are **TODO** on 6 December 2026. These are implementation tasks, not completed work. Each owner works only in their own feature folders ([§11](17-TEAM-RESPONSIBILITIES.md)).

## How to use this plan

The task IDs are stable. Complete a small usable slice, integrate it, then continue. The API contracts and state names are defined in [12-API-SPECIFICATION.md](12-API-SPECIFICATION.md) and [api/openapi.yaml](api/openapi.yaml). Folder boundaries are defined in [10-REPOSITORY-STRUCTURE.md](10-REPOSITORY-STRUCTURE.md), and screen behavior in [13-UI-UX-DESIGN.md](13-UI-UX-DESIGN.md).

**P0** establishes the full first sale-to-stamp journey and its trust boundaries. **P1** expands discovery, repeat purchase, rewards and retention. **P2** adds controlled community boxes, advanced simulation and later tools. A P2 priority does not remove the feature from the agreed vision.

A dependency labeled **BE-xxx integration** means the backend is needed to finish integration. The task owner may start using the agreed mock contract before that backend task is done. FE-041 and FE-042 are continuous verification tasks; they are not reasons to delay all testing until the end.

Use the states **TODO**, **IN_PROGRESS**, **BLOCKED**, **IN_REVIEW**, **DONE** in the shared progress document. “DONE” requires acceptance evidence and working integration where applicable. Visual completion with a hardcoded happy path is not done.

## Task index

| ID | Task | Owner | Priority |
|---|---|---|---|
| FE-001 | Create the frontend workspace | Nati | P0 |
| FE-002 | Create the shared design system | Nati | P0 |
| FE-003 | Establish English, Arabic and RTL | Nati | P0 |
| FE-004 | Generate API client and realistic mocks | Simeion | P0 |
| FE-005 | Build application shells and public browsing | Nati | P0 |
| FE-006 | Implement passwordless authentication and sessions | Simeion | P0 |
| FE-007 | Implement business context and permission-aware navigation | Simeion | P0 |
| FE-008 | Build merchant onboarding and review status | Nati | P0 |
| FE-009 | Build profile and branch/stall management | Nati | P0 |
| FE-010 | Build catalog and inventory management | Nati | P0 |
| FE-011 | Build media upload and publishing UI | Nati | P0 |
| FE-012 | Build map and list discovery | Nati | P0 |
| FE-013 | Build public storefront and product detail | Nati | P0 |
| FE-014 | Build merchant Sell composer | Nati | P0 |
| FE-015 | Build checkout QR presentation and monitor | Nati | P0 |
| FE-016 | Build customer QR claim and payment choice | Simeion | P0 |
| FE-017 | Build payment outcome, receipt and guest claim | Simeion | P0 |
| FE-018 | Build merchant order handling and handover | Nati | P0 |
| FE-019 | Build persistent passport collection | Nati | P0 |
| FE-020 | Build challenge discovery and progress | Nati | P1 |
| FE-021 | Build reward reservation and redemption | Simeion | P1 |
| FE-022 | Build verified purchase reviews and merchant response | Nati | P0 |
| FE-023 | Build cancellation, refund and reversal experiences | Simeion | P0 |
| FE-024 | Build visit and experience stamp collection | Nati | P1 |
| FE-025 | Build merchant offers and reward configuration | Simeion | P1 |
| FE-026 | Build Smart Explorer Route | Nati | P1 |
| FE-027 | Build Live Liwa and video discovery | Nati | P1 |
| FE-028 | Build single-merchant online cart and checkout | Simeion | P1 |
| FE-029 | Build order history and delivery/pickup tracking | Simeion | P1 |
| FE-030 | Build follows and granular communication consent | Simeion | P1 |
| FE-031 | Build notifications and merchant newsletter UI | Simeion | P1 |
| FE-032 | Build Return to Liwa event discovery | Nati | P1 |
| FE-033 | Build region-scoped admin verification and moderation | Nati | P0 |
| FE-034 | Build community campaign administration | Nati | P2 |
| FE-035 | Build merchant campaign acceptance | Nati | P2 |
| FE-036 | Build selectable Liwa Box | Simeion | P2 |
| FE-037 | Build box fulfillment and settlement views | Simeion | P2 |
| FE-038 | Build sandbox wallet experience | Simeion | P2 |
| FE-039 | Build merchant and community analytics | Simeion | P2 |
| FE-040 | Complete PWA and offline recovery | Simeion | P1 |
| FE-041 | Verify accessibility, responsiveness and performance | Nati | P0 |
| FE-042 | Implement cross-app contract and journey tests | Simeion | P0 |
| FE-043 | Prepare demo interface data and walkthrough | Nati | P0 |
| FE-044 | Build optional AI listing/translation draft UI | Nati | P2 |
| FE-045 | Build team invitations and granular permissions | Simeion | P1 |

## Detailed tasks

### FE-001 — Create the frontend workspace

Create three Next.js applications and the six shared packages with explicit ownership boundaries.

| Field | Specification |
|---|---|
| Owner | Nati |
| Priority | P0 |
| Depends on | None; coordinate BE-001 |
| Contracts | D-001; repository structure |
| Acceptance | Each app builds independently; workspace uses one lockfile and strict TypeScript; app/core/features are separate; no backend imports or secrets enter browser code. |
| Verification | Run each app’s build and inspect package dependency graph. Record pinned runtime/tool versions. |
| Status | TODO |

### FE-002 — Create the shared design system

Implement tokens and reusable buttons, fields, dialogs, status badges, skeletons, error blocks, tables and mobile navigation primitives.

| Field | Specification |
|---|---|
| Owner | Nati |
| Priority | P0 |
| Depends on | FE-001 |
| Contracts | UI/UX section 2 |
| Acceptance | Components work in light neutral/green palette; pending and success are distinct; focus and disabled states are visible; reduced-motion behavior exists; no final brand claim is embedded. |
| Verification | Review a component gallery at narrow and desktop widths with keyboard and large text. Automated tests only for meaningful interactive behavior. |
| Status | TODO |

### FE-003 — Establish English, Arabic and RTL

Implement locale routing/settings, dictionaries, logical spacing, direction and money/date formatting.

| Field | Specification |
|---|---|
| Owner | Nati |
| Priority | P0 |
| Depends on | FE-001, FE-002 |
| Contracts | API locale conventions; UI/UX section 13 |
| Acceptance | All initial chrome has translation keys; no string concatenation; mixed phone/code/money text stays readable; QR and map are not mirrored; missing merchant translation uses original content clearly. |
| Verification | Review representative English and Arabic screens. Check 20000 fils renders as AED 200.00 in English and localized equivalent in Arabic; test date boundary around UAE midnight. |
| Status | TODO |

### FE-004 — Generate API client and realistic mocks

Generate typed client and transport wrapper; create scenario-based mocks for both happy and failure states.

| Field | Specification |
|---|---|
| Owner | Simeion |
| Priority | P0 |
| Depends on | FE-001; INT-001 contract agreement |
| Contracts | api/openapi.yaml; error/envelope conventions |
| Acceptance | Generated code is never hand-edited; cookies/CSRF/idempotency/version headers are supported; error code/requestId survive wrapping; fixtures use canonical state enums. |
| Verification | Generate twice without unexplained diff; validate representative mock responses against contracts; run one real backend request with mocks off. |
| Status | TODO |

### FE-005 — Build application shells and public browsing

Build customer, merchant and admin layouts, navigation, region selection and global loading/error boundaries.

| Field | Specification |
|---|---|
| Owner | Nati |
| Priority | P0 |
| Depends on | FE-002, FE-003, FE-004 |
| Contracts | GET /regions; public business/discovery capabilities |
| Acceptance | Customer can explore without login; merchant/admin shells require appropriate session; app identity and demo mode are clear; direct links preserve destination across sign-in. |
| Verification | Walk public navigation signed out and protected navigation signed in; verify no protected content flashes before permissions load. |
| Status | TODO |

### FE-006 — Implement passwordless authentication and sessions

Build phone/email verification, resend/cooldown, expired-code recovery and logout.

| Field | Specification |
|---|---|
| Owner | Simeion |
| Priority | P0 |
| Depends on | FE-004, FE-005; BE-003 integration |
| Contracts | POST /auth/otp/request; /auth/otp/verify; /auth/logout; GET /me |
| Acceptance | OTP errors do not reveal account existence unnecessarily; no token is stored in localStorage; server session/CSRF handling used; login is not marketing consent; user returns to intended action. |
| Verification | Exercise expired code, rate limit, wrong code and logout. Confirm authenticated caches clear and refresh behavior follows server session truth. |
| Status | TODO |

### FE-007 — Implement business context and permission-aware navigation

Show permitted businesses/branches and use server permission data to render available operations.

| Field | Specification |
|---|---|
| Owner | Simeion |
| Priority | P0 |
| Depends on | FE-006; BE-004 integration |
| Contracts | Business membership and branch-scoped permissions |
| Acceptance | Changing context clears previous scoped data; denied pages have useful recovery; revoked access is handled; client hiding is not treated as authorization; tenant IDs come from selected authorized context. |
| Verification | Switch between two fixture merchants and a branch-limited staff user; confirm no cross-business cache flash, finance data or actions. |
| Status | TODO |

### FE-008 — Build merchant onboarding and review status

Build contact, business details, location and verification submission with draft/save and review status.

| Field | Specification |
|---|---|
| Owner | Nati |
| Priority | P0 |
| Depends on | FE-006, FE-007; BE-005 integration |
| Contracts | Business creation/submission and status capabilities |
| Acceptance | Drafts remain editable before submission; PENDING_REVIEW is not VERIFIED; rejected submissions show reason/resubmit path; public availability follows backend status; no license exemption promised. |
| Verification | Complete a draft, submit, receive rejection and resubmit using fixtures; integrate one admin approval through FE-033. |
| Status | TODO |

### FE-009 — Build profile and branch/stall management

Build editable business profile and permanent/temporary locations with hours and effective dates.

| Field | Specification |
|---|---|
| Owner | Nati |
| Priority | P0 |
| Depends on | FE-007, FE-008; BE-005 integration |
| Contracts | Business/branch CRUD; If-Match versioning |
| Acceptance | Map marker and text location can be checked; temporary stall needs date range; stale edits produce a reviewable conflict; suspended merchant keeps operational support without public promotion. |
| Verification | Change hours and stall dates, then verify public display; simulate stale version and ensure another editor’s changes are not silently overwritten. |
| Status | TODO |

### FE-010 — Build catalog and inventory management

Build product list, variant editor, prices, stock views and reasoned inventory adjustments.

| Field | Specification |
|---|---|
| Owner | Nati |
| Priority | P0 |
| Depends on | FE-007, FE-009; BE-006, BE-007 integration |
| Contracts | Products, variants, inventory and stock adjustment capabilities |
| Acceptance | Money input converts to integer minor units; variants identify unit/pack; reserved and available quantities differ; stock cannot be made authoritative locally; removal archives historical products. |
| Verification | Create one product with two variants; show stock reserved by checkout; handle price conflict and invalid amount; verify branch restrictions. |
| Status | TODO |

### FE-011 — Build media upload and publishing UI

Build image upload, progress, retry, preview and video processing state; attach media to authorized products/posts.

| Field | Specification |
|---|---|
| Owner | Nati |
| Priority | P0 |
| Depends on | FE-004, FE-007; BE-008 integration |
| Contracts | Media upload intent, processing and publication capabilities |
| Acceptance | Allowed size/type guidance matches backend; processing/failed/rejected media cannot appear published; private upload URLs are not exposed in analytics; merchant can remove unneeded draft media. |
| Verification | Use a valid image, rejected file and failed upload fixture. For video, show processing and failure rather than assuming immediate availability. |
| Status | TODO |

### FE-012 — Build map and list discovery

Build map/list switch, category/open-now filters, location request and manual starting point.

| Field | Specification |
|---|---|
| Owner | Nati |
| Priority | P0 |
| Depends on | FE-004, FE-005; BE-009 integration |
| Contracts | GET /map/locations; GET /businesses |
| Acceptance | Guest access works; list remains usable without map or GPS; inactive stalls and suspended businesses follow server visibility; distances are estimates; no false routing lines. |
| Verification | Test denied geolocation, unavailable map provider, no matches and an expired stall. Verify keyboard access to the equivalent list. |
| Status | TODO |

### FE-013 — Build public storefront and product detail

Build merchant story, products, prices, branch/hours, approved media, offer slots and contact/directions.

| Field | Specification |
|---|---|
| Owner | Nati |
| Priority | P0 |
| Depends on | FE-010, FE-011, FE-012; BE-006 integration |
| Contracts | GET /businesses/{businessId}; /businesses/{businessId}/products |
| Acceptance | Out-of-stock/unavailable states are visible; product detail names the merchant and variant; customers can inspect products without registration; missing translation is handled honestly. |
| Verification | Open seeded storefronts in both languages; test closed branch, sold-out variant and unavailable business. Verify no private membership or payout data is rendered. |
| Status | TODO |

### FE-014 — Build merchant Sell composer

Build branch-aware product search, cart quantities and server-calculated offer/total preview.

| Field | Specification |
|---|---|
| Owner | Nati |
| Priority | P0 |
| Depends on | FE-007, FE-010; BE-010 integration |
| Contracts | POST /businesses/{businessId}/checkouts; checkout draft/quote capabilities |
| Acceptance | Server sets prices/tax/discount totals; unavailable stock blocks opening; opening freezes the accepted snapshot; changing a basket requires a new appropriate quote; seller permissions are enforced by UI and backend. |
| Verification | Run one normal sale and one concurrent stock conflict. Confirm a manipulated client total cannot change backend payable amount. |
| Status | TODO |

### FE-015 — Build checkout QR presentation and monitor

Display amount, merchant, QR, expiry and payer/payment status for the opened sale.

| Field | Specification |
|---|---|
| Owner | Nati |
| Priority | P0 |
| Depends on | FE-014; BE-011 integration |
| Contracts | POST .../checkouts/{checkoutId}/open; checkout status updates |
| Acceptance | QR display has no customer PII; reloading a valid QR view does not imply paid; expired/cancelled codes show clear states; unknown payment cannot be reset into a duplicate charge; safe link/code alternative exists. |
| Verification | Use two browser sessions to scan, reload and expire a code. Drop real-time connection and verify REST polling recovers the authoritative state. |
| Status | TODO |

### FE-016 — Build customer QR claim and payment choice

Build immutable quote review, guest/authenticated claim and explicit supported method confirmation.

| Field | Specification |
|---|---|
| Owner | Simeion |
| Priority | P0 |
| Depends on | FE-006, FE-015; BE-011, BE-013 integration |
| Contracts | GET /checkout-links/{token}; POST /checkout-links/{token}/claim; POST /checkouts/{checkoutId}/payment-attempts |
| Acceptance | Scanning never autocharges; merchant/items/total are visible first; one claimant context is respected; method availability comes from backend; cash does not let customer confirm receipt of cash. |
| Verification | Test second claimant, expired link, quote review and duplicate click. Confirm no auto-created marketing consent or fake success on redirect. |
| Status | TODO |

### FE-017 — Build payment outcome, receipt and guest claim

Implement pending/confirmed/failed payment views, receipt, stamp-pending message and protected receipt-to-account claim.

| Field | Specification |
|---|---|
| Owner | Simeion |
| Priority | P0 |
| Depends on | FE-016; BE-012, BE-013, BE-015, BE-016 integration |
| Contracts | Checkout status; GET /me/orders; POST /orders/{orderId}/claim |
| Acceptance | Receipt reflects persisted payment; unknown status offers no second charge; guest claim needs separate possession token plus login; receipt cannot be fetched by guessing order ID; completed stamp appears once. |
| Verification | Simulate delayed webhook, refresh during pending, guest claim reuse and failed claim. Confirm merchant-confirmed versus provider-verified wording is accurate. |
| Status | TODO |

### FE-018 — Build merchant order handling and handover

Build orders list/detail and permitted cash/terminal confirmation and fulfillment actions.

| Field | Specification |
|---|---|
| Owner | Nati |
| Priority | P0 |
| Depends on | FE-007, FE-017; BE-012, BE-015 integration |
| Contracts | POST .../confirm-manual-payment; merchant order transition capabilities |
| Acceptance | Manual payment requires authorized merchant, correct method and required reference; online pending payment cannot be marked cash paid; handover/completion is explicit; order status is separate from refund status. |
| Verification | Complete a cash sale and external-terminal sale using merchant session; attempt same actions as customer/staff without permission and verify denial. |
| Status | TODO |

### FE-019 — Build persistent passport collection

Build passport book/list, stamp detail, category filters, pending issuance and reversed history.

| Field | Specification |
|---|---|
| Owner | Nati |
| Priority | P0 |
| Depends on | FE-006, FE-017; BE-016 integration |
| Contracts | GET /me/passport; passport.stamp.awarded event |
| Acceptance | Visit/purchase/experience are distinct; online purchase is a channel of the purchase stamp; duplicate events do not duplicate visuals; history persists across visits; no spend/charity score appears. |
| Verification | Replay the same event, reconnect and reload. Verify one completed order produces one active stamp, and a reversed stamp remains visible as history. |
| Status | TODO |

### FE-020 — Build challenge discovery and progress

Build challenge cards, requirements, eligible merchants and sponsor/reward terms.

| Field | Specification |
|---|---|
| Owner | Nati |
| Priority | P1 |
| Depends on | FE-019; BE-017 integration |
| Contracts | GET /challenges; challenge detail/progress capabilities |
| Acceptance | Progress uses server eligibility; purchase-only challenge does not count visits; ended challenge remains historical; reward quantity/expiry and assurance limits are clear before action. |
| Verification | Use fixtures with three of four activities, ineligible cash assurance, ended challenge and depleted reward; verify no client-side award logic. |
| Status | TODO |

### FE-021 — Build reward reservation and redemption

Build customer reward terms/code and merchant redemption verification screens.

| Field | Specification |
|---|---|
| Owner | Simeion |
| Priority | P1 |
| Depends on | FE-020, FE-007; BE-018 integration |
| Contracts | GET /me/rewards; POST /rewards/{rewardGrantId}/reserve; POST .../reward-redemptions/{redemptionId}/confirm |
| Acceptance | Reserve is not redeemed; countdown uses backend expiry; only the authorized merchant can confirm; redeemed/expired/revoked remain distinct; no stamp converts to wallet cash. |
| Verification | Attempt two simultaneous redemptions, expiry and reuse. Confirm UI handles conflict without marking two rewards consumed. |
| Status | TODO |

### FE-022 — Build verified purchase reviews and merchant response

Build review form from eligible receipt, public rating/review list and merchant reply.

| Field | Specification |
|---|---|
| Owner | Nati |
| Priority | P0 |
| Depends on | FE-013, FE-017; BE-019 integration |
| Contracts | POST /orders/{orderId}/reviews; review listing/reply/report capabilities |
| Acceptance | One eligible review per order follows backend policy; refund labels do not erase history; merchant cannot delete negative reviews; reporting is separate from deletion; review is not marketing opt-in. |
| Verification | Attempt review without eligible order, duplicate review and refunded-order review. Check accessible rating input and moderation state. |
| Status | TODO |

### FE-023 — Build cancellation, refund and reversal experiences

Build customer status/request information and merchant line/amount refund UI with reasons.

| Field | Specification |
|---|---|
| Owner | Simeion |
| Priority | P0 |
| Depends on | FE-017, FE-018, FE-019; BE-020 integration |
| Contracts | POST /businesses/{businessId}/orders/{orderId}/refunds; order/refund status |
| Acceptance | Maximum refundable amount is server-provided; previous/pending refunds visible; request is not completion; partial refund can retain stamp; reversed reward history explained; no automatic debt display. |
| Verification | Test full and partial refunds, failed provider refund, over-refund conflict and stamp eligibility retained/lost scenarios. |
| Status | TODO |

### FE-024 — Build visit and experience stamp collection

Build visit-scan/verification screens and merchant visit confirmation where required.

| Field | Specification |
|---|---|
| Owner | Nati |
| Priority | P1 |
| Depends on | FE-019, FE-007; BE-021 integration |
| Contracts | Visit proof and experience verification capabilities |
| Acceptance | GPS alone is not proof; no constant location tracking; local-day cap feedback is clear; denied camera/location has permitted alternative; visit never appears as purchase. |
| Verification | Repeat visit on same UAE day and next day fixtures; test copied expired proof and permission-denied states. |
| Status | TODO |

### FE-025 — Build merchant offers and reward configuration

Build discount/bundle/reward terms with eligibility, dates, stock/caps and preview.

| Field | Specification |
|---|---|
| Owner | Simeion |
| Priority | P1 |
| Depends on | FE-010, FE-007; BE-022, BE-018 integration |
| Contracts | Merchant offer and reward-template capabilities |
| Acceptance | Owner controls the offer; default stacking is off and visible; min spend/caps/payout responsibility shown; invalid date/cost/stock prevents publish; accepted purchase terms are not retroactively changed. |
| Verification | Build percentage, fixed and bundle examples; test stale update, cap exhaustion and unsupported stacking. Verify preview uses backend quote. |
| Status | TODO |

### FE-026 — Build Smart Explorer Route

Build interest/time/budget/start/travel form and editable itinerary with estimates and open windows.

| Field | Specification |
|---|---|
| Owner | Nati |
| Priority | P1 |
| Depends on | FE-012, FE-020; BE-023 integration |
| Contracts | POST /routes/preview |
| Acceptance | Manual start works without GPS; spending is optional; route can be shortened; no feasible result gives useful alternatives; provider outage shows a labeled list fallback. |
| Verification | Check a closed stop, too-short time budget, no selected interests and unavailable routing response. Verify route is not a forced purchase funnel. |
| Status | TODO |

### FE-027 — Build Live Liwa and video discovery

Build merchant authoring and customer feed for videos, live offers and short announcements.

| Field | Specification |
|---|---|
| Owner | Nati |
| Priority | P1 |
| Depends on | FE-011, FE-013, FE-025; BE-024 integration |
| Contracts | GET /feed; merchant posts/live capabilities |
| Acceptance | Posts name the merchant and expiry; expired offers leave active feed; video starts muted; price/directions accessible without video; report path exists; no fabricated live user counts. |
| Verification | Use expired/future/live posts and failed video playback. Verify merchant post changes appear only after successful backend publication. |
| Status | TODO |

### FE-028 — Build single-merchant online cart and checkout

Build after-visit purchase/reorder cart with delivery/pickup selection and final quote.

| Field | Specification |
|---|---|
| Owner | Simeion |
| Priority | P1 |
| Depends on | FE-013, FE-016, FE-025; BE-025 integration |
| Contracts | POST /orders returns OrderIntent {checkout, quoteId}; payment-attempt flow |
| Acceptance | Cart is one merchant; adding another merchant asks before replacing; reorder uses current stock/price; POST prepares checkout, not paid order; stamp remains pending until qualifying completion. |
| Verification | Change stock/price between cart and submit; test out-of-coverage address, declined payment and duplicate submit. Verify one confirmed order only after payment. |
| Status | TODO |

### FE-029 — Build order history and delivery/pickup tracking

Build online order list/detail, delivery/pickup steps, cancellation eligibility and reorder action.

| Field | Specification |
|---|---|
| Owner | Simeion |
| Priority | P1 |
| Depends on | FE-028, FE-018; BE-025 integration |
| Contracts | GET /me/orders; authorized order detail/fulfillment |
| Acceptance | CONFIRMED/PREPARING/READY/SHIPPED/COMPLETED are clear; financial refund state separate; customer cannot forge completion; delay/contact and unavailable tracking states exist. |
| Verification | Walk pickup and shipping examples; verify paid-but-unfulfilled purchase has no earned stamp and completed order does. |
| Status | TODO |

### FE-030 — Build follows and granular communication consent

Build follow/unfollow and per-merchant/channel plus separate regional marketing settings.

| Field | Specification |
|---|---|
| Owner | Simeion |
| Priority | P1 |
| Depends on | FE-006, FE-013; BE-026 integration |
| Contracts | GET /me/follows; /me/consents and mutation capabilities |
| Acceptance | Follow, review, OTP and purchase do not imply subscription; opt-ins start unchecked; consent purpose/channel clear; unsubscribe immediate in UI and persisted; operational messages are labeled separately. |
| Verification | Follow without opting in, opt into one merchant/channel, revoke it and verify other merchants/regional consent remain unchanged. |
| Status | TODO |

### FE-031 — Build notifications and merchant newsletter UI

Build customer inbox/preferences and merchant preview/schedule for consented audiences.

| Field | Specification |
|---|---|
| Owner | Simeion |
| Priority | P1 |
| Depends on | FE-030, FE-027; BE-027 integration |
| Contracts | GET /me/notifications; notification preferences and merchant communication capabilities |
| Acceptance | Transactional and promotional messages differ; marketing audience excludes opted-out contacts; owner cannot browse unrestricted regional contacts; duplicate sending is prevented by backend job identity. |
| Verification | Preview a campaign with mixed consent fixtures; test unsubscribe, delivery failure and empty eligible audience without claiming sent success. |
| Status | TODO |

### FE-032 — Build Return to Liwa event discovery

Build future-event cards/detail, date/location, merchant offers and optional consented reminders.

| Field | Specification |
|---|---|
| Owner | Nati |
| Priority | P1 |
| Depends on | FE-027, FE-030; BE-028 integration |
| Contracts | GET /events; authorized event publication capabilities |
| Acceptance | Only actual supplied event data published; past/cancelled dates clearly handled; no assumed ticketing/booking engine; reminder uses explicit preference. |
| Verification | Check upcoming/cancelled/past events across UAE date boundary; verify notification setting is not silently enabled by viewing event. |
| Status | TODO |

### FE-033 — Build region-scoped admin verification and moderation

Build queue/detail, approve/reject/suspend/restore and content-report decision screens.

| Field | Specification |
|---|---|
| Owner | Nati |
| Priority | P0 |
| Depends on | FE-006, FE-008, FE-011; BE-005, BE-035 integration |
| Contracts | /admin/regions/{regionId}/ verification and moderation capabilities |
| Acceptance | Region scope explicit; reasons required for decisions; admin cannot edit merchant prices/payouts or remove reviews merely for negativity; all actions show audit/reference state. |
| Verification | Test admin for region A against region B, rejected merchant resubmission and moderation appeal information. Verify protected evidence is not public. |
| Status | TODO |

### FE-034 — Build community campaign administration

Build campaign draft, invites, exact selection rule, price/cost/funding/fulfillment inputs and publish validation.

| Field | Specification |
|---|---|
| Owner | Nati |
| Priority | P2 |
| Depends on | FE-033, FE-025; BE-029, BE-030 integration |
| Contracts | /admin/regions/{regionId}/ campaign lifecycle and validation capabilities |
| Acceptance | Unfunded or unaffordable campaign cannot publish; accepted terms version visible; changed terms require reacceptance; quantity/diversity/expiry rules explicit; live fulfillment gate blocks real campaigns. |
| Verification | Create illustrative 10-item/AED 200 campaign; show worst-combination failure, missing merchant acceptance and missing fulfillment owner. |
| Status | TODO |

### FE-035 — Build merchant campaign acceptance

Build invitation review, eligible variant selection, committed quantities, per-unit payout and accept/decline.

| Field | Specification |
|---|---|
| Owner | Nati |
| Priority | P2 |
| Depends on | FE-007, FE-010, FE-034; BE-029 integration |
| Contracts | Merchant campaign invitation/participation/consent capabilities |
| Acceptance | Acceptance binds exact terms version; admin cannot consent for merchant; future withdrawal preserves reserved/paid obligations; payout and refund exposure shown before accept. |
| Verification | Change terms after acceptance and confirm renewed consent required; test reduced available quantity and refusal without penalty invented by UI. |
| Status | TODO |

### FE-036 — Build selectable Liwa Box

Build campaign catalog, filters, selection counter, caps/diversity guidance and final checkout.

| Field | Specification |
|---|---|
| Owner | Simeion |
| Priority | P2 |
| Depends on | FE-028, FE-034, FE-035; BE-030, BE-031 integration |
| Contracts | GET /campaigns/{campaignId}; POST /campaigns/{campaignId}/quote; POST .../orders |
| Acceptance | Only eligible accepted stock selectable; exact count and any shop constraints enforced in feedback; full price/fulfillment clear; server revalidation decisive; no silent substitution or extra discount. |
| Verification | Select valid/invalid combinations, exhausted SKU and expired quote; verify POST prepares OrderIntent then payment, not premature completed box. |
| Status | TODO |

### FE-037 — Build box fulfillment and settlement views

Build customer progress, merchant child tasks, admin packing overview and simulated payout breakdown.

| Field | Specification |
|---|---|
| Owner | Simeion |
| Priority | P2 |
| Depends on | FE-036, FE-018, FE-033; BE-031, BE-032 integration |
| Contracts | Parent/child campaign orders, fulfillment and simulated settlement capabilities |
| Acceptance | Children show owning merchant; completed child stamp max once per merchant; missing item has explicit resolution; customer refund allocation differs from merchant payout; simulated money clearly labeled. |
| Verification | Test one delayed child, partial refund, cancelled component and completed demo hub order. No real payout button operates without production gate. |
| Status | TODO |

### FE-038 — Build sandbox wallet experience

Build labeled demonstration balance and payment method integrated with checkout.

| Field | Specification |
|---|---|
| Owner | Simeion |
| Priority | P2 |
| Depends on | FE-016, FE-017; BE-033 integration |
| Contracts | Sandbox wallet balance/history/transfer capabilities gated by environment |
| Acceptance | Every balance/transfer view says demo; no real top-up or cash-out; wallet changes follow backend ledger; insufficient balance and duplicate pay handled; feature unavailable in live mode until approved adapter. |
| Verification | Attempt overspend, retry same transfer and switch environment. Verify no client-only balance mutation or simulated success shown as real money. |
| Status | TODO |

### FE-039 — Build merchant and community analytics

Build internal dashboards with defined metrics, date filters, assurance breakdown and empty-data state.

| Field | Specification |
|---|---|
| Owner | Simeion |
| Priority | P2 |
| Depends on | FE-007, FE-033; BE-034 integration |
| Contracts | Scoped sales/repeat-customer/campaign reports |
| Acceptance | Counts exclude reversed/refunded amounts as defined; demo data labeled; merchant sees only own data; admin aggregates regional data; no customer Personal Impact Score or donation language. |
| Verification | Compare cards with known fixture totals and refund case. Check zero denominators, time filters and unauthorized report access. |
| Status | TODO |

### FE-040 — Complete PWA and offline recovery

Add installable customer shell, safe cached public content and reconnect UX.

| Field | Specification |
|---|---|
| Owner | Simeion |
| Priority | P1 |
| Depends on | FE-005, FE-012, FE-017 |
| Contracts | Public-cache policy; manifest/service-worker design |
| Acceptance | Sensitive/private/payment responses never cached; map tiles only if permitted; cached data shows stale status; financial mutations require online state; reconnect refetches authoritative data. |
| Verification | Go offline mid-discovery and mid-checkout. Inspect caches; ensure no hidden queued payment/confirmation is later executed. |
| Status | TODO |

### FE-041 — Verify accessibility, responsiveness and performance

Run a focused quality pass on each milestone’s critical screens and record results.

| Field | Specification |
|---|---|
| Owner | Nati |
| Priority | P0 |
| Depends on | FE-002, FE-003; apply incrementally to delivered screens |
| Contracts | UI/UX sections 13–15 |
| Acceptance | Keyboard/focus/dialog behavior works; map list equivalent present; Arabic direction readable; totals and actions usable with large text/mobile keyboard; performance budget measured on representative device. |
| Verification | Use browser accessibility checks plus manual keyboard/mobile/RTL review. Fix real failures, not cosmetic snapshots that mirror implementation. |
| Status | TODO |

### FE-042 — Implement cross-app contract and journey tests

Build meaningful browser tests against real backend for core role and transaction boundaries.

| Field | Specification |
|---|---|
| Owner | Simeion |
| Priority | P0 |
| Depends on | FE-004; add cases as FE-008 through FE-039 land |
| Contracts | INT-001 through INT-007; testing plan |
| Acceptance | Tests use separate merchant/customer/admin sessions; no fake success mocks in integration run; duplicate action, payment pending, stamp reversal and forbidden role included; failure artifacts contain no secrets. |
| Verification | Run core checkout/stamp/refund suite in CI/staging; demonstrate one deliberately broken permission or duplicate-award condition causes a test failure. |
| Status | TODO |

### FE-043 — Prepare demo interface data and walkthrough

Create consistent fixture presentation, stage badges, a reliable walkthrough and fallback screenshots of actual implemented screens.

| Field | Specification |
|---|---|
| Owner | Nati |
| Priority | P0 |
| Depends on | FE-013, FE-017, FE-019; BE-039 integration |
| Contracts | Demo/validation plan; synthetic fixture catalog |
| Acceptance | All synthetic merchants/orders labeled; no claimed pilot results without evidence; demo follows current implemented scope; sandbox labels visible; reset instructions verified with Agegnew. |
| Verification | Rehearse on two devices/browser contexts; reset and repeat; record unexpected failure paths and fix blockers before presentation. |
| Status | TODO |

### FE-044 — Build optional AI listing/translation draft UI

Build a later assistant panel for suggested descriptions/translations from merchant-provided facts.

| Field | Specification |
|---|---|
| Owner | Nati |
| Priority | P2 |
| Depends on | FE-010, FE-011; BE-040 integration |
| Contracts | Optional AI draft generation/review capability |
| Acceptance | Draft is never auto-published; merchant can edit/reject; original facts/source text visible; uncertain claims not invented; no private customer data sent from browser. |
| Verification | Review output with missing product facts and unsupported language fixture; confirm publishing requires explicit owner/authorized manager action. |
| Status | TODO |

### FE-045 — Build team invitations and granular permissions

Build owner/authorized manager staff invitations, branch assignments and permission review.

| Field | Specification |
|---|---|
| Owner | Simeion |
| Priority | P1 |
| Depends on | FE-007; BE-004 integration |
| Contracts | Membership invitations, branch grants, role update/revocation |
| Acceptance | Owner protections and delegation limits visible; staff cannot grant themselves access; permission change invalidates stale UI; invite identity/expiry clear; revoked user loses privileged navigation. |
| Verification | Test restricted manager delegation, expired invite, removing last protected owner and immediate revoked-access recovery with real backend. |
| Status | TODO |

## Integration order

The first demonstrable slice is **FE-008 → FE-013 → FE-014–019**, supported by authentication, permissions and the corresponding backend tasks. Join it with **FE-033** for real approval and **FE-022–023** for reviews and refunds. Do not wait for every business dashboard to look finished before proving the transaction loop.

After that, prioritize **FE-020–032** according to the shared cutline. The controlled Liwa Box slice is **FE-034–037**. **FE-038** is sandbox-only until real wallet/provider decisions are resolved. **FE-044** is explicitly optional and must never displace the core checkout/passport proof.

Record browser evidence and integration issues under [21-INTEGRATION-PLAN.md](21-INTEGRATION-PLAN.md) and [22-PROGRESS.md](22-PROGRESS.md). If a documented API capability is absent from OpenAPI, flag the gap to Agegnew and amend the contract before inventing a parallel endpoint.

