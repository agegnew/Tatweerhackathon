import { FishAudio } from '../../src/core/integrations/voice/fish-audio';
import { createTestApp, TestApp } from '../support/harness';
import { createUser } from '../support/factories/identity';

/** Talk to Liwa: GET /v1/voice/speech streams Fish Audio MP3; no other voice exists. */
describe('voice speech', () => {
  let t: TestApp;
  let fish: FishAudio;
  let calls: { url: string; body: Record<string, unknown>; model: string | undefined }[];
  beforeAll(async () => {
    t = await createTestApp();
    fish = t.app.get(FishAudio);
  });
  afterAll(async () => {
    await t.close();
  });
  beforeEach(() => {
    calls = [];
    jest.restoreAllMocks();
  });

  const speech = (qs: string) => t.client().get(`/v1/voice/speech?${qs}`);
  const enable = (reply: () => Promise<Response>) => {
    jest.spyOn(fish, 'available', 'get').mockReturnValue(true);
    fish.fetchImpl = (async (url: string, init: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init.body)), model: (init.headers as Record<string, string>).model });
      return reply();
    }) as unknown as typeof fetch;
  };
  const mp3 = () => Promise.resolve(new Response(new Uint8Array([0xff, 0xfb, 0x90, 0x00, 1, 2, 3]), { status: 200 }));

  it('404 without a Fish Audio key, and the feature flag is off', async () => {
    expect((await speech('text=hello')).status).toBe(404);
    expect((await t.client().get('/v1/features')).body.data.voice).toBe(false);
  });

  it('400 for empty or too long text, or an unknown language', async () => {
    enable(mp3);
    expect((await speech('text=')).status).toBe(400);
    expect((await speech(`text=${'a'.repeat(401)}`)).status).toBe(400);
    expect((await speech('text=hi&lang=fr')).status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it('streams audio/mpeg with the voice for the language', async () => {
    enable(mp3);
    const res = await speech(`text=${encodeURIComponent('وين ألقى تمر قريب؟')}&lang=ar`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('audio/mpeg');
    expect(res.headers['cache-control']).toContain('no-store');
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://api.fish.audio/v1/tts');
    expect(calls[0].body).toMatchObject({ text: 'وين ألقى تمر قريب؟', format: 'mp3', reference_id: '44e838fce9994911b881c18d9eede34c' });
    const en = await speech('text=plan%20my%20afternoon');
    expect(en.status).toBe(200);
    expect(calls[1].body.reference_id).toBe('933563129e564b19a115bedd57b7406a');
    expect((await t.client().get('/v1/features')).body.data.voice).toBe(true);
  });

  it('502 when Fish Audio fails or is unreachable', async () => {
    enable(() => Promise.resolve(new Response('busy', { status: 503 })));
    expect((await speech('text=hello')).status).toBe(502);
    enable(() => Promise.reject(new Error('network')));
    expect((await speech('text=hello')).status).toBe(502);
  });

  it('429 over the per-session limit', async () => {
    enable(mp3);
    const c = await t.client().actAs((await createUser(t.db)).id);
    let last = 0;
    for (let i = 0; i < 61; i++) last = (await c.get('/v1/voice/speech?text=hi')).status;
    expect(last).toBe(429);
  });
});
