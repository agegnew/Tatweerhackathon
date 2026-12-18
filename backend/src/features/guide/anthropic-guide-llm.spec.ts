import Anthropic from '@anthropic-ai/sdk';
import { DomainError } from '../../core/http/errors';
import { AnthropicGuideLlm, GuideMessagesClient } from './anthropic-guide-llm';
import { GuideLlmRequest } from './guide-llm';
import { CHAT_ANSWER_SCHEMA, GUIDE_SYSTEM_PROMPT } from './guide-prompt';
import { GUIDE_TOOLS } from './guide-tools';

function fakeClient(create: jest.Mock): GuideMessagesClient {
  return { beta: { messages: { create } } } as unknown as GuideMessagesClient;
}

const request = (over: Partial<GuideLlmRequest> = {}): GuideLlmRequest => ({
  system: GUIDE_SYSTEM_PROMPT,
  tools: GUIDE_TOOLS,
  messages: [
    { role: 'user' as const, content: 'Where can I buy dates?' },
    { role: 'system' as const, content: 'Request context' },
  ],
  answerSchema: CHAT_ANSWER_SCHEMA as unknown as Record<string, unknown>,
  toolChoice: 'auto',
  deadlineAt: Date.now() + 75_000,
  ...over,
});

describe('Liwa Guide Anthropic adapter', () => {
  it('sends the cached system prompt, strict tools, the answer schema, effort and default fallbacks; never a thinking config', async () => {
    const content = [{ type: 'tool_use', id: 't1', name: 'search_places', input: { query: 'dates' } }];
    const create = jest.fn().mockResolvedValue({
      model: 'claude-opus-5-5',
      stop_reason: 'tool_use',
      content,
      usage: { input_tokens: 120, output_tokens: 30, cache_read_input_tokens: 2800 },
    });
    const req = request();
    const turn = await new AnthropicGuideLlm('claude-opus-5-5', 45000, 'low', fakeClient(create)).complete(req);
    expect(turn).toEqual({ stopReason: 'tool_use', content, model: 'claude-opus-5-5', usage: { inputTokens: 120, outputTokens: 30, cacheReadTokens: 2800 } });
    const params = create.mock.calls[0][0];
    expect(params).toMatchObject({
      model: 'claude-opus-5-5',
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low', format: { type: 'json_schema', schema: CHAT_ANSWER_SCHEMA } },
      system: [{ type: 'text', text: GUIDE_SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
      tool_choice: { type: 'auto' },
      messages: req.messages,
    });
    expect(params.tools).toBe(GUIDE_TOOLS);
    expect(params).not.toHaveProperty('thinking');
    // Per-call options: two attempts that both fit in the 75 s request deadline.
    const opts = create.mock.calls[0][1];
    expect(opts.maxRetries).toBe(1);
    expect(opts.timeout).toBeGreaterThan(37_000);
    expect(opts.timeout).toBeLessThanOrEqual(37_500);
  });

  it('forces a final answer with tool_choice none and cuts the timeout to the request deadline', async () => {
    const create = jest.fn().mockResolvedValue({ model: 'm', stop_reason: 'end_turn', content: [], usage: { input_tokens: 1, output_tokens: 1 } });
    await new AnthropicGuideLlm('m', 45000, 'low', fakeClient(create)).complete(request({ toolChoice: 'none', deadlineAt: Date.now() + 20_000 }));
    expect(create.mock.calls[0][0].tool_choice).toEqual({ type: 'none' });
    const opts = create.mock.calls[0][1];
    expect(opts.timeout).toBeLessThanOrEqual(20_000);
    expect(opts.timeout).toBeGreaterThan(15_000);
    expect(opts.maxRetries).toBe(0);
  });

  it('uses the model a request names (voice turns) instead of its own', async () => {
    const create = jest.fn().mockResolvedValue({ model: 'fast', stop_reason: 'end_turn', content: [], usage: { input_tokens: 1, output_tokens: 1 } });
    await new AnthropicGuideLlm('slow', 45000, 'low', fakeClient(create)).complete(request({ model: 'fast' }));
    expect(create.mock.calls[0][0].model).toBe('fast');
  });

  it('does not call the provider once the request deadline has passed', async () => {
    const create = jest.fn();
    const err = (await new AnthropicGuideLlm('m', 45000, 'low', fakeClient(create))
      .complete(request({ deadlineAt: Date.now() + 1000 }))
      .catch((e: unknown) => e)) as DomainError;
    expect([err.status, err.code]).toEqual([503, 'AI_GUIDE_UNAVAILABLE']);
    expect(create).not.toHaveBeenCalled();
  });

  it('declares strict tools whose schemas the API accepts (no optional fields, closed objects)', () => {
    for (const tool of GUIDE_TOOLS) {
      expect(tool).toMatchObject({ strict: true, input_schema: { type: 'object', additionalProperties: false } });
      const schema = tool.input_schema as { properties?: Record<string, unknown>; required?: string[] };
      expect([...(schema.required ?? [])].sort()).toEqual(Object.keys(schema.properties ?? {}).sort());
    }
  });

  it('maps provider failures to a retryable 503 AI_GUIDE_UNAVAILABLE without leaking the error', async () => {
    const failures = [
      new Anthropic.RateLimitError(429, { type: 'error' }, 'rate limited', new Headers()),
      new Anthropic.AuthenticationError(401, { type: 'error' }, 'bad key sk-ant-secret', new Headers()),
      new Anthropic.APIConnectionTimeoutError(),
      new Error('socket hang up'),
    ];
    for (const failure of failures) {
      const create = jest.fn().mockRejectedValue(failure);
      const err = (await new AnthropicGuideLlm('m', 45000, 'low', fakeClient(create)).complete(request()).catch((e: unknown) => e)) as DomainError;
      expect(err).toBeInstanceOf(DomainError);
      expect([err.status, err.code]).toEqual([503, 'AI_GUIDE_UNAVAILABLE']);
      expect(err.message).not.toContain('sk-ant');
    }
  });
});
