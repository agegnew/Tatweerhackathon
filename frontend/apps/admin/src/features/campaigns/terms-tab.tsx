'use client';

// Terms tab (admin-programs §2.4): a read-only summary of the latest version: the rule sentence visitors get,
// fulfillment, and the cost limits. "Edit terms" opens the builder as a sheet.
import type { Campaign } from '@liwa/api-client';
import { useFormat, useStatusLabel, useT } from '@liwa/i18n';
import { Button, Card, Notice } from '@liwa/ui';
import { IconPencil } from '@liwa/ui/icons';
import { useWhen } from '@/core/format';
import u from '@/core/ui/admin.module.css';
import { SimulatedBadge } from '@/features/programs';
import { campaignsCopy } from './copy';
import { isClosed } from './terms';

export function TermsTab({ campaign: c, onEdit, otherCosts }: { campaign: Campaign; onEdit?: () => void; otherCosts: number | null }) {
  const t = useT(campaignsCopy);
  const f = useFormat();
  const w = useWhen();
  const status = useStatusLabel();
  const r = c.rules;
  const p = c.fulfillmentPlan;
  const k = c.costPolicy;
  const notSet = <span className={u.muted}>{t('terms.notSet')}</span>;
  const rule =
    r && c.priceMinor !== undefined
      ? t('builder.rule', {
          items: r.itemCount,
          shops: r.minimumDistinctBusinesses === r.maximumDistinctBusinesses ? String(r.minimumDistinctBusinesses) : t('builder.shopsRange', { min: r.minimumDistinctBusinesses, max: r.maximumDistinctBusinesses }),
          perSku: r.maximumPerSku,
          price: f.money(c.priceMinor),
        })
      : null;
  return (
    <div className={u.stackLoose}>
      {isClosed(c.status) && <Notice tone="neutral">{t('terms.ended', { status: status('Campaign', c.status).toLowerCase() })}</Notice>}
      <Card as="section" pad aria-label={t('terms.rule')}>
        <div className={u.spread}>
          <h3 className={u.h3}>{t('terms.rule')}</h3>
          {onEdit && (
            <Button variant="secondary" iconStart={<IconPencil size={18} />} onClick={onEdit}>
              {t('terms.editTerms')}
            </Button>
          )}
        </div>
        <p className={u.quote}>{rule ?? t('builder.ruleIncomplete')}</p>
        <dl className={u.facts}>
          <div className={u.fact}>
            <dt>{t('terms.price')}</dt>
            <dd className={u.tabular}>{c.priceMinor !== undefined ? <bdi>{f.money(c.priceMinor)}</bdi> : notSet}</dd>
          </div>
          <div className={u.fact}>
            <dt>{t('terms.window')}</dt>
            <dd>{t('window', { start: w.whenZoned(c.startsAt), end: w.whenZoned(c.endsAt) })}</dd>
          </div>
          <div className={u.fact}>
            <dt>{t('terms.boxes')}</dt>
            <dd className={u.tabular}>{r ? f.number(r.maxBoxes) : notSet}</dd>
          </div>
          <div className={u.fact}>
            <dt>{t('terms.promotions')}</dt>
            <dd>{r ? (r.allowOtherPromotions ? t('terms.combinable') : t('terms.notCombinable')) : notSet}</dd>
          </div>
        </dl>
      </Card>
      <Card as="section" pad aria-label={t('terms.fulfillment')}>
        <div className={u.spread}>
          <h3 className={u.h3}>{t('terms.fulfillment')}</h3>
          {p && <SimulatedBadge />}
        </div>
        {!p ? (
          <p className={`${u.small} ${u.muted}`}>{t('terms.notSet')}</p>
        ) : (
          <dl className={u.facts}>
            <div className={u.fact}>
              <dt>{t('builder.mode')}</dt>
              <dd>{t(`modeLong.${p.mode}`)}</dd>
            </div>
            <div className={u.fact}>
              <dt>{t('terms.operator')}</dt>
              <dd>{p.operatorName}</dd>
            </div>
            <div className={u.fact}>
              <dt>{t('terms.instructions')}</dt>
              <dd>{p.customerInstructions || t('terms.none')}</dd>
            </div>
            <div className={u.fact}>
              <dt>{t('terms.coverage')}</dt>
              <dd>{p.coverage.length > 0 ? f.list(p.coverage) : t('terms.none')}</dd>
            </div>
            <div className={u.fact}>
              <dt>{t('terms.delivery')}</dt>
              <dd className={u.tabular}>
                <bdi>{f.money(p.deliveryMinor)}</bdi>
              </dd>
            </div>
            <div className={u.fact}>
              <dt>{t('terms.cutoff')}</dt>
              <dd>{p.cutoffAt ? w.whenZoned(p.cutoffAt) : t('terms.noCutoff')}</dd>
            </div>
          </dl>
        )}
      </Card>
      <Card as="section" pad aria-label={t('terms.costs')}>
        <h3 className={u.h3}>{t('terms.costs')}</h3>
        {!k ? (
          <p className={`${u.small} ${u.muted}`}>{t('terms.notSet')}</p>
        ) : (
          <dl className={u.facts}>
            {(
              [
                ['builder.packaging', k.packagingUpperBoundMinor],
                ['builder.costDelivery', k.deliveryUpperBoundMinor],
                ['builder.providerFee', k.providerFeeUpperBoundMinor],
                ['builder.other', k.otherCostUpperBoundMinor],
                ['builder.reserve', k.reserveMinor],
              ] as const
            ).map(([label, value]) => (
              <div key={label} className={u.fact}>
                <dt>{t(label)}</dt>
                <dd className={u.tabular}>
                  <bdi>{f.money(value)}</bdi>
                </dd>
              </div>
            ))}
            {otherCosts !== null && (
              <div className={u.fact}>
                <dt>
                  <strong>{t('terms.costTotal')}</strong>
                </dt>
                <dd className={u.tabular}>
                  <bdi>{f.money(otherCosts)}</bdi>
                </dd>
              </div>
            )}
          </dl>
        )}
      </Card>
    </div>
  );
}
