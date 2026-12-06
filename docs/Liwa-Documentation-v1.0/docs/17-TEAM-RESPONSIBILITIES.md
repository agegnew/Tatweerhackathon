# 17. Team responsibilities and collaboration

**Version:** 1.1 · **Date:** 6 December 2026 (v1.0: 5 December 2026)  
**USER-CONFIRMED:** Nati owns UI/UX and most frontend screens. Agegnew owns the backend core, data, security and infrastructure. Simeion joined on 6 December 2026 and owns the logic-heavy frontend work plus three calculation-focused backend tasks.

The team has three builders and one shared product. Clear boundaries let all three move at once. The boundaries are the API contract and the folder ownership in §11, not a promise to “connect it later.”

## 1. Ownership matrix

**Accountable** means the person responsible for the completed outcome. Other team members may contribute or review without taking away that ownership.

| Workstream | Accountable | Other members’ role |
|---|---|---|
| Product priorities and hackathon scope | Agegnew, with Nati’s and Simeion’s input | Nati estimates interface effort; Simeion estimates frontend-logic effort and challenges unclear state flows |
| Visual identity and design system | Nati | Simeion and Agegnew check technical feasibility |
| Customer application | Nati (shell, discovery, storefront, passport, content) and Simeion (sign-in, checkout, receipts, orders, rewards, consent, box, wallet) | Agegnew delivers APIs and authentic states |
| Business portal | Nati (onboarding, profile, catalog, media, Sell, order handling, campaign acceptance) and Simeion (business context, team, offers, reward settings, refunds, newsletter, analytics, settlements) | Agegnew supplies permissions, transactions and reporting |
| Admin portal | Nati (verification, moderation, events, campaigns) and Simeion (region context, access management, analytics, box operations) | Agegnew supplies scoped administration and audit controls |
| Responsive UI, accessibility and Arabic RTL | Nati | Simeion builds his screens with Nati’s components and dictionaries; Agegnew supports localized data and stable contracts |
| Generated API client, mocks, session/CSRF/idempotency transport, query keys and cache scoping | Simeion | Agegnew owns the contract; Nati consumes the client |
| Frontend permission gating and business/region context | Simeion | Agegnew enforces authorization server-side; Nati renders denied/empty states |
| PWA and offline policy | Simeion | Nati owns the offline visual states |
| Backend architecture and modules | Agegnew | Simeion builds the analytics, settlements and box-economics modules inside it; Nati reviews frontend consequences |
| Database, migrations and data integrity | Agegnew | Simeion writes migrations for his modules in his number range (§11.4); Nati consumes DTOs, not database entities |
| Authentication and authorization | Agegnew | Simeion implements session and permission handling in the apps; Nati implements accurate UI states |
| AirPay payments, refunds and reconciliation | Agegnew | Simeion implements the customer payment, receipt and refund state machines; Nati implements the merchant counter and QR monitor |
| Passport, challenge and reward policy | Agegnew | Nati expresses passport and challenge progress; Simeion implements reward reservation, redemption and reward settings |
| Promotion and campaign economics | Agegnew (campaign terms, box checkout) and Simeion (box economics validation, settlement statements) | Nati implements campaign administration and merchant acceptance screens |
| Internal reporting and analytics | Simeion | Agegnew reviews scoping and privacy |
| API specification and compatibility | Agegnew | Simeion and Nati review; Simeion regenerates the client and mocks |
| Provider integrations and secrets | Agegnew | Nati and Simeion use approved hosted/provider UI components |
| Media delivery and upload security | Agegnew | Nati owns the creator/upload experience |
| Infrastructure, CI, deployment and backups | Agegnew | Nati and Simeion verify their apps’ build and release behavior |
| Frontend tests | Nati (component, visual, accessibility) and Simeion (logic, contract and cross-app journey tests) | Agegnew helps create realistic fixtures |
| Backend and database tests | Agegnew; Simeion for his modules | Agegnew reviews every money/permission test; Nati supplies observed user edge cases |
| Cross-app integration and final demo | Agegnew, Nati and Simeion | One shared definition of completion |
| Merchant/customer validation | Agegnew leads; Nati observes UX | Simeion records data findings; nobody invents evidence |
| Documentation updates | Owner of the changed behavior | Other members review cross-boundary changes |

