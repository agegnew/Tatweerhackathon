'use client';

// /claim — save a guest purchase to the passport (FE-017, cust-pay §2.3). The merchant's "Save to passport" link carries
// a one-time code in the fragment; the preview never uses it up, and only a signed-in account can save it. After the
// save the stamp is added by the backend within about a second, and this page shows it arrive.
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { useFormat, useT } from '@liwa/i18n';
import { api, ApiError, newIdempotencyKey } from '@/core/api';
import { cleanName } from '@/core/format';
import { useOnline } from '@/core/online';
import { useSession } from '@/core/session';
import { IconCheckCircle, IconClock, IconInfo, IconReceipt } from '@/core/ui/icons';
import u from '@/core/ui/ui.module.css';
import { useApi } from '@/core/use-api';
import { usePoll } from '@/core/use-poll';
import { payCopy } from './copy';
import { ActionBar, BackLink, ErrorNote, OfflineNote, Skeletons } from './kit';
import s from './pay.module.css';
import { useMerchant } from './sale-parts';
import { CLAIM_TOKEN_KEY, clearSecret, stampJustAwarded, takeFragmentSecret } from './secret';
import { StampOutcome } from './stamp-outcome';
import type { ReceiptClaimPreview } from './types';

interface ClaimedOrder {
  id: string;
  reference: string;
  businessId: string;
  channel: string;
  stampStatus?: string;
  createdAt?: string;
}

type Blocked = 'invalid' | 'expired' | 'alreadySaved' | 'noToken';

export function ReceiptClaimPage() {
  const t = useT(payCopy);
  const [token, setToken] = useState<string | null | undefined>(undefined);
  const [claimed, setClaimed] = useState<ClaimedOrder | null>(null);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the code is only readable in the browser
    setToken(takeFragmentSecret(CLAIM_TOKEN_KEY, '/claim'));
  }, []);

  return (
    <div className={`${u.narrow} ${u.stack}`} style={{ gap: '1.25rem' }}>
      <BackLink href="/orders" label={t('back.orders')} />
      {claimed ? (
        <Claimed first={claimed} />
      ) : token === undefined ? (
        <Skeletons heights={[56, 140]} label={t('loading')} />
      ) : token === null ? (
        <BlockedView kind="noToken" />
      ) : (
        <ClaimPreview token={token} onClaimed={setClaimed} />
      )}
    </div>
  );
}

function BlockedView({ kind }: { kind: Blocked }) {
  const t = useT(payCopy);
  const text = { noToken: t('claim.noToken'), invalid: t('claim.invalid'), expired: t('claim.expired'), alreadySaved: t('claim.alreadySaved') }[kind];
  return (
    <>
      <div className={u.stack} style={{ gap: '0.75rem' }}>
        <span className={s.neutralIcon} aria-hidden="true">
          {kind === 'expired' ? <IconClock size={28} /> : kind === 'alreadySaved' ? <IconInfo size={28} /> : <IconReceipt size={28} />}
        </span>
        <h1 className={u.title}>{kind === 'noToken' ? t('claim.title') : text}</h1>
        {kind === 'noToken' && <p className={u.muted}>{text}</p>}
      </div>
      <ActionBar>
        {kind === 'alreadySaved' ? (
          <Link className={`${u.btn} ${u.btnBlock}`} href="/orders">
            {t('claim.goToOrders')}
          </Link>
        ) : (
          <Link className={`${u.btn} ${u.btnBlock}`} href="/">
            {t('backToMap')}
          </Link>
        )}
      </ActionBar>
    </>
  );
}

