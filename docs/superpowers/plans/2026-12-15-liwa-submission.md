# Liwa: submission-day plan (15 Dec 2026)

## Revised scope — 3-hour cut (owner decision, 15 Dec morning)

The owner set a hard budget: **3 hours of build, then the owner tests before submitting.** Everything below this
section is the full plan; this section decides what is done today and in which order.

### Order of work

| # | Step | Status |
|---|---|---|
| 0 | Push `feat/liwa-complete`, merge to `main`, deploy that state live so Nati can test | first |
| 1 | One-tap demo logins (`POST /v1/dev/demo-sessions`) + `/demo` hub | P0 |
| 2 | Voice guide "Talk to Liwa" — **Fish Audio only** | P0 |
| 3 | New-order phone call (Twilio) — **Fish Audio clip only** | P0 (owner tests the call) |
| 4 | Wire in the built screens (`_requests/*`), finish biz-engage, the 18 major fixes on the demo path | P0 |
| 5 | Realistic demo names (Al Hamra Dates, Moreeb Weaves, Liwa Gahwa, Mezaira Pottery; Mariam, Omar, Saeed, Fatima) | P1 |
| 6 | Copy diet + phone pass on the demo path | P1 |
| 7 | Final deploy + live smoke, README submission kit | P0, ends the 3 h |

Cut first if late: customer Arabic retrofit (hide the switch), minor review findings, copy diet outside the demo path.

### Voice rule: Fish Audio only, never the default voice (owner decision)

The owner does not want the browser's default voice or Twilio's robot voice to ever be heard. This **replaces** Review
Focus #3 and the `speechSynthesis` / `<Say>` fallbacks in Tasks 3.1 and 3.2.

- **Guide (web):** the reply text shows at once. Audio is Fish Audio only: the reply is split into sentences, the first
  clip is requested immediately and the next ones are prefetched while the current one plays. While a clip loads, the
  speaker shows a small "loading" state. If Fish fails or takes longer than the timeout, that reply stays **text only**
  (silent) — no `speechSynthesis`, ever.
- **Phone call:** the Fish Audio clip is generated and cached **before** Twilio is asked to call. The TwiML only
  `<Play>`s cached clips — no `<Say>`. If the clip cannot be made, the call is not placed (it is logged and retried by
  the next order event), so a call never sounds robotic.
- Twilio trial accounts add their own short English preamble before our audio; only an upgraded account removes it.

### Features in the submission

