# 24 — Decisions and open questions

**Version:** 1.0, 5 December 2026, Asia/Dubai. This register distinguishes the team's agreed product from new implementation choices and real-world dependencies. An open live-launch issue does not require stopping the prototype; use the stated demo behavior.

## 1. Status vocabulary and precedence

- **USER-CONFIRMED:** Explicitly requested or accepted in the conversation. Preserve unless Agegnew changes it.
- **DESIGN-BASELINE:** A concrete proposal adopted by this documentation so developers can work. Changes are allowed through a documented decision and contract update.
- **OPEN-LIVE:** Requires a provider, commercial, operational or policy decision before the affected capability handles live customers or money. The sandbox alternative is specified.
- **REJECTED:** Explicitly unwanted. Do not reintroduce under another name.

In a conflict, apply the newest explicit user decision, then this register, then the owning domain document. Machine-readable schemas describe transport/storage; they must be updated alongside the owning rule and never silently override it. Stop only the affected unsafe action if a conflict concerns payment, identity, consent or financial entitlement. Continue independent implementation.

## 2. Confirmed product decisions

| Decision | State | Consequence |
|---|---|---|
| Track 2, Liwa/Al Dhafra local opportunity before/during/after a visit | USER-CONFIRMED | Measure repeat business and local merchant benefit; avoid a festival-only toy |
| Digital passport persists after departure; verified online purchases count | USER-CONFIRMED | Store collection permanently subject to account/privacy policy; rewards and challenges retain stated expiry |
| Smart Explorer Route and Live Liwa | USER-CONFIRMED | Include in full scope and assigned tasks |
| Business owners set their offers and rewards | USER-CONFIRMED | No administrator can impose a discount or merchant liability |
| Admin coordinates a selectable multi-merchant Liwa Box | USER-CONFIRMED | Merchant opt-in, exact eligible products, capacity and payouts |
| Sell → select products → QR → explicit customer checkout → payment → stamp | USER-CONFIRMED | Cash, terminal and electronic flows share an audited order model |
| Maps, videos, profiles, product listings, reviews and consent-based retention | USER-CONFIRMED | Core business/discovery loop remains present |
| Nati frontend/UI/UX; Agegnew all backend/infrastructure | USER-CONFIRMED | Separate tasks and clear ownership |
| All documentation including README under `docs/`; clean `frontend/`, `backend/`, `core/`, `features/` | USER-CONFIRMED | No root README or assistant-instruction file is required |
| Customer Personal Impact Score / guilt-based spending display | REJECTED | Exclude; internal business/organizer analytics remain allowed |

The numerical offer “10 items for AED 200,” individual reward values, particular example sellers, QR timeouts and launch volumes are examples or proposed defaults, not signed business commitments.

## 3. Implementation and launch register

| ID | Decision / status | Owner | Buildable default | Evidence required / gate |
|---|---|---|---|---|
| D-001 | Technical stack and boundaries — DESIGN-BASELINE | Agegnew, Nati for frontend | Next.js/React apps, NestJS modular backend, PostgreSQL/PostGIS, TypeORM, Redis, object storage, pnpm, Docker | Record tested version set at bootstrap; amend architecture/API/tasks together if changed |
| D-002 | Product/team brand and AirPay name — OPEN-LIVE | Agegnew + Nati | “Liwa Community Platform”; AirPay internal feature label | Choose final name and verify intended use before public branding; no affiliation claimed |
| D-003 | Licensed PSP, merchant onboarding, real wallet and payment routing — OPEN-LIVE | Agegnew | Cash/terminal recording; provider sandbox and distinctly labeled demo wallet | Provider contract, technical capabilities, merchant eligibility and applicable payment obligations verified; live wallet and live transfers remain disabled |
| D-004 | Eligible merchant evidence and operating rules — OPEN-LIVE | Agegnew with organizer/operator | Demo businesses explicitly marked; admin manual review workflow and pending-state storefront drafts | Agree evidence accepted for licensed/family/home producers, responsible verifier, trading restrictions and appeal process before real sales |
| D-005 | Box fulfillment, delivery coverage, courier/hub and returns handling — OPEN-LIVE | Agegnew with participating merchants | Simulated hub pickup/shipping and explicit campaign fulfillment plan | Named operator, covered locations, pickup/delivery costs, food/storage needs, failed-delivery and return obligations before paid box launch |
| D-006 | Revenue model, commissions, funds flow and merchant settlement — OPEN-LIVE | Agegnew with operator/PSP | Demo fee zero; ledger allocations and payouts simulated | Contracts, merchant of record, approved payee routing, fee schedule, payout timetable and refund/dispute responsibility before live platform checkout |
| D-007 | Tax, invoice, cancellation and customer return terms — OPEN-LIVE | Agegnew with operator/merchants | Minor-unit arithmetic, total price visible; demo tax policy marked illustrative | Verified merchant tax settings and applicable invoice/consumer terms. Do not hardcode VAT treatment from a sample |
| D-008 | Reward funding, sponsor budgets and redemption commitments — OPEN-LIVE | Business owners; admin for campaign | Demo rewards funded by simulated allocated quantity/budget | Explicit issuer, funder, redemption merchant, cap, expiry, fallback and existing-entitlement handling before advertising live rewards |
| D-009 | OTP/marketing providers and consent wording — OPEN-LIVE | Agegnew; Nati consent UX | Development OTP inbox; in-app notifications; emails captured locally | Sending identities, costs, consent text, opt-out and suppression tested before external delivery |
| D-010 | Map provider, public domain, hosting and cache terms — OPEN-LIVE | Agegnew | Adapter, sample locations, public-data list fallback; local object storage | Tokens restricted by purpose/origin, hosting budget, map usage terms and operational domain secured |
| D-011 | Personal-data retention, deletion, support ownership — OPEN-LIVE | Agegnew with operator | Minimal data; configurable schedules; no real identity documents in fixtures | Retention schedule, request workflow, processor access, incident/support contact and applicable obligations agreed before real personal-data pilot |
| D-012 | Team capacity, load assumption and demo cutline — DESIGN-BASELINE | Both | P0 first; P1 next; P2 only after stable flow | Daily estimate vs actuals, critical path and fallback demonstration; no claim every feature will ship by finals |

