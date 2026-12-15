// Newsletter composer model (biz-engage §3.4.1, §4.4). The server accepts a past `sendAt` silently (G5), so the client
// blocks it. PUSH is never offered (no push endpoints exist; its audience is always 0). Pure: newsletter-form.test.ts.
import type { Newsletter, NewsletterAudience, NewsletterChannel, NewsletterInput } from '../shared/api';
import { DAY, uaeInputToIso, uaeInputToMs } from '../shared/dates';

export const AUDIENCES: readonly NewsletterAudience[] = ['CONSENTED_FOLLOWERS', 'CONSENTED_PREVIOUS_CUSTOMERS', 'CONSENTED_ALL'];
export const CHANNELS: readonly NewsletterChannel[] = ['IN_APP', 'EMAIL', 'SMS'];
export const SUBJECT_MAX = 300;
export const SUBJECT_SOFT = 80;
export const BODY_MAX = 10_000;
export const BODY_SOFT = 600;

export interface NewsletterForm {
  audience: NewsletterAudience | null;
  channel: NewsletterChannel;
  subject: string;
  body: string;
  when: 'now' | 'schedule';
  sendAt: string;
}

export type NewsletterField = 'audience' | 'subject' | 'body' | 'sendAt';
export type NewsletterErrorKey = 'audience' | 'subject' | 'subjectLong' | 'body' | 'bodyLong' | 'sendAt' | 'sendAtPast' | 'sendAtFar';
export type NewsletterErrors = Partial<Record<NewsletterField, NewsletterErrorKey>>;

export function emptyNewsletterForm(): NewsletterForm {
  return { audience: null, channel: 'IN_APP', subject: '', body: '', when: 'now', sendAt: '' };
}

/** "Copy into a new message": same audience, channel and text; sent now unless the merchant schedules it. */
export function copyNewsletterForm(n: Newsletter): NewsletterForm {
  return {
    audience: n.audience,
    channel: n.channel === 'PUSH' ? 'IN_APP' : n.channel,
    subject: n.subject,
    body: n.body,
    when: 'now',
    sendAt: '',
  };
}

export function validateNewsletter(form: NewsletterForm, now: number): { errors: NewsletterErrors; input: NewsletterInput | null } {
  const errors: NewsletterErrors = {};
  const subject = form.subject.trim();
  const body = form.body.trim();
  if (!form.audience) errors.audience = 'audience';
  if (!subject) errors.subject = 'subject';
  else if (subject.length > SUBJECT_MAX) errors.subject = 'subjectLong';
  if (!body) errors.body = 'body';
  else if (body.length > BODY_MAX) errors.body = 'bodyLong';
  let sendAt: string | undefined;
  if (form.when === 'schedule') {
    const ms = uaeInputToMs(form.sendAt);
    if (ms === null) errors.sendAt = 'sendAt';
    else if (ms <= now + 60_000) errors.sendAt = 'sendAtPast';
    else if (ms > now + 366 * DAY) errors.sendAt = 'sendAtFar';
    else sendAt = uaeInputToIso(form.sendAt)!;
  }
  if (Object.keys(errors).length) return { errors, input: null };
  const input: NewsletterInput = { channel: form.channel, subject, body, audience: form.audience! };
  if (sendAt) input.sendAt = sendAt;
  return { errors, input };
}

/** Same message as an existing draft (then the draft is reused instead of creating another). */
export function sameMessage(n: Newsletter, input: NewsletterInput): boolean {
  const sendAt = (v?: string) => (v ? Date.parse(v) : null);
  return (
    n.channel === input.channel &&
    n.audience === input.audience &&
    n.subject === input.subject &&
    n.body === input.body &&
    sendAt(n.sendAt) === sendAt(input.sendAt)
  );
}
