# 14 — Security, privacy and fraud controls

**Status:** DESIGN-BASELINE. **Accountable owner:** Agegnew. **Frontend owners:** Nati, and Simeion for session, permission and offline handling. **Implementation:** TODO.

This document defines controls for the actual product: merchant accounts, public discovery, purchase records, a persistent passport, rewards and community campaigns. It is an engineering plan, not a certification or a claim that legal review has happened. Live payment and retention decisions remain in [the decision register](24-DECISIONS-AND-OPEN-QUESTIONS.md). Supporting official technical sources are collected in [sources](26-SOURCES-AND-ASSUMPTIONS.md).

## 1. Trust boundaries

| Boundary | Data allowed through | Required check |
|---|---|---|
| Public browser → discovery API | Published business data and public location information | Publication/verification status, query limits and safe output fields |
| Customer → account APIs | Their own orders, passport, rewards, follows and preferences | Verified session and resource ownership |
| Merchant → business APIs | Resources belonging to their authorized business/branch | Active membership, explicit permission and branch scope on every request |
| Community admin → regional APIs | Verification, moderation and campaign coordination within their region | Region assignment, action permission and audited reason |
| Platform operations → support tools | Minimum data needed for an identified case | Restricted operational permission, reason and audit trail |
| Provider → webhook API | Signed payment events | Raw-body signature validation, provider identity, replay protection and amount/currency match |
| API → background worker | Durable internal events | Outbox identifier, expected schema version and deduplicated consumer |
| Upload client → object storage | File bytes under a server-issued object key | Signed upload bounds; scan and processing before publication |

No browser input, QR payload, merchant label, URL parameter, WebSocket message or provider success redirect is authoritative payment evidence. The backend decides prices, roles, ownership, stock and entitlement.

## 2. Identity and sessions

### Passwordless sign-in

The prototype supports verified phone or email OTP. A development adapter can deliver codes to a local test inbox. Production must refuse to start with the development OTP adapter enabled. Never ship a universal bypass code, hardcoded administrator password or public endpoint for obtaining real OTPs.

Proposed defaults are six digits, five-minute validity, five verification attempts per issued challenge and a 60-second resend interval. An issued challenge stores a keyed digest rather than plaintext, a destination hash for rate limiting, purpose, expiry and attempt counter. Verification consumes it atomically. Request responses should not expose whether an address belongs to a customer, merchant or administrator.

Rate limits combine destination, session/device and IP signals. Start with five sends per destination per hour and monitor false positives. A festival can place many people behind one network address: an IP limit must not become the only admission rule. Emergency recovery belongs to audited support, not a public unlimited resend switch.

### Session handling

Use Secure, HttpOnly cookies for authenticated sessions; use the same-origin API proxy described in the architecture. Apply SameSite restrictions appropriate to the tested provider return flow, backend CSRF validation for state-changing requests, origin checks and exact CORS allowlists where cross-origin traffic is unavoidable. Do not put session credentials in local storage or JavaScript-readable cookies.

Session expiry and renewal are configurable. The initial prototype can use a 12-hour session and explicit reauthentication. Privileged changes—team ownership, provider account connection and sensitive exports—require a recently verified session, proposed within ten minutes. Longer customer persistence is a later usability decision, not permission to weaken merchant sessions. Log out, membership removal and account suspension revoke active access; they must not rely only on a hidden navigation item.

## 3. Authorization and tenant isolation

Every request resolves the actor from the session, loads the resource's business/region from trusted data, then checks the applicable permission. Never trust `businessId`, `regionId`, `ownerId` or a supplied `role` merely because it appears in a request body. A valid UUID is not proof of access.

Required behavior:

- Owners control their business; managers and staff have explicit grants. Branch-scoped staff cannot confirm a sale from another branch.
- Staff cannot change payout destinations, grant themselves permissions or join a financially binding community campaign unless the owner explicitly delegates that permission.
- A community admin cannot modify merchant prices or accepted payout terms, assign themselves ownership, or turn a rejected campaign invitation into consent.
- Admin access is region-scoped. Business owner access and admin access are independent assignments; owning a shop does not confer administrative authority.
- Public endpoints project public fields only. Draft products, verification documents, order addresses and purchaser contacts never leak through a public business response.
- User-facing responses should not disclose another tenant's sensitive resource existence. Use consistent forbidden/not-found handling, while internal audit records retain the real reason.
- Support corrections require a case reference, original event reference, reason and actor. Corrections append history and recompute the outcome; they do not silently overwrite money or stamps.

