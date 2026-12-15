'use client';

// /business/[businessId]/newsletter (FE-031 merchant half, biz-engage §3.4): messages to people who said yes, with
// honest counts ("Can reach" while a draft, "targeted" once sending; never "delivered"), polling while a message is on
// its way, and cancel/discard through confirm sheets.
import { useEffect, useState, type ReactNode } from 'react';
import { pickText, useFormat, useLocale, useT } from '@liwa/i18n';
import { Button, ButtonLink, ConfirmSheet, EmptyState, ErrorState, PageHeader, StatusChip, toast } from '@liwa/ui';
import { IconMail, IconPlus } from '@liwa/ui/icons';
import { isForbidden, useIntentKey } from '@/core/api';
import { useBusiness, useBusinessQuery } from '@/core/business';
import p from '@/core/page.module.css';
import { NoAccess } from '@/core/shell/no-access';
import { cancelNewsletter, fetchNewsletters, type Newsletter } from '../shared/api';
import { useClock } from '../shared/clock';
import { engageCopy } from '../shared/copy';
import { codeOf, useProblem, type Problem } from '../shared/errors';
import { iso } from '../shared/numbers';
import { NEWSLETTER_TONE, newsletterNeedsPoll } from '../shared/states';
import { ItemList, ItemRow, ListSkeleton, NotVerifiedNote, ProblemText, sharedStyles as sh } from '../shared/ui';
import { newsletterCopy } from './copy';

const POLL_MS = 10_000;

