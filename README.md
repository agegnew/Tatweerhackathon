# Liwa

Liwa helps visitors find and buy from the family businesses of Liwa, in Al Dhafra. Visitors discover
local producers on a map, order ahead for pickup or pay at the stall, collect a stamp in their Liwa
passport for every purchase, and reorder after the festival. Merchants keep the customers they met.

Built for the Tatweer Hackathon, Track 2: Community.

**Live demo: https://tatweer.42studio.fit**
(build progress: https://tatweer.42studio.fit/progress)

## Testing the live demo

Everything in the demo is synthetic: the businesses, products and accounts are demo data, and
payments go through the AirPay **simulator**, so no card is ever charged.

### Sign in

Liwa has no passwords. You sign in with a one-time code sent to your email or phone. **On the demo
server the code is shown on screen**, with a "Use this code" button, so any address works,
including the demo accounts below. Signing in with a new email creates a new visitor account.

### Demo accounts

| Account | Role | What it has |
| --- | --- | --- |
| `visitor@example.invalid` | Visitor | A passport with one stamp, from a purchase at Demo Palm Pantry's stall |
| `visitor2@example.invalid` | Visitor | An open passport, no stamps yet |
| `owner1@example.invalid` | Business owner | Demo Palm Pantry |
| `owner2@example.invalid` | Business owner | Demo Dune Crafts |
| `owner3@example.invalid` | Business owner | Demo Oasis Roastery |
| `owner4@example.invalid` | Business owner | Demo Heritage Workshop |
| `cashier@example.invalid` | Staff (cashier) | Demo Palm Pantry, its collection point only |
| `operator@example.invalid` | Community administrator | The Al Dhafra demo region |

The customer app is live today. Use the visitor accounts there. The merchant and admin screens are
next. Their accounts already work against the API (see "Using the API directly" below).

### A two-minute walkthrough

1. Open https://tatweer.42studio.fit and pick a business on the map, or go to **Explore**.
2. In a store, **Add to order** and then **Check out for pickup**.
3. **Sign in to continue**, choose `visitor2@example.invalid`, then **Use this code**.
4. **Place order**. The merchant's server price and the hold time appear. Then **Pay**.
5. On the AirPay test payment, **Approve payment**. You can also **Decline** to see a refused card.
6. You land on the order: reference, receipt, pickup instructions. Its passport stamp is added when
   the order is collected.
7. Sign out, sign in as `visitor@example.invalid` and open **Passport** to see a stamped passport.

### Using the API directly

The API is at `https://tatweer.42studio.fit/v1`; the contract is
[`docs/Liwa-Documentation-v1.0/docs/api/openapi.yaml`](docs/Liwa-Documentation-v1.0/docs/api/openapi.yaml).
Public reads need no sign-in, for example `GET /v1/businesses` or
`GET /v1/map/locations?regionId=00000000-0000-4000-8000-000000000001`.

To act as a demo account from a script, sign in the same way the app does:

1. `GET /v1/auth/csrf`, then send its token as `X-CSRF-Token` on every non-GET request.
2. `POST /v1/auth/otp/request` with `{"identifier":"owner1@example.invalid","channel":"EMAIL","purpose":"LOGIN"}`.
3. Read the code from `GET /v1/dev/otp-inbox/latest?destination=owner1@example.invalid` (demo only).
4. `POST /v1/auth/otp/verify` with `{"challengeId":"…","code":"…","termsVersion":"2026-12-01"}`.
   Keep the cookies, and fetch a new CSRF token after signing in.

[`backend/scripts/smoke-demo.mjs`](backend/scripts/smoke-demo.mjs) does this end to end: a cashier
opens a QR checkout, a visitor claims and pays it, and the visitor's passport is stamped. Run it with
`node backend/scripts/smoke-demo.mjs https://tatweer.42studio.fit`.

## What is in this repository

| Path | What it is |
| --- | --- |
| `backend/` | NestJS API and worker (PostgreSQL with PostGIS): businesses, products, AirPay checkout, orders, passport, campaigns, settlements, reports |
| `frontend/apps/customer` | Next.js customer app: map, stores, checkout, orders, passport |
| `frontend/apps/business`, `frontend/apps/admin` | Merchant and community-admin apps (next) |
| `frontend/packages/*` | Shared UI, API client, i18n, types and utilities |
| `infrastructure/` | Docker images, Compose files, Caddy edge config, release and backup scripts |
| `docs/` | Product and technical documentation, the OpenAPI contract, progress notes |

The live demo runs the customer app and the deployment setup from pull requests
[#8](https://github.com/agegnew/Tatweerhackathon/pull/8) and
[#5](https://github.com/agegnew/Tatweerhackathon/pull/5), which are in review before they reach `main`.

## Running it locally

Needs Node 22.13+, pnpm 10 and Docker.

```sh
pnpm install
docker compose up -d postgres            # PostGIS 17 on 127.0.0.1:5544 (dev credentials only)
cp .env.example backend/.env             # then set DATA_ENCRYPTION_KEY to 32 random bytes (base64)
pnpm db:migrate
pnpm demo:reset                          # loads the demo world and the accounts above
pnpm dev                                 # API on http://localhost:4000
pnpm --filter @liwa/customer dev         # customer app on http://localhost:3000
```

More detail in [`docs/BACKEND-IMPLEMENTATION-GUIDE.md`](docs/BACKEND-IMPLEMENTATION-GUIDE.md).

Backend checks: `pnpm --filter @liwa/backend typecheck`, `lint`, and
`pnpm --filter @liwa/backend exec jest --runInBand` for the integration suite.

## Team

Agegnew (backend, infrastructure), Nati (frontend UI) and Simeion (frontend logic, backend features).
