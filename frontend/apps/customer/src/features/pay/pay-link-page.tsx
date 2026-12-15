'use client';

// /pay — the page the merchant's QR opens (FE-016, cust-pay §2.1). It shows who is paid, the items and the total before
// anything is bound or charged; the customer's tap on "Confirm {total} to {merchant}" is the explicit confirmation that
// claims the sale for this session. The token lives in the URL fragment only until the first render reads it.
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useFormat, useT } from '@liwa/i18n';
import { api, ApiError, newIdempotencyKey } from '@/core/api';
import { useOnline } from '@/core/online';
import { useSession } from '@/core/session';
import { IconClock, IconQr, IconReceipt } from '@/core/ui/icons';
import u from '@/core/ui/ui.module.css';
import { useApi } from '@/core/use-api';
import { useCountdown } from '@/core/use-countdown';
import { payCopy } from './copy';
import { ActionBar, BackLink, ErrorNote, OfflineNote, Skeletons } from './kit';
import s from './pay.module.css';
import { MerchantHeader, SaleLines, useBranchName, useMerchant } from './sale-parts';
import { clearSecret, extractToken, PAY_TOKEN_KEY, readBoundAs, storeBoundAs, storeSecret, takeFragmentSecret } from './secret';
import type { Checkout, CheckoutLink } from './types';

/** Why this code can't be paid: unknown, timed out, paid already (e.g. cash at the counter), no longer open, or taken. */
type Blocked = 'invalid' | 'expired' | 'paid' | 'closed' | 'claimedByOther';
/** Codes this page forgets, so a reload shows the scan screen instead of the same dead end. */
const FORGET: ReadonlySet<Blocked> = new Set(['invalid', 'expired', 'paid', 'closed']);

export function PayLinkPage() {
  const t = useT(payCopy);
  // `undefined` until the browser has read the fragment / storage (first effect).
  const [token, setToken] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the token is only readable in the browser
    setToken(takeFragmentSecret(PAY_TOKEN_KEY, '/pay'));
    // A second scan while this page is open only changes the fragment.
    const onHash = () => {
      if (window.location.hash) setToken(takeFragmentSecret(PAY_TOKEN_KEY, '/pay'));
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  return (
    <div className={`${u.narrow} ${u.stack}`} style={{ gap: '1.25rem' }}>
      <BackLink href="/" label={t('back.explore')} />
      {token === undefined ? (
        <Skeletons heights={[64, 220]} label={t('loading')} />
      ) : token === null ? (
        <NoCode onToken={setToken} />
      ) : (
        <LinkReview key={token} token={token} onForget={() => setToken(null)} />
      )}
    </div>
  );
}

/** No code in the URL or this tab: how to scan, plus a field for a shared link. */
function NoCode({ onToken }: { onToken: (token: string) => void }) {
  const t = useT(payCopy);
  const [value, setValue] = useState('');
  const [invalid, setInvalid] = useState(false);

  function submit(e: FormEvent) {
    e.preventDefault();
    const token = extractToken(value);
    if (!token) {
      setInvalid(true);
      return;
    }
    storeSecret(PAY_TOKEN_KEY, token);
    setValue('');
    onToken(token);
  }

  return (
    <>
      <div className={u.stack} style={{ gap: '0.75rem' }}>
        <span className={s.illustration} aria-hidden="true">
          <IconQr size={30} />
        </span>
        <h1 className={u.title}>{t('link.noCodeTitle')}</h1>
        <p className={u.muted}>{t('link.noCodeBody')}</p>
      </div>
      <form className={`${u.card} ${u.cardPad} ${s.paste}`} onSubmit={submit} noValidate>
        <label className={u.label} htmlFor="pay-link">
          {t('link.pasteLabel')}
        </label>
        <input
          id="pay-link"
          className={s.input}
          type="url"
          inputMode="url"
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="go"
          value={value}
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? 'pay-link-error' : 'pay-link-hint'}
          onChange={(e) => {
            setValue(e.target.value);
            setInvalid(false);
          }}
        />
        {invalid ? (
          <p id="pay-link-error" className={u.error} role="alert">
            {t('link.pasteInvalid')}
          </p>
        ) : (
          <p id="pay-link-hint" className={u.hint}>
            {t('link.pasteHint')}
          </p>
        )}
        <button type="submit" className={`${u.btn} ${u.btnSecondary} ${u.btnBlock}`} disabled={!value.trim()}>
          {t('link.continue')}
        </button>
      </form>
      <div className={s.secondaryActions}>
        <Link className={u.textButton} href="/">
          {t('backToMap')}
        </Link>
      </div>
    </>
  );
}