A task is not transferred merely because an assistant writes the code. The named human owner remains accountable for understanding, reviewing and integrating it.

## 2. Work distribution (6 December 2026)

Simeion joined after the M0–M3 backend was implemented. The remaining work is split so that each person carries a comparable load from today. Tasks were compared by size and difficulty, not only by count.

| Member | Already implemented | Remaining assigned tasks | Remaining count |
|---|---|---|---:|
| Agegnew | 33 backend tasks: BE-001–028 and BE-035–039 (BE-036/037 awaiting merge) | BE-029, BE-031, BE-033, BE-040 (optional), plus the backend side of every INT gate, OpenAPI changes, review of all backend pull requests and real-host deployment | 4 + cross-cutting |
| Nati | — | FE-001–003, FE-005, FE-008–015, FE-018–020, FE-022, FE-024, FE-026–027, FE-032–035, FE-041, FE-043–044 | 26 |
| Simeion | — | BE-030, BE-032, BE-034; FE-004, FE-006–007, FE-016–017, FE-021, FE-023, FE-025, FE-028–031, FE-036–040, FE-042, FE-045 | 22 |

Why this split:

- **Simeion gets the logic.** That means the typed client and mocks, session and permission handling, and the customer payment, receipt, refund and reward state machines. It also covers the cart, consent and newsletter audience rules, offline caching policy and cross-app tests. On the backend he takes box economics, settlement maths and reporting. He builds his screens with Nati’s design system.
- **Nati keeps the visual product.** That means the design system, English/Arabic and RTL, app shells, map and discovery, and storefront. It also covers the merchant counter (Sell, QR monitor, order handling), passport and challenges, content, events, and admin verification and moderation.
- **Agegnew keeps the backend core.** His remaining tasks are tied to the sale-loop core: campaign terms, box checkout with child orders, and the demo wallet ledger. He also owns contract changes and backend reviews, and supports both frontend owners during integration.
- **Each P2 vertical has as few hand-offs as possible.** Simeion owns all of BE-030/032/034 and FE-036/037/039. FE-038 (Simeion) builds on BE-033 (Agegnew). FE-034/035 (Nati) build on BE-029 (Agegnew).

Re-balance by agreement (§6) if one queue runs ahead. Move whole tasks, never half a feature folder.

## 3. What Nati owns

Nati designs the visitor journey before, during and after Liwa, and builds most of the screens for it and for the merchant/admin tools.

His deliverables include:

- A coherent design language: typography, color, spacing, icons, empty states, loading states and motion. This is the shared `ui` package used by everyone.
- The frontend workspace, app shells, navigation and English/Arabic RTL foundation.
- Customer discovery, the map/list view, product and business pages, the video feed, Smart Explorer Route, Live Liwa and Return to Liwa events.
- The merchant Sell screen, checkout QR presentation and monitor, and merchant order handling and handover.
- Passport collection, challenge discovery and progress, visit/experience stamp collection and verified reviews.
- Merchant onboarding, profile and branches, product/inventory management, media upload, and campaign acceptance.
- Region-scoped verification, moderation and campaign administration.
- Accessibility, responsiveness and performance checks across all three apps, and the demo walkthrough.

Nati does not implement a second calculation engine for discounts, merchant payout, stock availability or stamp eligibility. The UI explains the server result, allows correction, and handles errors.

## 4. What Agegnew owns

Agegnew owns the backend core and the system that keeps the product honest.

His deliverables include:

