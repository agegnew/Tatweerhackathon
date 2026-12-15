'use client';

// Campaign error → plain words (admin-programs §3.3 and §3.4). Codes and details only, never the English message text.
// Unknown errors return null so the caller falls back to the shared ErrorState (with its reference).
import type { ReactNode } from 'react';
import { isApiError, type ApiErrorDetail } from '@liwa/api-client';
import { useFormat, useT } from '@liwa/i18n';
import { Button, ErrorState, Notice } from '@liwa/ui';
import type { NameOf } from '@/features/programs';
import { campaignsCopy } from './copy';
import type { TermsGroup } from './terms';

export interface Described {
  title: string;
  lines?: string[];
  /** 412: the screen should offer a reload. */
  reload?: boolean;
}

const str = (v: unknown) => (typeof v === 'string' ? v : '');
const num = (v: unknown) => (typeof v === 'number' ? v : 0);
const ids = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

export function useCampaignErrors(nameOf: NameOf) {
  const t = useT(campaignsCopy);
  const f = useFormat();
  const statusWord = (s: string) => (['DRAFT', 'INVITING', 'READY', 'PUBLISHED', 'PAUSED', 'ENDED', 'CANCELLED'].includes(s) ? t(`status.${s as 'DRAFT'}`) : s);
  const names = (list: string[]) => f.list(list.map((id) => nameOf(id).text));
  const groups = (fields: string[]) =>
    f.list(fields.map((x) => (['priceMinor', 'rules', 'fulfillmentPlan', 'costPolicy'].includes(x) ? t(`errors.fields.${x as TermsGroup}`) : x)));
  const modeWord = (m: string) => (['HUB_PICKUP', 'HUB_DELIVERY', 'SPLIT_SHIPPING'].includes(m) ? t(`modeLong.${m as 'HUB_PICKUP'}`) : m);

  function gate(d: ApiErrorDetail): string | null {
    switch (d.gate) {
      case 'KIND':
        return t('errors.gate.KIND');
      case 'TERMS':
        return t('errors.gate.TERMS', { fields: groups(ids(d.fields)) });
      case 'WINDOW':
        return t('errors.gate.WINDOW');
      case 'ACCEPTANCES':
        if (d.reason === 'PENDING') return t('errors.gate.PENDING', { names: names(ids(d.businessIds)) });
        if (d.reason === 'BUSINESS_NOT_OPERATIONAL') return t('errors.gate.BUSINESS_NOT_OPERATIONAL', { names: names(ids(d.businessIds)) });
        if (d.reason === 'BELOW_MINIMUM_BUSINESSES') return t('errors.gate.BELOW_MINIMUM_BUSINESSES', { accepted: num(d.accepted), required: num(d.required) });
        return null;
      case 'OPERATOR':
        return t('errors.gate.OPERATOR', { mode: modeWord(str(d.mode)) });
      case 'ECONOMICS':
        return t('errors.gate.ECONOMICS');
      case 'FUNDING':
        return t('errors.gate.FUNDING', { cost: f.money(num(d.costUpperBoundMinor)), paid: f.money(num(d.priceMinor) + num(d.deliveryMinor)) });
      default:
        return null;
    }
  }

  return (err: unknown): Described | null => {
    if (!isApiError(err)) return null;
    const d0 = err.details[0] ?? {};
    switch (err.code) {
      case 'VERSION_CONFLICT':
        return { title: err.currentVersion ? t('detail.conflict', { version: err.currentVersion }) : t('detail.conflictPlain'), reload: true };
      case 'IF_MATCH_REQUIRED':
      case 'INVALID_IF_MATCH':
        return { title: t('errors.IF_MATCH'), reload: true };
      case 'CAMPAIGN_STATE_CONFLICT':
        return { title: t('errors.CAMPAIGN_STATE_CONFLICT', { status: statusWord(str(d0.status) || str(d0.from)) }) };
      case 'CAMPAIGN_VERSION_IMMUTABLE':
      case 'CAMPAIGN_WINDOW_ENDED':
      case 'CAMPAIGN_KIND_UNSUPPORTED':
      case 'SIMULATION_ONLY':
      case 'DUPLICATE_COMMITMENT':
      case 'OPERATOR_NOT_ELIGIBLE':
      case 'ECONOMICS_NOT_VALIDATED':
      case 'ECONOMICS_INPUTS_CHANGED':
        return { title: t(`errors.${err.code}`) };
      case 'CAMPAIGN_TERMS_INCOMPLETE':
        return { title: t('errors.CAMPAIGN_TERMS_INCOMPLETE', { fields: groups(err.details.map((d) => str(d.field)).filter(Boolean)) }) };
      case 'BUSINESS_NOT_ELIGIBLE': {
        const lines = err.details.map((d) =>
          t('errors.BUSINESS_NOT_ELIGIBLE', {
            name: nameOf(str(d.businessId)).text,
            reason: d.reason === 'NOT_IN_REGION' ? t('errors.NOT_IN_REGION') : t('errors.NOT_VERIFIED'),
          }),
        );
        return { title: lines[0] ?? t('errors.NOT_VERIFIED'), lines: lines.slice(1) };
      }
      case 'INVALID_TRANSITION': {
        const to = str(d0.to);
        return {
          title: t('errors.INVALID_TRANSITION', {
            from: statusWord(str(d0.from)),
            to: to === 'PUBLISHED' || to === 'PAUSED' ? t(`errors.transition.${to}`) : statusWord(to),
          }),
        };
      }
      case 'CAMPAIGN_NOT_READY': {
        const lines = err.details.map(gate).filter((x): x is string => Boolean(x));
        return { title: t('errors.CAMPAIGN_NOT_READY'), lines };
      }
      case 'UNFUNDED_CAMPAIGN': {
        const d = err.details.find((x) => x.gate === 'FUNDING') ?? d0;
        return { title: t('errors.UNFUNDED_CAMPAIGN', { cost: f.money(num(d.costUpperBoundMinor)), paid: f.money(num(d.priceMinor) + num(d.deliveryMinor)) }) };
      }
      default:
        return null;
    }
  };
}

/** A described error as a danger notice (with Reload on 412), else the shared error card. */
export function CampaignError({ error, describe, onReload, onRetry }: { error: unknown; describe: (e: unknown) => Described | null; onReload?: () => void; onRetry?: () => void }): ReactNode {
  const t = useT(campaignsCopy);
  const d = describe(error);
  if (!d) return <ErrorState error={error} onRetry={onRetry} />;
  return (
    <Notice tone="danger" title={d.title} live>
      {d.lines && d.lines.length > 0 && (
        <ul style={{ margin: 0, paddingInlineStart: '1.1rem' }}>
          {d.lines.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      )}
      {d.reload && onReload && (
        <Button variant="secondary" size="s" onClick={onReload} style={{ marginBlockStart: '0.5rem' }}>
          {t('detail.reload')}
        </Button>
      )}
    </Notice>
  );
}