function LinkReview({ token, onForget }: { token: string; onForget: () => void }) {
  const t = useT(payCopy);
  const f = useFormat();
  const router = useRouter();
  const online = useOnline();
  const { me, checking, signOut } = useSession();
  const link = useApi<{ data: CheckoutLink }>(`/checkout-links/${encodeURIComponent(token)}`);
  const data = link.data?.data;
  const checkout = data?.checkout;
  const merchant = useMerchant(checkout?.businessId, data?.businessDisplayName);
  const branch = useBranchName(checkout?.businessId, checkout?.branchId, checkout?.branchDisplayName);
  const countdown = useCountdown(data?.tokenExpiresAt);

  const [busy, setBusy] = useState(false);
  const [blocked, setBlocked] = useState<Blocked | null>(null);
  const [failure, setFailure] = useState<{ error?: unknown; message?: string; retry?: boolean } | null>(null);
  const claimKey = useRef<{ intent: string; key: string } | null>(null);

  // A code that can never work again is forgotten, so a reload shows the scan screen instead of the same error.
  // Only an OPEN sale can be confirmed: a QR still on show after the merchant took cash without a scan reads PAID.
  const loadError = link.error instanceof ApiError ? link.error : null;
  const notMine = data !== undefined && data.claimState !== 'CLAIMED_BY_YOU';
  const loadBlocked: Blocked | null =
    loadError?.status === 404
      ? 'invalid'
      : loadError?.status === 410 || loadError?.code === 'QR_EXPIRED'
        ? 'expired'
        : notMine && checkout?.status === 'PAID'
          ? 'paid'
          : data?.claimState === 'CLAIMED_BY_OTHER'
            ? 'claimedByOther'
            : notMine && checkout && checkout.status !== 'OPEN'
              ? 'closed'
              : null;
  const timedOut = countdown.expired && !busy;
  const shown: Blocked | null = blocked ?? loadBlocked ?? (timedOut ? 'expired' : null);

  useEffect(() => {
    if (shown && FORGET.has(shown)) clearSecret(PAY_TOKEN_KEY);
  }, [shown]);

  // Already bound to this session (a reload, a re-scan, or back from sign-in after claiming): go straight on.
  useEffect(() => {
    if (data?.claimState !== 'CLAIMED_BY_YOU' || !checkout || checking) return;
    if (!readBoundAs(checkout.id)) storeBoundAs(checkout.id, me ? 'user' : 'guest');
    clearSecret(PAY_TOKEN_KEY);
    router.replace(`/pay/${checkout.id}`);
  }, [data?.claimState, checkout, checking, me, router]);

  async function claim() {
    if (!checkout || busy || !online) return;
    const intent = `${checkout.id}:${checkout.version}`;
    if (claimKey.current?.intent !== intent) claimKey.current = { intent, key: newIdempotencyKey() };
    setBusy(true);
    setFailure(null);
    try {
      const res = await api.post<{ data: Checkout }>(
        `/checkout-links/${encodeURIComponent(token)}/claim`,
        { acceptedVersion: checkout.version, confirmedMerchantAndTotal: true },
        { idempotencyKey: claimKey.current.key },
      );
      storeBoundAs(res.data.id, me ? 'user' : 'guest');
      clearSecret(PAY_TOKEN_KEY);
      router.replace(`/pay/${res.data.id}`);
    } catch (err) {
      setBusy(false);
      if (!(err instanceof ApiError) || err.status === 0) {
        setFailure({ error: err, retry: true }); // "Try again" reuses the same key: the claim happens once
        return;
      }
      claimKey.current = null;
      if (err.code === 'CHECKOUT_ALREADY_CLAIMED') setBlocked('claimedByOther');
      else if (err.code === 'CHECKOUT_STATE_CONFLICT') setBlocked(err.details[0]?.status === 'PAID' ? 'paid' : 'closed');
      else if (err.status === 410) setBlocked('expired');
      else if (err.status === 404) setBlocked('invalid');
      else if (err.code === 'VERSION_CONFLICT' || err.status === 412) {
        setFailure({ message: t('link.changed') });
        link.reload();
      } else if (err.status === 429) setFailure({ message: t('link.rateLimited') });
      else setFailure({ error: err });
    }
  }

  if (shown) {
    const text = { invalid: t('link.invalid'), expired: t('link.expired'), paid: t('link.paid'), closed: t('link.closed'), claimedByOther: t('link.claimedByOther') }[shown];
    return (
      <>
        <div className={u.stack} style={{ gap: '0.75rem' }}>
          <span className={s.neutralIcon} aria-hidden="true">
            {shown === 'expired' || shown === 'closed' ? <IconClock size={28} /> : shown === 'paid' ? <IconReceipt size={28} /> : <IconQr size={28} />}
          </span>
          <h1 className={u.title}>{text}</h1>
          {shown !== 'claimedByOther' && <p className={u.muted}>{shown === 'paid' ? t('link.paidBody') : t('link.nothingCharged')}</p>}
        </div>
        <ActionBar>
          <Link className={`${u.btn} ${u.btnBlock}`} href="/">
            {t('backToMap')}
          </Link>
        </ActionBar>
        {shown !== 'claimedByOther' && (
          <div className={s.secondaryActions}>
            <button
              type="button"
              className={u.textButton}
              onClick={() => {
                clearSecret(PAY_TOKEN_KEY);
                onForget();
              }}
            >
              {t('link.useAnother')}
            </button>
          </div>
        )}
      </>
    );
  }

  if (link.error && !data) {
    return <ErrorNote error={link.error} onRetry={link.reload} />;
  }

  if (!checkout || data?.claimState === 'CLAIMED_BY_YOU') {
    return <Skeletons heights={[64, 220]} label={t('loading')} />;
  }

  const amount = f.money(checkout.money.totalMinor);
  const disabled = busy || !online || checking;
  const nextPath = encodeURIComponent('/pay');

  return (
    <>
      <MerchantHeader merchant={merchant} branch={branch} />
      <h1 className={u.title}>{t('link.title')}</h1>

      <section className={`${u.card} ${u.cardPad} ${u.stack}`}>
        <SaleLines lines={checkout.lines} money={checkout.money} label={t('link.itemsLabel')} />
        {checkout.isSimulated && <span className={`${u.pill} ${s.testPill}`}>{t('testPill')}</span>}
      </section>

      {countdown.secondsLeft !== null && (
        <>
          <p className={s.countdown} aria-hidden="true">
            <IconClock size={16} />
            {t('link.validFor', { time: countdown.label })}
          </p>
          <p className={u.srOnly} role="status">
            {countdown.secondsLeft <= 60 ? t('link.endingSoon') : ''}
          </p>
        </>
      )}
      <p className={`${u.small} ${u.muted}`}>{t('link.noCharge')}</p>

      {failure && <ErrorNote error={failure.error} message={failure.message} onRetry={failure.retry ? () => void claim() : undefined} />}

      {me ? (
        <>
          <ActionBar note={<OfflineNote online={online} />}>
            <button type="button" className={`${u.btn} ${u.btnBlock}`} disabled={disabled} aria-busy={busy || undefined} onClick={() => void claim()}>
              {busy ? t('link.confirming') : t('link.confirm', { amount, name: merchant.name })}
            </button>
          </ActionBar>
          <p className={`${u.small} ${u.muted}`}>
            {t('link.payingAs', { name: me.displayName ?? '' })}{' '}
            <button type="button" className={`${u.textButton} ${s.tapText}`} onClick={() => void signOut()}>
              {t('link.notYou')}
            </button>
          </p>
        </>
      ) : (
        <>
          <ActionBar note={<OfflineNote online={online} />}>
            <Link className={`${u.btn} ${u.btnBlock}`} href={`/sign-in?next=${nextPath}`} aria-disabled={checking || undefined}>
              {t('link.signInToStamp')}
            </Link>
          </ActionBar>
          <div className={u.stack} style={{ gap: '0.5rem' }}>
            <button
              type="button"
              className={`${u.btn} ${u.btnSecondary} ${u.btnBlock}`}
              disabled={disabled}
              aria-busy={busy || undefined}
              onClick={() => void claim()}
            >
              {busy ? t('link.confirming') : t('link.payAsGuest')}
            </button>
            <p className={`${u.small} ${u.muted}`}>{t('link.guestNote')}</p>
          </div>
        </>
      )}
    </>
  );
}