Repository query methods require business/region scope for tenant resources. Cross-tenant queries are confined to named administrative services and tested independently. Database foreign keys prevent structurally invalid references; service checks enforce actor authorization. These are separate controls.

## 4. Checkout QR and receipt claims

A checkout QR is a temporary link to a server-side sale snapshot. It contains an opaque, high-entropy secret; its stored representation is hashed. It contains no phone number, email, personal address, amount that the client can override, or reusable authentication credential.

The proposed five-minute QR expiry controls admission to checkout. It does not guarantee that a screenshot cannot be shared. Protection comes from binding a payer session, explicit confirmation, expiration, rate limits, single successful payment transition, idempotency and staff oversight at the counter. Reopening the page is allowed; a second successful charge or second claim is not.

Protect checkout pages with `Cache-Control: no-store`, an appropriate restrictive referrer policy, no third-party analytics on token-bearing screens and redacted access logs. If a token arrives in a URL, exchange it for a scoped session and remove it from the visible URL where practical. Never publish active checkout links in a public business feed.

A guest gets a separate one-time receipt-claim secret. Claiming an old order requires that secret, a verified account, matching guest-session evidence where available and an unclaimed order. An order number, receipt screenshot without the claim secret or knowledge of the amount is insufficient. A receipt claim never creates a second payment. Lost-secret recovery goes to support and must not make guessable order identifiers claimable.

## 5. Payment evidence and race conditions

| Method | Allowed confirmer | Evidence label | Constraint |
|---|---|---|---|
| Cash | Authorized merchant staff | `MERCHANT_CONFIRMED` | Record received amount and cashier; customer cannot mark paid |
| Non-integrated card terminal | Authorized merchant staff | `MERCHANT_CONFIRMED` | Record terminal/reference evidence; do not imply provider verification |
| Hosted online payment | Provider webhook/reconciliation adapter | `PROVIDER_VERIFIED` | Validate merchant account, amount, currency and provider transaction |
| Demo wallet | Sandbox ledger service | `SIMULATED` | Demo units only; never appear as captured real funds |

The checkout lock prevents a cash confirmation while a provider payment remains unresolved. A browser timeout is not a failed payment. Staff must see “payment status unknown—reconciling” and cannot override it to collect again. If a late provider success arrives after checkout expiry, record the financial fact and open the defined reconciliation/refund path. Do not award stamps, silently reopen stock or ignore the captured payment.

Webhook processing checks the provider signature over the expected raw body, timestamp/replay rules supported by that provider, event uniqueness and the linked checkout's immutable total. A successful provider event is recorded durably before a success acknowledgement. Redelivery can rerun processing without creating a duplicate order, receipt, inventory movement, stamp or notification.

All money-moving operations require a server-scoped idempotency key. Reusing a key with different input returns a conflict. Retention of payment idempotency records must cover the provider's retry/reconciliation horizon; do not remove protection just because a short cache TTL passed. Database state remains authoritative if Redis is lost.

## 6. Passport, reward and refund abuse

Purchase stamps are derived from eligible completed orders. There is no ordinary “give arbitrary purchase stamp” endpoint. A verified physical visit and a completed purchase are distinct evidence. GPS can assist a visit flow but is not trusted proof on its own; offer a staff-confirmed alternative for denied permissions or unreliable signal.

Apply uniqueness to the user, order, merchant and passport program as specified in [Passport](07-PASSPORT.md). One order can qualify for more than one distinct challenge when terms allow; it still cannot produce duplicate grants for the same challenge version. A refund recomputes qualification from the original terms and net eligible merchandise value. Reversed stamps remain visible as reversed history.

Reward inventory, budgets and per-customer limits are reserved atomically. Displaying a reward is not permission to redeem it twice. Staff confirmation checks the current grant, reservation, receiving merchant, expiry and authorized branch. A screenshot of an earlier success screen cannot redeem again.