export function NewsletterPage() {
  const t = useT(newsletterCopy);
  const te = useT(engageCopy);
  const f = useFormat();
  const { locale } = useLocale();
  const biz = useBusiness();
  const now = useClock();
  const canManage = biz.can('marketing.manage');
  const canSend = biz.can('marketing.send');
  const list = useBusinessQuery(canManage ? ['engage', 'newsletters'] : null, (signal) => fetchNewsletters(biz.businessId, { signal }), {
    refetchOnFocus: true,
  });
  const [more, setMore] = useState<{ base: unknown; items: Newsletter[]; cursor: string | null } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [confirm, setConfirm] = useState<{ kind: 'discard' | 'cancel'; item: Newsletter } | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmError, setConfirmError] = useState<Problem | null>(null);
  const problemOf = useProblem();
  const intent = useIntentKey();
  const reload = list.reload;

  const extra = more && more.base === list.data ? more : null;
  const items = list.data ? [...list.data.items, ...(extra?.items ?? []).filter((x) => !list.data!.items.some((y) => y.id === x.id))] : undefined;
  const nextCursor = extra ? extra.cursor : (list.data?.nextCursor ?? null);
  const needsPoll = !!items && now !== null && newsletterNeedsPoll(items, now);

  useEffect(() => {
    if (!needsPoll) return;
    const id = window.setInterval(reload, POLL_MS);
    return () => window.clearInterval(id);
  }, [needsPoll, reload]);

  if (!canManage && !canSend) return <NoAccess kind="section" section="newsletter" />;
  if (!canManage || (list.error && isForbidden(list.error))) {
    // marketing.send alone cannot read the list (the API needs marketing.manage).
    return <NoAccess kind="section" section="newsletter" />;
  }

  const header = <PageHeader title={t('title')} subtitle={t('intro', { business: iso(pickText(biz.business.name, locale).text) })} />;
  if (list.loading || (list.data && now === null)) {
    return (
      <div className={p.list}>
        {header}
        <ListSkeleton label={t('loading')} count={3} height={104} />
      </div>
    );
  }
  if (list.error && !list.data) {
    return (
      <div className={p.list}>
        {header}
        <ErrorState error={list.error} title={t('loadFailed')} onRetry={list.reload} />
      </div>
    );
  }

  async function loadMore() {
    if (!nextCursor || !list.data) return;
    const base = list.data;
    setLoadingMore(true);
    try {
      const page = await fetchNewsletters(biz.businessId, { cursor: nextCursor });
      setMore((prev) => ({ base, items: [...(prev && prev.base === base ? prev.items : []), ...page.items], cursor: page.nextCursor }));
    } catch {
      toast.info(t('loadFailed'));
    } finally {
      setLoadingMore(false);
    }
  }

  async function runConfirm() {
    if (!confirm) return;
    setBusy(true);
    setConfirmError(null);
    try {
      const updated = await cancelNewsletter(biz.businessId, confirm.item.id, intent.keyFor({ cancel: confirm.item.id }));
      intent.reset();
      list.setData((prev) => (prev ? { ...prev, items: prev.items.map((x) => (x.id === updated.id ? updated : x)) } : prev));
      toast.success(confirm.kind === 'discard' ? t('toast.discarded') : t('toast.cancelled'));
      setConfirm(null);
    } catch (err) {
      if (codeOf(err) === 'INVALID_STATE') {
        setConfirmError({ text: t('err.alreadySent') });
        list.reload();
      } else {
        setConfirmError(problemOf(err));
      }
    } finally {
      setBusy(false);
    }
  }

  const rows = items ?? [];
  const newButton = (
    <ButtonLink href={`/${biz.businessId}/newsletter/new`} variant="primary" size="l" iconStart={<IconPlus size={20} />}>
      {t('new')}
    </ButtonLink>
  );

  return (
    <div className={p.list} data-action-bar={rows.length > 0 ? '' : undefined}>
      {header}
      <NotVerifiedNote />
      {rows.length === 0 ? (
        <EmptyState
          icon={<IconMail size={26} />}
          title={t('emptyTitle')}
          body={t('emptyBody')}
          action={
            <ButtonLink href={`/${biz.businessId}/newsletter/new`} variant="primary">
              {t('writeFirst')}
            </ButtonLink>
          }
        />
      ) : (
        <ItemList>
          {rows.map((n) => {
            const status = n.status;
            const channel = n.channel === 'PUSH' ? 'IN_APP' : n.channel;
            const count =
              status === 'DRAFT' || status === 'SCHEDULED'
                ? t('canReach', { count: n.eligibleRecipientCount })
                : status === 'SENDING' || status === 'SENT'
                  ? t('targeted', { count: n.eligibleRecipientCount })
                  : null;
            const label = status === 'SCHEDULED' && n.sendAt ? `${t('status.SCHEDULED')} · ${t('sendsAt', { date: f.dateTime(n.sendAt) })}` : t(`status.${status}`);
            const when = n.sendAt && status !== 'SCHEDULED' && status !== 'DRAFT' ? `${f.dateTime(n.sendAt)} ${te('uae')}` : null;
            const delivery =
              n.delivery && (status === 'SENDING' || status === 'SENT')
                ? t('delivery', { sent: n.delivery.sent, failed: n.delivery.failed, suppressed: n.delivery.suppressed })
                : null;
            const actions: ReactNode[] = [];
            if (status === 'DRAFT') {
              if (canSend) {
                actions.push(
                  <ButtonLink key="review" href={`/${biz.businessId}/newsletter/new?draft=${n.id}`} variant="primary" size="s">
                    {t('action.review')}
                  </ButtonLink>,
                );
              }
              actions.push(
                <Button
                  key="discard"
                  variant="ghost"
                  size="s"
                  onClick={() => {
                    setConfirmError(null);
                    setConfirm({ kind: 'discard', item: n });
                  }}
                >
                  {t('action.discard')}
                </Button>,
              );
            }
            if (status === 'SCHEDULED' || status === 'SENDING') {
              actions.push(
                <Button
                  key="cancel"
                  variant="secondary"
                  size="s"
                  onClick={() => {
                    setConfirmError(null);
                    setConfirm({ kind: 'cancel', item: n });
                  }}
                >
                  {t('action.cancelSending')}
                </Button>,
              );
            }
            if (status === 'SENT' || status === 'CANCELLED') {
              actions.push(
                <ButtonLink key="copy" href={`/${biz.businessId}/newsletter/new?copy=${n.id}`} variant="ghost" size="s">
                  {t('action.copy')}
                </ButtonLink>,
              );
            }
            return (
              <ItemRow
                key={n.id}
                title={n.subject}
                status={<StatusChip tone={NEWSLETTER_TONE[status]} label={label} size="s" />}
                lines={[[t(`channel.${channel}`), t(`audience.${n.audience}`), count].filter(Boolean).join(' · '), when, delivery]}
                actions={actions.length ? actions : undefined}
              />
            );
          })}
        </ItemList>
      )}
      {nextCursor && (
        <div className={sh.inlineRow}>
          <Button variant="secondary" loading={loadingMore} onClick={() => void loadMore()}>
            {te('common.showMore')}
          </Button>
        </div>
      )}

      {rows.length > 0 && <div className={p.actionBar}>{newButton}</div>}

      <ConfirmSheet
        open={confirm !== null}
        onClose={() => setConfirm(null)}
        title={confirm?.kind === 'discard' ? t('discardTitle') : t('cancelTitle')}
        body={confirm?.kind === 'discard' ? t('discardBody') : t('cancelBody')}
        confirmLabel={confirm?.kind === 'discard' ? t('action.discard') : t('cancelConfirm')}
        tone="danger"
        busy={busy}
        error={confirmError ? <ProblemText problem={confirmError} /> : undefined}
        onConfirm={runConfirm}
      />
    </div>
  );
}

export function NewsletterPageSkeleton() {
  const t = useT(newsletterCopy);
  return (
    <div className={p.list}>
      <PageHeader title={t('title')} />
      <ListSkeleton label={t('loading')} count={3} height={104} />
    </div>
  );
}
