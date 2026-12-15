'use client';

// /wallet — the demo wallet (FE-038, cust-pay §2.4): test money for trying Liwa payments. The balance is always the
// server's; adding test money replaces the whole wallet with the server's answer, never adds locally. Opened from a
// payment ("Add test money"), `?back=/pay/<checkoutId>` gives the way back to it (only that exact path is accepted).
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useRef, useState } from 'react';
import { useFormat, useT } from '@liwa/i18n';
import { api, ApiError, newIdempotencyKey } from '@/core/api';
import { useOnline } from '@/core/online';
import { useSession } from '@/core/session';
import { IconWallet } from '@/core/ui/icons';
import u from '@/core/ui/ui.module.css';
import { useApi } from '@/core/use-api';
import { ActionBar, BackLink, ErrorNote, OfflineNote, Skeletons, useToast, type DemoWallet } from '@/features/pay';
import { walletCopy } from './copy';
import w from './wallet.module.css';

const CREDIT_MINOR = 10_000; // AED 100.00
const MAX_BALANCE_MINOR = 500_000; // AED 5,000 (contract cap), when the error has no details
const PAYMENT_PATH = /^\/pay\/[0-9a-f-]{36}$/;

/** The payment to return to, from `?back=`: only `/pay/<checkoutId>`, never another path or another site. */
export function paymentBackPath(value: string | null | undefined): string | null {
  return value && PAYMENT_PATH.test(value) ? value : null;
}

export function WalletPage() {
  const t = useT(walletCopy);
  const { me, checking } = useSession();
  const backTo = paymentBackPath(useSearchParams().get('back'));

  return (
    <div className={`${u.narrow} ${u.stack}`} style={{ gap: '1.25rem' }}>
      {backTo ? <BackLink href={backTo} label={t('backToPayment')} /> : <BackLink href="/account" label={t('back')} />}
      {checking ? (
        <Skeletons heights={[40, 150, 160]} label={t('loading')} />
      ) : me ? (
        <Wallet backTo={backTo} />
      ) : (
        <>
          <div className={u.stack} style={{ gap: '0.5rem' }}>
            <h1 className={u.title}>{t('signInTitle')}</h1>
            <p className={u.muted}>{t('signInBody')}</p>
          </div>
          <ActionBar>
            <Link className={`${u.btn} ${u.btnBlock}`} href={`/sign-in?next=${encodeURIComponent(backTo ? `/wallet?back=${backTo}` : '/wallet')}`}>
              {t('signIn')}
            </Link>
          </ActionBar>
        </>
      )}
    </div>
  );
}

function Wallet({ backTo }: { backTo: string | null }) {
  const t = useT(walletCopy);
  const f = useFormat();
  const online = useOnline();
  const loaded = useApi<{ data: DemoWallet }>('/me/demo-wallet');
  const [fresh, setFresh] = useState<DemoWallet | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ error?: unknown; message?: string; retry?: boolean } | null>(null);
  const [toast, showToast] = useToast();
  const tapKey = useRef<string | null>(null);
  const wallet = fresh ?? loaded.data?.data;

  async function add() {
    if (busy || !online) return;
    tapKey.current ??= newIdempotencyKey(); // one tap, one credit: a network retry reuses the key
    setBusy(true);
    setFailure(null);
    try {
      const res = await api.post<{ data: DemoWallet }>('/me/demo-wallet/credits', { amountMinor: CREDIT_MINOR }, { idempotencyKey: tapKey.current });
      tapKey.current = null;
      setFresh(res.data);
      showToast(t('added', { amount: f.money(CREDIT_MINOR) }));
    } catch (err) {
      if (!(err instanceof ApiError) || err.status === 0 || err.status >= 500) {
        setFailure({ error: err, retry: true });
        return;
      }
      tapKey.current = null;
      if (err.code === 'DEMO_CREDIT_LIMIT') {
        const max = err.details[0]?.maxBalanceMinor;
        setFailure({ message: t('limit', { amount: f.money(typeof max === 'number' ? max : MAX_BALANCE_MINOR) }) });
      } else if (err.status === 429) setFailure({ message: t('rateLimited') });
      else setFailure({ error: err });
    } finally {
      setBusy(false);
    }
  }

  if (loaded.error instanceof ApiError && loaded.error.status === 404) {
    return (
      <>
        <h1 className={u.title}>{t('title')}</h1>
        <p className={u.notice}>{t('unavailable')}</p>
        <Link className={u.textButton} href="/" style={{ justifySelf: 'start', minHeight: 44, display: 'inline-flex', alignItems: 'center' }}>
          {t('backToMap')}
        </Link>
      </>
    );
  }
  if (!wallet) {
    return loaded.error ? <ErrorNote error={loaded.error} onRetry={loaded.reload} /> : <Skeletons heights={[40, 150, 160]} label={t('loading')} />;
  }

  const transactions = [...wallet.transactions].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 50);

  return (
    <>
      <div className={w.head}>
        <h1 className={u.title}>{t('title')}</h1>
        <span className={u.pill}>{t('pill')}</span>
      </div>

      <section className={w.balanceCard} aria-labelledby="wallet-balance">
        <span id="wallet-balance" className={w.balanceLabel}>
          {t('balance')}
        </span>
        <span className={w.balance} aria-live="polite">
          {f.money(wallet.balanceMinor)}
        </span>
        <span className={w.balanceNote}>{t('balanceNote')}</span>
      </section>

      {failure && <ErrorNote error={failure.error} message={failure.message} onRetry={failure.retry ? () => void add() : undefined} />}

      <ActionBar note={<OfflineNote online={online} />}>
        {/* Topped up on the way to a payment: going back is now the main thing to do. */}
        {backTo && fresh && (
          <Link className={`${u.btn} ${u.btnBlock}`} href={backTo}>
            {t('returnToPayment')}
          </Link>
        )}
        <button
          type="button"
          className={`${u.btn} ${backTo && fresh ? u.btnSecondary : ''} ${u.btnBlock}`}
          disabled={busy || !online}
          aria-busy={busy || undefined}
          onClick={() => void add()}
        >
          {busy ? t('adding') : t('add', { amount: f.money(CREDIT_MINOR) })}
        </button>
      </ActionBar>

      <section className={u.stack} style={{ gap: '0.25rem' }} aria-labelledby="wallet-history">
        <h2 id="wallet-history" className={u.h2}>
          {t('history')}
        </h2>
        {transactions.length === 0 ? (
          <p className={`${u.small} ${u.muted}`} style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
            <IconWallet size={18} />
            {t('emptyHistory')}
          </p>
        ) : (
          <ul className={w.history}>
            {transactions.map((tx) => {
              const plus = tx.amountMinor > 0;
              const amount = f.money(Math.abs(tx.amountMinor));
              return (
                <li key={tx.id} className={w.tx}>
                  <span className={w.txReason} dir="auto">
                    {tx.reason}
                  </span>
                  <span className={`${w.txAmount} ${plus ? w.plus : ''}`}>
                    <span className={u.srOnly}>{plus ? t('credit', { amount }) : t('debit', { amount })}</span>
                    <span aria-hidden="true" dir="ltr">
                      {plus ? '+' : '−'}
                      {amount}
                    </span>
                  </span>
                  <span className={w.txWhen}>{f.dateTime(tx.createdAt)}</span>
                </li>
              );
            })}
          </ul>
        )}
      </section>
      {toast}
    </>
  );
}
