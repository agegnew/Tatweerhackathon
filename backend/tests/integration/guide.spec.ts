import type Anthropic from '@anthropic-ai/sdk';
import { AppConfig } from '../../src/core/config/app-config';
import { RateLimiter } from '../../src/core/security/rate-limiter.service';
import { GuideLlm, GuideLlmRequest, GuideLlmTurn } from '../../src/features/guide/guide-llm';
import { createProduct } from '../support/factories/catalog';
import { createPassportChallenge, createStall, dubaiDate, dubaiTime, LIWA, setHours } from '../support/factories/discovery';
import { createBusiness, createRegion, createUser } from '../support/factories/identity';
import { createTestApp, TestApp } from '../support/harness';
import { contractProblems } from '../support/contract';

type Block = Anthropic.Beta.BetaContentBlock;
const usage = { inputTokens: 10, outputTokens: 5, cacheReadTokens: 0 };
const toolUse = (id: string, name: string, input: unknown): Block => ({ type: 'tool_use', id, name, input }) as Block;
const toolTurn = (...uses: Block[]): GuideLlmTurn => ({ stopReason: 'tool_use', content: uses, model: 'claude-opus-5-5', usage });
const answer = (json: unknown): GuideLlmTurn => ({
  stopReason: 'end_turn',
  content: [{ type: 'text', text: JSON.stringify(json) } as Block],
  model: 'claude-opus-5-5',
  usage,
});

/** The tool_result blocks of the last user message of a request, by tool_use id. */
function toolResults(req: GuideLlmRequest): Map<string, { content: string; is_error?: boolean }> {
  const lastUser = [...req.messages].reverse().find((m) => m.role === 'user')!;
  const out = new Map<string, { content: string; is_error?: boolean }>();
  for (const b of lastUser.content as Anthropic.Beta.BetaToolResultBlockParam[]) {
    out.set(b.tool_use_id, { content: b.content as string, is_error: b.is_error });
  }
  return out;
}

