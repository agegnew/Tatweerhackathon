import { placeCall } from './twilio';

const account = { accountSid: 'AC00000000000000000000000000000000', authToken: 'token', from: '+17372508034' };
const TRIAL = 'Invalid or disallowed parameters provided - trial accounts have limited parameter access, upgrade your account';

function fakeFetch(answers: Array<{ status: number; body: unknown }>) {
  const sent: Array<Record<string, string>> = [];
  const doFetch = (async (_url: string, init: { body: URLSearchParams }) => {
    sent.push(Object.fromEntries(init.body.entries()));
    const next = answers.shift()!;
    return new Response(JSON.stringify(next.body), { status: next.status, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;
  return { sent, doFetch };
}

describe('placeCall', () => {
  it('asks for a ring time and time limit on a full account', async () => {
    const { sent, doFetch } = fakeFetch([{ status: 201, body: { sid: 'CA1' } }]);
    await expect(placeCall(account, '+971500000001', 'https://x.test/script', doFetch)).resolves.toEqual({ ok: true, sid: 'CA1' });
    expect(sent).toEqual([{ To: '+971500000001', From: account.from, Url: 'https://x.test/script', Method: 'POST', Timeout: '30', TimeLimit: '90' }]);
  });

  it('on a trial account, calls again with To, From and Url only (Method is refused too)', async () => {
    const { sent, doFetch } = fakeFetch([
      { status: 400, body: { code: 0, message: TRIAL } },
      { status: 201, body: { sid: 'CA2' } },
    ]);
    await expect(placeCall(account, '+971500000001', 'https://x.test/script', doFetch)).resolves.toEqual({ ok: true, sid: 'CA2' });
    expect(sent[1]).toEqual({ To: '+971500000001', From: account.from, Url: 'https://x.test/script' });
  });

  it('does not retry other refusals', async () => {
    const { sent, doFetch } = fakeFetch([{ status: 400, body: { code: 21219, message: 'unverified' } }]);
    const out = await placeCall(account, '+971500000001', 'https://x.test/script', doFetch);
    expect(out.ok).toBe(false);
    expect(sent).toHaveLength(1);
  });
});
