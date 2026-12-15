'use client';

// /admin/[regionId]/newsletter (FE-031 admin half): the region's newsletters with their status and audience size.
// The list refreshes every 10 s while one is scheduled or sending. Drafts: Review & send or Discard; scheduled or
// sending: Cancel sending. Create, list and cancel need region.marketing.manage; sending needs region.marketing.send.
import { useRef, useState } from 'react';
import type { Newsletter } from '@liwa/api-client';
import { pickText, useT } from '@liwa/i18n';
import { Button, ButtonLink, ConfirmSheet, EmptyState, ErrorState, PageHeader, StatusChip } from '@liwa/ui';
import { IconMail, IconPlus } from '@liwa/ui/icons';
import { adminPath, api, isNotFound, newIdempotencyKey, seg } from '@/core/api';
import { coreCopy } from '@/core/copy';
import { useWhen } from '@/core/format';
import { useRegion } from '@/core/region';
import { ListLoading, LoadMore, useReferenceToast } from '@/core/ui/bits';
import u from '@/core/ui/admin.module.css';
import { useList } from '@/core/use-query';
import { NoAccess, isForbidden } from '@/features/programs';
import { newsletterCopy } from './copy';
import { ReviewSheet } from './review';
import s from './newsletter.module.css';

export function NewsletterPage() {
  const { can } = useRegion();
  if (!can('region.marketing.manage')) return <NoAccess section="nav.newsletter" needs={['region.marketing.manage']} />;
  return <NewsletterList />;
}

function NewsletterList() {
  const t = useT(newsletterCopy);
  const core = useT(coreCopy);
  const w = useWhen();
  const { regionId, region } = useRegion();
  const regionName = pickText(region?.name, w.locale).text;
  const [active, setActive] = useState(false);
  const list = useList<Newsletter>(
    `newsletters:${regionId}`,
    (cursor, signal) => api.get<{ data: Newsletter[]; page?: { nextCursor: string | null } }>(adminPath(regionId, 'newsletters'), { query: { limit: 20, cursor }, signal }),
    { fresh: active, pollMs: 10_000 },
  );
  const items = list.data ?? [];
  const anyActive = items.some((n) => n.status === 'SCHEDULED' || n.status === 'SENDING');
  if (anyActive !== active) setActive(anyActive);
  const [review, setReview] = useState<Newsletter | null>(null);

  if (list.error && !list.data && isForbidden(list.error)) return <NoAccess section="nav.newsletter" needs={['region.marketing.manage']} />;

  const newLink = (block?: boolean) => (
    <ButtonLink href={`/${regionId}/newsletter/new`} variant="primary" size={block ? 'l' : 'm'} block={block} iconStart={<IconPlus size={18} />}>
      {t('new')}
    </ButtonLink>
  );
  return (
    <div className={u.page}>
      <PageHeader title={core('nav.newsletter')} subtitle={t('subtitle', { region: regionName })} actions={items.length > 0 ? <span className={u.desktopOnly}>{newLink()}</span> : undefined} />
      {list.error && !list.data ? (
        <ErrorState error={list.error} onRetry={list.reload} />
      ) : list.loading ? (
        <ListLoading count={3} height={112} />
      ) : items.length === 0 ? (
        <EmptyState icon={<IconMail size={26} />} title={t('empty')} body={t('emptyBody', { region: regionName })} action={newLink()} />
      ) : (
        <>
          <ul className={u.list} aria-busy={list.refreshing || undefined}>
            {items.map((n) => (
              <NewsletterRow key={n.id} n={n} onReview={() => setReview(n)} onChanged={(next) => list.setItems((all) => all.map((x) => (x.id === next.id ? next : x)))} onStale={list.reload} />
            ))}
          </ul>
          <LoadMore hasMore={!!list.nextCursor} loading={list.loadingMore} error={list.moreError} onLoad={list.loadMore} />
        </>
      )}
      {items.length > 0 && (
        <div className={u.actionBar} data-action-bar>
          {newLink(true)}
        </div>
      )}
      <ReviewSheet
        newsletter={review}
        onClose={() => setReview(null)}
        onDone={(next, outcome) => {
          if (outcome !== 'stale') setReview(null);
          if (next && outcome === 'sent') list.setItems((all) => all.map((x) => (x.id === next.id ? next : x)));
          list.reload();
        }}
      />
    </div>
  );
}

function NewsletterRow({ n, onReview, onChanged, onStale }: { n: Newsletter; onReview: () => void; onChanged: (n: Newsletter) => void; onStale: () => void }) {
  const t = useT(newsletterCopy);
  const w = useWhen();
  const { regionId } = useRegion();
  const toastRef = useReferenceToast();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const key = useRef<string | null>(null);
  const draft = n.status === 'DRAFT';
  const live = n.status === 'SCHEDULED' || n.status === 'SENDING';
  const delivery = (n as Newsletter & { delivery?: { sent: number; failed: number; suppressed: number } }).delivery;

  async function cancel() {
    key.current ??= newIdempotencyKey();
    setBusy(true);
    setError(null);
    try {
      const res = await api.requestMeta<{ data: Newsletter }>('POST', adminPath(regionId, `newsletters/${seg(n.id)}/cancel`), { idempotencyKey: key.current });
      key.current = null;
      onChanged(res.body.data);
      setConfirm(false);
      toastRef(draft ? t('discarded') : t('cancelled'), res.requestId);
    } catch (err) {
      setError(err);
      if (isNotFound(err)) onStale();
    } finally {
      setBusy(false);
    }
  }

  const count = draft || n.status === 'SCHEDULED' ? t('count.can', { count: n.eligibleRecipientCount }) : t('count.recipients', { count: n.eligibleRecipientCount });
  return (
    <li className={`${u.row} ${s.row}`}>
      <div className={u.rowMain}>
        <div className={u.rowTitle}>
          <span className={s.subject}>{n.subject}</span>
          <StatusChip family="Newsletter" value={n.status} size="s" />
        </div>
        <p className={u.rowMeta}>
          <span>{t(`channel.${n.channel}`)}</span>
          <span>{t(`audienceShort.${n.audience}`)}</span>
          <span className={u.tabular}>{count}</span>
        </p>
        {n.sendAt && live && <p className={u.rowMeta}>{t('scheduledFor', { when: w.whenZoned(n.sendAt) })}</p>}
        {delivery && <p className={`${u.rowMeta} ${u.tabular}`}>{t('delivery', delivery)}</p>}
      </div>
      {(draft || live) && (
        <div className={`${u.rowActions} ${s.rowActions}`}>
          {draft && (
            <Button variant="primary" onClick={onReview}>
              {t('review')}
            </Button>
          )}
          <Button variant="ghost" onClick={() => setConfirm(true)}>
            {draft ? t('discard') : t('cancelSending')}
          </Button>
        </div>
      )}
      <ConfirmSheet
        open={confirm}
        onClose={() => setConfirm(false)}
        title={draft ? t('discardTitle') : t('cancelTitle')}
        body={draft ? t('discardBody') : t('cancelBody')}
        confirmLabel={draft ? t('discardConfirm') : t('cancelConfirm')}
        tone="danger"
        busy={busy}
        onConfirm={() => cancel()}
        error={error !== null ? <ErrorState error={error} /> : undefined}
      />
    </li>
  );
}
