# Liwa Community Platform — complete documentation package

**Version 1.1 · 6 December 2026 · Asia/Dubai** (v1.0: 5 December 2026)  
**Working title:** Liwa Community Platform. Final product/team name remains open.  
**Team:** Nati — UI/UX and most frontend screens. Simeion — frontend logic (API client, session, permissions, transaction state) and three backend calculation tasks. Agegnew — backend core, database, security and infrastructure. See [team responsibilities](17-TEAM-RESPONSIBILITIES.md).

## What this project does

Help visitors discover Liwa's local businesses, collect a lasting digital passport, buy easily and remain customers after the trip ends. The core is a practical loop: discover a local seller → make a verified purchase → receive a stamp → use a merchant-funded benefit → return or buy again from home.

Before and during the visit, the platform provides a map, storefronts, products, videos, Smart Explorer Route and Live Liwa. AirPay is the working name for the merchant Sell/QR checkout experience. After departure, the same passport continues through completed online orders, seller feeds, consented offers/newsletters and Return to Liwa events. Community administrators can coordinate a selectable Liwa Box under agreed product, stock, fulfillment and payout limits.

The customer Personal Impact Score was explicitly rejected and is excluded. Merchant and organizer reporting remains internal. Offers and rewards belong to their issuing businesses; admins coordinate participation rather than impose discounts.

## How to begin

1. Read [product vision](01-PRODUCT-VISION.md), [features](02-FEATURES.md) and [decisions](24-DECISIONS-AND-OPEN-QUESTIONS.md) together.
2. Agree the current P0 scope and contract at **INT-001**. The first milestone is a real integrated sale-to-stamp flow in the demo environment.
3. **Nati:** start FE-001–003 and FE-005, then merchant/customer screens against the shared contract and mocks.
4. **Simeion:** start BE-034, then FE-004 (client and mocks) as soon as the workspace exists, then sign-in, permissions and the customer payment flow.
5. **Agegnew:** the M0–M3 backend is implemented; continue with BE-029/031/033 and support integration. Respect the task dependency graph.
6. Integrate incrementally and record evidence in [progress](22-PROGRESS.md). Do not leave the first frontend/backend meeting until the end.

This package contains specifications and reference contracts. The application code lives next to it in the repository (`backend/`, later `frontend/`). Implementation status is tracked in [progress](22-PROGRESS.md). Version 1.1 changes only team ownership, task owners and statuses; product rules, API and schema are unchanged.

## Scope and decision labels

| Label | Meaning |
|---|---|
| USER-CONFIRMED | Agreed in the project conversation |
| DESIGN-BASELINE | A concrete proposed rule/technical choice so implementation can proceed |
| OPEN-LIVE | An external/provider/commercial decision needed before the affected live capability |
| REJECTED | Explicitly excluded |

**P0** delivers safe identity/business/catalog/discovery, Sell/QR/payment recording, receipts, purchase stamps, reviews and reversal handling. **P1** deepens routes, Live Liwa, challenges/rewards, online purchasing and consented retention. **P2** adds controlled community boxes, settlement/wallet simulations and optional advanced tools. The complete vision is documented; stage labels are delivery order, not a promise that the whole platform fits into the first sprint.

Real wallet/payment routing, merchant eligibility, live tax/return terms, box logistics, sponsorship and settlements remain named launch decisions. Their safe demo behaviors and accountable owner are recorded in [the decision register](24-DECISIONS-AND-OPEN-QUESTIONS.md), so they do not block building the prototype or invite the coding agent to invent agreements.

## Repository shape

The implementation repository will have separate `frontend/`, `backend/`, `infrastructure/` and `docs/` directories. Frontend has customer, business and admin apps with shared packages; each app separates routing, core plumbing and feature logic. Backend separates infrastructure core from feature modules. [Repository structure](10-REPOSITORY-STRUCTURE.md) gives the full tree and import boundaries.

**Every document in this package, including this README, lives inside `docs/`.** No CLAUDE.md or agent-specific instruction file is included. The ZIP intentionally supplies the documentation folder, ready to copy into the implementation repository.

## Documentation index

