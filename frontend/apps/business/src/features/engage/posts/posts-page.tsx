'use client';

// /business/[businessId]/posts — Live Liwa, merchant half (biz-engage §3.3). Posts grouped by what visitors see:
// Live, Scheduled, Drafts, Ended & hidden. "Hidden" covers both an unpublish by the team and a moderator's hide.
import { useState, type ReactNode } from 'react';
import { pickText, useFormat, useLocale, useT } from '@liwa/i18n';
import { Button, ButtonLink, EmptyState, ErrorState, PageHeader, StatusChip, toast } from '@liwa/ui';
import { IconMegaphone, IconPlus, IconVideo } from '@liwa/ui/icons';
import { isForbidden, useIntentKey } from '@/core/api';
import { useBusiness, useBusinessQuery } from '@/core/business';
import p from '@/core/page.module.css';
import { NoAccess } from '@/core/shell/no-access';
import { fetchPosts, publishPost, unpublishPost, type Post } from '../shared/api';
import { currentTime, useClock } from '../shared/clock';
import { engageCopy } from '../shared/copy';
import { codeOf, useProblem, type Problem } from '../shared/errors';
import { iso } from '../shared/numbers';
import { POST_TONE, postState, type PostState } from '../shared/states';
import { FilterChips, ItemList, ItemRow, ListSkeleton, NotVerifiedNote, ProblemText, sharedStyles as sh } from '../shared/ui';
import { postsCopy } from './copy';
import { UnpublishSheet } from './unpublish-sheet';

type Filter = 'LIVE' | 'SCHEDULED' | 'DRAFT' | 'ENDED';
const FILTERS: readonly Filter[] = ['LIVE', 'SCHEDULED', 'DRAFT', 'ENDED'];
const groupOf = (s: PostState): Filter => (s === 'HIDDEN' ? 'ENDED' : s);

