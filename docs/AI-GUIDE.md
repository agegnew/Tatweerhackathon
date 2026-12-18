# Liwa Guide (AI) — frontend handoff

Two optional AI endpoints that run on Claude. The backend owns them. The UI is yours (Nati); nothing in
`frontend/**` was touched. The contract is in `docs/Liwa-Documentation-v1.0/docs/api/openapi.yaml`: operations
`askGuide` and `planRouteWithAssistant`, schemas `GuideChatInput`, `GuideReply`, `GuidePlaceCard`,
`RouteAssistantInput`, `RouteAssistantResult` and `RouteUnderstanding`.

| Endpoint | What it is | Typical time |
|---|---|---|
| `POST /v1/guide/messages` | Chat with the Liwa Guide about places, products, events, Passport challenges and routes | 8–20 s |
| `POST /v1/routes/assistant` | "Describe your trip" box: one sentence in, a real route preview out | 8–20 s |

Both need the usual guest or user session and `X-CSRF-Token`, just like `POST /v1/routes/preview`. Neither needs
an `Idempotency-Key`. Responses carry `Cache-Control: no-store`.

## Rules the backend already enforces

- **Grounded.** The model can only read public data through server tools. Place cards and the route are built by
  the server from what those tools returned, not from model text. If the model names an id it never saw, the
  server drops it.
- **The route planner stays in charge.** When the guide plans a route, the stops, order, times and spend come from
  the same deterministic planner as `POST /v1/routes/preview`. `route.id` is a normal route preview: it expires
  the same way and can be saved with `POST /v1/me/routes`.
