'use client';

// /passport/stamps/[stampId] (cust-loyalty §2.2): the target of the "new stamp" notification. There is no single-stamp
// endpoint, so this pages through GET /me/passport (100 per page) until it finds the id. It never claims that this
// stamp counted toward a challenge (the API does not say which stamps are evidence): it shows the server's progress.
import Link from 'next/link';
import { use, useEffect, useState } from 'react';
import { pickText, useFormat, useLocale, useT } from '@liwa/i18n';
import { api } from '@/core/api';
import { dayOfMonth } from '@/core/format';
import { useSession } from '@/core/session';
import { IconStore } from '@/core/ui/icons';
import u from '@/core/ui/ui.module.css';
import { passportCopy } from './copy';
import {
  assuranceKey,
  isNotOpened,
  passportPath,
  stampKindKey,
  useChallenges,
  type ChallengeProgress,
  type Passport,
  type Stamp,
} from './data';
import { ActionBar, BackLink, ErrorNote, Pill, Row, SignInPrompt, Skeletons, useMapShops, useShopNames } from './kit';
import k from './loyalty.module.css';
import { secondaryArabic } from './passport-extras';
import { StampCard } from './stamp-card';

interface Found {
  stamp: Stamp | null;
  progress: ChallengeProgress[];
}

export function StampDetailPage({ params }: { params: Promise<{ stampId: string }> }) {
  const { stampId } = use(params);
  const t = useT(passportCopy);
  const { me, checking } = useSession();
  return (
    <div className={`${u.narrow} ${u.stack}`} style={{ gap: '1.25rem' }}>
      <BackLink href="/passport" label={t('detail.back')} />
      {checking ? (
        <Skeletons heights={[220, 60, 220]} label={t('detail.loading')} radius={24} />
      ) : me ? (
        <StampDetail key={stampId} stampId={stampId} />
      ) : (
        <SignInPrompt title={t('detail.signInTitle')} body={t('detail.signInBody')} next={`/passport/stamps/${stampId}`} />
      )}
    </div>
  );
}

function StampDetail({ stampId }: { stampId: string }) {
  const t = useT(passportCopy);
  const f = useFormat();
  const { locale } = useLocale();
  const base = useMapShops();
  const programId = base.region?.passportProgramId ?? null;
  const [found, setFound] = useState<Found | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (!programId) return;
    const controller = new AbortController();
    (async () => {
      let cursor: string | null = null;
      let progress: ChallengeProgress[] = [];
      // Page through the passport until the stamp shows up (demo passports fit in one page of 100).
      for (let page = 0; page < 20; page++) {
        const res: { data: Passport } = await api.get<{ data: Passport }>(passportPath(programId, 100, cursor), { signal: controller.signal });
        if (page === 0) progress = res.data.challengeProgress;
        const stamp = res.data.stamps.find((s) => s.id === stampId);
        if (stamp) return { stamp, progress };
        cursor = res.data.nextCursor;
        if (!cursor) break;
      }
      return { stamp: null, progress };
    })().then(
      (result) => {
        setError(null);
        setFound(result);
      },
      (err: unknown) => {
        if (err instanceof Error && err.name === 'AbortError') return;
        setError(err);
      },
    );
    return () => controller.abort();
  }, [programId, stampId, nonce]);

  const challenges = useChallenges(base.region?.id, found?.progress.map((p) => p.challengeId) ?? []);
  const shops = useShopNames(base, found?.stamp ? [found.stamp.businessId] : []);

  if (base.region && !programId) return <p className={u.notice}>{t('noProgram')}</p>;
  if (isNotOpened(error)) {
    return (
      <>
        <p className={u.notice}>{t('detail.notOpened')}</p>
        <ActionBar>
          <Link className={`${u.btn} ${u.btnBlock}`} href="/passport">
            {t('detail.toPassport')}
          </Link>
        </ActionBar>
      </>
    );
  }
  if (error || base.error) return <ErrorNote error={error ?? base.error} onRetry={error ? () => setNonce((n) => n + 1) : undefined} />;
  if (!found) return <Skeletons heights={[220, 60, 220]} label={t('detail.loading')} radius={24} />;
  if (!found.stamp) {
    return (
      <>
        <p className={u.notice}>{t('detail.notFound')}</p>
        <ActionBar>
          <Link className={`${u.btn} ${u.btnBlock}`} href="/passport">
            {t('detail.toPassport')}
          </Link>
        </ActionBar>
      </>
    );
  }

  const stamp = found.stamp;
  const reversed = stamp.status === 'REVERSED';
  const name = shops.name(stamp.businessId) || t('stamps.unknownShop');
  const kindLabel = t(`kind.${stampKindKey(stamp)}`);

  return (
    <>
      <StampCard
        name={name}
        arabic={secondaryArabic(shops, stamp.businessId, name)}
        photo={shops.photo(stamp.businessId)}
        dateLabel={f.date(stamp.awardedAt, 'short')}
        day={dayOfMonth(stamp.awardedAt)}
        kind={kindLabel}
        status={reversed ? t('detail.reversed') : undefined}
        pending={reversed}
      />

      <section className={k.card} aria-label={name}>
        <Row
          href={`/businesses/${stamp.businessId}`}
          lead={
            <span className={k.iconTile}>
              <IconStore size={22} />
            </span>
          }
          title={<span dir="auto">{name}</span>}
          sub={t('detail.openShop')}
        />
        <dl className={k.meta}>
          <div className={k.metaRow}>
            <dt>{t('detail.what')}</dt>
            <dd>{kindLabel}</dd>
          </div>
          <div className={k.metaRow}>
            <dt>{t('detail.earned')}</dt>
            <dd>{t('liwaTime', { time: f.dateTime(stamp.awardedAt) })}</dd>
          </div>
          <div className={k.metaRow}>
            <dt>{t('detail.confirmedBy')}</dt>
            <dd>{t(`assurance.${assuranceKey(stamp.assurance)}`)}</dd>
          </div>
          <div className={k.metaRow}>
            <dt>{t('detail.status')}</dt>
            <dd>{reversed ? <Pill tone="danger">{t('detail.reversed')}</Pill> : <Pill tone="green">{t('detail.active')}</Pill>}</dd>
          </div>
          {reversed && stamp.reversalReason && (
            <div className={k.metaRow}>
              <dt>{t('detail.whyReversed')}</dt>
              <dd className={k.serverText} lang="en" dir="auto">
                {stamp.reversalReason}
              </dd>
            </div>
          )}
        </dl>
      </section>

      {found.progress.length > 0 && (
        <section className={k.section} aria-labelledby="stamp-challenges">
          <h2 id="stamp-challenges" className={u.h2}>
            {t('detail.challenges')}
          </h2>
          <div className={k.list}>
            {found.progress.map((pr) => {
              const title = pickText(challenges.byId.get(pr.challengeId)?.title, locale).text || t('challenge.fallbackTitle');
              return (
                <Row
                  key={pr.challengeId}
                  href={`/challenges/${pr.challengeId}`}
                  title={<span dir="auto">{title}</span>}
                  sub={pr.completed ? t('detail.challengeDone') : t('detail.challengeProgress', { count: pr.count, target: pr.target })}
                />
              );
            })}
          </div>
          <p className={`${u.small} ${u.muted}`}>{t('detail.challengesNote')}</p>
        </section>
      )}

      {stamp.orderId && (
        <ActionBar>
          <Link className={`${u.btn} ${u.btnBlock}`} href={`/orders/${stamp.orderId}`}>
            {t('detail.receipt')}
          </Link>
        </ActionBar>
      )}
    </>
  );
}
