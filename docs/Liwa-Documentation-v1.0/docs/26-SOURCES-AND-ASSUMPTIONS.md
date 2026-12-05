# 26 — Sources and assumptions

**Prepared:** 5 December 2026 (Asia/Dubai). This is an original implementation design based on the user conversation. External references support specific engineering or launch-boundary statements; they do not establish that the platform is implemented, licensed, partnered or validated with merchants.

## 1. Primary product source

The source is the supplied Tatweer Track 2 brief and the subsequent project conversation. The brief states finals/demo days on 25–27 December 2026 at Wedding Hall, Mezaira'a, Liwa, Al Dhafra, Abu Dhabi, an AED 100,000 prize pool, and top-ten presentation slots for Tracks 1 and 2. These are **user-supplied event details**, not independently verified event announcements or a guarantee of eligibility. Check-in 1 was described as due 5 December 2026 at 23:59 UAE time. No submission, registration or message has been sent by this documentation work.

The chosen place/group/problem is Liwa's local family-owned businesses and small producers losing visitor relationships after seasonal visits. This is a problem hypothesis aligned with the supplied challenge, not a measured finding about actual sellers. Interviews and transaction evidence are planned in [validation](23-DEMO-AND-VALIDATION.md).

The conversation explicitly approves the passport, smart routes, Live Liwa, merchant-controlled promotions, continued online stamps, Return to Liwa, selectable community boxes, integrated Sell/QR/payment workflow, separated code structure and named team ownership. It explicitly rejects the Personal Impact Score. A final team/product name was not selected.

## 2. Official engineering references

Links were retrieved during preparation. Use the provider's current documentation and record exact implementation versions at bootstrap; the links below are not promises that one release is the latest.

| ID | Primary source | What it supports |
|---|---|---|
| S-01 | [NestJS — Modules](https://docs.nestjs.com/modules) | Modules encapsulate providers and expose selected exports; this informs feature boundaries |
| S-02 | [NestJS — Database integration](https://docs.nestjs.com/techniques/database) | Documented database integration, including TypeORM; our schema/migration policy is a project decision |
| S-03 | [Next.js — Progressive Web Applications](https://nextjs.org/docs/app/guides/progressive-web-apps) | Manifest/service-worker and PWA implementation guidance; the app remains usable without installation |
| S-04 | [PostgreSQL — Explicit locking](https://www.postgresql.org/docs/current/explicit-locking.html) | Row locks and transaction concurrency mechanisms; our inventory/checkout locking order is original design |
| S-05 | [PostgreSQL 17 — Constraints](https://www.postgresql.org/docs/17/ddl-constraints.html) | Unique, foreign-key and check-constraint behavior; referential constraints complement application authorization |
| S-06 | [OpenAPI Specification 3.1.0](https://spec.openapis.org/oas/v3.1.0.html) | Structure of the bundled HTTP contract and JSON Schema-compatible schemas |
| S-07 | [Stripe — Webhooks](https://docs.stripe.com/webhooks) | Server webhook handling and verification guidance; used as a payment engineering example only |
| S-08 | [Stripe — Idempotent requests](https://docs.stripe.com/api/idempotent_requests) | Provider idempotency model; our keys, request hashes and retention are separate project rules |
| S-09 | [Mapbox — Directions API](https://docs.mapbox.com/api/navigation/directions/) | Provider route legs/travel estimates; it does not establish offline-cache rights or free unlimited usage |
| S-10 | [OWASP — Multi-Tenant Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Multi_Tenant_Security_Cheat_Sheet.html) | Tenant isolation risks and access-control guidance; project tests verify its own concrete boundaries |

## 3. Payment launch boundary

| ID | Primary source | Limited conclusion used here |
|---|---|---|
| S-11 | [CBUAE — Stored Value Facilities rulebook](https://rulebook.centralbank.ae/en/rulebook/stored-value-facilities) | Operating stored-value services is within a regulated framework, with specific definitions and exceptions; a multi-merchant wallet cannot simply be assumed exempt |
| S-12 | [CBUAE — Retail Payment Services and Card Schemes Regulation](https://rulebook.centralbank.ae/en/rulebook/retail-payment-services-and-card-schemes-regulation) | Payment service and merchant-related activities have a regulated framework; the actual provider and funds flow must be checked before activation |

**Design inference:** use a provider integration and keep all internally simulated balances clearly separated from real money until the actual service, provider, contracting entity and permitted activities are settled. This is a project launch gate, not a statement that merely choosing a provider automatically satisfies every obligation. Do not infer legal approval for a loyalty scheme, an exemption for this wallet, or merchant eligibility from these references. No particular PSP has been contracted or selected.

## 4. Numerical and operational assumptions

- “Ten eligible items for AED 200” illustrates a configurable community campaign, not a promised selling price or a validated margin.
- Product prices, example merchant names, coordinates, rewards, fees, shipping values and demo transactions are invented fixtures. They are explicitly tagged as demo data and must not be published as real businesses.
- QR validity, stock hold duration, claim window, rate limits, video size limits and load targets are proposed defaults. They are configurable and must be exercised by relevant tests.
- Full feature scope exceeds a trivial two-person weekend build. The staged plan is a dependency plan with an explicit cutline; estimates do not establish delivery certainty.
- Cash and unintegrated terminal records are merchant attestations. Electronic provider-confirmed records use a different assurance class. Neither is proof of an independently measured causal economic impact.
- Retention, fee, tax, delivery, sponsorship and refund policies need real operator agreements before launch. Defaults in demo fixtures do not create those agreements.

## 5. Evidence labels in reporting

Use **observed** for directly recorded demo/test/pilot outcomes, **reported** for interview statements, **estimated** for a calculated planning figure and **simulated** for seeded provider/wallet/order activity. Record the sample, period and denominator for any percentage. Never combine simulated sales with real merchant sales, or attribute all seller turnover to this platform.

All task completion, actual test results and merchant validation remain blank/TODO until performed. [Progress](22-PROGRESS.md) is the place to record them. The ZIP includes documentation and reference contracts; it is not a deployed product or an audited production payment system.