| File | Contents |
|---|---|
| [01-PRODUCT-VISION.md](01-PRODUCT-VISION.md) | Place, community, problem, before/during/after value and evidence goals |
| [02-FEATURES.md](02-FEATURES.md) | Complete feature scope, RQ-001–040 and delivery stages |
| [03-ROLES-AND-PERMISSIONS.md](03-ROLES-AND-PERMISSIONS.md) | Guest/customer/owner/manager/staff/admin ownership and authority |
| [04-BUSINESS-RULES.md](04-BUSINESS-RULES.md) | Shared rules, limits, financial and consent invariants |
| [05-USER-FLOWS.md](05-USER-FLOWS.md) | End-to-end customer, merchant and administrator journeys |
| [06-AIRPAY.md](06-AIRPAY.md) | POS, QR, cash/card/provider checkout, receipts, refund/reconciliation mechanics |
| [07-PASSPORT.md](07-PASSPORT.md) | Persistent stamps, challenge eligibility, reward funding and redemption |
| [08-CAMPAIGNS-AND-LIWA-BOX.md](08-CAMPAIGNS-AND-LIWA-BOX.md) | Merchant offers, opt-in community campaigns, selectable boxes and economics |
| [09-SYSTEM-ARCHITECTURE.md](09-SYSTEM-ARCHITECTURE.md) | Stack, feature modules, transactions, adapters, event and offline boundaries |
| [10-REPOSITORY-STRUCTURE.md](10-REPOSITORY-STRUCTURE.md) | Separated frontend/backend, core/features, shared packages and naming |
| [11-DATABASE-DESIGN.md](11-DATABASE-DESIGN.md) | Tables, relations, constraints, money, history, concurrency and migration policy |
| [12-API-SPECIFICATION.md](12-API-SPECIFICATION.md) | HTTP conventions, commands, schemas, permissions, errors and full endpoint inventory |
| [13-UI-UX-DESIGN.md](13-UI-UX-DESIGN.md) | Screens, navigation, visual direction, English/Arabic RTL and interaction states |
| [14-SECURITY.md](14-SECURITY.md) | Authentication, scope isolation, fraud, uploads, privacy and sandbox boundaries |
| [15-TESTING.md](15-TESTING.md) | 48 acceptance scenarios plus concurrency, money, browser and recovery checks |
| [16-DEPLOYMENT.md](16-DEPLOYMENT.md) | Environment contract, local setup, operations, secrets, backup and rollback |
| [17-TEAM-RESPONSIBILITIES.md](17-TEAM-RESPONSIBILITIES.md) | Nati/Simeion/Agegnew ownership, work distribution, GitHub path ownership and review model |
| [18-IMPLEMENTATION-PLAN.md](18-IMPLEMENTATION-PLAN.md) | Prioritized roadmap, dependencies, schedule assumptions and cutline |
| [19-FRONTEND-TASKS.md](19-FRONTEND-TASKS.md) | 45 detailed frontend tasks (Nati 26, Simeion 19), with acceptance and verification |
| [20-BACKEND-TASKS.md](20-BACKEND-TASKS.md) | 40 detailed backend tasks (Agegnew 37, Simeion 3), with acceptance and verification |
| [21-INTEGRATION-PLAN.md](21-INTEGRATION-PLAN.md) | 7 shared integration gates and contract handoffs |
| [22-PROGRESS.md](22-PROGRESS.md) | 92-task tracker with current statuses, blockers, evidence and decision log |
| [23-DEMO-AND-VALIDATION.md](23-DEMO-AND-VALIDATION.md) | Demonstration script, pilot interviews and honest impact evidence |
| [24-DECISIONS-AND-OPEN-QUESTIONS.md](24-DECISIONS-AND-OPEN-QUESTIONS.md) | Confirmed choices, proposed defaults and live-launch dependencies |
| [25-REQUIREMENTS-TRACEABILITY.md](25-REQUIREMENTS-TRACEABILITY.md) | Every agreed requirement mapped to documents, tasks and validation |
| [26-SOURCES-AND-ASSUMPTIONS.md](26-SOURCES-AND-ASSUMPTIONS.md) | User brief, official technical references and explicit assumptions |
| [27-PACKAGE-VALIDATION.md](27-PACKAGE-VALIDATION.md) | Checks performed on this documentation package and their limits |

## Machine-readable supporting files

| File | Use |
|---|---|
| [api/openapi.yaml](api/openapi.yaml) | Complete typed API design; generate shared client and mocks |
| [database/schema.sql](database/schema.sql) | Full relational reference; translate into staged reviewed migrations |
| [examples/demo-fixtures.json](examples/demo-fixtures.json) | Synthetic merchants/catalog, coherent box economics, request examples and adverse cases |
| [TASK-INDEX.csv](TASK-INDEX.csv) | Spreadsheet-friendly index of all 92 assigned tasks; detailed criteria remain in the task documents |
| [SHA256SUMS.txt](SHA256SUMS.txt) | Integrity hashes for every other packaged file |

## Rules that must remain consistent

- The server calculates prices, inventory, payment state and reward eligibility. A QR scan is not authorization to charge.
- In-store payment plus actual handover can yield an immediate eligible stamp. Online payment alone waits for fulfillment.
- One qualifying completed merchant order produces at most one purchase stamp per program; repeat callbacks cannot create more.
- Cash/unintegrated terminal evidence is merchant-confirmed; provider-verified and simulated activity have distinct labels.
- Receipt claims require private proof and verified identity. Registration, following and reviews never create marketing consent.
- Refund facts remain linked to original payments and eligibility rules. Historical receipts/reviews are preserved.
- Merchant participation, reward funding, campaign economics and actual fulfillment are explicit obligations.
- Sandbox wallet credits and simulated settlements are visibly separated from real money.

## Document ownership and change order

Agegnew owns backend contracts, schema, business-rule enforcement and operating setup. Nati owns interface design, frontend structure and presentation behavior. Simeion owns the generated client, frontend state and permission logic, and the box-economics, settlement and reporting modules. All three review API changes and shared customer/merchant journeys. Document a changed rule first, then update the API/schema, task acceptance, mocks and UI together.

For conflicts, the latest explicit product decision and [decision register](24-DECISIONS-AND-OPEN-QUESTIONS.md) take precedence; the domain specification explains intended behavior. Do not silently choose a convenient interpretation for money, identity, consent or rewards. Independent reversible implementation work can proceed while a narrowly affected live decision remains open.

Start with **INT-001, FE-001 and BE-001**. Build one truthful end-to-end journey, then widen it.
