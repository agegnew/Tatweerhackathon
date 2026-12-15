'use client';

// /admin/[regionId]/payment-checks: Money › Payment checks (rulings #4). Reconciliation cases of the region: what went
// wrong in plain words, the evidence, "Check again with the provider" (202, Idempotency-Key) and, with
// region.payments.refund, a refund of an unapplied capture to the original method (recent sign-in required: a 401
// RECENT_AUTH_REQUIRED opens the step-up dialog, then the same request is retried with the same key).
import { useRef, useState } from 'react';
import { newIdempotencyKey, type ReconciliationCase, type Refund } from '@liwa/api-client';
import { useDescribeError, useLocale, useT } from '@liwa/i18n';
import { Button, Card, EmptyState, ErrorState, Field, Input, PageHeader, SegmentedControl, StatusChip } from '@liwa/ui';
import { IconCheck, IconRefresh, IconWallet } from '@liwa/ui/icons';
import { formatAed, toFils, filsToInput } from '@liwa/utils';
import { adminPath, api, isApiError, isNotFound, isReplay } from '@/core/api';
import { useWhen } from '@/core/format';
import { useRegion, useRegionName } from '@/core/region';
import u from '@/core/ui/admin.module.css';
import { ListLoading, LoadMore, useReferenceToast } from '@/core/ui/bits';
import { ReasonDialog } from '@/core/ui/reason-dialog';
import { useList, type ListState } from '@/core/use-query';
import { StepUpDialog } from '@/features/auth';
import { paymentsCopy } from './copy';

type Filter = 'open' | 'all';
const KNOWN_KINDS = ['LATE_PAYMENT', 'DUPLICATE_CAPTURE', 'CONTRADICTORY_PROVIDER_EVENTS', 'STOCK_RELEASED', 'AMOUNT_MISMATCH', 'PAYMENT_PENDING_TIMEOUT'] as const;
type KnownKind = (typeof KNOWN_KINDS)[number];
const isKnown = (k: string): k is KnownKind => (KNOWN_KINDS as readonly string[]).includes(k);
const MONEY_KEYS = new Set(['amountMinor', 'reportedAmountMinor', 'expectedAmountMinor']);
const TIME_KEYS = new Set(['pendingSince', 'recheckedAt']);
const EV_KEYS = new Set([
  'amountMinor',
  'reportedAmountMinor',
  'expectedAmountMinor',
  'currency',
  'provider',
  'providerReference',
  'checkoutStatus',
  'attemptStatus',
  'pendingSince',
  'boundSeconds',
  'recheckedAt',
  'providerOutcome',
  'refundStatus',
  'reportedOutcome',
  'source',
]);

/** "k=v; k=v" (server summary of non-object evidence) → pairs. */
export function parseEvidence(summary: string): Array<[string, string]> {
  if (!summary.includes('=')) return [];
  return summary
    .split('; ')
    .map((p) => {
      const i = p.indexOf('=');
      return i > 0 ? ([p.slice(0, i), p.slice(i + 1)] as [string, string]) : null;
    })
    .filter((p): p is [string, string] => p !== null && p[1] !== 'null' && p[1] !== '');
}

export function PaymentChecksPage() {
  const t = useT(paymentsCopy);
  const regionName = useRegionName();
  const { regionId } = useRegion();
  const [filter, setFilter] = useState<Filter>('open');
  const list = useList<ReconciliationCase>(
    `recon:${regionId}`,
    (cursor, signal) =>
      api.get<{ data: ReconciliationCase[]; page?: { nextCursor: string | null } }>(adminPath(regionId, 'reconciliation-cases'), {
        query: { limit: 50, cursor },
        signal,
      }),
    { fresh: true },
  );

  return (
    <div className={u.page}>
      <PageHeader title={t('title')} subtitle={t('subtitle', { region: regionName })} />
      <SegmentedControl<Filter>
        label={t('filter')}
        value={filter}
        onChange={setFilter}
        block={false}
        options={[
          { value: 'open', label: t('open') },
          { value: 'all', label: t('all') },
        ]}
      />
      <CaseList list={list} filter={filter} />
    </div>
  );
}

function CaseList({ list, filter }: { list: ListState<ReconciliationCase>; filter: Filter }) {
  const t = useT(paymentsCopy);
  if (list.loading) return <ListLoading />;
  if (list.error !== undefined && !list.data) return <ErrorState error={list.error} onRetry={list.reload} />;
  const all = list.data ?? [];
  const shown = filter === 'open' ? all.filter((c) => c.status !== 'RESOLVED') : all;
  if (all.length === 0) return <EmptyState icon={<IconWallet size={26} />} title={t('empty')} body={t('emptyBody')} />;
  return (
    <>
      {shown.length === 0 ? (
        <EmptyState icon={<IconCheck size={26} />} title={t('emptyOpen')} />
      ) : (
        <ul className={u.stack} style={{ listStyle: 'none', padding: 0, margin: 0 }}>
          {shown.map((c) => (
            <li key={c.id}>
              <CaseCard c={c} onChanged={(next) => list.setItems((items) => items.map((x) => (x.id === next.id ? next : x)))} />
            </li>
          ))}
        </ul>
      )}
      <LoadMore hasMore={Boolean(list.nextCursor)} loading={list.loadingMore} error={list.moreError} onLoad={list.loadMore} />
    </>
  );
}