- **Privacy.** `start` (the visitor's coordinates) is used on the server only and is never sent to the model.
  The model sees only rounded distances ("under 1 km", "about 3 km"), so they can't be turned back into a
  position. Nothing from the conversation is stored. The client keeps the conversation and sends it back each turn.
- **Off switch.** With `AI_GUIDE_PROVIDER=disabled` (the default), once the daily limit is reached, or when too many
  guide requests run at once, both endpoints answer `503 AI_GUIDE_UNAVAILABLE`. Everything else keeps working.
- **Bounded time.** One answer takes at most 75 s. Near that limit the guide must answer with what it has. Set the
  client timeout to about 90 s.

## 1. Chat: `POST /v1/guide/messages`

```json
{
  "regionId": "…",
  "locale": "ar",
  "start": { "latitude": 23.105, "longitude": 53.775 },
  "messages": [
    { "role": "user", "text": "Where can I buy dates and something handmade?" },
    { "role": "assistant", "text": "<previous data.reply>" },
    { "role": "user", "text": "Plan a 2-hour route for that" }
  ]
}
```

- `messages`: 1 to 12 items, oldest first. They must start and end with `user` and alternate roles. Each `text`
  is at most 2000 characters. Send only the visible text (`reply`), never the cards. Keep the last 11 or 12
  messages and drop older pairs from the front.
- `locale` is optional. Send the UI language. If it is omitted, the guide answers in the language of the last
  message.
- `start` is optional. Send it only after the visitor allowed location. Without it, distances and routes start
  from the centre of the area, and cards say `distanceFrom: "AREA_CENTRE"`.

Response `data` (`GuideReply`):

```json
{
  "reply": "Al Hamra Dates is 0.6 km away and open until 21:00 …",
  "places": [
    {
      "businessId": "…", "branchId": "…",
      "name": { "en": "Al Hamra Dates", "ar": "…" },
      "category": "DATES_AND_HONEY",
      "distanceMeters": 568, "distanceFrom": "VISITOR",
      "openNow": true, "hoursNext24h": "Open now until 21:00",
      "priceFromMinor": 2000,
      "why": "Dates packs from AED 20"
    }
  ],
  "route": null,
  "followUps": ["Can you plan a route for this afternoon?", "Any events this week?"],
  "aiGenerated": true,
  "model": "claude-opus-5-5"
}
```

How to render it:
- `reply` is plain text with no markdown. Keep line breaks.
- `places` (0–6) are tappable cards that open the store page (`businessId`). Use `name.ar` when it exists and the
  UI is in Arabic. `hoursNext24h` is English only ("Open now until 21:00", "Opens today 16:00–21:00",
  "Opens tomorrow 09:00–21:00", "Closed for the next 24 hours"); in Arabic, build the hours from `openNow` or
  the store data.
  Prices are minor units (fils).
- `route`, when present, is a `RoutePreview`. Reuse the route preview view from explorer-route: stops, map and
  "save route".
- `followUps` (0–3) are suggestion chips. Tapping one sends it as the next user message.

## 2. Route assistant: `POST /v1/routes/assistant`

```json
{ "regionId": "…", "start": { "latitude": 23.105, "longitude": 53.775 },
  "prompt": "We have about 2 hours this afternoon, love coffee and crafts, budget 100 dirhams",
  "locale": "en", "travelMode": "DRIVING", "startsAt": "2026-12-14T10:00:00Z" }
```

`start` and `prompt` (at most 1000 characters) are required; `startsAt`, `locale` and `travelMode` are optional.
Response `data` (`RouteAssistantResult`):

```json
{
  "route": { "id": "…", "stops": [ … ], "estimatedSpendMinor": 7500, "warnings": [], "expiresAt": "…" },
  "understood": { "startsAt": "…", "availableMinutes": 120, "interests": ["coffee", "crafts"],
                  "budgetMinor": 10000, "travelMode": "DRIVING" },
  "summary": "A short afternoon drive with three stops …",
  "stopNotes": [ { "branchId": "…", "note": "Arrive about 14:01 …" } ],
  "followUps": ["Can you plan it on foot instead?"],
  "aiGenerated": true,
  "model": "claude-opus-5-5"
}
```

- Show `summary` above the route. Show each `stopNotes[i].note` under the stop with the same `branchId`; a stop
  may have no note.
- `understood` holds the preferences that were used. Use it to prefill the manual route form ("Adjust"), so the
  visitor can tweak the plan without AI.
- `route: null` means nothing fits. `summary` explains why. `understood` then holds the last preferences the
  assistant tried, or is null if it never planned; show the summary and offer the manual form, prefilled from
  `understood` when present.

## States and errors (both endpoints)

| Status / code | Meaning | UI |
|---|---|---|
| loading | 8–20 s is normal | Typing indicator plus a short "Checking open places…" text. Disable send; no auto-retry. |
| `400 VALIDATION_ERROR` | Bad message list or input too long | Client bug. Trim the history and limit the input length. |
| `401` / `403` | No guest session or no CSRF token | Create the guest session first (same as route preview). |
| `404` | Unknown region | — |
| `422 AI_GUIDE_DECLINED` | The model declined (off-topic or unsafe) | "I can only help with visiting Liwa." Let the visitor rephrase. |
| `422 GUIDE_NO_PLACES` | The region has no visible places yet | Empty state. |
| `429 RATE_LIMITED` | Rate limit (8/min and 60/h per session) | "Too many questions, try again in a minute." Honour the `Retry-After` header. |
| `503 AI_GUIDE_UNAVAILABLE` | AI off, daily limit reached, or provider failure | Hide or disable the guide entry and fall back to search and the manual route form. Never block the core flows. |

## UI must-haves

- Label answers as AI-generated (`aiGenerated: true`), e.g. "AI guide · may be wrong, check the store page".
- Under the input, a short note: "Don't share personal information".
- The visitor's own messages go back verbatim. Do not add hidden instructions to them: the server adds its own
  context.
- Arabic: the guide answers in Modern Standard Arabic when `locale: "ar"`. Business and product names may stay in
  English when no Arabic name exists.

## Backend settings (for ops)

`AI_GUIDE_PROVIDER=anthropic` and `ANTHROPIC_API_KEY` turn the guide on. Optional settings:
- `AI_GUIDE_MODEL` (default `claude-opus-5-5`)
- `AI_GUIDE_EFFORT` (`low` by default; `medium` gives more depth but is slower)
- `AI_GUIDE_VOICE_MODEL` (empty by default = `AI_GUIDE_MODEL`): a separate model for questions asked by voice
- `AI_GUIDE_TIMEOUT_SECONDS` (default 45, per model call)
- `AI_GUIDE_DAILY_LIMIT` (default 2000 requests per API process per day)

Logs record only counts, tokens and timing, never the conversation.