- NestJS application and worker structure; PostgreSQL/PostGIS schema and migrations.
- Authentication, scoped roles, branch/business/region access and audit history.
- Merchant verification, catalog, inventory, media handling and discovery data.
- Checkout snapshotting, QR claim, payment attempts, manual confirmations, provider adapters, receipts and refund reconciliation.
- Reliable event delivery, exactly-once business effects through idempotency and database constraints, and recovery after retries.
- Passport issuance, reversal, visit proof, challenges, reward reservations and redemption.
- Promotion eligibility, community campaign terms and merchant consent, box checkout and merchant child orders, and the demo wallet.
- Online order fulfillment, cancellation and status transitions.
- Communications consent, notification delivery and privacy requests.
- Container deployment, secrets, monitoring, backup/restore and release safeguards.
- Backend unit, integration, concurrency, authorization and contract tests, and review of every backend change.
- Labeled seed data and resettable demo scenarios.

“Backend core” includes provider research and production gating; it does not mean pretending unresolved payment or delivery agreements already exist.

## 5. What Simeion owns

Simeion owns the logic that connects screens to the authoritative backend, plus three calculation-heavy backend modules.

His deliverables include:

- **Frontend foundation logic (FE-004).** This covers the `api-client`, `types` and `test-utils` packages: a generated client and a transport wrapper for cookies, CSRF, `Idempotency-Key`, `If-Match`/`ETag` and the error envelope. It also covers scenario-based mock handlers and fixtures, and the query-key and cache-scoping rules.
- **Session and access (FE-006, FE-007, FE-045).** OTP sign-in and sign-out flows, session state and cache clearing, the business/region context, permission-aware navigation helpers, and team invitations and permissions.
- **Customer transaction flows.** QR claim and payment choice (FE-016), payment outcome, receipt and guest claim (FE-017), refunds and reversals (FE-023), and reward reservation and redemption (FE-021). Also merchant offers and reward settings (FE-025), the online cart and checkout (FE-028), order history and tracking (FE-029), follows and consent (FE-030), and notifications and newsletter audiences (FE-031).
- **P2 vertical.** Box economics (BE-030), settlement statements (BE-032), internal reporting (BE-034), and their screens: the selectable box (FE-036), box fulfillment and settlement views (FE-037) and analytics (FE-039). It also includes the sandbox wallet UI (FE-038), built on Agegnew’s BE-033.
- **Quality.** The PWA and offline policy (FE-040) and the cross-app contract and journey tests (FE-042).

Simeion does not move business decisions into the browser. Totals, eligibility, stock and stamp decisions come from the server. On the backend he follows the module, transaction, idempotency and testing conventions in `docs/BACKEND-IMPLEMENTATION-GUIDE.md` and the as-built notes in `docs/BACKEND-PROGRESS.md` at the repository root.

**Suggested start order:**

1. Read the README, [business rules](04-BUSINESS-RULES.md), [AirPay](06-AIRPAY.md), [passport](07-PASSPORT.md), [API](12-API-SPECIFICATION.md) and [repository structure](10-REPOSITORY-STRUCTURE.md). Then run the backend locally: `docker compose up -d`, `pnpm db:migrate`, `pnpm demo:reset`, `pnpm dev`, `pnpm smoke:demo`.
2. Start **BE-034** (all its dependencies are implemented) while Nati creates the frontend workspace (FE-001).
3. Do **FE-004** as soon as FE-001 lands, because it unblocks every screen. Then **FE-006** and **FE-007**.
4. Do **FE-016** and **FE-017** for INT-003, the first joint target. Then FE-021, FE-023, FE-025, FE-028–031 and FE-045. Keep FE-040 and FE-042 running alongside.
5. For P2: BE-030 then FE-036, BE-032 then FE-037, FE-039 on top of BE-034, and FE-038 once BE-033 exists.

## 6. Shared decisions and authority

### Decisions any owner may make independently

