'use client';

// "Your data" on /account (FE-006): request a copy of your data, request account deletion, and follow both requests.
//   GET  /me/privacy-requests                 newest first (max 20); polled every 5 s while one is open
//   POST /me/privacy-requests { kind }         Idempotency-Key + recent sign-in (StepUpSheet on 401 RECENT_AUTH_REQUIRED);
//                                              EXPORT is limited to 3 per person per 24 h (429 RATE_LIMITED, long Retry-After)
//   GET  /me/privacy-requests/:id/export       the JSON document (recent sign-in), saved as a file
// A notification link /account?privacy=<id> (or #privacy) scrolls here and highlights that request.
import Link from 'next/link';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useDescribeError, useFormat, useStatusLabel, useT } from '@liwa/i18n';
import { api, ApiError, newIdempotencyKey, resetCsrf } from '@/core/api';
import { clearOfflineCaches } from '@/core/pwa';
import { usePoll } from '@/core/use-poll';
import { IconAlert, IconCheckCircle, IconClock, IconDownload, IconTrash } from '@/core/ui/icons';
import { ConfirmSheet } from '@/core/ui/sheet';
import u from '@/core/ui/ui.module.css';
import s from './account.module.css';
import { dataCopy } from './copy';
import { forgetLastIdentifier, isRecentAuthError, StepUpSheet } from './step-up-sheet';

type PrivacyKind = 'EXPORT' | 'DELETE';
type PrivacyStatus = 'REQUESTED' | 'VERIFYING' | 'PROCESSING' | 'COMPLETED' | 'REJECTED';

interface PrivacyRequest {
  id: string;
  kind: PrivacyKind;
  status: PrivacyStatus;
  createdAt: string;
  completedAt?: string;
  exportAvailableUntil?: string;
  exportExpired?: boolean;
}

const OPEN: ReadonlySet<PrivacyStatus> = new Set(['REQUESTED', 'VERIFYING', 'PROCESSING']);
const isOpen = (r: PrivacyRequest) => OPEN.has(r.status);
/** The API sends exportAvailableUntil only while the file still exists. */
const canDownload = (r: PrivacyRequest) => r.kind === 'EXPORT' && r.status === 'COMPLETED' && Boolean(r.exportAvailableUntil);

const BLOCKERS = ['BUSINESS_OWNER', 'OPEN_ORDERS', 'OPEN_BOX_ORDERS', 'PAYMENT_IN_PROGRESS', 'REFUND_OR_DISPUTE_OPEN'] as const;
type Blocker = (typeof BLOCKERS)[number];
const isBlocker = (code: unknown): code is Blocker => typeof code === 'string' && (BLOCKERS as readonly string[]).includes(code);

/**
 * The daily export limit (3 copies per 24 h). A short Retry-After is an ordinary "too many attempts" and keeps the
 * generic message; a long one means the day's copies are used up, which reads badly as "Try again in 86218 s".
 */
const LONG_WAIT_SECONDS = 120;
function exportLimitUntil(err: unknown): number | null {
  if (!(err instanceof ApiError) || err.status !== 429) return null;
  const wait = err.retryAfterSeconds;
  return wait !== undefined && wait >= LONG_WAIT_SECONDS ? Date.now() + wait * 1000 : null;
}

const noSubscribe = () => () => {};
/** `?privacy=<id>` from a notification link. Read after hydration only (null on the server). */
function usePrivacyParam(): string | null {
  return useSyncExternalStore(
    noSubscribe,
    () => new URLSearchParams(window.location.search).get('privacy'),
    () => null,
  );
}

interface Problem {
  title: string;
  reference?: string;
}

interface YourDataProps {
  /** The deletion request was accepted and the server ended the session. */
  onDeleted: (reference: string) => void;
}