function ClaimPreview({ token, onClaimed }: { token: string; onClaimed: (order: ClaimedOrder) => void }) {
  const t = useT(payCopy);
  const f = useFormat();
  const router = useRouter();
  const online = useOnline();
  const { me, checking, signOut } = useSession();
  const preview = useApi<{ data: ReceiptClaimPreview }>(`/receipt-claims/${encodeURIComponent(token)}`);
  const data = preview.data?.data;

  const [busy, setBusy] = useState(false);
  const [blocked, setBlocked] = useState<Blocked | null>(null);
  const [failure, setFailure] = useState<{ error?: unknown; message?: string; retry?: boolean } | null>(null);
  const key = useRef<{ intent: string; key: string } | null>(null);

  const loadError = preview.error instanceof ApiError ? preview.error : null;
  const loadBlocked: Blocked | null =
    loadError?.status === 404 || loadError?.status === 400
      ? 'invalid'
      : loadError?.status === 410
        ? 'expired'
        : loadError?.status === 409
          ? 'alreadySaved'
          : null;
  const shown = blocked ?? loadBlocked;

  useEffect(() => {
    if (shown) clearSecret(CLAIM_TOKEN_KEY);
  }, [shown]);

  async function save() {
    if (!data || busy || !online) return;
    const intent = `${data.orderId}:${token}`;
    if (key.current?.intent !== intent) key.current = { intent, key: newIdempotencyKey() };
    setBusy(true);
    setFailure(null);
    try {
      const res = await api.post<{ data: ClaimedOrder }>(`/orders/${encodeURIComponent(data.orderId)}/claim`, { claimToken: token }, { idempotencyKey: key.current.key });
      clearSecret(CLAIM_TOKEN_KEY);
      onClaimed(res.data);
    } catch (err) {
      setBusy(false);
      if (!(err instanceof ApiError) || err.status === 0) {
        setFailure({ error: err, retry: true }); // same key on retry
        return;
      }
      key.current = null;
      if (err.status === 401) router.push(`/sign-in?next=${encodeURIComponent('/claim')}`); // the code stays in this tab
      else if (err.status === 409) setBlocked('alreadySaved');
      else if (err.status === 410) setBlocked('expired');
      else if (err.status === 404 || err.status === 400) setBlocked('invalid');
      else if (err.status === 429) setFailure({ message: t('claim.rateLimited') });
      else setFailure({ error: err });
    }
  }

  if (shown) return <BlockedView kind={shown} />;
  if (preview.error && !data) {
    const limited = loadError?.status === 429;
    return <ErrorNote error={limited ? undefined : preview.error} message={limited ? t('claim.rateLimited') : undefined} onRetry={preview.reload} />;
  }
  if (!data) return <Skeletons heights={[56, 140]} label={t('loading')} />;

  return (
    <>
      <div className={u.stack} style={{ gap: '0.75rem' }}>
        <span className={s.illustration} aria-hidden="true">
          <IconReceipt size={28} />
        </span>
        <h1 className={u.title}>{t('claim.title')}</h1>
      </div>

      <section className={`${u.card} ${u.cardPad} ${u.stack}`} style={{ gap: '0.3rem' }}>
        <span className={s.merchantName} dir="auto">
          {f.list(data.businessNames.map((n) => cleanName(n)))}
        </span>
        <span className={u.muted}>
          {t('outcome.receipt')} <bdi dir="ltr">{data.receiptReference}</bdi>
        </span>
        {data.claimExpiresAt && <span className={`${u.small} ${u.muted}`}>{t('claim.validUntil', { date: f.date(data.claimExpiresAt, 'medium') })}</span>}
      </section>

      {failure && <ErrorNote error={failure.error} message={failure.message} onRetry={failure.retry ? () => void save() : undefined} />}

      {me ? (
        <>
          <ActionBar note={<OfflineNote online={online} />}>
            <button type="button" className={`${u.btn} ${u.btnBlock}`} disabled={busy || !online || checking} aria-busy={busy || undefined} onClick={() => void save()}>
              {busy ? t('claim.saving') : t('claim.save')}
            </button>
          </ActionBar>
          <p className={`${u.small} ${u.muted}`}>
            {t('claim.savingAs', { name: me.displayName ?? '' })}{' '}
            <button type="button" className={`${u.textButton} ${s.tapText}`} onClick={() => void signOut()}>
              {t('link.notYou')}
            </button>
          </p>
        </>
      ) : (
        <ActionBar>
          <Link className={`${u.btn} ${u.btnBlock}`} href={`/sign-in?next=${encodeURIComponent('/claim')}`} aria-disabled={checking || undefined}>
            {t('claim.signInToSave')}
          </Link>
        </ActionBar>
      )}
      <p className={`${u.small} ${u.muted}`}>{t('claim.noMarketing')}</p>
    </>
  );
}

/** Saved: the stamp turns from "being added" to stamped within a second or two (poll every 2 s, up to 30 s). */
function Claimed({ first }: { first: ClaimedOrder }) {
  const t = useT(payCopy);
  const merchant = useMerchant(first.businessId);
  const poll = usePoll<ClaimedOrder>(async (signal) => (await api.get<{ data: ClaimedOrder }>(`/orders/${encodeURIComponent(first.id)}`, { signal })).data, {
    key: first.id,
    intervalMs: 2000,
    maxMs: 30_000,
    until: (o) => o.stampStatus !== 'PENDING_SYNC' && o.stampStatus !== 'PENDING_FULFILLMENT',
  });
  const order = poll.data ?? first;

  const [isNew, setIsNew] = useState(false);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reading browser storage once the server answered
    if (stampJustAwarded(order.id, order.stampStatus)) setIsNew(true);
  }, [order.id, order.stampStatus]);

  return (
    <>
      <div className={s.successHead} role="status">
        <span className={s.successIcon}>
          <IconCheckCircle size={30} />
        </span>
        <h1 className={u.title}>{t('claim.savedTitle')}</h1>
        <p className={u.muted}>
          {t('outcome.reference')} <bdi dir="ltr">{order.reference}</bdi>
        </p>
      </div>
      <StampOutcome stampStatus={order.stampStatus} merchant={merchant} channel={order.channel} when={order.createdAt} isNew={isNew} />
      <ActionBar>
        <Link className={`${u.btn} ${u.btnBlock}`} href="/passport">
          {t('outcome.openPassport')}
        </Link>
      </ActionBar>
      <div className={s.secondaryActions}>
        <Link className={u.textButton} href={`/orders/${order.id}`}>
          {t('claim.viewReceipt')}
        </Link>
      </div>
    </>
  );
}