A developer may choose internal component decomposition, variable naming, a local refactor, a test fixture or an implementation detail that preserves documented behavior and ownership boundaries. Record a material architectural choice when it affects someone else.

### Decisions that require a short agreement between the affected owners

- Adding, removing or postponing a feature visible in the agreed demo.
- Changing API fields, states, permissions or error meanings.
- Changing checkout, reward, refund or campaign behavior.
- Moving a task between owners or across the frontend/backend boundary.
- Selecting a dependency that adds cost, deployment requirements or significant maintenance.
- Changing how customer or merchant data is collected or displayed.

The agreement can be recorded in the decision log and linked from the task. A long meeting is not necessary, but a silent surprise is unacceptable.

### Decisions that remain OPEN-LIVE

Payment provider selection, actual money custody/settlement, tax and return terms, merchant eligibility, reward funding and real box fulfillment need operational confirmation before those features are enabled for real transactions. See the decision register. All three developers can complete the sandbox implementation while these remain open.

## 7. Contract-first collaboration

For every integration slice, agree five things:

1. **Input:** the fields, types, limits and required permissions.
2. **Output:** successful response, pagination and state names.
3. **Failure:** business error codes and what the user can do next.
4. **Timing:** whether the result is immediate, asynchronous, pending or eventually delivered.
5. **Evidence:** the fixture and test that prove the frontend and backend agree.

Agegnew updates OpenAPI. Nati and Simeion review what their screens need. Simeion regenerates the client and updates the mocks. Both frontend owners can then build against mocks once the contract is accepted. Agegnew and Simeion can complete backend tests before the UI exists. The mock and real response must remain interchangeable.

Breaking changes need explicit notice and a migration of all affected sides in the same integration milestone. Adding an optional response field normally does not require stopping anyone, but still requires an updated contract.

## 8. Work handoff checklist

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

A person can execute the intended journey across the apps using the real local/staging backend. The database contains the expected result; a retry does not duplicate it. The owners involved review the visible outcome and record evidence under the integration task.

## 9. Daily working rhythm

Use a brief daily check-in, especially during the lead-up to the finals:

| Question | Required answer |
|---|---|
| What became usable? | A specific flow or verified endpoint, not hours spent |
| What are you doing next? | A task ID and concrete outcome |
| What is blocked? | The missing contract, decision or dependency |
| What changed? | A behavior/contract change the others must know |
| What can be demonstrated today? | A working slice with seeded or real evidence identified |

Keep [22-PROGRESS.md](22-PROGRESS.md) current. Mark a task **IN_PROGRESS**, **BLOCKED**, **IN_REVIEW** or **DONE** based on evidence.

## 10. Integration responsibilities

| Milestone | Nati brings | Simeion brings | Agegnew brings |
|---|---|---|---|
| **INT-001: Contract lock** | Workspace, shells and screen needs | Generated client, transport wrapper and initial mocks | OpenAPI, state model and permission rules |
| **INT-002: Onboarding/discovery** | Owner setup, catalog, map and storefront | Sign-in, business context and permission gating | Verification, catalog, branch and discovery services |
| **INT-003: Checkout/stamp** | Sell, QR monitor, order handover and passport | Customer QR claim, payment choice, outcome and receipt | Payment confirmation, order completion, event and stamp processing |
| **INT-004: Refund/reward** | Challenge progress and reversal display in passport | Refund, reward reservation and redemption states | Monetary caps, eligibility recomputation and atomic redemption |
| **INT-005: Journey/retention** | Routes, live feed, events and visit stamps | Online order, order tracking, follows, consent and notifications | Discovery, fulfillment, communication and event services |
| **INT-006: Box** | Admin campaign builder and merchant acceptance | Box economics, box selector, fulfillment/settlement views, analytics and wallet UI | Campaign terms, box checkout and child orders, wallet ledger |
| **INT-007: Dress rehearsal** | Consistent responsive experience and presentation path | Cross-app journey tests and offline behavior | Stable environment, monitoring, reset and reproducible fixtures |