Cash evidence is useful but can be fabricated by a dishonest merchant and customer together. Detect unusually high claim rates, circular self-purchases, repeated same-device claims and excessive reversals; investigate rather than assert that every flagged person is fraudulent. Sponsors can explicitly exclude merchant-confirmed purchases from high-value challenges. Do not automatically charge a customer or create a debt because a dependent reward was already spent before a refund; flag the case and preserve evidence.

## 7. Media, reviews and public content

Uploads use server-owned object keys and constrained signed uploads. Validate actual content type, size and media properties after upload. Keep uploaded assets private/quarantined until processing succeeds. Do not trust a filename extension or a client-provided “safe” flag. Strip unnecessary image location metadata before public publication. Render plain text through safe components; if rich text is later supported, sanitize a deliberately small allowlist.

Bound resource usage: initial product limits should be configured, with a proposed 10 MB image limit and 60-second short-video duration. The final video byte limit depends on the processing adapter and storage budget; reject before upload when the declared size is already excessive, and verify again server-side. Never let media conversion execute arbitrary shell arguments derived from an uploaded filename.

Reviews require a qualifying order and one review per order/business. Owners may reply or report; they cannot delete a negative review. Moderation records a policy reason and permits review of the decision. A refund can change the purchase-status label without erasing an honest account of the transaction. Public review identity uses the chosen display name, never a phone number or delivery address.

## 8. Privacy and communication preferences

Account creation, paying, leaving a review and following a seller do not grant permission for newsletters. Store separate opt-ins for business/region, channel, purpose, version, time and source. Marketing sends recheck current permission immediately before dispatch; an old audience export is not permission. Include an unsubscribe path and cancel queued marketing when consent is withdrawn.

Merchants can access the operational details needed to fulfill their own orders. They cannot export all regional visitors, other merchants' customers or everyone who viewed their storefront. Internal community analytics use aggregates and distinguish real, test, manual and provider-confirmed transactions. Do not add a public visitor spending score.

Location sharing is optional and purpose-specific. Store a saved itinerary only when the visitor asks; avoid retaining precise raw movement trails. If location is denied, allow manual starting point and map/list exploration. A buyer's home address is shared only with the necessary fulfilling party.

Retention periods for invoices, transaction audit, consent evidence and deletion requests require D-011 before production. The prototype uses synthetic data by default. Account deletion removes/restricts profile and marketing data while retaining only transaction records justified by the resolved retention policy; it does not promise to erase legally required financial history. Deletion jobs must also handle media, search/cache copies and future backup expiry.

## 9. Infrastructure and operations controls

Secrets live outside committed files and frontend bundles. Only deliberately public map/browser keys can enter public runtime configuration, with provider restrictions applied. Store API, database and object-storage credentials in the deployment's secret facility. Rotate compromised credentials and invalidate affected sessions/tokens.

Production startup rejects sandbox payment credentials, mock OTP, demo wallet minting, public database access and permissive credentialed CORS. Development fixtures and demo reset endpoints are unavailable in production. Separate databases, buckets and provider accounts by environment; a visual badge alone is insufficient isolation.

Audit payment/manual confirmation, refund, campaign acceptance/version change, permission change, moderation, reward correction and support access. Record actor, action, scope, resource, request ID, timestamp and safe before/after metadata. The application can append audit records but not edit historical entries. This is an application control, not a claim that a database administrator cannot tamper with data.

For an incident: pause affected payment/campaign actions, preserve logs, reconcile provider truth, revoke compromised credentials, notify the responsible operators, repair through compensating records and verify before resuming. The detailed recovery path is in [deployment](16-DEPLOYMENT.md).

## 10. Security completion gate

Before a real pilot, Agegnew must demonstrate cross-business denial, role revocation, replay-safe payment/stamp issuance, refund limits, no client-confirmed cash, safe guest claims, consent withdrawal, production refusal of demo adapters and a successful backup restore. Nati must demonstrate that restricted controls are not exposed misleadingly, all denial/unknown states are usable, and no secret is persisted in browser storage. Passing these engineering checks does not itself clear the OPEN-LIVE business/provider decisions.
