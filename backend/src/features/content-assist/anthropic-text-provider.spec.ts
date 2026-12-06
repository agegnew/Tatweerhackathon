import { DomainError } from '../../core/http/errors';
import { AnthropicMessagesClient, AnthropicTextProvider } from './anthropic-text-provider';
import { buildDraftPrompt, DRAFT_SYSTEM_PROMPT } from './draft-prompt';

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