**Already built on `feat/liwa-complete` (commits 64f4212, eb14188):**
- Shared packages: `@liwa/ui` (design kit from Nati's tokens), `@liwa/i18n` (EN/AR, RTL), `@liwa/api-client`.
- **Business app** (`/business`): sign-in, workspace home, sell at the counter (QR), orders and order detail, catalog
  (products, options, stock), campaigns and Liwa Box participation, money (settlements), team, engage (posts,
  reviews, offers — partly built).
- **Admin app** (`/admin`): regional home, verification queue, moderation, campaigns and programs, analytics, impact.
- **Customer app** (`/`, Nati's redesign kept): map and explore, storefront, basket and checkout, AirPay sandbox,
  passport and stamps, rewards, social, AI Liwa Guide panel.
- Backend: impact endpoint, admin businesses, dev invitation inbox, per-env rate limits, extra feature endpoints.
- Infra: one origin for all three apps (Caddy `/business`, `/admin`), `web.Dockerfile`, `release.sh`, frontend CI.

**Added today:**
1. **One-tap demo logins** for visitor, new visitor, shop owner, cashier and region admin, and a `/demo` hub page.
2. **Talk to Liwa:** mic button in the guide (Web Speech API, `ar-AE`/`en-US`), answers spoken with Fish Audio.
3. **New-order call:** shop owners opt in with a phone number; a new order rings them with an Arabic Fish Audio
   message; pressing 1 moves the order to Preparing. Includes a "Test call" button.
4. **Realistic demo data** in EN/AR with photos and AED prices.
5. **Clean UI pass:** short labels only, phone layout fixes on the demo path.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Run it natively in one session. **No Workflow tool and no agent fan-out** (owner's rule). Steps use `- [ ]` boxes.

**Goal:** submit today a finished, clean, phone-first Liwa covering all three apps (visitor, business, admin):
- realistic mock data and one-tap demo logins for every account type;
- two "winning" features, each there only because it helps on the spot: a voice guide and an Arabic phone call for new orders.

**Architecture:**
- Everything we have is committed at `eb14188` on `feat/liwa-complete`.
- We finish and harden it, then add three small backend modules (`demo-sessions`, `voice`, `order-calls`) and their UI.
- We deploy all three apps on one origin, `tatweer.42studio.fit` (`/`, `/business`, `/admin`).

**Tech stack:**
- Backend: NestJS on Postgres, with the outbox `ConsumerRegistry`.
- Frontend: Next 16 apps with `@liwa/ui`, `@liwa/i18n` and `@liwa/api-client`.
- Voice and calls: Fish Audio TTS (`s2.1-pro-free`) and Twilio Voice, ported from Trace (`hackhaton/twelve data/apps/api/src/voice.ts` and `phone/*`).

**Spec:** the binding rulings and area specs are in `C:\Users\LTSoft\Desktop\42\exam\hackhaton\liwa-build-notes\specs\`: `_rulings.md` first, then `<area>.md`. Docs live in `docs/Liwa-Documentation-v1.0/docs/`; the demo story is in `23-DEMO-AND-VALIDATION.md` §2.

## Global Constraints

- **Phone first (rulings §5).** Every app works like a native app at 390×844 and 360 wide:
  - a bottom tab bar, a compact top bar with a back arrow, bottom sheets (no centred modals);
  - a sticky primary action, safe areas, no sideways scroll, 16 px inputs.
  - Each app is an installable PWA.
- **Buttons guide, text doesn't.** No description paragraphs anywhere.
  - Titles are ≤ 3 words, labels and buttons ≤ 4 words, helper text ≤ 6 words.
  - Empty state = icon + ≤ 4 words + one button.
  - Explanations appear only as an error, in one line.
- **No dead UI.** If something doesn't work end to end, hide it. No "coming soon".
- **Languages.** Business and admin are fully EN/AR with RTL. New customer UI is EN/AR through `@liwa/i18n`.
- **Keys and secrets:**
  - Keys come from `hackhaton/twelve data/.env`: `FISH_AUDIO_API_KEY`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER`.
  - Copy them only into `backend/.env` (git-ignored) and the server's `staging.env` (chmod 600). Never commit them, log them or send them to a browser.
- **Backend tests:** only `npx jest --runInBand <files>`. Never run the full suite in parallel.
- **Commits:** git identity `agegnew` / `agegnew.mersha@gmail.com`. Commit after every task.
- **Live server:** never touch 42 Studio's containers, files or Caddy config (the only exception is the existing route).
- **Twelve Data is not used.** Market data has no on-the-spot use for a Liwa visitor or merchant. A currency toggle was considered and cut.

## Review Focus

1. **Demo login tapped twice, or two judges at once.** Both get signed in. There is no OTP and no 30 s cooldown on this path (Task 2.2 test `issues a session twice in a row`).
2. **No microphone.** On Firefox or in-app browsers, or when the mic is denied, the mic button is hidden or shows one short line, and typing still works (Task 3.1 test `hides mic without SpeechRecognition`).
3. **Fish Audio slow or down.** The answer is still spoken by the browser voice and shown as text; nothing hangs (Task 3.1 test `falls back to speechSynthesis on 5xx`).
4. **Twilio redelivers the event, or the keypress request is replayed or forged:**
   - one call per order;
   - a forged keypress changes nothing;
   - a cancelled order is never moved to Preparing.

   Covered by Task 3.2 tests `one call per order`, `rejects bad signature` and `cancelled order stays cancelled`.
5. **Renamed mock data breaks hard-coded names.** This covers tests, the business sign-in list and `SHA256SUMS.txt` (Task 2.1 step "grep old names = 0").

---

## Phase 0: Boot (20 min)

### Task 0.1: Local stack up

- [ ] Start Docker Desktop and wait until `docker ps` answers. Postgres should be up on :5544.
- [ ] Clean build of the backend:

  ```sh
  cd backend
  rm -rf dist tsconfig.build.tsbuildinfo
  npm run build
  node dist/scripts/demo-seed.js --reset --force-local
  node scripts/demo-content.mjs http://127.0.0.1:4000
  ```

- [ ] Start the API in the background with `AI_GUIDE_PROVIDER=anthropic` and `AI_DRAFT_PROVIDER=anthropic`.
- [ ] Start the three apps.
- [ ] Check: `curl :4000/v1/health` returns 200, and `node liwa-build-notes/tools/liwa-api.mjs visitor GET /v1/me` returns 200.

### Task 0.2: Twilio go/no-go (owner decides)

What we know (checked 15 Dec 07:20): the account is a **Trial**, its balance shows **$0.00** and the API lists no verified numbers.

- [ ] With the owner's OK, place one test call to the owner's phone using Trace's `placeCall`.
- [ ] Rings → Task 3.2 is **in**.
- [ ] Fails → the owner chooses: upgrade Twilio (needs a card, which removes the trial preamble) or **cut 3.2**.

  Fish Audio Arabic and English are checked and working (200 OK, about 3–4 s per sentence), so Task 3.1 doesn't depend on this.

---

## Phase 1: Make what's built solid (3 h, P0)

### Task 1.1: Finish biz-engage

The build was cut off. The screens are under `frontend/apps/business/src/features/engage/*` and `app/(workspace)/[businessId]/{posts,reviews,newsletter,offers,campaigns}`.

- [ ] Open each route at 390×844 as owner1 and check it against `specs/biz-engage.md`'s acceptance list.
- [ ] Finish the missing states (loading, empty, error).
- [ ] Hide anything that doesn't work end to end.
- [ ] `pnpm --filter business typecheck` and `eslint` are clean. Commit.

### Task 1.2: Fix the 18 major review findings

The full text is in `specs/_wf-features-partial.json` under `review:*`. Five fixers were cut off mid-way (cust-ai, biz-core, admin-ops, cust-pay, biz-money), so **read the code first and skip anything already fixed.**

**Business app (`frontend/apps/business/src`):**

| # | File | Fix |
|---|---|---|
| 1 | `app/layout.tsx` | PWA manifest and icons. `manifest.ts` probably exists now, so verify it. |
| 2 | `core/shell/business-shell.tsx:158` | The top bar needs a title slot and a back arrow. `top-bar.tsx` exists, so verify it's wired in. |
| 3 | `features/team/team-page.tsx:65` | Show `membership.member.displayName`. |
| 4 | `features/orders/order-detail-page.tsx:450` | Sticky action bar on phones. |
| 5 | `features/campaigns/box-child-panel.tsx:242` | Gate Refund and Cancel on permissions. |
| 6 | `features/campaigns/participation-page.tsx:170` | A refetch error must not unmount the form. |
| 7 | `features/catalog/stock-card.tsx:51` | Show the returned balance at once. |
| 8 | `features/catalog/option-sheet.tsx:105` | Stable idempotency key per add attempt. |
| 9 | `features/catalog/fields.tsx:84` | No autofocus on "Other" on load. |

**Customer app (`frontend/apps/customer/src`):**

| # | File | Fix |
|---|---|---|
| 10 | `features/pay/payment-outcome.tsx:111` | The guest "Save to my passport" reads the field the API really sends. |
| 11 | `features/guide/guide.module.css:47` | The Ask Liwa pill must not cover the page end. Add bottom padding to the page. |

**Admin app (`frontend/apps/admin/src`):**

| # | File | Fix |
|---|---|---|
| 12 | `features/campaigns/terms.ts:158` | Keep seconds on campaign dates. |
| 13 | `features/campaigns/detail.tsx:314` | Publish is primary only when the server status allows it. |
| 14 | `features/campaigns/detail.tsx:443` | Pause and View box reachable on phones. |
| 15 | `features/analytics/analytics-page.tsx:58` | Small "Demo data" chip. |
| 16 | `features/verification/review-page.tsx:345` | The phone Decide sheet shows the picked option. |
| 17 | `app/layout.tsx` | PWA: verify `manifest.ts`, `public/` and the icons. |
| 18 | `features/moderation/report-page.tsx:115` | Sticky decision bar on phones. |

- [ ] Fix every row that is still broken, and minor findings only if they're on the demo path (Task 4.2's route list).
- [ ] Typecheck and lint all three apps. Commit once per app.

### Task 1.3: Wire features in (integration requests)

- [ ] Apply every request in `specs/_requests/*.md` (13 files: nav entries, imports, exports, deps). Without them, several screens can't be reached.
- [ ] Regenerate `@liwa/api-client` from `openapi.yaml`.
- [ ] Every tab and every link in each app opens with no console error.
- [ ] Backend: `npx jest --runInBand` passes for the suites touched since `64f4212` (the `git diff --stat 64f4212 -- backend/tests` list). Commit.

---

## Phase 2: Demo-ready (1.5 h, P0)

### Task 2.1: Mock data that looks real

**Files:**
- `docs/Liwa-Documentation-v1.0/docs/examples/demo-fixtures.json`
- `backend/src/scripts/demo-seed.ts`
- `backend/scripts/demo-content.mjs`
- `backend/scripts/demo-story.mjs`
- `backend/scripts/demo-story-backdate.sql`
- `docs/Liwa-Documentation-v1.0/docs/SHA256SUMS.txt`
- `frontend/apps/business/src/features/auth/sign-in-page.tsx`

Steps:
- [ ] Drop the "Demo " prefix and use realistic, made-up Liwa names in EN and AR. Keep the category, and use the same style for owner 5 and owner 6:

  | Now | New |
  |---|---|
  | Palm Pantry | Al Hamra Dates (تمور الحمراء) |
  | Dune Crafts | Moreeb Weaves (نسيج المريب) |
  | Oasis Roastery | Liwa Gahwa (قهوة ليوا) |
  | Heritage Workshop | Mezaira Pottery (فخار مزيرعة) |

- [ ] Give people names too: visitor "Mariam", visitor2 "Omar", cashier "Saeed", operator "Fatima" (Al Dhafra region).
- [ ] One "Demo data" chip per app header is the only label.
- [ ] Every business and product has a photo (`backend/scripts/demo-media/*`, 17 files) and a realistic AED price.
- [ ] `demo-story.mjs` fills about 30 days of history so no dashboard is empty: orders, stamps, reviews, follows, a redeemed reward, a live campaign and an event.
- [ ] Regenerate `SHA256SUMS.txt`.
- [ ] Grep the repo for the old names ("Palm Pantry", "Dune Crafts", "Oasis Roastery", "Heritage Workshop") outside git history. The count must be 0, or the hits are updated tests.
- [ ] Run the affected backend specs in band and commit.

### Task 2.2: One-tap demo logins for every account type

**Files:**
- Create `backend/src/features/auth/demo-sessions.controller.ts`, registered in the auth module.
- Test: `backend/tests/integration/demo-sessions.spec.ts`.
- Modify the sign-in pages of all three apps: `features/auth/sign-in-page.tsx`.
- Create `frontend/apps/customer/src/app/demo/page.tsx` (the hub).

**Interfaces:**
- Produces `POST /v1/dev/demo-sessions` with body `{ account: 'visitor'|'visitor2'|'owner1'|'owner2'|'owner3'|'owner4'|'cashier'|'operator' }`.
  - It returns **the same body and cookie as `POST /v1/auth/otp/verify`**.
  - It uses `SessionService.createUserSession(userId)`, with the user id taken from the fixture email.
  - It answers 404 unless the dev-inbox conditions of `dev-otp-inbox.controller.ts:26` hold: `OTP_PROVIDER=dev-inbox`, `demoEnabled`, and not `isProductionLike`.
  - It accepts only `@example.invalid` fixture users.

Steps:
- [ ] Write the tests: `issues a session for each account`, `issues a session twice in a row`, `404 when demo features are off`, `400 for an unknown account`.
- [ ] Run them and watch them fail.
- [ ] Implement.
- [ ] Run them and watch them pass.
- [ ] Sign-in pages: a row of role cards. Each card is an avatar, a name and a role chip, for example "Mariam · Visitor". One tap signs in and lands on that role's home.
  - `?demo=<account>` does the same automatically.
  - The email and OTP form stays, but behind a small "Use email" link.
- [ ] `/demo` hub, which is the link in the README and the QR on the slide. It has five big cards and nothing else. Each one opens the right app already signed in:

  | Card | Opens |
  |---|---|
  | Visitor | `/?demo=visitor` |
  | New visitor | `/?demo=visitor2` |
  | Shop owner | `/business/sign-in?demo=owner1` |
  | Cashier | `/business/sign-in?demo=cashier` |
  | Region admin | `/admin/sign-in?demo=operator` |

- [ ] Commit.

---

## Phase 3: Winning features, only where they help (2 h)

### Task 3.1: Talk to Liwa, the voice guide (P0)

**Why it helps on the spot:**
- Visitors walk between stalls or drive between farms with their hands busy.
- Many people prefer to speak Arabic rather than type it.
- It reuses the AI guide we already have ("what's open near me?", "plan my afternoon").

**Files:**
- Create `backend/src/features/voice/voice.module.ts`, `voice.controller.ts` and `voice.service.ts`. Port `fishSpeechBuffer` and the streaming route from Trace's `voice.ts`.
- Test: `backend/tests/integration/voice.spec.ts`.
- Modify `backend/src/features/guide/features.controller.ts` to add `voice: boolean` to `FeatureFlagsDto`, plus `openapi.yaml`.
- Customer: create `features/guide/voice.ts` (STT and playback) and `features/guide/mic-button.tsx`; modify `features/guide/guide-panel.tsx`.
- Config: `FISH_AUDIO_API_KEY` and `FISH_AUDIO_MODEL` (default `s2.1-pro-free`) in `app-config.ts`. `voice` is true only when the key is set and `EXTERNAL_EFFECTS_ENABLED` is on.

**Interfaces:**
- `GET /v1/voice/speech?text=<1..400 chars>&lang=ar|en`:
  - streams `audio/mpeg`;
  - 404 `FEATURE_NOT_ENABLED` when the key is unset;
  - 429 when the limit is hit (60 per session per minute, 300 per IP per hour);
  - 502 when Fish Audio refuses.
- Client `speak(text, lang)`: splits the reply by sentence, plays the first sentence while fetching the next, falls back to `speechSynthesis` on any error, and `stop()` cancels.

Steps:
- [ ] Backend tests with `fetch` mocked: `400 empty or >400 text`, `404 without key`, `streams audio/mpeg`, `429 over limit`, `502 on Fish 5xx`. Fail → implement → pass. Commit.
- [ ] UI:
  - One mic button in the guide composer.
  - Tap to listen (Web Speech API, `lang` follows the app language: `ar-AE` or `en-US`).
  - The transcript fills the box and sends.
  - The reply shows as text and is spoken.
  - Tap again to stop.
  - No mic support → the button is hidden.
  - Mic denied → one line: "Mic is off".
- [ ] Vitest: `hides mic without SpeechRecognition`, `falls back to speechSynthesis on 5xx`, `stop cancels playback`.
- [ ] Phone check: on a real Android Chrome and iPhone Safari, ask in Arabic "وين ألقى تمر قريب؟" and in English "plan my afternoon". Commit.

### Task 3.2: "New order" phone call for merchants (P1, only if Task 0.2 rings)

**Why it helps on the spot:** small Liwa sellers at a stall or on a farm don't watch a dashboard. A call in Arabic, with one key to accept, works on any phone.

**Demo moment:**
1. Mariam orders online.
2. The owner's phone rings in Arabic: "طلب جديد من ليوا: علبتان تمر خلاص، استلام. اضغط ١ لبدء التحضير".
3. The owner presses 1.
4. Mariam's order screen flips to "Preparing".

**Files:**
- Migration `backend/migrations/0620_order_calls.sql`:
  - Table `business_call_settings(business_id PK, phone_e164, enabled, enabled_by_user_id, updated_at)`.
  - Table `order_calls(id, order_id UNIQUE, business_id, status, twilio_sid, token_hash, expires_at, pressed_at, created_at)`.
- Create `backend/src/core/integrations/phone/twilio.ts`, ported from Trace: `placeCall`, signature validation, trial retry.
- Create `backend/src/features/order-calls/`:
  - `order-calls.module.ts`;
  - `order-calls.consumers.ts`: registers `order.confirmed`, in the same pattern as `products.consumers.ts`;
  - `order-calls.service.ts`;
  - `order-calls.controller.ts`.
- Test: `backend/tests/integration/order-calls.spec.ts`. Twilio is mocked through an injected `fetch`.
- Business: a "Call me for new orders" row in Shop settings (toggle, phone and a "Test call" button), with EN/AR copy.

**Interfaces:**
- `PUT /v1/businesses/{businessId}/order-calls` with body `{ enabled: boolean, phone: string }` (owner only) → `{ enabled, phoneMasked }`.
- `POST /v1/businesses/{businessId}/order-calls/test` → 202. Owner only, at most 3 per hour.
- Twilio webhooks. They're public and the `X-Twilio-Signature` is checked; each token is 32 random bytes, stored hashed, single use and valid for 15 min:
  - `POST /v1/phone/order-calls/{token}/script` → TwiML: `<Play>` the Fish Audio clip, with a fallback `<Say voice="Polly.Zeina">` for Arabic, then `<Gather numDigits="1" action=".../keypress">`.
  - `POST /v1/phone/order-calls/{token}/keypress` takes `Digits=1`. It calls `OrdersService.advanceFulfillment(actor, businessId, orderId, currentVersion, { toStatus: 'PREPARING' })`, with the actor built from `enabled_by_user_id`'s membership, then answers with a short confirmation clip.
  - `GET /v1/phone/clips/{token}.mp3` serves the Fish Audio audio, cached for the token's lifetime.
- `PUBLIC_BASE_URL` env: Twilio needs https, so test this live only. Locally the call itself is mocked.

Steps:
- [ ] Tests:
  - `one call per order` (the event is delivered twice);
  - `no call when disabled`;
  - `rejects bad signature`;
  - `keypress 1 moves CONFIRMED→PREPARING`;
  - `cancelled order stays cancelled`;
  - `expired token 404`.

  Fail → implement → pass. Commit.
- [ ] Business UI row plus the test call. Typecheck. Commit.
- [ ] Customer: a "Call shop" `tel:` button on the storefront when the business has a `phone`. No Twilio. Commit.

---

## Phase 4: Clean UI pass (1.5 h, P0)

### Task 4.1: Copy diet across all three apps

- [ ] Write `liwa-build-notes/tools/copy-audit.mjs`. It prints every string in `frontend/apps/*/src/**/copy.ts` and `core/copy.ts` that is over 40 characters, plus JSX text nodes over 40 characters.
- [ ] Apply the Global Constraints copy rule to each one: rewrite it to a short label or delete it, in both EN and AR. Customer pages by Nati: shorten only, don't restructure.
- [ ] Rerun the audit. The only lines left over 40 characters are legal or consent lines.
- [ ] Typecheck and commit.

### Task 4.2: Phone pass on the demo path

- [ ] Use Playwright at 390×844 and at 360 width. Each screen must have a visible primary action, no sideways scroll, nothing covered, no console errors, and its Arabic version must mirror correctly.

  | App | Screens |
  |---|---|
  | Customer | `/demo`, home or map, explore, storefront, product, basket, checkout, pay, receipt, passport, rewards, the guide with voice, orders |
  | Business | home, sell (counter QR), orders and order detail, catalog, offers, money, settings with call me |
  | Admin | home, impact, verification, campaigns, analytics |

- [ ] Save screenshots to `liwa-build-notes/screens/` for the submission.
- [ ] Fix what's broken. Commit.

### Task 4.3: Customer Arabic (P1, time-box 1 h)

- [ ] Translate Nati's customer pages through `@liwa/i18n`, demo path first.
- [ ] If this isn't finished in an hour, **hide the customer language switch.** Never ship half-Arabic. Business, admin and voice stay Arabic either way.

---

## Phase 5: Ship (1.5 h)

### Task 5.1: Merge

- [ ] With the owner's OK, open a PR from `feat/liwa-complete` to `main`, wait for green CI and merge it.

### Task 5.2: Deploy live

Follow memory `liwa-tatweer-deployment`.
- [ ] Before anything else, check that 42 Studio is unaffected: compare studio-web's `StartedAt` and `RestartCount`, and check that `api.42studio.fit/api/health` returns 200.
- [ ] Add to `staging.env`: `FISH_AUDIO_*`, `TWILIO_*` and `PUBLIC_BASE_URL=https://tatweer.42studio.fit`.
- [ ] Build `liwa-backend`, `liwa-customer` and `liwa-web` for business and admin (`infrastructure/docker/web.Dockerfile`).
- [ ] Run `release.sh` with `COMPOSE_OVERRIDE`. The Caddy file must serve `/business` and `/admin`.
- [ ] Reseed live: `demo-seed`, then `demo-content`, then `demo-story`.

### Task 5.3: Verify live (the real gate)

- [ ] `node backend/scripts/smoke-demo.mjs https://tatweer.42studio.fit` passes. If you hit the 429 OTP cooldown, rerun it.
- [ ] Run the 5-minute script (`23-DEMO-AND-VALIDATION.md` §2) twice on live, with two phones:
  1. `/demo`
  2. owner sells at the counter with a QR
  3. visitor pays and gets a stamp
  4. visitor orders online
  5. the call rings (if 3.2 is in) and the owner presses 1
  6. the order shows Preparing
  7. admin impact
  8. the voice guide in Arabic

### Task 5.4: Submission kit

- [ ] README top:
  - the live link and the `/demo` link with a QR;
  - the accounts table (role → one tap);
  - the 5-minute script;
  - one architecture line;
  - what's simulated (AirPay sandbox, demo data).
- [ ] Screenshots from 4.2.
- [ ] A 2-minute screen recording of the live run, as the fallback.

---

## Order, time and cut line

The schedule is counted in hours (H) from the start of work.

| Time | Phase |
|---|---|
| H+0 | Phase 0 |
| H+0:20 | Phase 1 |
| H+3:20 | Phase 2 |
| H+4:50 | Phase 3 |
| H+6:50 | Phase 4 |
| H+8:20 | Phase 5 |
| ≈ H+10 | Submitted |

**If we're behind at H+6, cut in this order:**
1. Task 4.3 (hide the customer language switch).
2. Task 3.2 (keep the `tel:` button).
3. Minor findings.

Phases 0, 1, 2, 3.1, 4.1, 4.2 and 5 are never cut.