describe('Liwa Guide (AI chat guide and AI route assistant)', () => {
  let t: TestApp;
  let llm: GuideLlm;
  const previous = process.env.AI_GUIDE_PROVIDER;
  beforeAll(async () => {
    // A configured provider whose network call is replaced per test (never reaches Anthropic).
    process.env.AI_GUIDE_PROVIDER = 'anthropic';
    t = await createTestApp();
    llm = t.app.get(GuideLlm);
  });
  afterAll(async () => {
    if (previous === undefined) delete process.env.AI_GUIDE_PROVIDER;
    else process.env.AI_GUIDE_PROVIDER = previous;
    await t.close();
  });
  beforeEach(() => t.app.get(RateLimiter).reset());
  afterEach(() => jest.restoreAllMocks());

  /** Script the model: each call returns the next turn and records the request it was given. */
  function script(...turns: Array<GuideLlmTurn | ((req: GuideLlmRequest) => GuideLlmTurn)>) {
    const requests: GuideLlmRequest[] = [];
    jest.spyOn(llm, 'complete').mockImplementation(async (req) => {
      requests.push(structuredClone(req));
      const next = turns.shift();
      if (!next) throw new Error('unexpected model call');
      return typeof next === 'function' ? next(req) : next;
    });
    return requests;
  }

  async function world() {
    const region = await createRegion(t.db);
    const owner = await createUser(t.db, { displayName: 'Owner (synthetic)' });
    const make = async (nameEn: string, category: string, at: { latitude: number; longitude: number }, product: { category: string; priceMinor: number; nameEn: string }) => {
      const business = await createBusiness(t.db, { ownerId: owner.id, regionId: region.id, nameEn, category });
      const branch = await createStall(t.db, { businessId: business.id, regionId: region.id, at });
      await createProduct(t.db, { businessId: business.id, category: product.category, priceMinor: product.priceMinor, nameEn: product.nameEn });
      return { businessId: business.id, branchId: branch.id };
    };
    const dates = await make('Palm Pantry (synthetic)', 'FOOD', LIWA.stallA, { category: 'DATES', priceMinor: 2000, nameEn: 'Khalas dates 1kg' });
    const crafts = await make('Dune Crafts (synthetic)', 'HANDICRAFTS', LIWA.stallB, { category: 'WEAVING', priceMinor: 9000, nameEn: 'Palm basket' });
    const suspended = await make('Closed Shop (synthetic)', 'FOOD', LIWA.festival, { category: 'DATES', priceMinor: 1000, nameEn: 'Hidden dates' });
    await t.db.exec(`UPDATE businesses SET status = 'SUSPENDED' WHERE id = $1`, [suspended.businessId]);
    return { region, dates, crafts, suspended };
  }

  /** Opens the visible stalls all day, so route plans have stops whatever the time of day the suite runs (they close at 21:00 otherwise). */
  async function openAllDay(w: Awaited<ReturnType<typeof world>>) {
    for (const b of [w.dates, w.crafts]) await setHours(t.db, b.branchId, [{ opensLocal: '00:00', closesLocal: '23:59' }]);
  }

  async function guest() {
    const c = t.client();
    await c.csrf();
    return c;
  }

  describe('POST /guide/messages (askGuide)', () => {
    it('answers from tool results only: cards carry server data, invented ids are dropped, coordinates never reach the model', async () => {
      const w = await world();
      const requests = script(
        toolTurn(toolUse('t1', 'search_places', { query: 'dates', categories: [], openNow: false, limit: 5 })),
        answer({
          reply: 'Palm Pantry has Khalas dates.',
          places: [
            { businessId: w.dates.businessId, why: 'Khalas dates from AED 20' },
            { businessId: w.suspended.businessId, why: 'invented: never returned by a tool' },
            { businessId: '00000000-0000-4000-8000-00000000dead', why: 'invented' },
          ],
          routePreviewId: '00000000-0000-4000-8000-00000000beef',
          followUps: ['Plan a route?', 'Any events?', 'Challenges?', 'one too many'],
        }),
      );
      const c = await guest();
      const start = { latitude: 23.10987, longitude: 53.77991 };
      const res = await c.post('/v1/guide/messages', { regionId: w.region.id, locale: 'en', start, messages: [{ role: 'user', text: 'Where can I buy dates?' }] });
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      const d = res.body.data;
      expect(d).toMatchObject({ reply: 'Palm Pantry has Khalas dates.', route: null, aiGenerated: true, model: 'claude-opus-5-5' });
      expect(d.followUps).toEqual(['Plan a route?', 'Any events?', 'Challenges?']);
      expect(d.places).toHaveLength(1);
      expect(d.places[0]).toMatchObject({
        businessId: w.dates.businessId,
        branchId: w.dates.branchId,
        name: { en: 'Palm Pantry (synthetic)' },
        category: 'FOOD',
        distanceFrom: 'VISITOR',
        priceFromMinor: 2000,
        why: 'Khalas dates from AED 20',
      });
      expect(d.places[0].distanceMeters).toBeGreaterThan(100);
      expect(typeof d.places[0].openNow).toBe('boolean');

      // The model saw the search result (visible places only, no coordinates) and a server context message.
      expect(requests).toHaveLength(2);
      const first = requests[0];
      expect(first.tools.map((x) => x.name)).toEqual([
        'search_places',
        'get_place_details',
        'plan_route',
        'list_events',
        'list_passport_challenges',
        'list_champions',
        'list_book_ahead',
      ]);
      expect(first.messages).toEqual([
        { role: 'user', content: 'Where can I buy dates?' },
        { role: 'system', content: expect.stringContaining('Reply language: English') },
      ]);
      const result = toolResults(requests[1]).get('t1')!;
      expect(result.is_error).toBeUndefined();
      const parsed = JSON.parse(result.content);
      expect(parsed.places.map((p: { name: string }) => p.name)).toEqual(['Palm Pantry (synthetic)']);
      // The model gets a coarse distance only; the exact one is in the card.
      expect(parsed.places[0].distance).toMatch(/^(under 1 km|about \d+ km)$/);
      expect(result.content).not.toContain(String(d.places[0].distanceMeters));
      expect(parsed.availableCategories).toEqual(['DATES', 'FOOD', 'HANDICRAFTS', 'WEAVING']);
      const everything = JSON.stringify(requests);
      expect(everything).not.toContain('23.10987');
      expect(everything).not.toContain('53.77991');
      expect(everything).not.toContain('Closed Shop');
      // The assistant turn is echoed back unchanged before the tool results.
      expect(requests[1].messages[2]).toEqual({ role: 'assistant', content: [toolUse('t1', 'search_places', { query: 'dates', categories: [], openNow: false, limit: 5 })] });
    });

    it('plans a route through the deterministic planner when asked and returns that preview', async () => {
      const w = await world();
      await openAllDay(w);
      const requests = script(
        toolTurn(toolUse('r1', 'plan_route', { availableMinutes: 180, interests: ['dates', 'weaving'], budgetAed: 150, travelMode: 'DRIVING', maxStops: null, startInMinutes: null })),
        (req) => {
          const out = JSON.parse(toolResults(req).get('r1')!.content);
          return answer({ reply: 'Here is your route.', places: [], routePreviewId: out.routePreviewId, followUps: [] });
        },
      );
      const c = await guest();
      const res = await c.post('/v1/guide/messages', { regionId: w.region.id, messages: [{ role: 'user', text: 'Plan my afternoon' }] });
      expect(res.status).toBe(200);
      const route = res.body.data.route;
      expect(route).not.toBeNull();
      const row = await t.db.one(`SELECT preferences, stops FROM route_previews WHERE id = $1`, [route.id]);
      expect(row.preferences).toMatchObject({ availableMinutes: 180, interests: ['dates', 'weaving'], budgetMinor: 15000, travelMode: 'DRIVING' });
      expect(JSON.stringify(row)).not.toMatch(/latitude|longitude/);
      // No location shared: the context says routes start from the area centre.
      expect(requests[0].messages[1].content).toContain('not shared');
    });

    it('asks for a short spoken reply to a voice question (default model unless AI_GUIDE_VOICE_MODEL is set); not to a typed one', async () => {
      const w = await world();
      const requests = script(answer({ reply: 'Al Hamra Dates, nine in the morning.', places: [], routePreviewId: null, followUps: [] }));
      const c = await guest();
      const res = await c.post('/v1/guide/messages', { regionId: w.region.id, voice: true, messages: [{ role: 'user', text: 'Fresh dates?' }] });
      expect(res.status).toBe(200);
      expect(requests[0].model).toBeUndefined();
      expect(requests[0].messages[1].content).toContain('read aloud');

      const typed = script(answer({ reply: 'Al Hamra Dates.', places: [], routePreviewId: null, followUps: [] }));
      const res2 = await c.post('/v1/guide/messages', { regionId: w.region.id, messages: [{ role: 'user', text: 'Fresh dates?' }] });
      expect(res2.status).toBe(200);
      expect(typed[0].model).toBeUndefined();
      expect(typed[0].messages[1].content).not.toContain('read aloud');
    });

    it('gives the model Arabic names for route stops, challenge places and challenges, so an Arabic reply can use them', async () => {
      const w = await world();
      const challenge = await createPassportChallenge(t.db, { regionId: w.region.id, businessIds: [w.dates.businessId, w.crafts.businessId] });
      await t.db.exec(`UPDATE challenges SET title_ar = 'تعرّف على الحرفيين' WHERE id = $1`, [challenge.id]);
      await openAllDay(w);
      const requests = script(
        toolTurn(
          toolUse('r1', 'plan_route', { availableMinutes: 240, interests: ['dates', 'weaving'], budgetAed: 300, travelMode: 'DRIVING', maxStops: null, startInMinutes: null }),
          toolUse('c1', 'list_passport_challenges', {}),
          toolUse('d1', 'get_place_details', { businessId: w.dates.businessId }),
        ),
        answer({ reply: 'تفضل', places: [], routePreviewId: null, followUps: [] }),
      );
      const c = await guest();
      const res = await c.post('/v1/guide/messages', { regionId: w.region.id, locale: 'ar', messages: [{ role: 'user', text: 'خطط لي جولة' }] });
      expect(res.status).toBe(200);
      const results = toolResults(requests[1]);
      const route = JSON.parse(results.get('r1')!.content);
      expect(route.stops.length).toBeGreaterThan(0);
      for (const stop of route.stops) expect(stop.nameAr).toBe('كشك تمور تجريبي');
      const challenges = JSON.parse(results.get('c1')!.content).challenges;
      expect(challenges).toEqual([
        expect.objectContaining({ title: 'Meet local makers (synthetic)', titleAr: 'تعرّف على الحرفيين' }),
      ]);
      expect(challenges[0].countsAt).toEqual(
        expect.arrayContaining([
          { name: 'Palm Pantry (synthetic)', nameAr: 'كشك تمور تجريبي' },
          { name: 'Dune Crafts (synthetic)', nameAr: 'كشك تمور تجريبي' },
        ]),
      );
      const details = JSON.parse(results.get('d1')!.content);
      expect(details.passportChallenges).toEqual([{ title: 'Meet local makers (synthetic)', titleAr: 'تعرّف على الحرفيين' }]);
    });

    it('answers "who has the best Khalas" from verified results and lists what can be booked ahead, with the farm as a card', async () => {
      const w = await world();
      const admin = await createUser(t.db, { displayName: 'Admin (synthetic)' });
      await t.db.exec(`INSERT INTO region_memberships(region_id, user_id, role) VALUES ($1,$2,'COMMUNITY_ADMIN')`, [w.region.id, admin.id]);
      const award = await t.db.one(
        `INSERT INTO farm_awards(region_id, business_id, competition_en, category_en, category_ar, place, season_year, valid_until, created_by_user_id)
         VALUES ($1,$2,'Liwa Dates Festival','Khalas','خلاص',1,2026,'2099-12-31',$3) RETURNING id`,
        [w.region.id, w.dates.businessId, admin.id],
      );
      // A withdrawn result never reaches the model.
      await t.db.exec(
        `INSERT INTO farm_awards(region_id, business_id, competition_en, category_en, place, season_year, valid_until, created_by_user_id, revoked_at)
         VALUES ($1,$2,'Liwa Dates Festival','Khalas',2,2026,'2099-12-31',$3, now())`,
        [w.region.id, w.crafts.businessId, admin.id],
      );
      await t.db.exec(
        `INSERT INTO season_offers(business_id, kind, title_en, unit_en, price_minor, deposit_minor, capacity, window_start, window_end, created_by_user_id)
         VALUES ($1,'BISHARA','Bishara: first rutab','1 kg basket',18000,5000,20,'2099-05-25','2099-06-20',$2)`,
        [w.dates.businessId, admin.id],
      );
      const requests = script(
        toolTurn(toolUse('a1', 'list_champions', { category: 'khalas' }), toolUse('b1', 'list_book_ahead', {})),
        answer({ reply: 'Palm Pantry won Khalas.', places: [{ businessId: w.dates.businessId, why: 'Khalas, 1st place 2026' }], routePreviewId: null, followUps: [] }),
      );
      const c = await guest();
      const res = await c.post('/v1/guide/messages', { regionId: w.region.id, messages: [{ role: 'user', text: 'Who has the best Khalas?' }] });
      expect(res.status).toBe(200);
      const results = toolResults(requests[1]);
      const champions = JSON.parse(results.get('a1')!.content).champions;
      expect(champions).toEqual([
        expect.objectContaining({ businessId: w.dates.businessId, farm: 'Palm Pantry (synthetic)', category: 'Khalas', categoryAr: 'خلاص', place: 1, season: 2026 }),
      ]);
      expect(award.id).toEqual(expect.any(String));
      const bookAhead = JSON.parse(results.get('b1')!.content).bookAhead;
      expect(bookAhead).toEqual([expect.objectContaining({ kind: 'BISHARA', price: 'AED 180.00', depositNow: 'AED 50.00', window: '2099-05-25 to 2099-06-20' })]);
      expect(res.body.data.places.map((p: { businessId: string }) => p.businessId)).toEqual([w.dates.businessId]);
    });

    it('returns tool errors to the model instead of failing, and maps a refusal to 422 AI_GUIDE_DECLINED', async () => {
      const w = await world();
      const requests = script(
        toolTurn(toolUse('x1', 'get_place_details', { businessId: w.suspended.businessId }), toolUse('x2', 'search_places', { query: 1 })),
        { stopReason: 'refusal', content: [], model: 'claude-opus-5-5', usage },
      );
      const c = await guest();
      const res = await c.post('/v1/guide/messages', { regionId: w.region.id, messages: [{ role: 'user', text: 'Tell me about the closed shop' }] });
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('AI_GUIDE_DECLINED');
      const results = toolResults(requests[1]);
      expect(JSON.parse(results.get('x1')!.content)).toEqual({ error: 'No visible place has this businessId. Use search_places first.' });
      expect(results.get('x2')).toMatchObject({ is_error: true, content: expect.stringContaining('Invalid input') });
    });

    it('bounds the tool loop: the last call is told to answer, and a model that keeps calling tools gets 503', async () => {
      const w = await world();
      const search = () => toolTurn(toolUse(`s${Math.random()}`, 'search_places', { query: null, categories: [], openNow: false, limit: 3 }));
      const requests = script(search(), search(), search(), search(), search());
      const c = await guest();
      const res = await c.post('/v1/guide/messages', { regionId: w.region.id, messages: [{ role: 'user', text: 'Anything' }] });
      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe('AI_GUIDE_UNAVAILABLE');
      expect(requests).toHaveLength(5);
      expect(requests[4].messages[requests[4].messages.length - 1]).toEqual({ role: 'system', content: expect.stringContaining('Tool budget reached') });
      expect(requests.map((r) => r.toolChoice)).toEqual(['auto', 'auto', 'auto', 'auto', 'none']);
      expect(requests.every((r) => r.deadlineAt === requests[0].deadlineAt)).toBe(true);
    });

    it('answers early, without tools, once the request deadline is near', async () => {
      const w = await world();
      const realNow = Date.now.bind(Date);
      let offset = 0;
      jest.spyOn(Date, 'now').mockImplementation(() => realNow() + offset);
      const requests = script(
        () => {
          offset = 60_000; // the first model call took a minute
          return toolTurn(toolUse('s1', 'search_places', { query: null, categories: [], openNow: false, limit: 3 }));
        },
        answer({ reply: 'Here is what I found.', places: [], routePreviewId: null, followUps: [] }),
      );
      const c = await guest();
      const res = await c.post('/v1/guide/messages', { regionId: w.region.id, messages: [{ role: 'user', text: 'Anything' }] });
      expect(res.status).toBe(200);
      expect(requests.map((r) => r.toolChoice)).toEqual(['auto', 'none']);
      expect(requests[1].messages[requests[1].messages.length - 1]).toEqual({ role: 'system', content: expect.stringContaining('answer now') });
    });

    it('caps route plans per answer and leaves the route planner budget of the visitor alone', async () => {
      const w = await world();
      const plan = (id: string) => toolUse(id, 'plan_route', { availableMinutes: 120, interests: ['dates'], budgetAed: null, travelMode: 'DRIVING', maxStops: null, startInMinutes: null });
      const consume = jest.spyOn(t.app.get(RateLimiter), 'consume');
      const requests = script(toolTurn(plan('a'), plan('b'), plan('c'), plan('d')), answer({ reply: 'ok', places: [], routePreviewId: null, followUps: [] }));
      const c = await guest();
      const res = await c.post('/v1/guide/messages', { regionId: w.region.id, messages: [{ role: 'user', text: 'Plan it four ways' }] });
      expect(res.status).toBe(200);
      const results = toolResults(requests[1]);
      expect(['a', 'b', 'c'].map((id) => JSON.parse(results.get(id)!.content).routePreviewId)).toEqual([expect.any(String), expect.any(String), expect.any(String)]);
      expect(JSON.parse(results.get('d')!.content)).toEqual({ error: expect.stringContaining('At most 3 route plans') });
      const buckets = consume.mock.calls.map((call) => call[0]);
      expect(buckets.filter((b) => b.startsWith('route-preview'))).toEqual([]);
      expect(buckets.filter((b) => b.startsWith('ai-guide:session'))).toHaveLength(2);
    });

    it('rejects a malformed conversation and needs a guest or user session', async () => {
      const w = await world();
      const spy = script();
      const c = await guest();
      const bad = [
        { regionId: w.region.id, messages: [] },
        { regionId: w.region.id, messages: [{ role: 'assistant', text: 'Hi' }] },
        { regionId: w.region.id, messages: [{ role: 'user', text: 'a' }, { role: 'user', text: 'b' }] },
        { regionId: w.region.id, messages: Array.from({ length: 13 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', text: 'x' })) },
        { regionId: w.region.id, messages: [{ role: 'user', text: 'x'.repeat(2001) }] },
        { regionId: w.region.id, messages: [{ role: 'user', text: 'hi' }], extra: true },
      ];
      for (const body of bad) expect((await c.post('/v1/guide/messages', body)).status).toBe(400);
      const anon = t.client();
      const res = await anon.post('/v1/guide/messages', { regionId: w.region.id, messages: [{ role: 'user', text: 'hi' }] }, { noCsrf: true });
      expect([401, 403]).toContain(res.status);
      expect(spy).toHaveLength(0);
    });

    it('rate-limits a session before calling the model', async () => {
      const w = await world();
      const turns = Array.from({ length: 8 }, () => answer({ reply: 'ok', places: [], routePreviewId: null, followUps: [] }));
      const requests = script(...turns);
      const c = await guest();
      const body = { regionId: w.region.id, messages: [{ role: 'user', text: 'hi' }] };
      for (let i = 0; i < 8; i++) expect((await c.post('/v1/guide/messages', body)).status).toBe(200);
      const limited = await c.post('/v1/guide/messages', body);
      expect(limited.status).toBe(429);
      expect(requests).toHaveLength(8);
    });
  });

  describe('POST /routes/assistant (planRouteWithAssistant)', () => {
    it('turns a request into a planner route, keeps only notes for its stops and echoes what was understood', async () => {
      const w = await world();
      const startsAt = dubaiTime(dubaiDate(1), '10:00');
      let previewId = '';
      const requests = script(
        toolTurn(toolUse('p1', 'plan_route', { availableMinutes: 120, interests: ['dates'], budgetAed: 0, travelMode: 'WALKING', maxStops: 2, startInMinutes: 30 })),
        (req) => {
          const out = JSON.parse(toolResults(req).get('p1')!.content);
          previewId = out.routePreviewId;
          expect(out.stops.map((s: { name: string }) => s.name)).toEqual(['Palm Pantry (synthetic)']);
          expect(out.stops[0].arrive).toMatch(/^10:[3-5]\d$/);
          return answer({
            routePreviewId: previewId,
            summary: 'A short walk to the dates stall.',
            stopNotes: [
              { branchId: w.dates.branchId, note: 'Try the Khalas dates.' },
              { branchId: w.dates.branchId, note: 'duplicate' },
              { branchId: w.crafts.branchId, note: 'not a stop of this route' },
            ],
            followUps: ['Add crafts?'],
          });
        },
      );
      const c = await guest();
      const res = await c.post('/v1/routes/assistant', {
        regionId: w.region.id,
        start: LIWA.festival,
        startsAt: startsAt.toISOString(),
        prompt: 'Two hours on foot, only dates, no shopping',
        locale: 'en',
      });
      expect(res.status).toBe(200);
      const d = res.body.data;
      expect(d.route.id).toBe(previewId);
      expect(d.route.stops.map((s: { branchId: string }) => s.branchId)).toEqual([w.dates.branchId]);
      expect(d.understood).toEqual({
        startsAt: new Date(startsAt.getTime() + 30 * 60_000).toISOString(),
        availableMinutes: 120,
        interests: ['dates'],
        budgetMinor: 0,
        travelMode: 'WALKING',
        maxStops: 2,
      });
      expect(d.summary).toBe('A short walk to the dates stall.');
      expect(d.stopNotes).toEqual([{ branchId: w.dates.branchId, note: 'Try the Khalas dates.' }]);
      expect(d.followUps).toEqual(['Add crafts?']);
      expect(requests[0].answerSchema).toMatchObject({ required: ['routePreviewId', 'summary', 'stopNotes', 'followUps'] });
      expect(requests[0].messages[1].content).toContain('Task: plan a route');
    });

    it('returns route null with the explanation when the model plans nothing', async () => {
      const w = await world();
      script(answer({ routePreviewId: null, summary: 'I can only plan visits in Liwa.', stopNotes: [], followUps: [] }));
      const c = await guest();
      const res = await c.post('/v1/routes/assistant', { regionId: w.region.id, start: LIWA.festival, prompt: 'Book me a flight' });
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ route: null, understood: null, summary: 'I can only plan visits in Liwa.', stopNotes: [] });
    });

    it('keeps "nothing fits" honest: an explicit null shows no route but keeps the tried preferences; an unknown id falls back', async () => {
      const w = await world();
      await openAllDay(w);
      const plan = () => toolTurn(toolUse('p1', 'plan_route', { availableMinutes: 60, interests: ['dates'], budgetAed: null, travelMode: 'DRIVING', maxStops: null, startInMinutes: null }));
      script(plan(), answer({ routePreviewId: null, summary: 'Nothing fits that window.', stopNotes: [{ branchId: w.dates.branchId, note: 'x' }], followUps: [] }));
      const c = await guest();
      const none = await c.post('/v1/routes/assistant', { regionId: w.region.id, start: LIWA.festival, prompt: 'One hour, dates' });
      expect(none.status).toBe(200);
      expect(none.body.data).toMatchObject({ route: null, summary: 'Nothing fits that window.', stopNotes: [] });
      expect(none.body.data.understood).toMatchObject({ availableMinutes: 60, interests: ['dates'], travelMode: 'DRIVING' });

      jest.restoreAllMocks();
      script(plan(), answer({ routePreviewId: '00000000-0000-4000-8000-00000000beef', summary: 'Here you go.', stopNotes: [], followUps: [] }));
      const fallback = await c.post('/v1/routes/assistant', { regionId: w.region.id, start: LIWA.festival, prompt: 'One hour, dates' });
      expect(fallback.status).toBe(200);
      expect(fallback.body.data.route.stops.map((s: { branchId: string }) => s.branchId)).toEqual([w.dates.branchId]);
    });

    it('404s an unknown region without calling the model', async () => {
      const spy = script();
      const c = await guest();
      const res = await c.post('/v1/routes/assistant', { regionId: '00000000-0000-4000-8000-000000000999', start: LIWA.festival, prompt: 'hi' });
      expect(res.status).toBe(404);
      expect(spy).toHaveLength(0);
    });
  });

  describe('A10 feature flags', () => {
    it('tells clients which AI features to offer, public and briefly cached, booleans only', async () => {
      const env = t.app.get(AppConfig).env;
      const saved = { external: env.EXTERNAL_EFFECTS_ENABLED, drafts: env.AI_DRAFT_PROVIDER, limit: env.AI_GUIDE_DAILY_LIMIT };
      try {
        const res = await t.client().get('/v1/features');
        expect(res.status).toBe(200);
        expect(res.headers['cache-control']).toBe('public, max-age=30');
        expect(res.body).toEqual({ data: { aiGuide: true, aiDrafts: false, voice: false } });
        expect(contractProblems('FeatureFlags', res.body.data)).toEqual([]);
        env.AI_DRAFT_PROVIDER = 'anthropic';
        expect((await t.client().get('/v1/features')).body.data).toEqual({ aiGuide: true, aiDrafts: true, voice: false });
        // The external-effects kill switch and an exhausted daily budget switch the guide off.
        env.AI_GUIDE_DAILY_LIMIT = 0;
        expect((await t.client().get('/v1/features')).body.data.aiGuide).toBe(false);
        env.AI_GUIDE_DAILY_LIMIT = saved.limit;
        env.EXTERNAL_EFFECTS_ENABLED = false;
        expect((await t.client().get('/v1/features')).body.data).toEqual({ aiGuide: false, aiDrafts: false, voice: false });
      } finally {
        env.EXTERNAL_EFFECTS_ENABLED = saved.external;
        env.AI_DRAFT_PROVIDER = saved.drafts;
        env.AI_GUIDE_DAILY_LIMIT = saved.limit;
      }
    });
  });
});
