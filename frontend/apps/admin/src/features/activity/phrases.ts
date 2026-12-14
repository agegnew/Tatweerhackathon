// actionPhrase(action, detail): the activity sentence for an audit entry (Appendix B).
import { lookup, translate, type Locale } from '@liwa/i18n';
import type { AuditEvent } from '@liwa/api-client';
import { humanize } from '@/core/domain';
import { activityCopy } from './copy';

// Copy keys can't contain '.', so 'business.suspended' is stored as 'phrase.business:suspended'.
const k = (key: string) => (key.startsWith('phrase.') ? `phrase.${key.slice('phrase.'.length).replace(/\./g, ':')}` : key);
const tr = (locale: Locale, key: string, vars?: Record<string, string | number>) => translate([activityCopy], locale, k(key), vars);
const has = (key: string) => lookup(activityCopy.en, k(key)) !== undefined;

export function actionPhrase(entry: Pick<AuditEvent, 'action' | 'detail' | 'resourceType'>, locale: Locale): string {
  const { action } = entry;
  const detail = (entry.detail ?? {}) as Record<string, unknown>;
  const str = (k: string) => (typeof detail[k] === 'string' ? (detail[k] as string) : undefined);

  if (action === 'business.verification.decided') {
    const d = str('decision');
    return d && has(`phrase.${action}.${d}`) ? tr(locale, `phrase.${action}.${d}`) : tr(locale, `phrase.${action}`);
  }
  if (action === 'moderation.decided') {
    const a = str('action');
    const rt = (str('resourceType') ?? '').toLowerCase();
    const type = has(`type.${rt}`) ? tr(locale, `type.${rt}`) : humanize(rt || 'content').toLowerCase();
    return a && has(`phrase.${action}.${a}`) ? tr(locale, `phrase.${action}.${a}`, { type }) : tr(locale, `phrase.${action}`);
  }
  if (action === 'challenge.published') {
    return tr(locale, `phrase.${action}`, { version: String(detail.version ?? 1) });
  }
  if (has(`phrase.${action}`)) return tr(locale, `phrase.${action}`);
  if (action.startsWith('campaign.')) return tr(locale, 'phrase.campaign', { rest: humanize(action.slice('campaign.'.length)).toLowerCase() });
  return humanize(action);
}

/** The area an entry belongs to, for its icon. */
export function areaOf(entry: Pick<AuditEvent, 'action' | 'resourceType'>): 'business' | 'moderation' | 'help' | 'event' | 'challenge' | 'money' | 'stamp' | 'other' {
  const a = entry.action;
  if (a.startsWith('business.') || a.startsWith('media.')) return 'business';
  if (a.startsWith('moderation.')) return 'moderation';
  if (a.startsWith('support_case.')) return 'help';
  if (a.startsWith('event.')) return 'event';
  if (a.startsWith('challenge.') || a.startsWith('reward.') || a.startsWith('campaign.')) return 'challenge';
  if (a.startsWith('payment.') || a.startsWith('refund.') || a.startsWith('checkout.') || a.startsWith('order.') || a.startsWith('reconciliation.')) return 'money';
  if (a.startsWith('visit.') || a.startsWith('experience.')) return 'stamp';
  return 'other';
}
