import { DomainError } from '../../core/http/errors';
import { AnthropicMessagesClient, AnthropicTextProvider } from './anthropic-text-provider';
import { buildDraftPrompt, DRAFT_SYSTEM_PROMPT } from './draft-prompt';
import { normalizePhotoDraft, PHOTO_DRAFT_SYSTEM_PROMPT, PHOTO_DRAFT_USER_TEXT } from './photo-draft';

function fakeClient(create: jest.Mock): AnthropicMessagesClient {
  return { beta: { messages: { create } } } as unknown as AnthropicMessagesClient;
}

const prompt = buildDraftPrompt(
  {
    businessName: { en: 'Dates Stall', ar: null },
    name: { en: 'Khalas dates', ar: null },
    description: { en: '', ar: null },
    category: 'DATES',
    attributes: {},
    variants: [{ label: '1 kg box', unit: 'box' }],
  },
  'en',
);

const message = (over: Record<string, unknown>) => ({
  model: 'claude-opus-5-5',
  stop_reason: 'end_turn',
  stop_details: null,
  content: [{ type: 'text', text: '  Khalas dates in a 1 kg box. ' }],
  ...over,
});

async function errorOf(p: Promise<unknown>): Promise<DomainError> {
  try {
    await p;
  } catch (err) {
    return err as DomainError;
  }
  throw new Error('expected a rejection');
}

describe('BE-040 Anthropic text provider adapter', () => {
  it('sends the fixed system rules, low effort and default fallbacks; returns trimmed text and the serving model', async () => {
    const create = jest.fn().mockResolvedValue(message({}));
    const result = await new AnthropicTextProvider('claude-opus-5-5', 30000, fakeClient(create)).draft(prompt);
    expect(result).toEqual({ text: 'Khalas dates in a 1 kg box.', model: 'claude-opus-5-5' });
    const params = create.mock.calls[0][0];
    expect(params).toMatchObject({
      model: 'claude-opus-5-5',
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low' },
      system: DRAFT_SYSTEM_PROMPT,
      messages: [{ role: 'user', content: prompt.user }],
    });
    expect(params).not.toHaveProperty('thinking');
  });

  it('maps a refusal to 422 AI_DRAFT_DECLINED', async () => {
    const create = jest.fn().mockResolvedValue(message({ stop_reason: 'refusal', stop_details: { type: 'refusal', category: null }, content: [] }));
    const err = await errorOf(new AnthropicTextProvider('m', 30000, fakeClient(create)).draft(prompt));
    expect(err).toBeInstanceOf(DomainError);
    expect([err.status, err.code]).toEqual([422, 'AI_DRAFT_DECLINED']);
  });

  it.each([
    ['truncated output', message({ stop_reason: 'max_tokens' })],
    ['empty text', message({ content: [{ type: 'text', text: '   ' }] })],
    ['oversized text', message({ content: [{ type: 'text', text: 'x'.repeat(10001) }] })],
  ])('maps %s to 503 AI_DRAFT_UNAVAILABLE', async (_label, response) => {
    const create = jest.fn().mockResolvedValue(response);
    const err = await errorOf(new AnthropicTextProvider('m', 30000, fakeClient(create)).draft(prompt));
    expect([err.status, err.code]).toEqual([503, 'AI_DRAFT_UNAVAILABLE']);
  });

  it('maps transport and API failures to 503 without leaking the provider error', async () => {
    const create = jest.fn().mockRejectedValue(new Error('connect ECONNREFUSED 1.2.3.4:443'));
    const err = await errorOf(new AnthropicTextProvider('m', 30000, fakeClient(create)).draft(prompt));
    expect([err.status, err.code]).toEqual([503, 'AI_DRAFT_UNAVAILABLE']);
    expect(err.message).not.toContain('ECONNREFUSED');
  });
});