For **INT-003**, use separate merchant and customer browser sessions or devices. A demo using one browser account to play every role can hide authorization problems.

## 11. Working on GitHub without conflicts

Three people pushing to one repository conflict mainly in shared files. The rules below keep each person in their own folders and make the few shared files append-only.

### 11.1 Branches and pull requests

- **`main` only changes through pull requests** with green CI and at least one approval. Nobody force-pushes `main`. A repository admin enables branch protection for `main`.
- **One task per branch**, named by layer and task ID: `be/BE-034-reports`, `fe/FE-004-api-client`, `int/INT-003-sale-loop`, `docs/<topic>`. Keep branches short-lived (merge within one or two days) and split large tasks into several pull requests.
- **Sync often.** At the start of each day, and again before opening or merging a pull request, run `git fetch origin && git rebase origin/main`. Resolve conflicts on your own branch, never on `main`.
- **Squash-merge** with the task ID at the start of the title (for example `FE-004: generated client and transport wrapper`), then delete the branch.
- Never commit `.env` files, secrets, build output or local data. The generated API client is the only generated code that is committed (§11.4).

### 11.2 Who edits which paths

| Path | Owner | Others |
|---|---|---|
| `backend/src/core/**`, `backend/src/features/**` (except the three below), `backend/tests/**` (except Simeion’s specs), `backend/scripts/**`, `infrastructure/**`, `.github/**`, `docker-compose.yml`, root configuration | Agegnew | Change through a PR approved by Agegnew |
| `backend/src/features/analytics/**` (BE-034), `backend/src/features/settlements/**` (BE-032), `backend/src/features/box-economics/**` (BE-030), their specs `backend/tests/integration/{analytics,settlements,box-economics}*.spec.ts`, and migrations `0500–0599` | Simeion | Agegnew reviews money, permissions, privacy and migrations |
| `backend/src/features/campaigns/**`, `backend/src/features/liwa-box/**` (BE-029, BE-031) | Agegnew | Simeion imports only their exported services |
| `docs/Liwa-Documentation-v1.0/docs/api/openapi.yaml` | Agegnew merges | Nati and Simeion propose changes in a PR labelled `contract` |
| `frontend/packages/ui`, `frontend/packages/i18n` (structure and common keys), `frontend/packages/utils` | Nati | Simeion requests new components instead of editing them |
| `frontend/packages/api-client`, `frontend/packages/types`, `frontend/packages/test-utils`, `frontend/tests/cross-app` | Simeion | Nati requests mock scenarios |
| `frontend/apps/*/src/app` layouts and navigation, app shells, app-level configuration (`next.config.ts`, app `package.json`) | Nati | Simeion adds thin route files for his own features |
| `frontend/apps/*/src/core/` session, permissions and offline (service worker, cache policy) | Simeion | Nati mounts the providers in the shells |
| `frontend/apps/*/src/features/<feature>/` | The feature owner in §11.3 | Others import only the feature’s public `index.ts` |
| Rows in [22-PROGRESS.md](22-PROGRESS.md) and [TASK-INDEX.csv](TASK-INDEX.csv) | Each person edits only their own task rows | — |
| `docs/BACKEND-PROGRESS.md` | Agegnew | Simeion adds notes for his backend modules |

### 11.3 Frontend feature folders by owner

These use the feature maps in [10-REPOSITORY-STRUCTURE.md](10-REPOSITORY-STRUCTURE.md). Add a folder only when its task starts.