## 4. Concrete defaults used consistently

| Area | Default | Change rule |
|---|---|---|
| Market / currency | Initial region Al Dhafra, launch focus Liwa; AED only | Add currencies only with explicit rounding/conversion design |
| Locale / time | English and Arabic; UTC storage, Asia/Dubai calendar rules | Region owns its IANA timezone; do not use server local time |
| Store entry | Guests browse; verified identity to persist passport/review/follow | No forced sign-up to see a map or price |
| Sessions | Secure HttpOnly cookie, scoped guest cookie, CSRF checks | No session tokens in local storage |
| QR validity | Five minutes | Configurable server-side; UI uses server expiry |
| Inventory hold | Ten minutes, bounded extension to thirty during provider attempt | Terminal-state capture enters reconciliation, no blind stock restoration |
| Receipt claim | Separate high-entropy one-time secret, proposed thirty-day window | Login alone/order number alone insufficient; operational recovery requires evidence |
| Stamp unit | One qualifying completed merchant order per program | Purchase channel is metadata; do not award both online and purchase duplicates |
| Basic purchase eligibility | Positive eligible net merchandise value | Versioned issuer rules may raise minimum or restrict assurance |
| Visit limit | One visit stamp per customer/location/local date | Check-in verification is separate from purchase verification |
| Promotions | No stacking unless an approved rule expressly allows it | Financial feasibility and exact applicable discount rechecked on server |
| Online cart | One merchant; cross-merchant only an explicit community campaign | General multi-merchant cart is a future scope change |
| Review | One review per completed merchant order, editable history | Refund status may be displayed; merchants cannot delete criticism |
| Wallet | Sandbox credits only, no live deposit/withdrawal/P2P | Replace adapter only after D-003 and D-006 close |
| Public analytics | No personal spending/impact score | Internal aggregate reports permitted with data-quality caveats |

## 5. Corrections to earlier conversational shorthand

These clarifications prevent misleading implementations while preserving the intended experience:

1. **“Scan and pay” requires customer confirmation.** A camera scan never authorizes an automatic debit.
2. **A short-lived QR does not prove physical presence.** It needs session binding, replay protection and an appropriate staff/provider confirmation. A copied screenshot can still be seen while valid.
3. **A stamp does not follow every online payment immediately.** The customer sees pending eligibility until the goods are delivered or collected; on-site pay-and-handover can complete instantly.
4. **A cash record is merchant-confirmed evidence.** Do not label it bank-verified or treat it as equally strong evidence for unlimited sponsor-funded rewards.
5. **A refund does not always erase every stamp.** Re-evaluate the original qualifying rules and net retained purchase; preserve historical records and genuine reviews.
6. **Passport permanence does not promise eternal discounts.** Issued collection history persists; each challenge/reward has clear terms and expiry.
7. **Following or reviewing is not newsletter consent.** Store an independent opt-in for each stated purpose/channel.
8. **A cross-shop box needs packing, delivery and payment agreements.** A combined checkout alone does not arrange them.
9. **“Community-owned” is a product aspiration, not an established legal ownership fact.** This package defines business control and community coordination without asserting a legal cooperative or organizer partnership.
10. **A hackathon proposal is not a published judging rubric.** The user brief asks who benefits, what they gain and proof; suggested validation methods here are the team's plan.

## 6. How decisions change

Create a dated entry identifying the old/new rule, owner, affected requirements, API/schema migration, UI consequences, tests and rollout handling for existing orders/rewards. Do not edit a published campaign's accepted economics in place. New campaign terms have a new version and new merchant acceptance. Already confirmed transactions retain their snapshots.

Small reversible technical decisions within a developer's scope do not need repeated permission. Cross-team contracts are reviewed by both owners. Commercial, funding, provider and customer-facing obligations require the responsible merchant/operator's agreement before activation, with concrete proposed terms prepared first.