describe('Snap to add: photo reading through the Anthropic adapter', () => {
  const photo = { data: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]), mediaType: 'image/jpeg' as const };
  const parsed = {
    recognized: true,
    nameEn: 'Khalas dates, 1 kg box',
    nameAr: 'تمر خلاص، علبة 1 كغ',
    descriptionEn: 'Soft Khalas dates.',
    descriptionAr: 'تمر خلاص طري.',
    category: 'DATES',
    categoryOther: '',
    unit: 'box',
    priceAed: 45,
  };
  const reply = (over: Record<string, unknown>) => ({
    model: 'claude-opus-5-5',
    stop_reason: 'end_turn',
    stop_details: null,
    content: [{ type: 'text', text: JSON.stringify(parsed) }],
    parsed_output: parsed,
    ...over,
  });
  const parseClient = (parse: jest.Mock) => ({ beta: { messages: { parse } } }) as unknown as AnthropicMessagesClient;

  it('sends the image as base64 with the fixed rules, a JSON schema, low effort and default fallbacks', async () => {
    const parse = jest.fn().mockResolvedValue(reply({}));
    const result = await new AnthropicTextProvider('claude-opus-5-5', 30000, parseClient(parse)).readPhoto(photo);
    expect(result).toEqual({ draft: parsed, model: 'claude-opus-5-5' });
    const params = parse.mock.calls[0][0];
    expect(params).toMatchObject({
      model: 'claude-opus-5-5',
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low', format: { type: 'json_schema' } },
      system: PHOTO_DRAFT_SYSTEM_PROMPT,
    });
    const [image, text] = params.messages[0].content;
    expect(image).toEqual({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: photo.data.toString('base64') } });
    expect(text).toEqual({ type: 'text', text: PHOTO_DRAFT_USER_TEXT });
    expect(Object.keys(params.output_config.format.schema.properties)).toEqual(
      expect.arrayContaining(['recognized', 'nameEn', 'nameAr', 'category', 'unit', 'priceAed']),
    );
  });

  it('maps a refusal to 422 and an unparsed or truncated reply to 503', async () => {
    const refused = jest.fn().mockResolvedValue(reply({ stop_reason: 'refusal', parsed_output: null, content: [] }));
    expect((await errorOf(new AnthropicTextProvider('m', 30000, parseClient(refused)).readPhoto(photo))).code).toBe('AI_DRAFT_DECLINED');
    const unparsed = jest.fn().mockResolvedValue(reply({ parsed_output: null }));
    expect((await errorOf(new AnthropicTextProvider('m', 30000, parseClient(unparsed)).readPhoto(photo))).status).toBe(503);
    const cut = jest.fn().mockResolvedValue(reply({ stop_reason: 'max_tokens' }));
    expect((await errorOf(new AnthropicTextProvider('m', 30000, parseClient(cut)).readPhoto(photo))).status).toBe(503);
    const down = jest.fn().mockRejectedValue(new Error('connect ECONNREFUSED'));
    expect((await errorOf(new AnthropicTextProvider('m', 30000, parseClient(down)).readPhoto(photo))).code).toBe('AI_DRAFT_UNAVAILABLE');
  });
});

describe('normalizePhotoDraft', () => {
  const base = {
    recognized: true,
    nameEn: 'Saffron soap',
    nameAr: 'صابون الزعفران',
    descriptionEn: 'Hand-made.',
    descriptionAr: 'مصنوع يدويا.',
    category: 'SOAP' as const,
    categoryOther: '',
    unit: 'item' as const,
    priceAed: 18.2,
  };
  it('rounds the suggested price to half dirhams and bounds the text', () => {
    expect(normalizePhotoDraft(base).priceMinor).toBe(1800);
    expect(normalizePhotoDraft({ ...base, priceAed: 18.3 }).priceMinor).toBe(1850);
    expect(normalizePhotoDraft({ ...base, priceAed: 0.1 }).priceMinor).toBeNull();
    expect(normalizePhotoDraft({ ...base, priceAed: 250_000 }).priceMinor).toBeNull();
    expect(normalizePhotoDraft({ ...base, priceAed: null }).priceMinor).toBeNull();
    expect(normalizePhotoDraft({ ...base, nameEn: 'x'.repeat(300) }).name.en).toHaveLength(200);
  });
  it('treats a nameless or unrecognized draft as not recognized', () => {
    expect(normalizePhotoDraft({ ...base, nameEn: '   ' }).recognized).toBe(false);
    expect(normalizePhotoDraft({ ...base, recognized: false })).toMatchObject({ recognized: false, priceMinor: null, category: '' });
  });
});
