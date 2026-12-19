'use client';

// /try: what a phone sees after scanning the code on the live wall. One tap signs in as the demo visitor and opens a
// demo shop. Somebody who is signed in already keeps their own account.
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useT } from '@liwa/i18n';
import { api, errorMessage, resetCsrf } from '@/core/api';
import { instrument, notoArabic } from '@/core/fonts';
import { photoUrl } from '@/core/photos';
import { SessionProvider, useSession } from '@/core/session';
import u from '@/core/ui/ui.module.css';
import { wallCopy } from './copy';
import s from './wall.module.css';

/** Al Hamra Dates (demo). */
const SHOP = '/businesses/00000000-0000-4000-8000-000000000100';

export function TryPage() {
  return (
    <SessionProvider>
      <div className={`${u.shell} ${instrument.variable} ${notoArabic.variable}`}>
        <Try />
      </div>
    </SessionProvider>
  );
}

function Try() {
  const t = useT(wallCopy);
  const { me, checking } = useSession();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function start() {
    setBusy(true);
    setError('');
    try {
      await api.post('/dev/demo-sessions', { account: 'visitor' });
      resetCsrf();
      router.push(SHOP);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  const look = `${u.btn} ${u.btnBlock}`;
  return (
    <main className={s.try}>
      {/* eslint-disable-next-line @next/next/no-img-element -- decorative */}
      <img src={photoUrl('dates')} alt="" />
      <h1>{t('try.title')}</h1>
      <p className={s.tryBody}>{t('try.body')}</p>
      {error && <p role="alert">{error}</p>}
      {me ? (
        <Link href={SHOP} className={look}>
          {t('try.start')}
        </Link>
      ) : (
        <button type="button" className={look} onClick={() => void start()} disabled={busy || checking}>
          {busy ? t('try.starting') : t('try.start')}
        </button>
      )}
      <p className={s.tryNote}>{t('try.note')}</p>
    </main>
  );
}