export function PostsPage() {
  const t = useT(postsCopy);
  const te = useT(engageCopy);
  const f = useFormat();
  const { locale } = useLocale();
  const biz = useBusiness();
  const now = useClock();
  const canRead = biz.canAny('content.read', 'content.write', 'content.publish');
  const canWrite = biz.can('content.write');
  const canPublish = biz.can('content.publish');
  const posts = useBusinessQuery(canRead ? ['engage', 'posts'] : null, (signal) => fetchPosts(biz.businessId, signal), { refetchOnFocus: true });
  const [chosen, setChosen] = useState<Filter | null>(null);
  const [unpublishing, setUnpublishing] = useState<Post | null>(null);
  const [unpublishError, setUnpublishError] = useState<Problem | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [problems, setProblems] = useState<Record<string, Problem | null>>({});
  const problemOf = useProblem();
  const intent = useIntentKey();
  const base = `/${biz.businessId}/posts`;

  if (!canRead || (posts.error && isForbidden(posts.error))) return <NoAccess kind="section" section="posts" />;

  const header = <PageHeader title={t('title')} subtitle={t('intro')} />;
  if (posts.loading || (posts.data && now === null)) {
    return (
      <div className={p.list}>
        {header}
        <ListSkeleton label={t('loading')} count={3} height={104} />
      </div>
    );
  }
  if (posts.error && !posts.data) {
    return (
      <div className={p.list}>
        {header}
        <ErrorState error={posts.error} title={t('loadFailed')} onRetry={posts.reload} />
      </div>
    );
  }

  const clock = now ?? 0;
  const list = (posts.data ?? []).map((post) => ({ post, state: postState(post, clock) }));
  const counts = FILTERS.reduce<Record<Filter, number>>(
    (acc, k) => ({ ...acc, [k]: list.filter((x) => groupOf(x.state) === k).length }),
    { LIVE: 0, SCHEDULED: 0, DRAFT: 0, ENDED: 0 },
  );
  const filter: Filter = chosen ?? FILTERS.find((k) => counts[k] > 0) ?? 'LIVE';
  const shown = list.filter((x) => groupOf(x.state) === filter);
  const branchName = (id?: string) => (id ? (biz.branches.find((b) => b.id === id)?.name ?? null) : t('wholeBusiness'));

  async function publish(post: Post) {
    setBusyId(post.id);
    setProblems((prev) => ({ ...prev, [post.id]: null }));
    try {
      const { post: updated } = await publishPost(biz.businessId, post.id, intent.keyFor({ publish: post.id, status: post.status }));
      intent.reset();
      posts.setData((prev) => prev?.map((x) => (x.id === updated.id ? updated : x)));
      if (updated.status === 'HIDDEN') setProblems((prev) => ({ ...prev, [post.id]: { text: t('moderated') } }));
      else if (Date.parse(updated.startsAt) > currentTime()) toast.success(t('toast.scheduled', { date: iso(f.dateTime(updated.startsAt)) }));
      else toast.success(t('toast.published'));
    } catch (err) {
      if (codeOf(err) === 'INVALID_STATE_TRANSITION') {
        posts.reload();
        return;
      }
      setProblems((prev) => ({ ...prev, [post.id]: problemOf(err, postErrorWords(t)) }));
    } finally {
      setBusyId(null);
    }
  }

  async function unpublish(post: Post, reason: string) {
    setUnpublishError(null);
    try {
      const { post: updated } = await unpublishPost(biz.businessId, post.id, reason, intent.keyFor({ unpublish: post.id, reason }));
      intent.reset();
      posts.setData((prev) => prev?.map((x) => (x.id === updated.id ? updated : x)));
      toast.success(t('toast.unpublished'));
      setUnpublishing(null);
    } catch (err) {
      if (codeOf(err) === 'INVALID_STATE_TRANSITION') {
        setUnpublishing(null);
        posts.reload();
        return;
      }
      setUnpublishError(problemOf(err, postErrorWords(t)));
    }
  }

  const newButton = canWrite ? (
    <ButtonLink href={`${base}/new`} variant="primary" size="l" iconStart={<IconPlus size={20} />}>
      {t('new')}
    </ButtonLink>
  ) : null;

  return (
    <div className={p.list} data-action-bar={newButton && list.length > 0 ? '' : undefined}>
      {header}
      <NotVerifiedNote />
      {list.length === 0 ? (
        <EmptyState
          icon={<IconMegaphone size={26} />}
          title={t('emptyTitle')}
          body={t('emptyBody')}
          action={
            canWrite ? (
              <ButtonLink href={`${base}/new`} variant="primary">
                {t('createFirst')}
              </ButtonLink>
            ) : undefined
          }
        />
      ) : (
        <>
          <FilterChips<Filter>
            label={t('filterLabel')}
            value={filter}
            onChange={setChosen}
            options={FILTERS.map((k) => ({ value: k, label: t(`filter.${k}`), count: counts[k] }))}
          />
          {shown.length === 0 ? (
            <p className={sh.note}>{t('emptyFilter')}</p>
          ) : (
            <ItemList>
              {shown.map(({ post, state }) => {
                const title = pickText(post.title, locale);
                const endPassed = !post.endsAt || Date.parse(post.endsAt) <= clock;
                const when =
                  state === 'SCHEDULED'
                    ? t('when.starts', { date: f.dateTime(post.startsAt) })
                    : state === 'DRAFT' && !post.endsAt
                      ? t('when.noEnd')
                      : post.endsAt
                        ? (state === 'ENDED' ? t('when.ended', { date: f.dateTime(post.endsAt) }) : t('when.ends', { date: f.dateTime(post.endsAt) })) +
                          ` ${te('uae')}`
                        : t('when.noEnd');
                const actions: ReactNode[] = [];
                if ((state === 'DRAFT' || state === 'HIDDEN') && canPublish && !endPassed) {
                  actions.push(
                    <Button
                      key="publish"
                      variant="primary"
                      size="s"
                      loading={busyId === post.id}
                      disabled={busyId !== null || !biz.isVerified}
                      onClick={() => void publish(post)}
                    >
                      {state === 'DRAFT' ? t('action.publish') : t('action.publishAgain')}
                    </Button>,
                  );
                }
                if ((state === 'LIVE' || state === 'SCHEDULED') && canPublish) {
                  actions.push(
                    <Button
                      key="unpublish"
                      variant="secondary"
                      size="s"
                      disabled={busyId !== null}
                      onClick={() => {
                        setUnpublishError(null);
                        setUnpublishing(post);
                      }}
                    >
                      {t('action.unpublish')}
                    </Button>,
                  );
                }
                if (state === 'ENDED' && canWrite) {
                  actions.push(
                    <ButtonLink key="again" href={`${base}/new?copy=${post.id}`} variant="secondary" size="s">
                      {t('action.postAgain')}
                    </ButtonLink>,
                  );
                }
                const media = post.media ? (
                  post.media.kind === 'IMAGE' ? (
                    // eslint-disable-next-line @next/next/no-img-element -- signed media URL from the API, no Next image loader
                    <img src={post.media.thumbnailUrl ?? post.media.url} alt="" loading="lazy" />
                  ) : post.media.thumbnailUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element -- signed media URL from the API, no Next image loader
                    <img src={post.media.thumbnailUrl} alt="" loading="lazy" />
                  ) : (
                    <span className={sh.rowMediaIcon}>
                      <IconVideo size={24} />
                    </span>
                  )
                ) : undefined;
                return (
                  <ItemRow
                    key={post.id}
                    href={`${base}/${post.id}`}
                    media={media}
                    title={title.text}
                    titleLang={title.lang}
                    status={<StatusChip tone={POST_TONE[state]} label={t(`state.${state}`)} size="s" />}
                    lines={[
                      [t(`kind.${post.kind}`), branchName(post.branchId)].filter(Boolean).join(' · '),
                      when,
                      state === 'HIDDEN' ? t('hiddenHelp') : null,
                      state === 'LIVE' && canWrite ? t('action.unpublishToEdit') : null,
                    ]}
                    footer={problems[post.id] ? <ProblemText problem={problems[post.id]} className={sh.rowActions} /> : undefined}
                    actions={actions.length ? actions : undefined}
                  />
                );
              })}
            </ItemList>
          )}
        </>
      )}

      {newButton && list.length > 0 && <div className={p.actionBar}>{newButton}</div>}

      {unpublishing && (
        <UnpublishSheet
          key={unpublishing.id}
          open
          onClose={() => setUnpublishing(null)}
          onConfirm={(reason) => unpublish(unpublishing, reason)}
          error={unpublishError ? <ProblemText problem={unpublishError} /> : undefined}
        />
      )}
    </div>
  );
}

/** Post error codes → words (biz-engage §4.3). */
export function postErrorWords(t: (key: `err.${'offerNotLive' | 'productNotOnSale' | 'branchClosed' | 'notEditable' | 'noRights' | 'changed' | 'endPassed'}`) => string) {
  return {
    OFFER_NOT_LINKABLE: t('err.offerNotLive'),
    PRODUCT_NOT_LINKABLE: t('err.productNotOnSale'),
    BRANCH_NOT_AVAILABLE: t('err.branchClosed'),
    POST_NOT_EDITABLE: t('err.notEditable'),
    POST_WINDOW_ENDED: t('err.endPassed'),
    PERMISSION_DENIED: t('err.noRights'),
    VERSION_CONFLICT: t('err.changed'),
  };
}

export function PostsPageSkeleton() {
  const t = useT(postsCopy);
  return (
    <div className={p.list}>
      <PageHeader title={t('title')} subtitle={t('intro')} />
      <ListSkeleton label={t('loading')} count={3} height={104} />
    </div>
  );
}
