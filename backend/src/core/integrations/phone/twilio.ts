// Twilio Voice: "phone this number and fetch the script from this URL". Ported from Trace (phone/twilio.ts).
// The auth token stays on the server. Webhooks are verified with X-Twilio-Signature.
import { createHmac, timingSafeEqual } from 'node:crypto';

export interface TwilioAccount {
  accountSid: string;
  authToken: string;
  from: string;
}

export type CallOutcome = { ok: true; sid: string } | { ok: false; code: number | null; message: string };

const TIMEOUT_MS = 15_000;
const RING_S = 30;
const TIME_LIMIT_S = 90;
const TRIAL_PARAMS = /trial accounts have limited parameter access/i;

export const escapeXml = (t: string) =>
  t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

/** Twilio's error codes people actually hit, in plain words. */
function explain(code: number | null, fallback: string): string {
  switch (code) {
    case 21219:
      return 'Trial account: verify this number in the Twilio console first.';
    case 21215:
    case 13227:
      return 'Calls to this country are off in Twilio (Geo permissions).';
    case 21211:
      return 'Twilio says this phone number is not valid.';
    case 21210:
    case 21212:
      return 'The Twilio caller number is not usable.';
    case 20003:
    case 20404:
      return 'Twilio refused the account credentials.';
    default:
      return fallback;
  }
}

export async function placeCall(account: TwilioAccount, to: string, url: string, doFetch: typeof fetch = fetch): Promise<CallOutcome> {
  const base = { To: to, From: account.from, Url: url };
  // A trial account refuses every optional parameter, Method included ("limited parameter access"): step down to
  // To, From and Url only. Twilio fetches Url with POST by default, which is what the script webhook expects.
  const tiers = [{ ...base, Method: 'POST', Timeout: String(RING_S), TimeLimit: String(TIME_LIMIT_S) }, base];
  let out: CallOutcome = { ok: false, code: null, message: 'No call attempted.' };
  for (const params of tiers) {
    out = await postCall(account, params, doFetch);
    if (out.ok || !TRIAL_PARAMS.test(out.message)) return out;
  }
  return out;
}

async function postCall(account: TwilioAccount, params: Record<string, string>, doFetch: typeof fetch): Promise<CallOutcome> {
  const url = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(account.accountSid)}/Calls.json`;
  try {
    const res = await doFetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${account.accountSid}:${account.authToken}`).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: new URLSearchParams(params),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const json = (await res.json().catch(() => null)) as { sid?: unknown; code?: unknown; message?: unknown } | null;
    if (res.ok && typeof json?.sid === 'string') return { ok: true, sid: json.sid };
    const code = typeof json?.code === 'number' ? json.code : null;
    const message = typeof json?.message === 'string' ? json.message : `Twilio answered ${res.status}.`;
    return { ok: false, code, message: explain(code, message) };
  } catch {
    return { ok: false, code: null, message: 'Twilio did not answer in time.' };
  }
}

/** X-Twilio-Signature: base64 HMAC-SHA1 of the full URL plus the sorted POST params (name + value). */
export function twilioSignature(authToken: string, url: string, params: Record<string, string>): string {
  const data = Object.keys(params)
    .sort()
    .reduce((acc, k) => acc + k + params[k], url);
  return createHmac('sha1', authToken).update(Buffer.from(data, 'utf8')).digest('base64');
}

export function validTwilioSignature(authToken: string, url: string, params: Record<string, string>, header: string | undefined): boolean {
  if (!header || !authToken) return false;
  const expected = Buffer.from(twilioSignature(authToken, url, params));
  const got = Buffer.from(header);
  return expected.length === got.length && timingSafeEqual(expected, got);
}
