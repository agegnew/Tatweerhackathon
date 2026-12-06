# 10. Repository structure and coding boundaries

**Version:** 1.0 · **Date:** 5 December 2026 · **Status:** DESIGN-BASELINE  
**Owners:** Agegnew — backend and infrastructure; Nati — frontend UI/UX and most screens; Simeion — frontend logic packages and three backend modules. Path-level ownership is in [team responsibilities §11](17-TEAM-RESPONSIBILITIES.md).

This document specifies the repository to create. The delivered ZIP contains documentation, not an already implemented application. Every documentation file, including the documentation index, belongs under **docs/**. No root README, CLAUDE.md, or AGENTS.md is required by this plan.

## 1. Repository layout

~~~
liwa-community-platform/
  docs/
    README.md
    01-PRODUCT-VISION.md
    ... numbered product, technical and execution documents ...
    api/
      openapi.yaml
    database/
      schema.sql
    examples/
      demo-fixtures.json

  frontend/
    apps/
      customer/
        public/
          icons/
          offline/
        src/
          app/
          core/
          features/
        tests/
          e2e/
        next.config.ts
        package.json
        tsconfig.json
      business/
        public/
        src/
          app/
          core/
          features/
        tests/
          e2e/
        next.config.ts
        package.json
        tsconfig.json
      admin/
        public/
        src/
          app/
          core/
          features/
        tests/
          e2e/
        next.config.ts
        package.json
        tsconfig.json
    packages/
      ui/
      api-client/
      types/
      utils/
      i18n/
      test-utils/
    tests/
      cross-app/
    package.json

  backend/
    src/
      core/
        config/
        database/
        security/
        http/
        logging/
        messaging/
        storage/
        jobs/
        observability/
        health/
        testing/
      contracts/
        events/
        integration/
      features/
        auth/
        users/
        regions/
        businesses/
        memberships/
        products/
        inventory/
        media/
        discovery/
        routes/
        live-liwa/
        events/
        airpay/
        payments/
        orders/
        passport/
        rewards/
        reviews/
        promotions/
        campaigns/
        liwa-box/
        follows/
        notifications/
        analytics/
        moderation/
        privacy/
      app.module.ts
      main.ts
      worker.ts
    migrations/
    seeds/
    tests/
      integration/
      contract/
      e2e/
      fixtures/
    package.json
    tsconfig.json
    Dockerfile

  infrastructure/
    compose/
    proxy/
    scripts/
    monitoring/
    deployment/

  package.json
  pnpm-workspace.yaml
  pnpm-lock.yaml
  tsconfig.base.json
  eslint.config.mjs
  .env.example
  .gitignore
  docker-compose.yml
~~~

The application package names should be explicit: **@liwa/customer**, **@liwa/business**, **@liwa/admin**, **@liwa/backend**; shared packages use **@liwa/ui**, **@liwa/api-client**, and equivalent names. “Liwa” remains a working technical namespace until the brand decision is made. Renaming that namespace is separate from changing domain rules.

The root workspace includes **frontend/apps/**, **frontend/packages/**, and **backend/**. Use one package manager and one committed lockfile. Infrastructure scripts live in infrastructure; application services do not get duplicated inside Docker directories.

Do not create every empty feature directory on day one. Add a module when its first task starts, using this target structure. Empty architecture is not progress.

## 2. Three frontend layers

| Layer | What belongs here | What does not |
|---|---|---|
| **src/app/** | Next.js pages/layouts, route composition, metadata, app-level error/loading boundaries, thin API proxy entry points | Pricing, stock checks, reward eligibility, payment confirmation |
| **src/core/** | Session provider, API transport setup, query provider, locale, navigation framework, telemetry redaction, generic permission gate, app configuration | Passport rules, box affordability, merchant-specific DTO copies |
| **src/features/** | Product-specific screens, hooks, request adapters, local form schemas, feature UI states, tests | Unrelated global utilities, direct database access, server financial authority |

Route files compose feature components. A page should remain readable enough to show which feature it serves. Generic UI belongs in the shared UI package only when at least two consumers need it or its role is clearly foundational, such as a button, dialog, form field or currency display.

Each frontend app may have a thin same-origin API proxy. That proxy forwards authenticated requests and preserves required headers. It must not implement a second order service, recalculate discounts, or issue stamps. The NestJS backend remains authoritative.

### Customer feature map

~~~
customer/src/features/
  auth/
  discovery/
  storefront/
  explorer-route/
  live-liwa/
  checkout/
  orders/
  passport/
  challenges/
  rewards/
  reviews/
  follows/
  notifications/
  return-to-liwa/
  campaigns/
  liwa-box/
  account/
  wallet-demo/
~~~

### Business feature map

~~~
business/src/features/
  auth/
  onboarding/
  business-profile/
  branches/
  team/
  catalog/
  inventory/
  media/
  sell/
  checkout-monitor/
  orders/
  refunds/
  promotions/
  passport-rewards/
  visit-verification/
  campaigns/
  communications/
  analytics/
  settings/
  ai-drafts/
~~~

### Admin feature map

~~~
admin/src/features/
  auth/
  region-context/
  business-verification/
  moderation/
  events/
  challenges/
  campaigns/
  liwa-box-operations/
  analytics/
  support/
  access-management/
~~~

A feature may initially be a single page and a small API hook. Split further only when responsibility becomes distinct.

## 3. Frontend feature anatomy

~~~
customer/src/features/passport/
  components/
    passport-book.tsx
    stamp-card.tsx
    stamp-detail-sheet.tsx
    challenge-progress.tsx
  hooks/
    use-passport.ts
    use-passport-updates.ts
  api/
    passport.queries.ts
  schemas/
    passport-filter.schema.ts
  state/
    passport-view-state.ts
  tests/
    passport-book.test.tsx
    passport-reversal.test.tsx
  index.ts
~~~

**components/** owns presentation. **hooks/** joins server data to view state. **api/** wraps the generated client and defines scoped cache keys. **schemas/** validates local form input for usability; it does not replace backend validation. **state/** is optional and stores transient interface state, not balances or stamp truth. Export a small public interface through **index.ts**.

Use feature-level importing, such as another page importing the public Passport view, instead of reaching into a feature’s private hooks. Avoid circular imports between features. Shared business coordination should happen through a parent page, a shared contract, or the backend response.

### Shared frontend packages

| Package | Contents | Boundary |
|---|---|---|
| **ui** | Tokens, buttons, forms, dialogs, toasts, empty/error states, skeletons, accessible tables, navigation pieces, stamp visuals | Domain-free primitives; business-specific components stay in their feature |
| **api-client** | Generated TypeScript transport types and methods from the OpenAPI contract; a handwritten transport wrapper | Generated output is never hand-edited |
| **types** | Re-exported API types and a small number of view-only types | No independent copy of backend entities or enums |
| **utils** | Pure formatting for AED, dates, text direction and pagination helpers | No provider secrets or authorization decisions |
| **i18n** | EN/AR dictionaries, locale detection, translation keys, pluralization rules | No hidden business policy in translated strings |
| **test-utils** | Common render helpers, fixture factories, MSW handlers, fake clocks | Test imports must not enter production bundles |

Use shared package exports rather than filesystem-relative imports across application boundaries.

## 4. Backend module anatomy

The modular monolith has one deployable API and an optional worker from the same codebase. A business feature owns its state transitions and persistence access. The database schema may be shared physically, but ownership remains explicit.

~~~
backend/src/features/passport/
  passport.module.ts
  api/
    passport.controller.ts
    dto/
      list-passport.query.ts
      passport.response.ts
  application/
    award-purchase-stamp.service.ts
    reverse-stamp.service.ts
    list-passport.service.ts
  domain/
    stamp.entity.ts
    stamp-policy.ts
    stamp-status.ts
  infrastructure/
    passport.repository.ts
  events/
    order-completed.handler.ts
    refund-confirmed.handler.ts
  tests/
    award-purchase-stamp.spec.ts
    refund-qualification.spec.ts
~~~

Simple modules may start with **controller**, **service**, **repository**, **dto**, and **tests** directly under the feature. Do not introduce layers that only forward calls. Introduce **application/domain/infrastructure** when a module has multiple workflows or integration boundaries; money, passport and campaign modules benefit from this separation.

Backend **core/** contains cross-cutting infrastructure. In particular:

- **security/** verifies sessions, CSRF and generic permission enforcement; business-specific permission decisions remain in feature policies.
- **database/** provides connections, transaction helpers and migration configuration.
- **messaging/** provides the transactional outbox and reliable dispatch mechanism; event payload contracts are separately versioned.
- **storage/** provides object-storage integration, signing and media access controls; publishing eligibility belongs to media/business policy.
- **jobs/** hosts worker primitives; a feature owns what its job actually does.
- **health/** exposes operational probes; health responses must not leak secrets.

Backend feature modules must not access another feature’s repository directly. Use an exported application service for a synchronous command, or a documented integration event for asynchronous work. Critical cross-feature transactions, such as stock consumption and order creation, use a deliberate application coordinator with one database transaction. An event must not be used to pretend that an atomic reservation is already complete.

## 5. Import rules

~~~mermaid
flowchart TD
  A["App routes and layouts"] --> F["Frontend features"]
  F --> C["Frontend core"]
  F --> P["Shared UI and API packages"]
  C --> P
  B["Backend feature workflows"] --> K["Backend core"]
  B --> E["Published feature contracts"]
~~~

Enforce these rules in lint configuration and code review:

1. Frontend cannot import backend code, ORM entities, secrets or repositories.
2. Backend cannot import frontend components or application state.
3. Shared frontend packages cannot depend on a specific customer, business or admin app.
4. Backend core cannot import feature implementation code.
5. Features expose a deliberate public surface; private internals are not a shortcut.
6. The API specification is the integration contract. Database column names are not automatically public API fields.
7. No **utils/** folder may become a hiding place for payment, eligibility or authorization logic.
8. No direct provider calls from the browser except an approved provider-hosted payment/media flow using narrowly scoped credentials.

A shared TypeScript enum is not authorization. Every scoped resource access must be checked again by the backend.

## 6. API generation and mocks

The source contract lives at [api/openapi.yaml](api/openapi.yaml). Agegnew owns backend semantics; Simeion generates the client and mocks; Nati and Simeion review screen needs and consume generated types. The workflow is:

1. Agree a request, response, error and permission contract.
2. Update OpenAPI and representative examples together.
3. Regenerate the API client.
4. Update matching mock handlers.
5. Build backend and frontend independently against the same version.
6. Run an integration test with mocks disabled.

Use named fixture scenarios rather than a single perfect response. At minimum: loading, empty, forbidden, stale version, sold out, expired QR, pending payment, duplicate submission, partial refund, stamp reversal, exhausted reward and suspended merchant.

Mock responses must use the real API envelopes and state names. A mock must not claim that clicking “Pay” grants a stamp without an intervening confirmed state. Any demo-specific handler is gated by an explicit demo environment.

## 7. State and caching conventions

Use TanStack Query for remote state as a DESIGN-BASELINE; React Hook Form with Zod for interactive forms. Exact compatible versions are pinned during bootstrap. These libraries are implementation choices, not requirements from the hackathon.

Query keys include the resource scope: user, business, branch and region as applicable. For example, a business orders cache must include the current business ID. Clear scoped caches on logout, account change or membership removal. Never display cached previous-business finances while a new business is loading.

The frontend may optimistically update low-risk preferences with rollback. It must wait for authoritative confirmation for payments, stamps, reward redemption, inventory reservations, campaign publication and refunds. WebSocket events invalidate relevant queries; they do not become an alternative database.

Public cache entries may contain storefront details and approved media. Sensitive receipts, claim tokens, addresses, phone numbers and authenticated API responses are excluded from service-worker caching.

## 8. Naming and formatting

| Item | Convention |
|---|---|
| Feature/package folders | kebab-case |
| React component exports | PascalCase |
| React files | kebab-case, consistent across applications |
| Hooks | useSomething |
| TypeScript fields | camelCase |
| SQL tables/columns | snake_case |
| Event names | dotted lower case, with documented payload version |
| API paths | kebab-case, plural resource nouns where appropriate |
| Money | integer fields ending Minor in APIs; never floating point arithmetic |
| Timestamps | ISO UTC in APIs; render locale/timezone explicitly |
| Resource IDs | opaque IDs; clients must not infer ownership from IDs |
| Tests | *.test.ts(x) frontend; *.spec.ts backend; e2e names describe behavior |

Use a formatter and strict TypeScript settings. Avoid **any** at contract boundaries. Narrow unknown external payloads using runtime validation.

The client formats **20000** fils as **AED 200.00**; it does not invent a new stored price. Time-dependent displays use server-provided expiry timestamps and a measured clock offset where needed, with backend validation remaining decisive.

## 9. Environment and secrets

Agegnew owns secret provisioning, infrastructure and backend environment validation. Nati owns public frontend configuration and, with Simeion, verifies it contains no secrets. Commit only variable names and safe examples.

Client-visible values may include the API proxy path, public map token restricted to allowed origins, supported locales and demo labels. Payment secret keys, database credentials, OTP provider secrets, object-store write credentials and webhook secrets never use a client-public environment prefix.

Environment validation must prevent a production deployment from selecting mock OTP, sandbox wallet balance endpoints or test payment behavior. Demo seeding and reset are separate commands guarded by environment and authorization.

See [16-DEPLOYMENT.md](16-DEPLOYMENT.md) for the definitive environment/runbook plan.

## 10. Commands and ownership

The following command names are proposed scripts to implement during bootstrap; they are not claims that executable scripts already exist:

| Command | Purpose | Owner |
|---|---|---|
| **pnpm install --frozen-lockfile** | Reproduce pinned dependencies | Both |
| **pnpm dev** | Start selected local frontend/backend applications | Agegnew defines orchestration |
| **pnpm lint** / **pnpm typecheck** | Static checks across workspace | Both |
| **pnpm api:generate** | Regenerate frontend client from contract | Agegnew owns schema; Simeion regenerates; Nati and Simeion consume |
| **pnpm test** | Relevant unit/component tests | Each owner |
| **pnpm test:integration** | Backend transaction and integration checks | Agegnew; Simeion for his modules |
| **pnpm test:e2e** | Browser journeys across apps | Simeion, jointly reviewed |
| **pnpm db:migrate** | Apply explicit migrations | Agegnew; Simeion writes migrations in range 0500–0599 |
| **pnpm demo:seed** | Create labeled synthetic scenarios | Agegnew |
| **pnpm build** | Build production-shaped artifacts | Both |

Use task branches scoped to FE, BE or INT IDs, following the branch, path-ownership and shared-file rules in [team responsibilities §11](17-TEAM-RESPONSIBILITIES.md). Keep generated-client changes in the same change set as the API contract where possible. Never hand-edit deployed SQL or seed real customer records to make a demo look successful.

## 11. Documentation placement and maintenance

The README under docs is the entry point. Each task references its governing documents, contract operations and acceptance criteria. Major decisions are recorded in [24-DECISIONS-AND-OPEN-QUESTIONS.md](24-DECISIONS-AND-OPEN-QUESTIONS.md), and implementation status is recorded in [22-PROGRESS.md](22-PROGRESS.md).

When code disagrees with a document, do not silently declare the code correct. Identify whether the implementation is wrong or a design decision changed, then update both sides and the affected task. Keep documents factual: **specified**, **implemented**, **tested** and **validated with merchants** are different statuses.