function CaseCard({ c, onChanged }: { c: ReconciliationCase; onChanged: (next: ReconciliationCase) => void }) {
  const t = useT(paymentsCopy);
  const { locale } = useLocale();
  const w = useWhen();
  const describeGeneric = useDescribeError();
  const regionName = useRegionName();
  const { regionId, can } = useRegion();
  const toastRef = useReferenceToast();
  const [rechecking, setRechecking] = useState(false);
  const [recheckError, setRecheckError] = useState<string | null>(null);
  const [refundOpen, setRefundOpen] = useState(false);
  const recheckKey = useRef<string | null>(null);

  const evidence = parseEvidence(c.evidenceSummary).filter(([k]) => EV_KEYS.has(k));
  const captured = Number(evidence.find(([k]) => k === 'amountMinor' || k === 'reportedAmountMinor')?.[1]);
  const resolved = c.status === 'RESOLVED';
  const canRefund = can('region.payments.refund') && Boolean(c.paymentAttemptId) && !resolved;
  const tone = resolved ? 'success' : c.status === 'INVESTIGATING' ? 'info' : 'pending';

  const value = (k: string, v: string) => {
    if (MONEY_KEYS.has(k) && /^\d+$/.test(v)) return formatAed(Number(v), locale);
    if (TIME_KEYS.has(k) && !Number.isNaN(Date.parse(v))) return w.when(v);
    return v;
  };

  async function recheck() {
    setRechecking(true);
    setRecheckError(null);
    recheckKey.current ??= newIdempotencyKey();
    try {
      const res = await api.requestMeta<{ data: ReconciliationCase }>('POST', adminPath(regionId, `reconciliation-cases/${encodeURIComponent(c.id)}/recheck`), {
        idempotencyKey: recheckKey.current,
      });
      recheckKey.current = null;
      toastRef(t('rechecked'), res.requestId, isReplay(res));
      if (res.body?.data) onChanged(res.body.data);
    } catch (err) {
      setRecheckError(isNotFound(err) ? t('errors.notInRegion', { region: regionName }) : (describeGeneric(err)?.title ?? null));
    } finally {
      setRechecking(false);
    }
  }

  return (
    <Card pad as="article">
      <div className={u.stack}>
        <div className={u.spread}>
          <div className={u.stack} style={{ gap: 4 }}>
            <strong className={u.h3}>{isKnown(c.kind) ? t(`kind.${c.kind}`) : c.kind}</strong>
            <span className={`${u.small} ${u.muted}`}>
              <bdi>{t('checkout', { suffix: c.checkoutId.slice(-6) })}</bdi>
            </span>
          </div>
          <StatusChip tone={tone} label={t(`status.${c.status}`)} />
        </div>
        {!resolved && <p className={u.small}>{isKnown(c.kind) ? t(`kindHelp.${c.kind}`) : t('kindHelp.other')}</p>}
        {evidence.length > 0 ? (
          <dl className={u.facts}>
            {evidence.map(([k, v]) => (
              <div key={k} className={u.fact}>
                <dt>{t(`ev.${k}` as 'ev.amountMinor')}</dt>
                <dd className={u.tabular} dir="auto">
                  {value(k, v)}
                </dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className={`${u.small} ${u.muted}`} dir="auto">
            {c.evidenceSummary}
          </p>
        )}
        {c.resolution && (
          <div className={u.stack} style={{ gap: 4 }}>
            <span className={u.caption}>{t('resolution')}</span>
            <p className={u.quote} dir="auto">
              {c.resolution}
            </p>
          </div>
        )}
        {recheckError && (
          <p role="alert" className={u.small} style={{ color: 'var(--danger)' }}>
            {recheckError}
          </p>
        )}
        {!resolved && (
          <div className={u.inline}>
            <Button variant="secondary" iconStart={<IconRefresh size={18} />} loading={rechecking} loadingLabel={t('rechecking')} onClick={() => void recheck()}>
              {t('recheck')}
            </Button>
            {canRefund && (
              <Button variant="danger" onClick={() => setRefundOpen(true)}>
                {t('refund')}
              </Button>
            )}
          </div>
        )}
        {!resolved && c.paymentAttemptId && !can('region.payments.refund') && <p className={`${u.caption} ${u.muted}`}>{t('readOnlyRefund')}</p>}
        {!resolved && !c.paymentAttemptId && can('region.payments.refund') && <p className={`${u.caption} ${u.muted}`}>{t('noAttempt')}</p>}
      </div>
      {canRefund && (
        <RefundDialog
          open={refundOpen}
          c={c}
          capturedMinor={Number.isFinite(captured) && captured > 0 ? captured : null}
          onClose={() => setRefundOpen(false)}
          onDone={() => {
            setRefundOpen(false);
            onChanged({ ...c, status: 'INVESTIGATING' });
          }}
        />
      )}
    </Card>
  );
}

function RefundDialog({
  open,
  c,
  capturedMinor,
  onClose,
  onDone,
}: {
  open: boolean;
  c: ReconciliationCase;
  capturedMinor: number | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useT(paymentsCopy);
  const { locale } = useLocale();
  const regionName = useRegionName();
  const { regionId } = useRegion();
  const toastRef = useReferenceToast();
  const [amount, setAmount] = useState(capturedMinor ? filsToInput(capturedMinor) : '');
  const [amountError, setAmountError] = useState<string | null>(null);
  const [stepUp, setStepUp] = useState<null | { reason: string }>(null);
  const [retryError, setRetryError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const describeGeneric = useDescribeError();
  const intent = useRef<{ body: string; key: string } | null>(null);

  async function send(reason: string) {
    const fils = toFils(amount);
    if (fils === null || fils <= 0) {
      setAmountError(t('errors.amount'));
      throw new Error(t('errors.amount'));
    }
    setAmountError(null);
    setRetryError(null);
    const body = { paymentAttemptId: c.paymentAttemptId!, amountMinor: fils, reason, originalMethodOnly: true as const };
    const text = JSON.stringify(body);
    if (!intent.current || intent.current.body !== text) intent.current = { body: text, key: newIdempotencyKey() };
    try {
      const res = await api.requestMeta<{ data: Refund }>('POST', adminPath(regionId, `reconciliation-cases/${encodeURIComponent(c.id)}/refund`), {
        body,
        idempotencyKey: intent.current.key,
      });
      toastRef(t('refundStarted'), res.requestId, isReplay(res));
      onDone();
    } catch (err) {
      if (isApiError(err) && err.code === 'RECENT_AUTH_REQUIRED') {
        setStepUp({ reason });
        return;
      }
      throw err;
    }
  }

  function describe(err: unknown) {
    if (!isApiError(err)) return err instanceof Error && err.message === t('errors.amount') ? t('errors.amount') : null;
    switch (err.code) {
      case 'REFUND_LIMIT_EXCEEDED': {
        const left = err.details.find((d) => typeof d.refundableMinor === 'number')?.refundableMinor as number | undefined;
        return left !== undefined ? t('errors.limit', { amount: formatAed(left, locale) }) : t('errors.limitPlain');
      }
      case 'CASE_RESOLVED':
        return t('errors.resolved');
      case 'CAPTURE_APPLIED':
        return t('errors.applied');
      case 'CAPTURE_NOT_PROVEN':
        return t('errors.notProven');
      case 'ORIGINAL_METHOD_UNAVAILABLE':
        return t('errors.noOriginal');
      case 'CASE_ATTEMPT_MISMATCH':
        return t('errors.mismatch');
    }
    if (isNotFound(err)) return t('errors.notInRegion', { region: regionName });
    if (err.code === 'VALIDATION_ERROR' && err.fieldErrors.amountMinor) return t('errors.amount');
    return null;
  }

  return (
    <>
      <ReasonDialog
        open={open}
        onClose={onClose}
        title={t('refundTitle')}
        consequence={t('refundBody')}
        confirmLabel={t('confirmRefund')}
        tone="danger"
        label={t('reason')}
        hint={t('reasonHint')}
        templates={[t('templates.r1'), t('templates.r2')]}
        ready={amount.trim().length > 0}
        describeError={describe}
        onSubmit={(reason) => send(reason)}
      >
        <Field label={t('amount')} hint={t('amountHint')} error={amountError ?? undefined}>
          <Input inputMode="decimal" dir="ltr" value={amount} placeholder="15.00" onChange={(e) => setAmount(e.target.value)} style={{ maxInlineSize: 180 }} />
        </Field>
        {retrying && <p className={`${u.small} ${u.muted}`}>{t('rechecking')}</p>}
        {retryError && (
          <p role="alert" className={u.small} style={{ color: 'var(--danger)' }}>
            {retryError}
          </p>
        )}
      </ReasonDialog>
      <StepUpDialog
        open={stepUp !== null}
        onClose={() => setStepUp(null)}
        onConfirmed={() => {
          const pending = stepUp;
          setStepUp(null);
          // Same body, same key: the server treats it as the first attempt.
          if (!pending) return;
          setRetrying(true);
          send(pending.reason)
            .catch((err: unknown) => setRetryError(describe(err) ?? describeGeneric(err)?.title ?? null))
            .finally(() => setRetrying(false));
        }}
      />
    </>
  );
}
