'use client';

// "Get ready for visitors" (biz-core §3.5): four rows with a tick, one line of help and one action each.
// Shown while the business is DRAFT, REJECTED or PENDING_REVIEW.
import type { ReactNode } from 'react';
import { useT } from '@liwa/i18n';
import { ButtonLink, Skeleton, cx } from '@liwa/ui';
import { IconCheck } from '@liwa/ui/icons';
import { api } from '@/core/api';
import { useBusiness, useBusinessQuery } from '@/core/business';
import p from '@/core/page.module.css';
import { homeCopy } from './copy';
import h from './home.module.css';

/** Row 1 and 2 of the checklist, also used by the review card on the profile page. */
export function setupState(biz: Pick<ReturnType<typeof useBusiness>, 'business' | 'branches'>) {
  const c = biz.business.publicContact ?? {};
  return {
    details: !!biz.business.description?.en?.trim() && !!(c.phone || c.email),
    location: biz.branches.some((b) => b.status === 'ACTIVE'),
  };
}

export function SetupChecklist() {
  const t = useT(homeCopy);
  const biz = useBusiness();
  const { businessId, status, can } = biz;
  const { details, location } = setupState(biz);
  const products = useBusinessQuery(can('products.read') ? ['catalog-any'] : null, async (signal) => {
    const res = await api.get<{ data: unknown[] }>(`/businesses/${businessId}/catalog`, { signal, query: { limit: 1 } });
    return res.data.length > 0;
  });
  const sent = status === 'PENDING_REVIEW' || status === 'VERIFIED';
  const canAddLocation = can('branches.write') && biz.allBranches;
  const doneCount = [details, location, products.data === true, sent].filter(Boolean).length;

  const reviewHint = !details ? t('checklist.reviewNeedsDetails') : !location ? t('checklist.reviewNeedsLocation') : null;

  return (
    <section className={p.card} aria-labelledby="checklist-title">
      <div className={p.stackTight}>
        <h2 id="checklist-title" className={p.cardTitle}>
          {t('checklist.title')}
        </h2>
        <p className={`${p.muted} ${p.small}`}>
          {t('checklist.body')} {t('checklist.progress', { count: doneCount })}
        </p>
      </div>
      <ol className={h.steps}>
        <Step done={details} title={t('checklist.details')} help={t('checklist.detailsHelp')}>
          {!details && (
            <ButtonLink href={`/${businessId}/profile`} variant="secondary" size="s">
              {t('checklist.detailsAction')}
            </ButtonLink>
          )}
        </Step>
        <Step done={location} title={t('checklist.location')} help={t('checklist.locationHelp')}>
          {!location &&
            (canAddLocation ? (
              <ButtonLink href={`/${businessId}/branches?edit=new`} variant="secondary" size="s">
                {t('checklist.locationAction')}
              </ButtonLink>
            ) : (
              <span className={`${p.muted} ${p.small}`}>{t('checklist.locationOwner')}</span>
            ))}
        </Step>
        {can('products.read') && (
          <Step
            done={products.data === true}
            loading={products.loading}
            title={t('checklist.products')}
            help={products.error ? t('checklist.checkFailed') : t('checklist.productsHelp')}
          >
            {products.data === false && can('products.write') && (
              <ButtonLink href={`/${businessId}/catalog`} variant="secondary" size="s">
                {t('checklist.productsAction')}
              </ButtonLink>
            )}
          </Step>
        )}
        <Step done={sent} title={t('checklist.review')} help={t('checklist.reviewHelp')}>
          {sent ? (
            <ButtonLink href={`/${businessId}/profile#review`} variant="ghost" size="s">
              {t('checklist.reviewOpen')}
            </ButtonLink>
          ) : !can('business.verification.submit') ? (
            <span className={`${p.muted} ${p.small}`}>{t('checklist.reviewOwnerOnly')}</span>
          ) : reviewHint ? (
            <span className={`${p.muted} ${p.small}`}>{reviewHint}</span>
          ) : (
            <ButtonLink href={`/${businessId}/profile#review`} variant="primary" size="m">
              {t('checklist.reviewAction')}
            </ButtonLink>
          )}
        </Step>
      </ol>
    </section>
  );
}

function Step({ done, loading, title, help, children }: { done: boolean; loading?: boolean; title: string; help: string; children?: ReactNode }) {
  const t = useT(homeCopy);
  return (
    <li className={h.step}>
      <span className={cx(h.tick, done && h.tickDone)} role="img" aria-label={done ? t('checklist.done') : t('checklist.todo')}>
        {loading ? <Skeleton width={28} height={28} radius={999} /> : <IconCheck size={16} strokeWidth={2.5} />}
      </span>
      <p className={h.stepTitle}>{title}</p>
      <p className={h.stepHelp}>{help}</p>
      {children && <div className={h.stepAction}>{children}</div>}
    </li>
  );
}
