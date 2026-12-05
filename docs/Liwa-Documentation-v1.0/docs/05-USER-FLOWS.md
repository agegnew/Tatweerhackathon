# 05 — End-to-end user flows

These flows are implementation and UX contracts. Each includes the successful path, the critical alternative paths and the resulting records. Public screens must remain useful without signup; account creation occurs at a clear value moment. All flow defaults are DESIGN-BASELINE unless stated otherwise.

## UF-001 — Merchant joins and publishes

**Actor:** business owner. **Requirements:** RQ-002–005, RQ-012.

1. Scan a business onboarding QR or open the onboarding URL.
2. Verify phone/email through the selected passwordless flow; create the personal account.
3. Enter business name, description, category, contacts, region and operating locations. Choose explicitly which address/contact fields are public.
4. Add products, variants, prices, photos and quantities as a private draft.
5. Submit required verification evidence and accept the merchant participation terms applicable to the pilot.
6. See `PENDING_REVIEW`, the submission version and next action. An admin approves, rejects with a reason or requests a corrected submission.
7. Once `VERIFIED`, publish eligible listings, confirm opening hours, obtain permanent storefront QR and invite permitted employees.

**Alternatives:** a duplicate business claim creates a review case; it never automatically transfers ownership. An informal producer's eligibility uses the resolved pilot policy, not an invented exemption. A rejected application remains editable. A suspended business can access its support and existing-obligation workflow.

**Records:** user, ownership/membership, business, locations, catalog, verification submission/decision, audit event. No public listing or sellable checkout before eligible approval.

## UF-002 — Visitor plans a route

**Actor:** guest or customer. **Requirements:** RQ-007–009, RQ-033–034.

1. Select Liwa/Al Dhafra and browse map or list.
2. Set interests, available time, travel mode and budget preference. Use current location with permission or manually choose a start.
3. Request Smart Explorer Route. See proposed stops with opening times, travel/visit estimates and related passport opportunities.
4. Remove a stop or regenerate. Review the complete route before starting navigation.
5. Save locally where supported; authenticated users can retain preferences. Open the chosen directions provider when appropriate.

**Alternatives:** no matching stops produces a helpful empty state and relaxed-filter options. A closed/expired stall is excluded or clearly marked unavailable. When route-provider data fails, show a manual itinerary and labeled estimates. A budget is a preference, not a promise that travel or purchases are fully covered.

**Records:** optional saved route/preferences; anonymous preview telemetry with minimal data. Do not save precise ongoing location history by default.

## UF-003 — Live discovery leads to a storefront

**Actor:** visitor. **Requirements:** RQ-006–011.

1. Open Live Liwa or scan a permanent storefront QR.
2. See the shop, products, opening/location details, media and currently eligible offers.
3. Open an offer to read its exact terms or select directions.
4. Visit the merchant and decide independently whether to buy.

**Alternatives:** expired posts are excluded from Live Liwa; a deep link to one explains that it ended. Missing media does not block product information. An offer image cannot claim a discount that the structured offer does not define. No account or marketing permission is demanded for discovery.

## UF-004 — In-person purchase with cash or external terminal

**Actors:** cashier/owner and customer. **Requirements:** RQ-013–018, RQ-021.

1. Cashier chooses **Sell**, branch and product quantities. Backend computes the quote and checks permitted offers.
2. Cashier opens the checkout. Server reserves stock and returns the expiring QR and authoritative total.
3. Customer scans, checks the merchant/items/amount and claims the checkout with an authenticated or guest session.
4. Customer chooses cash or pay-at-terminal. The customer screen shows **Waiting for merchant confirmation**.
5. Merchant receives cash or a successful result on their terminal, then confirms with the allowed method, amount/reference and handover action.
6. Backend commits manual payment evidence, completes the in-person order, consumes stock, issues the receipt and queues the passport event.
7. An authenticated customer's eligible stamp appears. A guest sees **Save this purchase to your passport**, with a secure claim flow.
8. Review, follow and optional marketing choices appear as separate actions.

**Alternatives:** customer does not scan: merchant can record a manual sale without an attached account, then privately hand over a receipt claim capability. It does not create a passport until claimed. Wrong item/amount: cancel before payment and open a corrected checkout. Terminal says “pending”: do not claim success. Customer cannot tap a button to certify that cash was received. Lost connection after confirmation: retrieve status; never repeat the cash sale as a new checkout to fix the UI.

**Records:** checkout snapshot, stock reservation/consumption, merchant-confirmed payment, completed merchant order, receipt, outbox event, eventual stamp and optional account claim.

## UF-005 — In-person provider payment

**Actors:** cashier, customer, payment adapter. **Requirements:** RQ-014–017, RQ-035–037.

