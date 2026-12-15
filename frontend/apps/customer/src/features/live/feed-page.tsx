'use client';

// /feed: Live Liwa (FE-027 customer side). Short, time-limited news from family businesses, newest first (the API
// order; nobody pays to rank). Everyone / Following (signed in; a guest is sent to sign-in and the personal feed is
// never requested without a session), kind chips filter the loaded posts, posts drop out the minute they end, and
// /feed?post={id} scrolls to a shared post or says plainly that it ended.
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { useLocale, useT } from '@liwa/i18n';
import { api, ApiError } from '@/core/api';
import { useSession } from '@/core/session';
import { IconInfo, IconMegaphone } from '@/core/ui/icons';
import u from '@/core/ui/ui.module.css';
import { ReportButton } from '@/features/reports';
import { BackLink, discoveryCopy, ErrorNote, LiveSegments, Skeletons, useLocationIndex, useMinuteClock, usePaged } from '@/features/discovery';
import { liveCopy } from './copy';
import { PostCard, type Merchant } from './post-card';
import type { Post, PostKind } from './types';
import { useFeedLookups } from './use-feed-lookups';
import l from './live.module.css';

const KINDS: PostKind[] = ['LIVE_OFFER', 'VIDEO', 'PRODUCT', 'ANNOUNCEMENT'];
const FOLLOWING_PATH = '/feed?tab=following';

type DeepLink = { id: string; state: 'found' | 'extra' | 'ended' | 'missing'; post?: Post };

