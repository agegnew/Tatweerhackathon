# 17. Team responsibilities and collaboration

**Version:** 1.0 · **Date:** 5 December 2026  
**USER-CONFIRMED:** Nati owns frontend and UI/UX. Agegnew owns all backend work.

The team has two builders and one shared product. Clear boundaries let both move at once. The boundary is the API contract, not a promise to “connect it later.”

## 1. Ownership matrix

**Accountable** means the person responsible for the completed outcome. The other team member may contribute or review without taking away that ownership.

| Workstream | Accountable | Other member’s role |
|---|---|---|
| Product priorities and hackathon scope | Agegnew, with Nati’s input | Nati estimates interface effort and challenges unclear flows |
| Visual identity and design system | Nati | Agegnew checks technical feasibility |
| Customer application | Nati | Agegnew delivers APIs and authentic states |
| Business portal | Nati | Agegnew supplies permissions, transactions and reporting |
| Admin portal | Nati | Agegnew supplies scoped administration and audit controls |
| Responsive UI, accessibility and Arabic RTL | Nati | Agegnew supports localized data and stable contracts |
| Backend architecture and modules | Agegnew | Nati reviews frontend consequences |
| Database, migrations and data integrity | Agegnew | Nati consumes DTOs, not database entities |
| Authentication and authorization | Agegnew | Nati implements accurate UI states and secure session usage |
| AirPay payments, refunds and reconciliation | Agegnew | Nati implements the confirmed state machine and recovery screens |
| Passport, challenge and reward policy | Agegnew | Nati expresses progress, pending and reversal states clearly |
| Promotion and campaign economics | Agegnew | Nati implements validation feedback and consent screens |
| API specification and compatibility | Agegnew | Nati reviews and signs off interface usability |
| Provider integrations and secrets | Agegnew | Nati uses approved hosted/provider UI components |
| Media delivery and upload security | Agegnew | Nati owns creator/upload experience |
| Infrastructure, CI, deployment and backups | Agegnew | Nati verifies each app’s build and release behavior |
| Frontend tests | Nati | Agegnew helps create realistic fixtures |
| Backend and database tests | Agegnew | Nati supplies observed user edge cases |
| Cross-app integration and final demo | Agegnew and Nati | One shared definition of completion |
| Merchant/customer validation | Agegnew leads; Nati observes UX | Both record findings without inventing evidence |
| Documentation updates | Owner of the changed behavior | Other member reviews cross-boundary changes |

A task is not transferred merely because an assistant writes the code. The named human owner remains accountable for understanding, reviewing and integrating it.

## 2. What Nati owns

Nati designs and builds the visitor journey before, during and after Liwa, and the merchant/admin tools needed to support that journey.

His deliverables include:

- A coherent design language: typography, color, spacing, icons, empty states, loading states and motion.
- Customer discovery, map/list view, product and business pages, video feed, Smart Explorer Route and Live Liwa.
- AirPay customer checkout, merchant Sell screen, QR presentation, receipts and payment recovery screens.
- Passport collection, challenge detail, reward eligibility and redemption UI.
- Online reorder, campaign selection and Liwa Box builder.
- Merchant onboarding, product management, order handling, offer creation, campaign participation and staff interfaces.
- Region-scoped verification, moderation and campaign administration.
- English and Arabic layouts, readable localized content, keyboard access and useful touch targets.
- Generated API client consumption, representative mocks, component tests and browser journey tests.
- Public-data PWA/offline states that do not pretend to accept payments offline.

Nati does not implement a second calculation engine for discounts, merchant payout, stock availability or stamp eligibility. The UI explains the server result, allows correction, and handles errors.

## 3. What Agegnew owns

Agegnew owns the whole backend and the system that keeps the product honest.

His deliverables include:

- NestJS application and worker structure; PostgreSQL/PostGIS schema and migrations.
- Authentication, scoped roles, branch/business/region access and audit history.
- Merchant verification, catalog, inventory, media handling and discovery data.
- Checkout snapshotting, QR claim, payment attempts, manual confirmations, provider adapters, receipts and refund reconciliation.
- Reliable event delivery, exactly-once business effects through idempotency and database constraints, and recovery after retries.
- Passport issuance, reversal, visit proof, challenges, reward reservations and redemption.
- Promotion eligibility, community campaign terms, merchant consent, box affordability and settlement simulation.
- Online order fulfillment, cancellation and status transitions.
- Communications consent, notification delivery, privacy requests and internal reports.
- Container deployment, secrets, monitoring, backup/restore and release safeguards.
- Backend unit, integration, concurrency, authorization and contract tests.
- Labeled seed data and resettable demo scenarios.

“Backend everything” includes provider research and production gating; it does not mean pretending unresolved payment or delivery agreements already exist.

## 4. Shared decisions and authority

### Decisions either owner may make independently

A developer may choose internal component decomposition, variable naming, a local refactor, a test fixture or an implementation detail that preserves documented behavior and ownership boundaries. Record a material architectural choice when it affects the other person.

### Decisions that require a short joint agreement

- Adding, removing or postponing a feature visible in the agreed demo.
- Changing API fields, states, permissions or error meanings.
- Changing checkout, reward, refund or campaign behavior.
- Moving a task across the frontend/backend boundary.
- Selecting a dependency that adds cost, deployment requirements or significant maintenance.
- Changing how customer or merchant data is collected or displayed.

