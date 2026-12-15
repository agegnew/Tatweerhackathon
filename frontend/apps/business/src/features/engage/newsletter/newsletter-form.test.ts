import { describe, expect, it } from 'vitest';
import type { Newsletter } from '../shared/api';
import { copyNewsletterForm, emptyNewsletterForm, sameMessage, validateNewsletter } from './newsletter-form';

const NOW = Date.parse('2026-12-15T06:02:00Z'); // 10:02 UAE

describe('newsletter form', () => {
  it('needs an audience, a subject and a message; IN_APP by default and never PUSH', () => {
    const empty = validateNewsletter(emptyNewsletterForm(), NOW);
    expect(empty.errors).toEqual({ audience: 'audience', subject: 'subject', body: 'body' });
    const ok = validateNewsletter({ ...emptyNewsletterForm(), audience: 'CONSENTED_ALL', subject: ' Harvest weekend ', body: 'Fresh Khalas dates.' }, NOW);
    expect(ok.input).toEqual({ channel: 'IN_APP', subject: 'Harvest weekend', body: 'Fresh Khalas dates.', audience: 'CONSENTED_ALL' });
  });

  it('blocks a past or far schedule (the server would accept a past one silently)', () => {
    const base = { ...emptyNewsletterForm(), audience: 'CONSENTED_FOLLOWERS' as const, subject: 's', body: 'b', when: 'schedule' as const };
    expect(validateNewsletter({ ...base, sendAt: '2026-12-15T10:00' }, NOW).errors).toEqual({ sendAt: 'sendAtPast' });
    expect(validateNewsletter({ ...base, sendAt: '2028-01-01T10:00' }, NOW).errors).toEqual({ sendAt: 'sendAtFar' });
    expect(validateNewsletter({ ...base, sendAt: '' }, NOW).errors).toEqual({ sendAt: 'sendAt' });
    expect(validateNewsletter({ ...base, sendAt: '2026-12-16T09:00' }, NOW).input?.sendAt).toBe('2026-12-16T09:00:00+04:00');
  });

  it('copies a message and recognises the same draft', () => {
    const n: Newsletter = { id: 'n1', channel: 'PUSH', subject: 'Hi', body: 'There', audience: 'CONSENTED_ALL', status: 'DRAFT', eligibleRecipientCount: 0 };
    const form = copyNewsletterForm(n);
    expect(form.channel).toBe('IN_APP');
    const input = validateNewsletter(form, NOW).input!;
    expect(sameMessage({ ...n, channel: 'IN_APP' }, input)).toBe(true);
    expect(sameMessage({ ...n, channel: 'IN_APP', sendAt: '2026-12-16T05:00:00.000Z' }, input)).toBe(false);
  });
});