export function FeedPage() {
  const t = useT(liveCopy);
  const td = useT(discoveryCopy);
  const { locale } = useLocale();
  const router = useRouter();
  const params = useSearchParams();
  const { me, checking } = useSession();
  const tab: 'everyone' | 'following' = params.get('tab') === 'following' ? 'following' : 'everyone';
  const linked = params.get('post');
  const { region, byBusiness, byBranch, loading: locationsLoading, error: regionError } = useLocationIndex();
  const now = useMinuteClock();
  const [kind, setKind] = useState<PostKind | 'all'>('all');
  const [deep, setDeep] = useState<DeepLink | null>(null);
  const [flash, setFlash] = useState<string | null>(null);

  const waitForSession = tab === 'following' && (checking || !me);
  const path = region && !waitForSession ? `/feed?regionId=${region.id}${tab === 'following' ? '&following=true' : ''}&limit=20` : null;
  const feed = usePaged<Post>(path);
  // A guest on ?tab=following, or a session that ended meanwhile (401): offer sign-in, never request the personal feed.
  const sessionGone = feed.error instanceof ApiError && feed.error.status === 401;
  const guestOnFollowing = tab === 'following' && ((!checking && !me) || sessionGone);

  // A shared post that is live but not on the loaded pages is shown first.
  const all = useMemo(() => {
    const extra = deep?.state === 'extra' && deep.post && !feed.items.some((p) => p.id === deep.id) ? [deep.post] : [];
    return [...extra, ...feed.items];
  }, [deep, feed.items]);
  // Posts leave the list the minute they end (the API would drop them on the next load anyway).
  const live = useMemo(() => all.filter((p) => !p.endsAt || now === null || Date.parse(p.endsAt) > now), [all, now]);
  const shown = kind === 'all' ? live : live.filter((p) => p.kind === kind);
  const lookups = useFeedLookups(all, byBusiness, !locationsLoading);

  // Deep link: find the post once the first page is in; otherwise ask the single-post read (planned backend A2).
  const ready = path !== null && !feed.loading && !feed.error;
  useEffect(() => {
    if (!linked || !ready || deep?.id === linked) return;
    if (feed.items.some((p) => p.id === linked)) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- reacting to the loaded page is the point here
      setDeep({ id: linked, state: 'found' });
      return;
    }
    let current = true;
    api
      .get<{ data: Post }>(`/posts/${encodeURIComponent(linked)}`)
      .then((res) => {
        if (!current) return;
        const post = res.data;
        const running = post.status === 'PUBLISHED' && (!post.endsAt || Date.parse(post.endsAt) > Date.now());
        setDeep(running ? { id: linked, state: 'extra', post } : { id: linked, state: 'ended' });
      })
      // 404: unknown, hidden or a draft (or the single-post read is not deployed yet). Either way it is not live.
      .catch(() => {
        if (current) setDeep({ id: linked, state: 'missing' });
      });
    return () => {
      current = false;
    };
  }, [linked, ready, feed.items, deep?.id]);

  // Scroll to the shared post and outline it for 2 s.
  const target = deep && (deep.state === 'found' || deep.state === 'extra') ? deep.id : null;
  useEffect(() => {
    if (!target) return;
    const el = document.getElementById(`post-${target}`);
    if (!el) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
    // eslint-disable-next-line react-hooks/set-state-in-effect -- a one-off highlight after scrolling
    setFlash(target);
    const id = setTimeout(() => setFlash(null), 2000);
    return () => clearTimeout(id);
  }, [target]);

  const chooseTab = (next: 'everyone' | 'following') => {
    if (next === tab) return;
    if (next === 'following' && !checking && !me) {
      router.push(`/sign-in?next=${encodeURIComponent(FOLLOWING_PATH)}`);
      return;
    }
    setKind('all');
    router.replace(next === 'following' ? FOLLOWING_PATH : '/feed', { scroll: false });
  };

  const merchantOf = (post: Post): Merchant | null | undefined => {
    const pin = byBusiness.get(post.businessId);
    if (pin) return pin.business;
    if (post.business) return { id: post.business.id, name: post.business.name, slug: post.business.slug };
    if (locationsLoading) return undefined;
    const fetched = lookups.businesses.get(post.businessId);
    return fetched === undefined ? undefined : fetched;
  };

  const loading = feed.loading || (path === null && !guestOnFollowing && !regionError);
  const error = regionError ?? feed.error;

  return (
    <div className={l.page}>
      <BackLink href="/" label={td('back.explore')} />
      <header className={l.head}>
        <h1 className={u.display}>{t('title')}</h1>
        {locale === 'en' && (
          <span className={`${u.arabic} ${l.arabicTitle}`} lang="ar">
            {t('titleAr')}
          </span>
        )}
        <p className={u.muted}>{t('intro')}</p>
      </header>
      <LiveSegments active="posts" />

      <div className={u.chips} role="group" aria-label={t('audience.label')}>
        <button type="button" className={u.chip} aria-pressed={tab === 'everyone'} onClick={() => chooseTab('everyone')}>
          {t('audience.everyone')}
        </button>
        <button type="button" className={u.chip} aria-pressed={tab === 'following'} onClick={() => chooseTab('following')}>
          {t('audience.following')}
        </button>
      </div>

      {deep && (deep.state === 'ended' || deep.state === 'missing') && (
        <p className={u.notice} role="status">
          <IconInfo size={18} />
          {t(deep.state === 'ended' ? 'deepLink.ended' : 'deepLink.missing')}
        </p>
      )}

      {guestOnFollowing ? (
        <div className={`${u.card} ${u.cardPad}`}>
          <h2 className={u.h3}>{t('following.signInTitle')}</h2>
          <p className={`${u.small} ${u.muted}`}>{t('following.signInBody')}</p>
          <Link className={`${u.btn} ${u.btnBlock}`} href={`/sign-in?next=${encodeURIComponent(FOLLOWING_PATH)}`}>
            {t('following.signIn')}
          </Link>
          <button type="button" className={`${u.textButton} ${l.centerText}`} onClick={() => chooseTab('everyone')}>
            {t('following.showEveryone')}
          </button>
        </div>
      ) : loading ? (
        <Skeletons heights={[300, 300]} label={t('loading')} radius={24} />
      ) : error ? (
        <ErrorNote error={error} title={t('error')} onRetry={feed.reload} />
      ) : live.length === 0 ? (
        tab === 'following' ? (
          <div className={`${u.card} ${u.cardPad}`}>
            <h2 className={u.h3}>{t('following.emptyTitle')}</h2>
            <p className={`${u.small} ${u.muted}`}>{t('following.emptyBody')}</p>
            <button type="button" className={`${u.btn} ${u.btnSecondary}`} onClick={() => chooseTab('everyone')}>
              {t('following.showEveryone')}
            </button>
          </div>
        ) : (
          <div className={l.empty}>
            <span className={l.emptyIcon} aria-hidden="true">
              <IconMegaphone size={26} />
            </span>
            <h2 className={u.h2}>{t('empty.title')}</h2>
            <p className={u.muted}>{t('empty.body')}</p>
            <div className={l.emptyActions}>
              <Link className={`${u.btn} ${u.btnBlock}`} href="/">
                {t('empty.explore')}
              </Link>
              <Link className={`${u.btn} ${u.btnSecondary} ${u.btnBlock}`} href="/events">
                {t('empty.events')}
              </Link>
            </div>
          </div>
        )
      ) : (
        <>
          <div className={u.chips} role="group" aria-label={t('kinds.label')}>
            <button type="button" className={u.chip} aria-pressed={kind === 'all'} onClick={() => setKind('all')}>
              {t('kinds.all')}
            </button>
            {KINDS.map((k) => (
              <button key={k} type="button" className={u.chip} aria-pressed={kind === k} onClick={() => setKind((cur) => (cur === k ? 'all' : k))}>
                {t(`kinds.${k}`)}
              </button>
            ))}
          </div>

          {shown.length === 0 && kind !== 'all' && (
            <div className={u.notice}>
              <IconInfo size={18} />
              <span className={l.noticeBody}>
                {feed.hasMore ? t(`noKind.${kind}`) : t(`noKindAtAll.${kind}`)}
                <button type="button" className={u.textButton} onClick={() => setKind('all')}>
                  {t('showAll')}
                </button>
              </span>
            </div>
          )}

          <ul className={l.list}>
            {shown.map((post) => {
              const branch = (post.branchId ? byBranch.get(post.branchId)?.branch : undefined) ?? byBusiness.get(post.businessId)?.branch;
              return (
                <li key={post.id}>
                  <PostCard
                    post={post}
                    merchant={merchantOf(post)}
                    branch={branch}
                    product={post.productId ? lookups.products.get(post.productId) : undefined}
                    offers={post.offerId ? lookups.offers.get(post.businessId) : undefined}
                    catalog={post.offerId ? lookups.catalogs.get(post.businessId) : undefined}
                    now={now}
                    highlight={flash === post.id}
                    report={<ReportButton resourceType="POST" resourceId={post.id} />}
                  />
                </li>
              );
            })}
          </ul>

          {feed.moreError && <ErrorNote error={feed.moreError} onRetry={feed.loadMore} />}
          {feed.hasMore && (
            <button type="button" className={`${u.btn} ${u.btnSecondary} ${u.btnBlock}`} onClick={feed.loadMore} disabled={feed.loadingMore} aria-busy={feed.loadingMore || undefined}>
              {feed.loadingMore ? t('loadingMore') : t('showMore')}
            </button>
          )}
        </>
      )}
    </div>
  );
}
