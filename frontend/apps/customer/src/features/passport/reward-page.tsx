'use client';

// /rewards/[grantId] (FE-021, cust-loyalty §2.8): the reward's terms, then a one-time code for the staff.
// Reserving only opens a 5-minute code: the reward is used when the staff confirm it, and only the server's REDEEMED
// status shows "used" (a second phone gets REWARD_ALREADY_RESERVED, never "used"). The code token is only ever drawn
// as a QR code: it is not shown as text, logged or stored. To get the code back after a reload, the idempotency key of
// the reserve call is kept in sessionStorage for 5 minutes and replayed (the backend returns the original response).
import Link from 'next/link';
import { use, useEffect, useMemo, useRef, useState } from 'react';
import { useFormat, useLocale, useT } from '@liwa/i18n';
import { redeemCode } from '@liwa/utils';
import { api, ApiError, newIdempotencyKey, type Page } from '@/core/api';
import { useOnline } from '@/core/online';
import { photoUrl } from '@/core/photos';
import { useSession } from '@/core/session';
import { IconCheckCircle } from '@/core/ui/icons';
import { QrCode } from '@/core/ui/qr-code';
import u from '@/core/ui/ui.module.css';
import { useCountdown } from '@/core/use-countdown';
import { usePoll } from '@/core/use-poll';
import { passportCopy } from './copy';
import { isUsableGrant, sessionRead, sessionWrite, useOnVisible, useRewards, useWakeLock, type Redemption, type RewardGrant } from './data';
import { ActionBar, ApiTitle, BackLink, ErrorNote, SignInPrompt, Skeletons, useShops, useToast, type Shops } from './kit';
import k from './loyalty.module.css';
import { GrantPill, itemNames, useBenefitText, useProductNames } from './reward-parts';
import { rewardsCopy } from './rewards-copy';

const RECOVER_MS = 5 * 60_000;
const POLL_MS = 3000;
const saveKey = (grantId: string) => `liwa.reward.reserve.${grantId}`;

interface Saved {
  key: string;
  businessId: string;
  at: number;
}

type LiveCode = Redemption & { redemptionToken: string };

type View =
  | { kind: 'terms' }
  | { kind: 'opening' }
  | { kind: 'code'; redemption: LiveCode }
  | { kind: 'elsewhere'; redemptionId?: string; saved: Saved | null }
  | { kind: 'redeemed'; at: number; businessId: string };

export function RewardPage({ params }: { params: Promise<{ grantId: string }> }) {
  const { grantId } = use(params);
  const t = useT(rewardsCopy);
  const { me, checking } = useSession();
  return (
    <div className={`${u.narrow} ${u.stack}`} style={{ gap: '1.25rem' }}>
      <BackLink href="/rewards" label={t('detail.back')} />
      {checking ? (
        <Skeletons heights={[148, 60, 240]} label={t('detail.loading')} radius={20} />
      ) : me ? (
        <RewardDetail key={grantId} grantId={grantId} />
      ) : (
        <SignInPrompt title={t('signInTitle')} body={t('signInBody')} next={`/rewards/${grantId}`} />
      )}
    </div>
  );
}

function readSaved(grantId: string): Saved | null {
  const s = sessionRead<Saved>(saveKey(grantId));
  return s && typeof s.key === 'string' && typeof s.businessId === 'string' && Date.now() - s.at < RECOVER_MS ? s : null;
}

