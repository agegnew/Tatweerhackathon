# Liwa

Liwa helps visitors find and buy from the family businesses of Liwa, in Al Dhafra. Visitors discover
local producers on a map, order ahead for pickup or pay at the stall, collect a stamp in their Liwa
passport for every purchase, and reorder after the festival. Merchants keep the customers they met.

Built for the Tatweer Hackathon, Track 2: Community.

**Live demo: https://tatweer.42studio.fit** · **One-tap demo: https://tatweer.42studio.fit/demo**

Three apps on one origin: visitors at `/`, merchants at `/business`, the regional team at `/admin`.
Each works like a native app on a phone (bottom tabs, sheets, installable PWA). Business and admin are
fully English and Arabic (RTL).

## Try it in one tap

Open **https://tatweer.42studio.fit/demo** on a phone and pick a person. No password, no code.

| Card | Role | Opens |
| --- | --- | --- |
| Mariam | Visitor with a stamped passport | Customer app |
| Omar | New visitor, empty passport | Customer app |
| Hamdan | Owner of Al Hamra Dates | Business app |
| Saeed | Cashier at Al Hamra Dates | Business app |
| Fatima | Al Dhafra region admin | Admin app |

Every sign-in page also shows these role cards. "Use email instead" keeps the normal one-time-code login.

## What to look at

- **Talk to Liwa** (visitor): open **Ask** and tap the mic. Ask in Arabic ("وين ألقى تمر قريب؟") or
  English ("plan my afternoon"). The AI guide (Claude) answers with open shops and a route, and the
  answer is spoken in a natural voice by **Fish Audio**. If the voice is slow, the text is shown and it
  stays silent: Liwa never falls back to a robotic voice.
- **New-order phone call** (merchant): in Business › Settings › Order calls, turn on "Call me for new
  orders". When a visitor orders online, the owner's phone rings with an Arabic Fish Audio message;
  pressing **1** moves the order to Preparing, and the visitor sees it change. "Test call" rings right away.
  (Twilio trial accounts only call verified numbers and add a short English preamble.)
- **Plan my day** (visitor): tap **Eat / Do / Shop** picks (camels, dune rides, falcons, stargazing,
  Emirati meals, karak, dates, honey, crafts) or type "family of six, 4 hours". Liwa builds a route
  through places that are open while you are there. Explore has **Fun** and **Food** filters.
- **Sell at the stall** (merchant): Sell › counter QR; the visitor scans, pays and gets a passport stamp.
- **Liwa passport, rewards and challenges** (visitor), and **Liwa Box** campaigns across several shops.
- **Impact** (admin): sales kept in the region, family businesses served, verification queue, campaigns.

### A five-minute demo script

1. Open `/demo` on two phones: **Hamdan** (shop owner) on one, **Mariam** (visitor) on the other.
2. Hamdan: Settings › Order calls › add your number › Test call (optional).
3. Mariam: open **Al Hamra Dates**, add dates, check out for pickup, pay with the AirPay simulator.
4. Hamdan's phone rings (if calls are on) → press 1 → Mariam's order shows **Preparing**.
5. Hamdan: Sell › counter QR; Mariam scans it, pays, and a stamp lands in her passport.
6. Mariam: **Ask** → mic → "plan my afternoon" in Arabic or English; the answer is spoken.
7. Open `/demo` › **Fatima** to see the region Impact dashboard.

### What is simulated

Everything is demo data: 12 Liwa businesses (dates, honey, coffee, crafts, camel treks, dune rides,
falconry, a star camp, home kitchens), their products, people and sales are invented. Photos are
openly licensed; credits in [docs/PHOTO-CREDITS.md](docs/PHOTO-CREDITS.md). Payments go through the
AirPay **simulator** (no card is ever charged). Phone calls and voice are real (Twilio, Fish Audio).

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
| `frontend/apps/business`, `frontend/apps/admin` | Merchant app (`/business`) and regional admin app (`/admin`), EN/AR |
| `frontend/packages/*` | Shared UI, API client, i18n, types and utilities |
| `infrastructure/` | Docker images, Compose files, Caddy edge config, release and backup scripts |
| `docs/` | Product and technical documentation, the OpenAPI contract, progress notes |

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
