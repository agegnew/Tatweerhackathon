'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { api, ApiError, errorMessage, newIdempotencyKey } from '@/core/api';
import { dateTime } from '@/core/format';
import { firstName, useSession } from '@/core/session';
import s from '@/core/ui/site.module.css';
import { useApi } from '@/core/use-api';
import { businessName, useLocations } from '@/features/discovery';

interface Stamp {
  id: string;
  businessId: string;
  kind: string;
  channel: string;
  status: string;
  awardedAt: string;
  assurance: string;
}

interface Passport {
  id: string;
  stamps: Stamp[];
  activeStampCount: number;
  challengeProgress: unknown[];
}

const KIND: Record<string, string> = { PURCHASE: 'Purchase', VISIT: 'Visit' };
const CHANNEL: Record<string, string> = { IN_STORE: 'at the stall', ONLINE: 'online' };
const TILTS = ['-5deg', '3deg', '-2deg', '6deg', '-4deg', '2deg'];

export function PassportPage() {
  const { me, checking } = useSession();
  const { region, locations } = useLocations();
  const programId = region?.passportProgramId ?? null;
  const passport = useApi<{ data: Passport }>(me && programId ? `/me/passport?programId=${programId}` : null);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState('');

  const names = useMemo(() => new Map((locations ?? []).map((l) => [l.business.id, businessName(l.business)])), [locations]);
  const notOpened = passport.error instanceof ApiError && passport.error.code === 'PASSPORT_NOT_INITIALIZED';

  if (!checking && !me) {
    return (
      <div className={s.wrap}>
        <div className={s.narrow}>
          <h1 className={s.h1}>Your Liwa passport</h1>
          <p className={s.muted} style={{ margin: 0 }}>
            Sign in to see the stamps you have collected from Liwa’s family businesses.
          </p>
          <p style={{ margin: 0 }}>
            <Link className={s.btn} href="/sign-in?next=/passport">
              Sign in
            </Link>
          </p>
        </div>
      </div>
    );
  }

  async function openPassport() {
    if (!programId) return;
    setOpening(true);
    setError('');
    try {
      await api.post('/me/passports', { programId }, { idempotencyKey: newIdempotencyKey() });
      passport.reload();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setOpening(false);
    }
  }

  const stamps = passport.data?.data.stamps.filter((st) => st.status === 'ACTIVE') ?? [];
  const empty = Math.max(3, 6 - stamps.length);

  return (
    <div className={s.wrap}>
      <div className={s.narrow} style={{ maxWidth: 880 }}>
        <section className={s.cover} aria-label="Passport holder">
          <div style={{ display: 'grid', gap: '0.35rem' }}>
            <span className={s.coverArabic} lang="ar" dir="rtl">
              جواز ليوا
            </span>
            <span>Liwa passport, Al Dhafra</span>
          </div>
          <div style={{ display: 'grid', gap: '0.1rem', textAlign: 'right' }}>
            <span style={{ opacity: 0.75, fontSize: '0.85rem' }}>Holder</span>
            <strong>{me ? (me.displayName ?? firstName(me)) : ''}</strong>
            {passport.data && (
              <span style={{ opacity: 0.75, fontSize: '0.85rem' }}>
                {stamps.length === 1 ? '1 stamp collected' : `${stamps.length} stamps collected`}
              </span>
            )}
          </div>
        </section>

        {error && (
          <p className={s.error} role="alert">
            {error}
          </p>
        )}
        {passport.error && !notOpened && (
          <p className={s.error} role="alert">
            {errorMessage(passport.error)}
          </p>
        )}

        {notOpened ? (
          <section className={s.panel}>
            <h2 className={s.h3}>Open your passport</h2>
            <p className={s.muted} style={{ margin: 0 }}>
              Your passport collects a stamp for every purchase you make from a Liwa family business. It is private to you; opening
              it does not sign you up for any messages.
            </p>
            <button type="button" className={s.btn} disabled={opening} onClick={() => void openPassport()}>
              {opening ? 'Opening…' : 'Open my passport'}
            </button>
          </section>
        ) : passport.loading || checking || !programId ? (
          <div className={s.skeleton} style={{ height: 320 }} />
        ) : passport.data ? (
          <>
            <section className={s.stampsGrid} aria-label="Stamps">
              {stamps.map((st, i) => (
                <div key={st.id} className={`${s.stamp} ${s.stampBig}`} style={{ transform: `rotate(${TILTS[i % TILTS.length]})` }}>
                  <span className={s.stampName}>{(names.get(st.businessId) ?? 'Liwa business').replace(/^Demo\s+/i, '')}</span>
                  <span className={s.stampMeta}>
                    {KIND[st.kind] ?? st.kind} {CHANNEL[st.channel] ?? ''}
                  </span>
                  <span className={s.stampMeta}>{dateTime(st.awardedAt)}</span>
                </div>
              ))}
              {Array.from({ length: empty }, (_, i) => (
                <div key={`empty-${i}`} className={`${s.stamp} ${s.stampEmpty} ${s.stampBig}`} aria-hidden="true">
                  <span className={s.stampMeta}>Next stamp</span>
                </div>
              ))}
            </section>
            <p className={s.muted} style={{ margin: 0 }}>
              {stamps.length
                ? 'Stamps are added when the merchant confirms a purchase: at the stall straight away, for online orders when you collect them.'
                : 'No stamps yet. Buy from a family business, at the stall or online, and your first stamp appears here.'}{' '}
              <Link href="/explore">Find a business on the map</Link>
            </p>
          </>
        ) : null}
      </div>
    </div>
  );
}