function RewardDetail({ grantId }: { grantId: string }) {
  const t = useT(rewardsCopy);
  const f = useFormat();
  const online = useOnline();
  const list = useRewards(true);
  const grant = list.items?.find((g) => g.id === grantId);
  const [view, setView] = useState<View>({ kind: 'terms' });
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ error?: unknown; message?: string } | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [toast, showToast] = useToast();
  const started = useRef(false);

  const def = grant?.definition;
  const ids = useMemo(() => def?.terms?.redeemingBusinessIds ?? [], [def]);
  const shops = useShops(ids);
  const businessId = chosen ?? ids[0] ?? null;

  // The grant may be on a later page of /me/rewards (there is no single-grant endpoint).
  const { items, hasMore, loadingMore, loadMore } = list;
  useEffect(() => {
    if (items && !items.some((g) => g.id === grantId) && hasMore && !loadingMore) loadMore();
  }, [items, grantId, hasMore, loadingMore, loadMore]);

  useOnVisible(() => {
    if (view.kind !== 'code') list.reload();
  });

  async function reserve(shopId: string, opts: { key?: string; replay?: boolean; retried?: boolean } = {}): Promise<void> {
    const key = opts.key ?? newIdempotencyKey();
    const previous = readSaved(grantId);
    // Saved before the call: if the answer is lost, a reload replays this key and gets the same code back.
    if (!opts.replay) sessionWrite(saveKey(grantId), { key, businessId: shopId, at: Date.now() } satisfies Saved);
    setBusy(true);
    setFailure(null);
    try {
      const res = await api.post<{ data: Redemption }>(`/rewards/${encodeURIComponent(grantId)}/reserve`, { businessId: shopId }, { idempotencyKey: key });
      const r = res.data;
      if (!r.redemptionToken || Date.parse(r.expiresAt) <= Date.now()) {
        // A replayed code that already lapsed: the reward is still there, the code is not.
        sessionWrite(saveKey(grantId), null);
        setView({ kind: 'terms' });
        if (opts.replay && grant) setFailure({ message: t('detail.codeExpired', { date: f.date(grant.expiresAt, 'medium') }) });
        list.reload();
        return;
      }
      setChosen(shopId);
      setView({ kind: 'code', redemption: r as LiveCode });
    } catch (err) {
      const restore = () => {
        if (!opts.replay) sessionWrite(saveKey(grantId), previous);
      };
      if (!(err instanceof ApiError)) {
        // No answer: keep the saved key so "Try again" (or a reload) replays the same request.
        setFailure({ error: err });
        setView({ kind: 'terms' });
        return;
      }
      restore();
      const shop = shops.name(shopId);
      switch (err.code) {
        case 'REWARD_ALREADY_RESERVED': {
          const redemptionId = typeof err.details[0]?.redemptionId === 'string' ? (err.details[0].redemptionId as string) : undefined;
          const other = previous && previous.key !== key ? previous : null;
          setView({ kind: 'elsewhere', redemptionId, saved: opts.replay ? null : other });
          return;
        }
        case 'IDEMPOTENCY_CONFLICT':
          if (!opts.retried) return await reserve(shopId, { retried: true });
          break;
        case 'REWARD_ALREADY_USED':
        case 'REWARD_REVOKED':
          setFailure({ message: t(`detail.errors.${err.code}`) });
          setView({ kind: 'terms' });
          list.reload();
          return;
        case 'REWARD_EXPIRED':
          setView({ kind: 'terms' });
          list.reload();
          return;
        case 'INELIGIBLE':
          setFailure({ message: t('detail.errors.INELIGIBLE') });
          setView({ kind: 'terms' });
          return;
        case 'BUSINESS_NOT_OPERATIONAL':
          setFailure({ message: shop ? t('detail.errors.BUSINESS_NOT_OPERATIONAL', { shop }) : undefined, error: err });
          setView({ kind: 'terms' });
          return;
      }
      if (err.status === 429) setFailure({ message: t('detail.errors.RATE_LIMITED', { count: err.retryAfterSeconds ?? 30 }) });
      else setFailure({ error: err });
      setView((v) => (v.kind === 'opening' ? { kind: 'terms' } : v));
    } finally {
      setBusy(false);
    }
  }

  /** Cancel a reservation. Returns false when the staff had already confirmed it (the reward is used). */
  async function cancelReservation(redemptionId: string): Promise<boolean> {
    try {
      await api.post(`/reward-redemptions/${encodeURIComponent(redemptionId)}/cancel`, undefined, { idempotencyKey: newIdempotencyKey() });
      return true;
    } catch (err) {
      if (err instanceof ApiError && err.code === 'REWARD_ALREADY_USED') {
        setFailure({ message: t('detail.staffConfirmed') });
        list.reload();
        return false;
      }
      throw err;
    }
  }

  async function cancel() {
    if (view.kind !== 'code') return;
    setBusy(true);
    setFailure(null);
    try {
      if (await cancelReservation(view.redemption.id)) {
        sessionWrite(saveKey(grantId), null);
        setView({ kind: 'terms' });
        showToast(t('detail.cancelled'));
        list.reload();
      } else setView({ kind: 'redeemed', at: Date.now(), businessId: view.redemption.businessId });
    } catch (err) {
      setFailure({ error: err });
    } finally {
      setBusy(false);
    }
  }

  /** "Close it and make a new code": cancel the open reservation, then reserve with a fresh key. */
  async function closeAndNew(redemptionId: string | undefined) {
    if (!businessId) return;
    setBusy(true);
    setFailure(null);
    try {
      let id = redemptionId;
      if (!id) {
        // Ask the server which reservation is open (its 409 carries the id).
        try {
          await api.post(`/rewards/${encodeURIComponent(grantId)}/reserve`, { businessId }, { idempotencyKey: newIdempotencyKey() });
        } catch (err) {
          if (err instanceof ApiError && err.code === 'REWARD_ALREADY_RESERVED' && typeof err.details[0]?.redemptionId === 'string') {
            id = err.details[0].redemptionId as string;
          } else throw err;
        }
      }
      if (id && !(await cancelReservation(id))) {
        setView({ kind: 'terms' });
        return;
      }
      sessionWrite(saveKey(grantId), null);
      await reserve(businessId);
    } catch (err) {
      setFailure({ error: err });
    } finally {
      setBusy(false);
    }
  }

  // First answer: a reserved reward either comes back from this tab's saved key, or is open somewhere else.
  useEffect(() => {
    if (!grant || started.current) return;
    started.current = true;
    if (grant.status !== 'RESERVED') return;
    const saved = readSaved(grantId);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the first server answer decides the starting view
    setView(saved ? { kind: 'opening' } : { kind: 'elsewhere', saved: null });
    if (saved) void reserve(saved.businessId, { key: saved.key, replay: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once, when the grant first arrives
  }, [grant, grantId]);

  const code = view.kind === 'code' ? view.redemption : null;
  const countdown = useCountdown(code?.expiresAt, {
    onEnd: () => {
      sessionWrite(saveKey(grantId), null);
      list.reload();
    },
  });
  const showingCode = code !== null && !countdown.expired;
  useWakeLock(showingCode);

  // While the code is up: the staff confirm on their side; the grant turns REDEEMED here.
  usePoll<Page<RewardGrant>>((signal) => api.get<Page<RewardGrant>>('/me/rewards?limit=50', { signal }), {
    intervalMs: POLL_MS,
    enabled: showingCode,
    key: code?.id,
    until: (data) => data.data.some((g) => g.id === grantId && g.status !== 'RESERVED'),
    onData: (data) => {
      const g = data.data.find((x) => x.id === grantId);
      if (!g || !code) return;
      if (g.status === 'REDEEMED') {
        sessionWrite(saveKey(grantId), null);
        setView({ kind: 'redeemed', at: Date.now(), businessId: code.businessId });
        list.reload();
      } else if (g.status !== 'RESERVED') {
        // Released elsewhere, expired or withdrawn: back to what the server says.
        sessionWrite(saveKey(grantId), null);
        setView({ kind: 'terms' });
        list.reload();
      }
    },
  });

  if (!list.items) {
    return list.error ? <ErrorNote error={list.error} onRetry={list.reload} /> : <Skeletons heights={[148, 60, 240]} label={t('detail.loading')} radius={20} />;
  }
  if (!grant) {
    if (hasMore || loadingMore) return <Skeletons heights={[148, 60, 240]} label={t('detail.loading')} radius={20} />;
    return (
      <>
        <p className={u.notice}>{t('detail.notFound')}</p>
        <ActionBar>
          <Link className={`${u.btn} ${u.btnBlock}`} href="/rewards">
            {t('detail.backToRewards')}
          </Link>
        </ActionBar>
      </>
    );
  }

  if (view.kind === 'redeemed') return <Redeemed at={view.at} shop={shops.name(view.businessId)} />;

  if (view.kind === 'code' && code) {
    const shop = shops.name(code.businessId);
    if (countdown.expired) {
      return (
        <>
          <GrantHeader grant={grant} shops={shops} />
          <div className={k.expiredBox}>
            <p>{t('detail.codeExpired', { date: f.date(grant.expiresAt, 'medium') })}</p>
          </div>
          <ActionBar>
            <button type="button" className={`${u.btn} ${u.btnBlock}`} disabled={busy || !online} aria-busy={busy || undefined} onClick={() => void reserve(code.businessId)}>
              {busy ? t('detail.making') : t('detail.newCode')}
            </button>
          </ActionBar>
          {toast}
        </>
      );
    }
    return (
      <>
        <h1 className={u.title}>{t('detail.showStaff', { shop: shop || '…' })}</h1>
        <section className={k.qrCard}>
          <div className={k.qrBox}>
            <QrCode value={redeemCode(code.businessId, code.id, code.redemptionToken)} size={260} label={t('detail.qrLabel', { shop: shop || '…' })} />
          </div>
          <p className={k.countdown}>{t('detail.worksFor', { time: countdown.label || '5:00' })}</p>
          <p className={u.srOnly} aria-live="polite">
            {t('detail.minutesLeft', { count: Math.ceil((countdown.secondsLeft ?? 300) / 60) })}
          </p>
          <p className={k.waiting}>
            <span className={k.pulse} aria-hidden="true" />
            {t('detail.notUsedYet')}
          </p>
        </section>
        {failure && <ErrorNote error={failure.error} message={failure.message} />}
        <div className={k.secondaryActions}>
          <button type="button" className={`${u.btn} ${u.btnSecondary} ${u.btnBlock}`} disabled={busy} aria-busy={busy || undefined} onClick={() => void cancel()}>
            {busy ? t('detail.cancelling') : t('detail.cancel')}
          </button>
        </div>
        {toast}
      </>
    );
  }

  const status = grant.status;
  const usable = isUsableGrant(grant);

  return (
    <>
      <GrantHeader grant={grant} shops={shops} />
      {!usable && <StatusMessage grant={grant} />}
      {failure && <ErrorNote error={failure.error} message={failure.message} />}
      {view.kind === 'opening' && <Skeletons heights={[60]} label={t('detail.opening')} />}
      {view.kind === 'elsewhere' && usable && (
        <div className={u.notice} role="status">
          <p>{t('detail.openElsewhere')}</p>
          {view.saved && (
            <button
              type="button"
              className={u.textButton}
              disabled={busy}
              onClick={() => {
                const saved = view.saved;
                if (saved) void reserve(saved.businessId, { key: saved.key, replay: true });
              }}
            >
              {t('detail.showHere')}
            </button>
          )}
        </div>
      )}
      <Terms grant={grant} shops={shops} chosen={businessId} onChoose={usable && status === 'AVAILABLE' ? setChosen : undefined} />
      {usable && <p className={`${u.small} ${u.muted}`}>{t('detail.notUsedNote')}</p>}
      {usable && businessId && view.kind !== 'opening' && (
        <ActionBar>
          {view.kind === 'elsewhere' ? (
            <button type="button" className={`${u.btn} ${u.btnBlock}`} disabled={busy || !online} aria-busy={busy || undefined} onClick={() => void closeAndNew(view.redemptionId)}>
              {busy ? t('detail.making') : t('detail.closeAndNew')}
            </button>
          ) : (
            <button type="button" className={`${u.btn} ${u.btnBlock}`} disabled={busy || !online} aria-busy={busy || undefined} onClick={() => void reserve(businessId)}>
              {busy ? t('detail.making') : t('detail.useAt', { shop: shops.name(businessId) || '…' })}
            </button>
          )}
        </ActionBar>
      )}
      {toast}
    </>
  );
}

function GrantHeader({ grant, shops }: { grant: RewardGrant; shops: Shops }) {
  const first = grant.definition.terms?.redeemingBusinessIds?.[0];
  return (
    <>
      {first && (
        <div className={k.banner}>
          {/* eslint-disable-next-line @next/next/no-img-element -- placeholder photo until merchants upload their own */}
          <img src={photoUrl(shops.photo(first), 'lg')} alt="" />
        </div>
      )}
      <div className={k.challengeTop}>
        <ApiTitle value={grant.definition.title} as="h1" className={u.title} />
        <GrantPill status={grant.status} />
      </div>
    </>
  );
}

function StatusMessage({ grant }: { grant: RewardGrant }) {
  const t = useT(rewardsCopy);
  const f = useFormat();
  const text =
    grant.status === 'REDEEMED'
      ? t('detail.wasUsed')
      : grant.status === 'EXPIRED'
        ? t('detail.expiredOn', { date: f.date(grant.expiresAt, 'medium') })
        : grant.status === 'REVOKED'
          ? t('detail.withdrawn')
          : null;
  return text ? (
    <p className={u.notice} role="status">
      {text}
    </p>
  ) : null;
}

function Terms({ grant, shops, chosen, onChoose }: { grant: RewardGrant; shops: Shops; chosen: string | null; onChoose?: (id: string) => void }) {
  const t = useT(rewardsCopy);
  const tp = useT(passportCopy);
  const f = useFormat();
  const { locale } = useLocale();
  const def = grant.definition;
  const definitions = useMemo(() => [def], [def]);
  const products = useProductNames(definitions);
  const benefit = useBenefitText();
  const ids = def.terms?.redeemingBusinessIds ?? [];
  const items = itemNames(def, products, locale);
  const min = def.terms?.minimumSpendMinor;

  return (
    <section className={k.card}>
      <dl className={k.meta}>
        <div className={k.metaRow}>
          <dt>{t('detail.whatYouGet')}</dt>
          <dd>{benefit(def, products)}</dd>
        </div>
        <div className={k.metaRow}>
          <dt>{t('detail.where')}</dt>
          <dd>
            {ids.length > 1 && onChoose ? (
              <fieldset className={k.choices}>
                <legend className={u.srOnly}>{t('detail.chooseShop')}</legend>
                {ids.map((id) => (
                  <label key={id} className={k.choice}>
                    <input type="radio" name="reward-shop" value={id} checked={chosen === id} onChange={() => onChoose(id)} />
                    <span dir="auto">{shops.name(id) || '…'}</span>
                  </label>
                ))}
              </fieldset>
            ) : (
              ids.map((id, i) => (
                <span key={id}>
                  {i > 0 && ', '}
                  <Link className={u.link} href={`/businesses/${id}`} dir="auto">
                    {shops.name(id) || '…'}
                  </Link>
                </span>
              ))
            )}
          </dd>
        </div>
        {items.length > 0 && (
          <div className={k.metaRow}>
            <dt>{t('detail.items')}</dt>
            <dd>{f.list(items)}</dd>
          </div>
        )}
        {typeof min === 'number' && min > 0 && (
          <div className={k.metaRow}>
            <dt>{t('detail.minimumSpend')}</dt>
            <dd>{f.money(min)}</dd>
          </div>
        )}
        <div className={k.metaRow}>
          <dt>{t('detail.useBy')}</dt>
          <dd>{tp('liwaTime', { time: f.dateTime(grant.expiresAt) })}</dd>
        </div>
        <div className={k.metaRow}>
          <dt>{t('detail.combining')}</dt>
          <dd>{t('detail.combiningValue')}</dd>
        </div>
        {def.terms?.redemptionInstructions && (
          <div className={k.metaRow}>
            <dt>{t('detail.howToUse')}</dt>
            <dd className={k.serverText} lang="en" dir="auto">
              {def.terms.redemptionInstructions}
            </dd>
          </div>
        )}
      </dl>
    </section>
  );
}

function Redeemed({ at, shop }: { at: number; shop: string }) {
  const t = useT(rewardsCopy);
  const f = useFormat();
  return (
    <>
      <div className={k.redeemed} role="status">
        <IconCheckCircle size={48} />
        <p className={u.h2}>{shop ? t('detail.usedAt', { shop }) : t('detail.wasUsed')}</p>
        <p className={u.muted}>{t('detail.usedTime', { time: f.time(new Date(at).toISOString()) })}</p>
      </div>
      <ActionBar>
        <Link className={`${u.btn} ${u.btnBlock}`} href="/rewards">
          {t('detail.backToRewards')}
        </Link>
      </ActionBar>
    </>
  );
}