The agreement can be recorded in the decision log and linked from the task. A long meeting is not necessary, but a silent surprise is unacceptable.

### Decisions that remain OPEN-LIVE

Payment provider selection, actual money custody/settlement, tax and return terms, merchant eligibility, reward funding and real box fulfillment need operational confirmation before those features are enabled for real transactions. See the decision register. Both developers can complete the sandbox implementation while these remain open.

## 5. Contract-first collaboration

For every integration slice, agree five things:

1. **Input:** the fields, types, limits and required permissions.
2. **Output:** successful response, pagination and state names.
3. **Failure:** business error codes and what the user can do next.
4. **Timing:** whether the result is immediate, asynchronous, pending or eventually delivered.
5. **Evidence:** the fixture and test that prove the frontend and backend agree.

Agegnew updates OpenAPI; Nati reviews what the screen needs. Nati can build against mocks after the contract is accepted. Agegnew can complete backend tests before the UI exists. The mock and real response must remain interchangeable.

Breaking changes need explicit notice and a migration of both sides in the same integration milestone. Adding an optional response field normally does not require stopping the other developer, but still requires an updated contract.

## 6. Work handoff checklist

### Backend ready for frontend integration

- The endpoint is implemented and reachable in the agreed environment.
- OpenAPI matches actual behavior, including error responses.
- Seed data produces both success and one meaningful failure.
- Authorization is enforced server-side.
- State transitions and idempotency behavior match the document.
- Instructions name required environment variables without exposing secrets.
- Tests demonstrate the important invariant, such as one stamp after duplicate webhook delivery.

### Frontend ready for backend integration

- The screen uses generated contracts rather than handwritten response guesses.
- Loading, empty, pending, error and success states exist.
- Both desktop and mobile flows can reach the action.
- Arabic layout is structurally correct and translation gaps are visible.
- Relevant mock handlers match the accepted contract.
- No simulated payment success or fake stamp animation can appear in a live mode.
- The owner lists any unresolved API gap precisely.

### Integration complete

A person can execute the intended journey across both apps using the real local/staging backend. The database contains the expected result; a retry does not duplicate it. Both owners review the visible outcome and record evidence under the integration task.

## 7. Daily working rhythm

Use a brief daily check-in, especially during the lead-up to the finals:

| Question | Required answer |
|---|---|
| What became usable? | A specific flow or verified endpoint, not hours spent |
| What are you doing next? | A task ID and concrete outcome |
| What is blocked? | The missing contract, decision or dependency |
| What changed? | A behavior/contract change the other member must know |
| What can be demonstrated today? | A working slice with seeded or real evidence identified |

Keep [22-PROGRESS.md](22-PROGRESS.md) current. Mark a task **IN_PROGRESS**, **BLOCKED**, **IN_REVIEW** or **DONE** based on evidence. This documentation package starts every implementation task at **TODO**.

## 8. Integration responsibilities

| Milestone | Nati brings | Agegnew brings |
|---|---|---|
| **INT-001: Contract lock** | Screen needs and initial mocks | OpenAPI, state model and permission rules |
| **INT-002: Onboarding/discovery** | Owner setup, map and storefront | Verification, catalog, branch and discovery services |
| **INT-003: Checkout/stamp** | Sell, QR, customer checkout and passport | Payment confirmation, order completion, event and stamp processing |
| **INT-004: Refund/reward** | Refund, reversal and redemption states | Monetary caps, eligibility recomputation and atomic redemption |
| **INT-005: Journey/retention** | Routes, live feed, online order and opt-in settings | Discovery, fulfillment, communication and event services |
| **INT-006: Box** | Admin builder, merchant acceptance and customer selector | Eligibility, financial validation, reservations and child orders |
| **INT-007: Dress rehearsal** | Consistent responsive experience and presentation path | Stable environment, monitoring, reset and reproducible fixtures |

For **INT-003**, use separate merchant and customer browser sessions or devices. A demo using one browser account to play every role can hide authorization problems.

## 9. Boundaries for assistants

Either developer may ask an assistant to plan or implement an assigned task. Give the assistant the relevant documents, the task ID, the repository state and the accepted contract. The assistant must not infer that an unimplemented feature is complete because a specification exists.

Keep assisted changes inside the owner’s scope unless both agree otherwise. Generated code still needs review. For money and customer data, inspect the boundary conditions; a passing happy-path demo is insufficient.

No assistant-specific instruction file is part of this deliverable. These documents are written for the team and any coding tool they choose.

## 10. Escalation without deadlock

If frontend work is blocked on an endpoint, Nati builds the accepted states with mocks and records the missing operation. If backend work is blocked on a visual choice, Agegnew proceeds with the accepted data contract and waits only on genuinely behavioral decisions.

When the same question affects money, permissions or customer promises, resolve it before enabling that action. Use an explicitly labeled sandbox assumption for the demo where appropriate; do not hide uncertainty behind a green success screen.

The first joint target is small and complete: a verified merchant sells an item, a customer confirms checkout, the transaction is recorded, one stamp appears, and replaying the action creates nothing extra.

