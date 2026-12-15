'use client';

// /rewards (FE-021, cust-loyalty §2.7): the visitor's rewards from GET /me/rewards. Ready ones first, then used and
// past ones as history. No sum, balance or "worth" anywhere: rewards are not a wallet.
import Link from 'next/link';
import { useMemo } from 'react';
import { useT } from '@liwa/i18n';
import { useSession } from '@/core/session';
import u from '@/core/ui/ui.module.css';
import { isUsableGrant, useOnVisible, useRewards, type RewardGrant } from './data';
import { ActionBar, ErrorNote, PageTitle, SignInPrompt, Skeletons, useShops } from './kit';
import k from './loyalty.module.css';
import { GrantRow, useProductNames } from './reward-parts';
import { rewardsCopy } from './rewards-copy';

export function RewardsPage() {
  const t = useT(rewardsCopy);
  const { me, checking } = useSession();
  if (checking) {
    return (
      <div className={u.narrow}>
        <PageTitle title={t('title')} other={t('titleOther')} />
        <Skeletons heights={[84, 84]} label={t('loading')} />
      </div>
    );
  }
  if (!me) {
    return (
      <div className={`${u.narrow} ${u.stack}`} style={{ gap: '1.25rem' }}>
        <SignInPrompt title={t('signInTitle')} body={t('signInBody')} next="/rewards" />
      </div>
    );
  }
  return <Rewards />;
}

function Rewards() {
  const t = useT(rewardsCopy);
  const tc = useT();
  const list = useRewards(true);
  useOnVisible(list.reload);

  const grants = list.items;
  const { ready, past } = useMemo(() => {
    const all = grants ?? [];
    return { ready: all.filter(isUsableGrant), past: all.filter((g) => !isUsableGrant(g)) };
  }, [grants]);
  const ids = useMemo(() => [...new Set((grants ?? []).flatMap((g) => g.definition.terms?.redeemingBusinessIds ?? []))], [grants]);
  const shops = useShops(ids);
  const definitions = useMemo(() => (grants ?? []).map((g) => g.definition), [grants]);
  const products = useProductNames(definitions);

  const section = (id: string, title: string, items: RewardGrant[]) =>
    items.length > 0 && (
      <section className={k.section} aria-labelledby={id}>
        <h2 id={id} className={u.h2}>
          {title}
        </h2>
        <div className={k.list}>
          {items.map((g) => (
            <GrantRow key={g.id} grant={g} shops={shops} products={products} />
          ))}
        </div>
      </section>
    );

  return (
    <div className={u.narrow}>
      <PageTitle title={t('title')} other={t('titleOther')} sub={<p className={u.muted}>{t('intro')}</p>} />
      {!grants ? (
        list.error ? (
          <ErrorNote error={list.error} onRetry={list.reload} />
        ) : (
          <Skeletons heights={[84, 84, 84]} label={t('loading')} />
        )
      ) : grants.length === 0 ? (
        <>
          <p className={u.notice}>{t('empty')}</p>
          <ActionBar>
            <Link className={`${u.btn} ${u.btnBlock}`} href="/challenges">
              {t('emptyAction')}
            </Link>
          </ActionBar>
        </>
      ) : (
        <>
          {list.error !== undefined && <ErrorNote error={list.error} onRetry={list.reload} />}
          {section('rewards-ready', t('ready', { count: ready.length }), ready)}
          {section('rewards-past', t('past', { count: past.length }), past)}
          {list.hasMore && (
            <button
              type="button"
              className={`${u.btn} ${u.btnSecondary} ${u.btnBlock}`}
              disabled={list.loadingMore}
              aria-busy={list.loadingMore || undefined}
              onClick={list.loadMore}
            >
              {tc('ui.showMore')}
            </button>
          )}
        </>
      )}
    </div>
  );
}