1. Follow the same sale and QR-review steps as UF-004.
2. Customer explicitly selects a supported provider method and confirms payment. The backend creates one active attempt for the exact snapshotted amount.
3. Hosted/tokenized provider UI handles card/wallet authentication. The platform does not collect raw card details.
4. Customer sees pending status while the backend validates a provider webhook or retrieves the result through the supported reconciliation API.
5. Verified success records payment. Merchant confirms physical handover if it was not part of the immediate sale flow; the completed order then qualifies for a stamp.
6. Both screens retrieve the receipt and passport state. A browser redirect alone is never accepted as proof.

**Alternatives:** failed attempt can be retried after authoritative failure. Unknown attempt remains pending; cashier cannot switch to cash until resolved or definitively cancelled. If the QR expires during an already valid payment, use the bound checkout status screen. Success after terminal checkout expiry creates a reconciliation case and controlled refund/resolution, not a silent lost payment.

**Sandbox:** clearly label test funds and simulated provider outcomes. The same state machine should be exercised without implying that a live merchant account exists.

## UF-006 — Claim a guest purchase

**Actor:** guest buyer. **Requirements:** RQ-002, RQ-016–018.

1. Open the receipt from the original bound session or privately provided receipt claim link.
2. Choose **Save to my passport** and verify account contact details.
3. Submit the single-use claim capability. Backend verifies expiry, original order, unclaimed ownership and claimant context.
4. Attach the order to the account exactly once. If completed and eligible, process the stamp event idempotently. If still awaiting fulfillment, show pending progress.
5. Offer review/follow/marketing controls separately.

**Alternatives:** already claimed by the same account returns the existing result; another account gets a protected conflict/support path without revealing the owner's identity. Expired or lost claim uses evidence-based support. An order ID alone never grants access. Authenticating with a different browser does not excuse skipping the receipt proof.

## UF-007 — Earn a visit or experience stamp

**Actors:** customer and authorized location staff. **Requirements:** RQ-017–019.

1. Open an eligible challenge/location and read what qualifies.
2. Attend the location or experience.
3. Use the rotating, short-lived location challenge plus staff confirmation, or the supported staff verification fallback.
4. Backend verifies customer, location, protocol evidence and frequency/experience limits, then records the stamp.
5. The UI shows the stamp type and its contribution to eligible challenges.

**Alternatives:** location permission denied still permits the approved staff path. A shared screenshot cannot bypass staff confirmation. Repeated scans return the existing daily stamp rather than new progress. A visit stamp cannot complete a purchase-only challenge. Self-service GPS-only stamp issuance is not the baseline.

## UF-008 — Unlock and redeem a reward

**Actors:** customer and participating merchant. **Requirements:** RQ-019–020.

1. A completed eligible event updates challenge progress according to the accepted version.
2. On completion, the system checks issuer capacity and creates a funded grant. If capacity cannot be guaranteed, the UI must not promise a confirmed reward.
3. Customer opens the grant and reads merchant, benefit, expiry, minimum spend, eligible items and combinability.
4. Customer chooses redeem. Backend temporarily reserves the grant and returns a short-lived redemption capability.
5. Authorized merchant checks eligibility and confirms handover/discount redemption, or applies the grant in an eligible checkout.
6. Backend atomically consumes the grant and its capacity; customer receives confirmation.

**Alternatives:** another device cannot redeem the same grant concurrently. A failed/cancelled payment releases an attached discount reservation if it remains valid. An expired grant explains the reason and preserves the collection history. Staff cannot override an issuer's stock cap. Refund-related revocation follows original terms.

## UF-009 — Review and follow after purchase

**Actor:** authenticated customer. **Requirements:** RQ-021–023.

1. Open a completed claimed order and choose review.
2. Rate the actual experience and optionally add text within the moderation policy.
3. Backend verifies ownership and one-review-per-order rule.
4. Customer can independently follow the merchant and select communication preferences.
5. Merchant may reply. Reports go to moderators with a reason and appeal path.

**Alternatives:** repeated submission updates/returns the existing review according to the endpoint contract; it does not inflate review count. Review cannot be made a condition for receiving a receipt or earned stamp. Do not reward only positive reviews. Refund history is labeled accurately without erasing the underlying transaction experience.

## UF-010 — Reorder after leaving Liwa

**Actor:** returning customer. **Requirements:** RQ-022–025.

1. Open a followed shop or earlier receipt and choose reorder.
2. System builds a fresh cart using current price, availability and fulfillment eligibility. Highlight changed/unavailable items.
3. Customer chooses the merchant's available pickup/delivery option and sees destination, fee, timing and returns terms before confirming.
4. Reserve the current basket as an `OrderIntent`/checkout, then pay through the supported provider. Create the confirmed merchant order only after authoritative payment confirmation. A pay-at-pickup sale uses the in-person checkout flow when the customer arrives; it does not create an unpaid order represented as a confirmed sale.
5. Merchant prepares and fulfills it. Customer sees status updates and a pending purchase-stamp indicator.
6. Confirmed delivery/collection completes the order and awards the same passport's eligible purchase stamp.