export function YourData({ onDeleted }: YourDataProps) {
  const t = useT(dataCopy);
  const f = useFormat();
  const describe = useDescribeError();
  const statusLabel = useStatusLabel();
  const highlighted = usePrivacyParam();
  const sectionRef = useRef<HTMLElement>(null);

  const requests = usePoll((signal) => api.get<{ data: PrivacyRequest[] }>('/me/privacy-requests', { signal }).then((r) => r.data), {
    intervalMs: 5000,
    until: (list) => !list.some(isOpen),
  });

  // Step-up: the action that asked for it runs again once the person has confirmed.
  const [stepUpOpen, setStepUpOpen] = useState(false);
  const retry = useRef<(() => void) | null>(null);
  function askStepUp(again: () => void) {
    retry.current = again;
    setStepUpOpen(true);
  }

  const exportKey = useRef<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportSent, setExportSent] = useState(false);
  const [exportProblem, setExportProblem] = useState<Problem | null>(null);
  /** When the daily export limit resets (epoch ms), while the person has used up today's copies. */
  const [limitUntil, setLimitUntil] = useState<number | null>(null);

  const deleteKey = useRef<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteProblem, setDeleteProblem] = useState<Problem | null>(null);
  const [blockers, setBlockers] = useState<Array<Blocker | 'other'>>([]);

  const [downloading, setDownloading] = useState<string | null>(null);
  const [rowProblem, setRowProblem] = useState<{ id: string; problem: Problem } | null>(null);

  const toProblem = (err: unknown): Problem | null => {
    const d = describe(err);
    return d ? { title: d.title, reference: d.reference } : null;
  };

  // A notification link lands here: bring the section into view once it exists.
  useEffect(() => {
    if (window.location.hash === '#privacy' || new URLSearchParams(window.location.search).has('privacy')) {
      sectionRef.current?.scrollIntoView({ block: 'start' });
    }
  }, []);

  async function requestExport() {
    exportKey.current ??= newIdempotencyKey();
    setExporting(true);
    setExportProblem(null);
    setLimitUntil(null);
    setExportSent(false);
    try {
      await api.post('/me/privacy-requests', { kind: 'EXPORT' }, { idempotencyKey: exportKey.current });
      exportKey.current = null;
      setExportSent(true);
      requests.refresh();
    } catch (err) {
      const until = exportLimitUntil(err);
      if (isRecentAuthError(err)) askStepUp(() => void requestExport());
      else if (until !== null) {
        // Nothing was created: a later tap may use a fresh key.
        exportKey.current = null;
        setLimitUntil(until);
      } else setExportProblem(toProblem(err));
    } finally {
      setExporting(false);
    }
  }

  async function requestDelete() {
    deleteKey.current ??= newIdempotencyKey();
    setDeleting(true);
    setDeleteProblem(null);
    setBlockers([]);
    try {
      const res = await api.post<{ data: { reference: string } }>('/me/privacy-requests', { kind: 'DELETE' }, { idempotencyKey: deleteKey.current });
      deleteKey.current = null;
      // The server ended the session (signed out everywhere): drop the CSRF token, the offline copies and the
      // remembered email or number (we just promised to remove it).
      resetCsrf();
      clearOfflineCaches();
      forgetLastIdentifier();
      setConfirmOpen(false);
      onDeleted(res.data.reference);
    } catch (err) {
      if (isRecentAuthError(err)) {
        askStepUp(() => void requestDelete());
      } else if (err instanceof ApiError && err.code === 'DELETION_BLOCKED') {
        const codes = err.details.map((d) => (isBlocker(d.code) ? d.code : ('other' as const)));
        setBlockers(codes.length ? [...new Set(codes)] : ['other']);
      } else {
        setDeleteProblem(toProblem(err));
      }
    } finally {
      setDeleting(false);
    }
  }

  async function download(r: PrivacyRequest) {
    setDownloading(r.id);
    setRowProblem(null);
    try {
      const doc = await api.get<unknown>(`/me/privacy-requests/${encodeURIComponent(r.id)}/export`);
      const url = URL.createObjectURL(new Blob([JSON.stringify(doc, null, 2)], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `liwa-data-export-${r.id}.json`;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      if (isRecentAuthError(err)) {
        askStepUp(() => void download(r));
      } else {
        const problem =
          err instanceof ApiError && err.code === 'EXPORT_NOT_READY'
            ? { title: t('notReady') }
            : err instanceof ApiError && err.code === 'EXPORT_EXPIRED'
              ? { title: t('expired') }
              : toProblem(err);
        if (problem) setRowProblem({ id: r.id, problem });
        requests.refresh();
      }
    } finally {
      setDownloading(null);
    }
  }

  const list = requests.data;
  const loadProblem = !list && requests.error ? toProblem(requests.error) : null;
  const deleteOpen = list?.some((r) => r.kind === 'DELETE' && isOpen(r)) ?? false;
  const hasCopy = list?.some(canDownload) ?? false;

  return (
    <section id="privacy" ref={sectionRef} className={s.group} aria-labelledby="privacy-title">
      <h2 id="privacy-title" className={s.groupTitle}>
        {t('title')}
      </h2>
      <div className={`${u.card} ${u.cardPad}`}>
        <p className={u.muted}>{t('intro')}</p>

        <div className={s.dataActions}>
          <button
            type="button"
            className={`${u.btn} ${u.btnSecondary} ${u.btnBlock}`}
            onClick={() => void requestExport()}
            disabled={exporting}
            aria-busy={exporting || undefined}
          >
            <IconDownload size={20} />
            {t('exportAction')}
          </button>
          <p className={u.hint}>{t('exportNote')}</p>
          <p className={s.live} role="status">
            {exportSent && (
              <>
                <IconCheckCircle size={18} /> {t('exportSent')}
              </>
            )}
          </p>
          {limitUntil !== null && (
            // Not an error: today's copies are used up. Calm notice, with the time it opens again.
            <p className={u.notice} role="status">
              <IconClock size={18} />
              <span>{t(hasCopy ? 'exportLimit.withCopy' : 'exportLimit.noCopy', { time: f.dateTime(limitUntil) })}</span>
            </p>
          )}
          {exportProblem && <ProblemText problem={exportProblem} />}
        </div>

        {loadProblem ? (
          <div className={u.error} role="alert">
            <p>
              {t('loadFailed')} {loadProblem.title}
              {loadProblem.reference && <ReferenceTail id={loadProblem.reference} />}
            </p>
            <button type="button" className={u.textButton} onClick={requests.refresh}>
              {t('ui.retry')}
            </button>
          </div>
        ) : !list ? (
          <div className={s.requestList} aria-busy="true" aria-label={t('ui.loading')}>
            <div className={u.skeleton} style={{ height: 72 }} />
          </div>
        ) : list.length > 0 ? (
          <div className={s.requests}>
            <h3 className={s.subTitle}>{t('requests')}</h3>
            <ul className={s.requestList}>
              {list.map((r) => {
                const tone = r.status === 'COMPLETED' ? s.toneGreen : r.status === 'REJECTED' ? s.toneDanger : s.toneAmber;
                const ToneIcon = r.status === 'COMPLETED' ? IconCheckCircle : r.status === 'REJECTED' ? IconAlert : IconClock;
                const isHighlighted = highlighted === r.id;
                return (
                  <li key={r.id} className={`${s.request} ${isHighlighted ? s.requestHighlight : ''}`} aria-current={isHighlighted ? 'true' : undefined}>
                    <div className={s.requestHead}>
                      <strong className={s.requestKind}>{t(`kind.${r.kind}`)}</strong>
                      <span className={`${s.statusChip} ${tone}`}>
                        <ToneIcon size={14} />
                        {statusLabel('PrivacyRequest', r.status)}
                      </span>
                    </div>
                    <p className={`${u.small} ${u.muted}`}>
                      {t('requestedOn', { date: f.dateTime(r.createdAt) })}
                      <span className={s.reference}>
                        {' · '}
                        {t('reference')}: <bdi dir="ltr">{r.id.slice(0, 8)}</bdi>
                      </span>
                    </p>
                    {isHighlighted && <p className={`${u.small} ${s.fromNotification}`}>{t('fromNotification')}</p>}
                    {r.kind === 'EXPORT' && isOpen(r) && <p className={u.small}>{t('preparing')}</p>}
                    {r.status === 'REJECTED' && <p className={u.small}>{t('rejected')}</p>}
                    {r.kind === 'EXPORT' && r.status === 'COMPLETED' && r.exportExpired && <p className={u.small}>{t('expired')}</p>}
                    {canDownload(r) && (
                      <div className={s.requestAction}>
                        <span className={`${u.small} ${u.muted}`}>{t('downloadUntil', { date: f.dateTime(r.exportAvailableUntil) })}</span>
                        <button
                          type="button"
                          className={`${u.btn} ${u.btnSmall}`}
                          onClick={() => void download(r)}
                          disabled={downloading === r.id}
                          aria-busy={downloading === r.id || undefined}
                        >
                          <IconDownload size={18} />
                          {downloading === r.id ? t('downloading') : t('download')}
                        </button>
                      </div>
                    )}
                    {rowProblem?.id === r.id && <ProblemText problem={rowProblem.problem} />}
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}

        {!deleteOpen && (
          <button
            type="button"
            className={`${u.textButton} ${s.dangerText}`}
            style={{ justifySelf: 'start' }}
            onClick={() => {
              setDeleteProblem(null);
              setBlockers([]);
              setConfirmOpen(true);
            }}
          >
            <IconTrash size={18} /> {t('deleteAction')}
          </button>
        )}
      </div>

      <ConfirmSheet
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title={t('deleteTitle')}
        body={t('deleteBody')}
        tone="danger"
        confirmLabel={t('deleteConfirm')}
        busyLabel={t('deleting')}
        busy={deleting}
        onConfirm={requestDelete}
      >
        <ul className={s.effects}>
          <li>{t('deleteEffects.signOut')}</li>
          <li>{t('deleteEffects.remove')}</li>
          <li>{t('deleteEffects.keep')}</li>
          <li>{t('deleteEffects.fresh')}</li>
        </ul>
        {blockers.length > 0 && (
          <div className={u.error} role="alert">
            <p className={s.blockedTitle}>{t('blockedTitle')}</p>
            <ul className={s.blockers}>
              {blockers.map((b) => (
                <li key={b}>{t(`blocker.${b}`)}</li>
              ))}
            </ul>
            {blockers.some((b) => b === 'OPEN_ORDERS' || b === 'OPEN_BOX_ORDERS' || b === 'PAYMENT_IN_PROGRESS' || b === 'REFUND_OR_DISPUTE_OPEN') && (
              <Link className={u.link} href="/orders">
                {t('openOrders')}
              </Link>
            )}
            {blockers.includes('BUSINESS_OWNER') && (
              // The business app is another Next app: a plain link.
              <a className={u.link} href="/business">
                {t('openBusiness')}
              </a>
            )}
          </div>
        )}
        {deleteProblem && <ProblemText problem={deleteProblem} />}
      </ConfirmSheet>

      <StepUpSheet
        open={stepUpOpen}
        onClose={() => {
          retry.current = null;
          setStepUpOpen(false);
        }}
        onConfirmed={() => {
          setStepUpOpen(false);
          const again = retry.current;
          retry.current = null;
          again?.();
        }}
      />
    </section>
  );
}

function ReferenceTail({ id }: { id: string }) {
  const t = useT(dataCopy);
  return (
    <span className={s.reference}>
      {' '}
      {t('reference')}: <bdi dir="ltr">{id}</bdi>
    </span>
  );
}

function ProblemText({ problem }: { problem: Problem }) {
  return (
    <p className={u.error} role="alert">
      {problem.title}
      {problem.reference && <ReferenceTail id={problem.reference} />}
    </p>
  );
}