| App | Nati | Simeion |
|---|---|---|
| customer | `discovery`, `storefront`, `explorer-route`, `live-liwa`, `passport` (including visit stamps), `challenges`, `reviews`, `return-to-liwa`, `account` | `auth`, `checkout`, `orders` (receipts, claims, refunds, history), `rewards`, `follows` (consent), `notifications`, `campaigns`, `liwa-box`, `wallet-demo` |
| business | `onboarding`, `business-profile`, `branches`, `catalog`, `inventory`, `media`, `sell`, `checkout-monitor`, `orders`, `visit-verification`, `campaigns`, `settings`, `ai-drafts` | `auth`, `team`, `refunds`, `promotions`, `passport-rewards`, `communications`, `analytics`, `settlements` |
| admin | `business-verification`, `moderation`, `events`, `challenges`, `campaigns`, `support` | `auth`, `region-context`, `access-management`, `liwa-box-operations`, `analytics` |

When a page owned by one person shows another person’s feature, mount the other feature’s exported component with a one-line import. Examples are the refund panel on the merchant order page and the consent toggles on the account page. Never edit the other feature’s internals.

### 11.4 Shared files (append-only rules)

| File | Rule |
|---|---|
| `pnpm-lock.yaml`, `package.json` | Add a dependency in the PR that needs it, after agreeing on new libraries (§6). On a lockfile conflict, never hand-edit: take the lockfile from `origin/main`, run `pnpm install`, and commit the result. |
| `backend/src/app.module.ts`, module import lists, notification templates, job registrations | Append your entry at the end of the list. Do not reorder or reformat other people’s lines. |
| `backend/migrations/` | Number ranges: Agegnew `0420–0499` and `0600–0699`, Simeion `0500–0599`. The migrator applies any unapplied version, so ranges never collide. Never edit a migration after it is merged. A migration may only depend on tables already on `main`. |
| `openapi.yaml` and the generated client | Agegnew merges one contract PR at a time. Simeion regenerates the client right after (`pnpm api:generate`). Generated code is never hand-edited: resolve conflicts by regenerating. |
| i18n dictionaries | One namespace file per feature (for example `locales/en/checkout.json`) so two people never edit the same file. Nati owns the shared common keys. |
| Formatting | Do not run repository-wide formatters or `lint --fix` in a feature PR. Format only the files you changed. |

### 11.5 Reviews and CI

- A PR that touches another owner’s path needs that owner’s approval.
- Agegnew reviews Simeion’s backend PRs for money, permissions, privacy and migrations. Nati reviews the visuals and accessibility of Simeion’s screens. Simeion reviews data and state handling in Nati’s screens that call the API.
- CI must be green: the backend workflow once BE-037 is merged, plus the frontend checks added with FE-001. Run backend tests in band on laptops: `pnpm exec jest --runInBand`.
- Recommended: add `.github/CODEOWNERS`, with each member’s GitHub username mapped to the paths in §11.2, so GitHub requests the right reviewer automatically.

## 12. Boundaries for assistants

Any team member may ask an assistant to plan or implement an assigned task. Give the assistant the relevant documents, the task ID, the repository state and the accepted contract. The assistant must not infer that an unimplemented feature is complete because a specification exists.

Keep assisted changes inside the owner’s scope and paths (§11.2) unless the affected owners agree otherwise. Generated code still needs review. For money and customer data, inspect the boundary conditions; a passing happy-path demo is insufficient.

No assistant-specific instruction file is part of this deliverable. These documents are written for the team and any coding tool they choose.

## 13. Escalation without deadlock

If frontend work is blocked on an endpoint, the frontend owner builds the accepted states with mocks and records the missing operation. If backend work is blocked on a visual choice, the backend owner proceeds with the accepted data contract and waits only on genuinely behavioral decisions. If two owners need the same file at the same time, the one who merges second rebases. Nobody overwrites the other’s change.

When the same question affects money, permissions or customer promises, resolve it before enabling that action. Use an explicitly labeled sandbox assumption for the demo where appropriate; do not hide uncertainty behind a green success screen.

The first joint target is small and complete: a verified merchant sells an item, a customer confirms checkout, the transaction is recorded, one stamp appears, and replaying the action creates nothing extra.