**Alternatives:** no shipping available means offer pickup or explain unavailability; do not invent delivery coverage. Missing item requires customer-approved change or refund. A split fulfillment remains one merchant order for stamp purposes. Online cart accepts one business in the initial release.

## UF-011 — Merchant launches an offer

**Actor:** owner or delegated manager. **Requirements:** RQ-010–011, RQ-020.

1. Choose offer type, products, benefit, minimum spend, dates, quantity and per-customer limits.
2. Select eligible customer segment using actual platform evidence, such as prior completed orders, rather than an arbitrary label.
3. Confirm funding, combinability and whether it can appear in Live Liwa or an opt-in notification.
4. Preview both customer copy and calculated example baskets.
5. Publish the version. Redemptions reserve and consume capacity through checkout.

**Alternatives:** invalid discount math, missing funding or expired dates block publishing. Pausing stops new reservations but does not invalidate paid promises. Editing material terms creates a new version. A newsletter cannot be sent to customers who merely purchased without marketing consent.

## UF-012 — Admin and merchants create Liwa Box

**Actors:** regional admin, participating owners and assigned fulfillment operator. **Requirements:** RQ-027–030.

1. Admin drafts price/count, eligible region, dates, item/category constraints, quantity limits and fulfillment plan.
2. Merchants receive an invitation, choose eligible variants and quantities, and explicitly accept per-unit payout and responsibilities.
3. Admin resolves packaging, shipment/pickup, support, refund treatment and committed funding.
4. Server validates every permissible selection through a safe worst-case bound/exact constrained method. No publish while unaccepted commitments or unowned obligations remain.
5. Publish the accepted campaign version. Merchants monitor committed stock and order requirements.

**Alternatives:** a merchant declines without losing access to ordinary trading. Any material amendment restarts acceptance for affected parties. Funding or fulfillment unresolved means a clearly labeled sandbox campaign only.

## UF-013 — Customer builds and receives Liwa Box

**Actor:** customer. **Requirements:** RQ-028–030, RQ-025.

1. Open campaign terms, eligible product list, exact count and total price/fees.
2. Select within item and shop constraints; see progress such as 7/10 and reasons for disabled additions.
3. Request final quote. Backend validates and reserves the entire combination, funding and campaign capacity.
4. Customer confirms payment and delivery/pickup terms.
5. System creates a parent campaign order with merchant child orders and fulfillment instructions. Each merchant sees only its assigned lines.
6. Assigned operator consolidates/packs or executes the declared split-shipment plan; customer receives accurate progress.
7. Completion produces at most one eligible purchase stamp per participating merchant child order. Settlement records reflect agreed payouts and any refunds.

**Alternatives:** no silent product substitution. Stock loss before reservation requires a fresh selection; a post-payment shortage requires approved substitution or the disclosed refund/cancellation path. Payment failure releases all reservations. No live payout is inferred from a successful sandbox checkout.

## UF-014 — Refund and correction

**Actors:** customer, authorized merchant and support where needed. **Requirements:** RQ-037.

1. Identify the original order, affected lines, quantities and reason.
2. Authorized operator requests a bounded refund. System reserves refundable amount and uses the original supported method.
3. Keep refund pending until the provider or authorized cash-return evidence confirms the result.
4. On confirmation, update financial ledger/stock disposition, recompute stamp qualification and adjust eligible unspent rewards.
5. Show the customer an updated receipt/history and status. Preserve review truth and audit provenance.

**Alternatives:** returned stock is restocked only if the merchant confirms suitable condition. Partial refund may leave the stamp valid. Previously redeemed dependent reward creates an exception for review, not an automatic customer debt. Unknown refund status is reconciled, not retried as a different refund.

## UF-015 — Return campaign and communications

**Actors:** merchant/admin and opted-in customer. **Requirements:** RQ-023, RQ-026.

1. Publish an eligible future event, new experience or returning-customer offer.
2. Select the appropriate sender's consented audience and channel, within frequency limits.
3. Queue messages with an opt-out path. Check eligibility and consent again when sending.
4. Customer can open details, save/plan a visit or shop online.
5. Unsubscribe updates the applicable permission immediately and prevents queued marketing from sending.

**Alternatives:** follow without channel consent results in in-app feed visibility only. Expired offer suppresses the notification. Regional admin consent does not imply consent to every merchant, and merchant consent does not imply regional newsletters.

## UF-016 — Moderation and operational recovery

An authorized operator receives a content/business/payment issue, opens a case, inspects only necessary scoped evidence, takes a policy-backed action and records the reason. The affected party receives a comprehensible outcome and appeal route where appropriate. Paid obligations remain visible. Recovery of a stuck stamp replays the original eligible event; it does not create a second financial event. See [security](14-SECURITY.md), [testing](15-TESTING.md) and [deployment](16-DEPLOYMENT.md) for operational procedures.
