'use client';

// Post composer: /posts/new (?kind=&offerId= from "Promote in Live Liwa", ?copy= for "Post again") and
// /posts/[postId] (biz-engage §3.3.1). Kind tiles, place, link (product or offer), text with optional AI help for
// product posts, one photo or video through the shared uploader, the window, and a preview of the Live Liwa card.
// PATCH is a full replacement; the ETag of this session's last write is sent as If-Match when known.
import { useRouter, useSearchParams } from 'next/navigation';
import { useMemo, useState, type MouseEvent, type ReactNode } from 'react';
import { pickText, useFormat, useLocale, useT } from '@liwa/i18n';
import { BackLink, Button, ButtonLink, ConfirmSheet, EmptyState, ErrorState, Notice, PageHeader, Skeleton, StatusChip, toast } from '@liwa/ui';
import { IconMegaphone, IconSparkle } from '@liwa/ui/icons';
import { isForbidden, useIntentKey } from '@/core/api';
import { useBusiness, useBusinessQuery } from '@/core/business';
import p from '@/core/page.module.css';
import { NoAccess } from '@/core/shell/no-access';
import { MediaField } from '@/features/media';
import { markAiDraftsOff, useAiDraftsOn } from '../shared/ai';
import {
  createAiDraft,
  createPost,
  fetchCatalog,
  fetchOffers,
  fetchPosts,
  publishPost,
  unpublishPost,
  updatePost,
  type CatalogProduct,
  type Offer,
  type Post,
  type PostInput,
  type PostKind,
} from '../shared/api';
import { currentTime, useClock } from '../shared/clock';
import { engageCopy } from '../shared/copy';
import { postPresetEnd, uaeInputToMs, type PostPreset } from '../shared/dates';
import { codeOf, detailsOf, statusOf, useProblem, type Problem } from '../shared/errors';
import { iso } from '../shared/numbers';
import { POST_TONE, offerState, postState, type PostState } from '../shared/states';
import { BilingualFields, ChoiceTiles, NotVerifiedNote, ProblemText, RadioRows, StepCard, WindowFields, sharedStyles as sh, useBeforeUnload } from '../shared/ui';
import { OfferComposerSkeleton } from '../offers/offer-composer';
import { postsCopy } from './copy';
import {
  BODY_SOFT,
  POST_KINDS,
  TEXT_MAX,
  TITLE_SOFT,
  copyPostForm,
  emptyPostForm,
  postFieldOf,
  postToForm,
  promoteOfferForm,
  validatePost,
  type PostErrorKey,
  type PostErrors,
  type PostField,
  type PostForm,
} from './post-form';
import { postErrorWords } from './posts-page';
import { UnpublishSheet } from './unpublish-sheet';

type Mode = 'new' | PostState;
const AI_INSTRUCTIONS = 'A short, warm Live Liwa post, at most two sentences.';

export function PostComposerPage({ postId }: { postId?: string }) {
  const t = useT(postsCopy);
  const biz = useBusiness();
  const search = useSearchParams();
  const now = useClock();
  const copyId = postId ? null : search.get('copy');
  const kindParam = search.get('kind');
  const offerParam = postId ? null : search.get('offerId');
  const canRead = biz.canAny('content.read', 'content.write', 'content.publish');
  const needPosts = canRead && !!(postId || copyId);
  const posts = useBusinessQuery(needPosts ? ['engage', 'posts'] : null, (signal) => fetchPosts(biz.businessId, signal));
  const canOffers = biz.canAny('offers.read', 'offers.manage');
  const offers = useBusinessQuery(canRead && canOffers ? ['engage', 'offers'] : null, (signal) => fetchOffers(biz.businessId, signal));
  const canCatalog = biz.can('products.read');
  const catalog = useBusinessQuery(canRead && canCatalog ? ['engage', 'catalog'] : null, (signal) => fetchCatalog(biz.businessId, signal));
  const listHref = `/${biz.businessId}/posts`;
  const back = <BackLink href={listHref}>{t('composer.back')}</BackLink>;

  if (!canRead || (posts.error && isForbidden(posts.error))) return <NoAccess kind="section" section="posts" />;
  if (posts.error && !posts.data) {
    return (
      <div className={sh.composer}>
        <PageHeader back={back} title={t('composer.editTitle')} />
        <ErrorState error={posts.error} onRetry={posts.reload} />
      </div>
    );
  }
  // Wait for the offer only when the page was opened to promote one.
  const waitOffers = !!offerParam && offers.loading;
  if (now === null || posts.loading || (needPosts && !posts.data) || waitOffers) return <OfferComposerSkeleton />;

  const existing = postId ? posts.data?.find((x) => x.id === postId) : undefined;
  const source = copyId ? posts.data?.find((x) => x.id === copyId) : undefined;
  if (postId && !existing) {
    return (
      <div className={sh.composer}>
        <PageHeader back={back} title={t('composer.editTitle')} />
        <EmptyState
          icon={<IconMegaphone size={26} />}
          title={t('composer.notFoundTitle')}
          body={t('composer.notFoundBody')}
          action={
            <ButtonLink href={listHref} variant="primary">
              {t('composer.back')}
            </ButtonLink>
          }
        />
      </div>
    );
  }

  const promoted = offerParam ? offers.data?.find((o) => o.id === offerParam) : undefined;
  const kind = POST_KINDS.find((k) => k === kindParam);
  const fresh = existing
    ? postToForm(existing)
    : source
      ? copyPostForm(source, now)
      : promoted
        ? promoteOfferForm(promoted, now)
        : emptyPostForm(now, kind);
  // A member limited to some branches posts for one of them (the whole business is outside their scope).
  const restricted = !biz.allBranches;
  const initial = restricted && !fresh.branchId && biz.branches[0] ? { ...fresh, branchId: biz.branches[0].id } : fresh;

  return (
    <PostEditor
      key={existing ? existing.id : `new:${copyId ?? ''}:${offerParam ?? ''}:${kind ?? ''}`}
      initial={initial}
      post={existing ?? null}
      copied={!!source}
      now={now}
      offers={offers.data}
      offersError={offers.error}
      offersLoading={offers.loading}
      canOffers={canOffers}
      catalog={catalog.data}
      catalogError={catalog.error}
      catalogLoading={catalog.loading}
      canCatalog={canCatalog}
      listHref={listHref}
      onReload={posts.reload}
    />
  );
}

const STEP_OF: Record<PostField, string> = {
  kind: 'post-kind',
  branchId: 'post-where',
  productId: 'post-link',
  offerId: 'post-link',
  titleEn: 'post-text',
  titleAr: 'post-text',
  bodyEn: 'post-text',
  bodyAr: 'post-text',
  media: 'post-media',
  start: 'post-when',
  end: 'post-when',
};
const FIELD_ORDER = Object.keys(STEP_OF) as PostField[];

interface EditorProps {
  initial: PostForm;
  post: Post | null;
  copied: boolean;
  now: number;
  offers: Offer[] | undefined;
  offersError: unknown;
  offersLoading: boolean;
  canOffers: boolean;
  catalog: CatalogProduct[] | undefined;
  catalogError: unknown;
  catalogLoading: boolean;
  canCatalog: boolean;
  listHref: string;
  onReload: () => void;
}

function PostEditor(props: EditorProps) {
  const { initial, post, copied, now, offers, offersError, offersLoading, canOffers, catalog, catalogError, catalogLoading, canCatalog, listHref, onReload } = props;
  const t = useT(postsCopy);
  const te = useT(engageCopy);
  const f = useFormat();
  const { locale } = useLocale();
  const router = useRouter();
  const biz = useBusiness();
  const problemOf = useProblem();
  const aiOn = useAiDraftsOn();
  const createKey = useIntentKey();
  const actionKey = useIntentKey();
  const aiKey = useIntentKey();

  const [form, setForm] = useState<PostForm>(initial);
  const [current, setCurrent] = useState<Post | null>(post);
  const [etag, setEtag] = useState<number | undefined>(undefined);
  const [baseline, setBaseline] = useState(() => JSON.stringify(initial));
  const [attempt, setAttempt] = useState<'draft' | 'publish' | null>(null);
  const [serverErrors, setServerErrors] = useState<PostErrors>({});
  const [problem, setProblem] = useState<Problem | null>(null);
  const [conflict, setConflict] = useState(false);
  const [busy, setBusy] = useState<'draft' | 'publish' | 'save' | null>(null);
  const [aiBusy, setAiBusy] = useState<'en' | 'ar' | null>(null);
  const [aiDrafted, setAiDrafted] = useState<{ en: boolean; ar: boolean }>({ en: false, ar: false });
  const [aiNote, setAiNote] = useState<string | null>(null);
  const [unpublishing, setUnpublishing] = useState(false);
  const [unpublishError, setUnpublishError] = useState<Problem | null>(null);
  const [leaving, setLeaving] = useState(false);

  const mode: Mode = current ? postState(current, now) : 'new';
  const canWrite = biz.can('content.write');
  const canPublish = biz.can('content.publish');
  const canUpload = biz.can('media.upload');
  const editable = canWrite && (mode === 'new' || mode === 'DRAFT' || mode === 'HIDDEN' || (mode === 'SCHEDULED' && canPublish));
  const readOnly = !editable;
  const dirty = JSON.stringify(form) !== baseline;
  useBeforeUnload(dirty && editable);

  const strict = attempt === 'publish' || mode === 'SCHEDULED';
  const checked = validatePost(form, now, { publish: strict });
  const errors: PostErrors = { ...serverErrors, ...(attempt ? checked.errors : {}) };
  const err = (field: PostField) => (errors[field] ? t(`err.${errors[field]}` as `err.${PostErrorKey}`) : undefined);

  function set<K extends keyof PostForm>(key: K, value: PostForm[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
    setServerErrors({});
    setProblem(null);
  }

  // ---- pickers ----------------------------------------------------------------------------------------------------
  const branches = biz.branches.filter((b) => b.status === 'ACTIVE' || b.id === form.branchId);
  const products = useMemo(
    () =>
      (catalog ?? [])
        .filter((pr) => pr.status === 'ACTIVE' || pr.id === form.productId)
        .map((pr) => ({ id: pr.id, name: pickText(pr.name, locale) })),
    [catalog, locale, form.productId],
  );
  const liveOffers = useMemo(
    () => (offers ?? []).filter((o) => o.id === form.offerId || (o.status === 'PUBLISHED' && Date.parse(o.endsAt) > now)),
    [offers, form.offerId, now],
  );

  // ---- AI writing help (product posts) -------------------------------------------------------------------------------
  async function writeForMe(target: 'en' | 'ar') {
    setAiNote(null);
    if (!form.productId) {
      setAiNote(t('ai.pickProduct'));
      return;
    }
    setAiBusy(target);
    try {
      const body = { productId: form.productId, targetLocale: target, instructions: AI_INSTRUCTIONS };
      const draft = await createAiDraft(biz.businessId, body, aiKey.keyFor(body));
      aiKey.reset();
      setForm((prev) => (target === 'en' ? { ...prev, bodyEn: draft.text } : { ...prev, bodyAr: draft.text, showAr: true }));
      setAiDrafted((prev) => ({ ...prev, [target]: true }));
    } catch (e) {
      const code = codeOf(e);
      const status = statusOf(e);
      if (code === 'AI_DRAFTS_UNAVAILABLE' || (status === 503 && code !== 'AI_DRAFT_UNAVAILABLE')) {
        markAiDraftsOff();
        setAiNote(t('ai.unavailable'));
      } else if (code === 'AI_DRAFT_UNAVAILABLE') {
        // Temporary: the same key retries the same request next time.
        setAiNote(t('ai.unavailable'));
      } else if (code === 'AI_DRAFT_DECLINED') {
        aiKey.reset();
        setAiNote(t('ai.declined'));
      } else if (status === 429) {
        setAiNote(t('ai.rateLimited'));
      } else {
        setAiNote(problemOf(e)?.text ?? t('ai.unavailable'));
      }
    } finally {
      setAiBusy(null);
    }
  }

  // ---- saving ---------------------------------------------------------------------------------------------------------
  function scrollToFirst(errs: PostErrors) {
    const field = FIELD_ORDER.find((k) => errs[k]);
    if (!field) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    document.getElementById(STEP_OF[field])?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  }

  async function submit(publish: boolean) {
    setAttempt(publish ? 'publish' : 'draft');
    setProblem(null);
    setServerErrors({});
    const res = validatePost(form, currentTime(), { publish: publish || mode === 'SCHEDULED' });
    if (!res.input) {
      setProblem({ text: t('err.fixFields') });
      scrollToFirst(res.errors);
      return;
    }
    await save(res.input, publish);
  }

  async function save(input: PostInput, publish: boolean) {
    setBusy(publish ? 'publish' : mode === 'SCHEDULED' ? 'save' : 'draft');
    let saved = current;
    let tag = etag;
    try {
      if (!saved) {
        const res = await createPost(biz.businessId, input, createKey.keyFor(input));
        createKey.reset();
        saved = res.post;
        tag = res.etag;
        setCurrent(saved);
        setEtag(tag);
        window.history.replaceState(null, '', window.location.pathname.replace(/\/new\/?$/, `/${saved.id}`));
      } else if (dirty) {
        const res = await updatePost(biz.businessId, saved.id, input, tag);
        saved = res.post;
        tag = res.etag;
        setCurrent(saved);
        setEtag(tag);
      }
      setBaseline(JSON.stringify(form));
      if (publish) {
        const res = await publishPost(biz.businessId, saved.id, actionKey.keyFor({ publish: saved.id, status: saved.status }));
        actionKey.reset();
        setCurrent(res.post);
        setEtag(res.etag);
        if (res.post.status === 'HIDDEN') {
          setProblem({ text: t('moderated') });
          return;
        }
        const later = Date.parse(res.post.startsAt) > currentTime();
        toast.success(later ? t('toast.scheduled', { date: iso(f.dateTime(res.post.startsAt)) }) : t('toast.published'));
        router.push(listHref);
        return;
      }
      if (mode === 'SCHEDULED') {
        toast.success(t('toast.saved'));
        router.push(listHref);
        return;
      }
      toast.success(t('toast.draftSaved'));
    } catch (e) {
      showError(e);
    } finally {
      setBusy(null);
    }
  }

  function showError(e: unknown) {
    const code = codeOf(e);
    if (statusOf(e) === 412 || code === 'VERSION_CONFLICT') {
      setConflict(true);
      return;
    }
    const mapped: PostErrors = {};
    if (code === 'POST_INCOMPLETE' || code === 'VALIDATION_ERROR' || code === 'MEDIA_NOT_ATTACHABLE') {
      for (const d of detailsOf(e)) {
        const field = typeof d.field === 'string' ? postFieldOf(d.field) : code === 'MEDIA_NOT_ATTACHABLE' ? 'media' : null;
        const message = typeof d.message === 'string' ? d.message : '';
        const reason = typeof d.reason === 'string' ? d.reason : '';
        if (!field) continue;
        mapped[field] = postKeyFor(field, message, reason);
      }
      if (code === 'MEDIA_NOT_ATTACHABLE' && !mapped.media) mapped.media = 'video';
    }
    if (code === 'POST_WINDOW_ENDED') mapped.end = 'endPassed';
    if (code === 'OFFER_NOT_LINKABLE') mapped.offerId = 'offerNotLive';
    if (code === 'PRODUCT_NOT_LINKABLE') mapped.productId = 'productNotOnSale';
    if (code === 'BRANCH_NOT_AVAILABLE') mapped.branchId = 'branchClosed';
    if (Object.keys(mapped).length) {
      setServerErrors(mapped);
      setProblem({ text: t('err.fixFields') });
      scrollToFirst(mapped);
      return;
    }
    setProblem(problemOf(e, postErrorWords(t)));
  }

  async function unpublish(reason: string) {
    if (!current) return;
    setUnpublishError(null);
    try {
      const res = await unpublishPost(biz.businessId, current.id, reason, actionKey.keyFor({ unpublish: current.id, reason }));
      actionKey.reset();
      setCurrent(res.post);
      setEtag(res.etag);
      setUnpublishing(false);
      toast.success(t('toast.unpublished'));
    } catch (e) {
      if (codeOf(e) === 'INVALID_STATE_TRANSITION') {
        setUnpublishing(false);
        onReload();
        return;
      }
      setUnpublishError(problemOf(e, postErrorWords(t)));
    }
  }

  function onBack(e: MouseEvent<HTMLAnchorElement>) {
    if (!dirty || readOnly) return;
    e.preventDefault();
    setLeaving(true);
  }

  // ---- chips ----------------------------------------------------------------------------------------------------------
  const chips = (['sunset', 'midnight', 'days3', 'days7'] as const)
    .filter((preset) => preset !== 'sunset' || postPresetEnd('sunset', now) !== null)
    .map((preset: PostPreset) => ({
      key: preset,
      label: te(`window.${preset}`),
      apply: () => {
        const end = postPresetEnd(preset, currentTime());
        if (end) set('end', end);
      },
    }));

  // ---- preview --------------------------------------------------------------------------------------------------------
  const branchName = form.branchId ? (biz.branches.find((b) => b.id === form.branchId)?.name ?? '') : t('wholeBusiness');
  const showArabic = locale === 'ar' && form.showAr;
  const previewTitle = (showArabic && form.titleAr.trim()) || form.titleEn.trim() || t('preview.untitled');
  const previewBody = (showArabic && form.bodyAr.trim()) || form.bodyEn.trim();
  const endMs = uaeInputToMs(form.end);
  const linkedOffer = form.kind === 'LIVE_OFFER' ? offers?.find((o) => o.id === form.offerId) : undefined;
  const linkedProduct = form.kind === 'PRODUCT' ? products.find((x) => x.id === form.productId) : undefined;

  // ---- bar -------------------------------------------------------------------------------------------------------------
  let bar: ReactNode = null;
  let barNote: string | null = null;
  if (mode === 'ENDED') {
    if (canWrite && current) {
      bar = (
        <ButtonLink href={`${listHref}/new?copy=${current.id}`} variant="primary" size="l">
          {t('action.postAgain')}
        </ButtonLink>
      );
    }
  } else if (mode === 'LIVE') {
    if (canPublish) {
      bar = (
        <Button variant="secondary" size="l" onClick={() => setUnpublishing(true)}>
          {t('action.unpublish')}
        </Button>
      );
    }
  } else if (mode === 'SCHEDULED') {
    if (canPublish) {
      bar = (
        <>
          <Button variant="secondary" size="l" disabled={busy !== null} onClick={() => setUnpublishing(true)}>
            {t('action.unpublish')}
          </Button>
          {canWrite && (
            <Button variant="primary" size="l" loading={busy === 'save'} disabled={busy !== null || !dirty} onClick={() => void submit(false)}>
              {t('btn.saveChanges')}
            </Button>
          )}
        </>
      );
    }
  } else if (canWrite) {
    bar = (
      <>
        <Button
          variant={canPublish ? 'secondary' : 'primary'}
          size="l"
          loading={busy === 'draft'}
          disabled={busy !== null || (mode !== 'new' && !dirty)}
          onClick={() => void submit(false)}
        >
          {mode === 'new' ? t('btn.saveDraft') : t('btn.save')}
        </Button>
        {canPublish && (
          <Button variant="primary" size="l" loading={busy === 'publish'} disabled={busy !== null || !biz.isVerified} onClick={() => void submit(true)}>
            {mode === 'HIDDEN' ? t('btn.publishAgain') : t('btn.publish')}
          </Button>
        )}
      </>
    );
    if (!canPublish) barNote = t('composer.noPublish');
  }

  const title = mode === 'new' ? (copied ? t('composer.copyTitle') : t('composer.newTitle')) : t('composer.editTitle');
  const aiAllowed = form.kind === 'PRODUCT' && editable && aiOn;
  const aiButton = (target: 'en' | 'ar') =>
    aiAllowed ? (
      <div className={sh.aiRow}>
        <Button
          variant="secondary"
          size="s"
          iconStart={<IconSparkle size={18} />}
          loading={aiBusy === target}
          disabled={aiBusy !== null}
          onClick={() => void writeForMe(target)}
        >
          {aiBusy === target ? t('ai.working') : target === 'en' ? t('ai.write') : t('ai.writeAr')}
        </Button>
        {aiDrafted[target] && <span className={sh.aiChip}>{t('ai.chip')}</span>}
      </div>
    ) : aiDrafted[target] ? (
      <span className={sh.aiChip}>{t('ai.chip')}</span>
    ) : null;

  return (
    <div className={sh.composer} data-action-bar={bar ? '' : undefined}>
      <PageHeader
        back={
          <BackLink href={listHref} onClick={onBack}>
            {t('composer.back')}
          </BackLink>
        }
        title={title}
        badges={mode !== 'new' ? <StatusChip tone={POST_TONE[mode]} label={t(`state.${mode}`)} /> : undefined}
      />
      {!canWrite && <Notice tone="info">{t('composer.readOnly')}</Notice>}
      {canWrite && mode === 'LIVE' && <Notice tone="info">{t('composer.liveLocked')}</Notice>}
      {canWrite && mode === 'ENDED' && <Notice tone="info">{t('composer.endedLocked')}</Notice>}
      {canWrite && mode === 'SCHEDULED' && !canPublish && <Notice tone="info">{t('composer.scheduledNeedsPublish')}</Notice>}
      {mode === 'HIDDEN' && <Notice tone="neutral">{t('hiddenHelp')}</Notice>}
      {editable && <NotVerifiedNote />}

      <div className={sh.columns}>
        <fieldset className={sh.bareFieldset} disabled={readOnly}>
          <div className={sh.column}>
            <StepCard n={1} title={t('step.kind')} id="post-kind">
              <ChoiceTiles<PostKind>
                legend={<span className="liwa-sr-only">{t('step.kind')}</span>}
                value={form.kind}
                onChange={(k) => {
                  set('kind', k);
                  // A video post needs a video: an attached photo no longer fits.
                  if (k === 'VIDEO' && form.media?.kind === 'IMAGE') set('media', null);
                }}
                options={POST_KINDS.map((k) => ({ value: k, title: t(`kind.${k}`), body: t(`kindBody.${k}`) }))}
              />
            </StepCard>

            <StepCard n={2} title={t('step.where')} id="post-where">
              <RadioRows
                legend={<span className="liwa-sr-only">{t('step.where')}</span>}
                value={form.branchId}
                onChange={(v) => set('branchId', v)}
                options={[
                  ...(biz.allBranches ? [{ value: '', label: t('wholeBusiness') }] : []),
                  ...branches.map((b) => ({ value: b.id, label: b.name })),
                ]}
                error={err('branchId')}
              />
            </StepCard>

            {(form.kind === 'PRODUCT' || form.kind === 'LIVE_OFFER') && (
              <StepCard n={3} title={t('step.link')} id="post-link">
                {form.kind === 'PRODUCT' ? (
                  !canCatalog ? (
                    <p className={sh.note}>{t('field.noCatalogAccess')}</p>
                  ) : catalogLoading ? (
                    <Skeleton height={96} radius={12} />
                  ) : catalogError && !catalog ? (
                    <p className={sh.dangerText}>{t('field.productsFailed')}</p>
                  ) : products.length === 0 ? (
                    <p className={sh.note}>{t('field.noProducts')}</p>
                  ) : (
                    <RadioRows
                      legend={t('field.product')}
                      value={form.productId || null}
                      onChange={(v) => set('productId', v)}
                      options={products.map((x) => ({ value: x.id, label: x.name.text }))}
                      error={err('productId')}
                    />
                  )
                ) : !canOffers ? (
                  <p className={sh.note}>{t('field.noOffers')}</p>
                ) : offersLoading ? (
                  <Skeleton height={96} radius={12} />
                ) : offersError && !offers ? (
                  <p className={sh.dangerText}>{t('field.offersFailed')}</p>
                ) : liveOffers.length === 0 ? (
                  <p className={sh.note}>{t('field.noOffers')}</p>
                ) : (
                  <RadioRows
                    legend={t('field.offer')}
                    value={form.offerId || null}
                    onChange={(v) => set('offerId', v)}
                    options={liveOffers.map((o) => ({
                      value: o.id,
                      label: (locale === 'ar' && o.title.ar) || o.title.en,
                      help: `${te(`status.${offerState(o, now)}`)} · ${te('when.endsOn', { date: f.dateTime(o.endsAt) })}`,
                    }))}
                    error={err('offerId')}
                  />
                )}
              </StepCard>
            )}

            <StepCard n={form.kind === 'PRODUCT' || form.kind === 'LIVE_OFFER' ? 4 : 3} title={t('step.text')} id="post-text">
              <BilingualFields
                labelEn={te('text.titleEn')}
                labelAr={te('text.titleAr')}
                en={form.titleEn}
                ar={form.titleAr}
                showAr={form.showAr}
                onEn={(v) => set('titleEn', v)}
                onAr={(v) => set('titleAr', v)}
                onShowAr={(v) => set('showAr', v)}
                errorEn={err('titleEn')}
                errorAr={err('titleAr')}
                max={TEXT_MAX}
                soft={TITLE_SOFT}
                disabled={readOnly}
              />
              <BilingualFields
                labelEn={te('text.bodyEn')}
                labelAr={te('text.bodyAr')}
                en={form.bodyEn}
                ar={form.bodyAr}
                showAr={form.showAr}
                onEn={(v) => {
                  setAiDrafted((x) => ({ ...x, en: x.en && v !== '' }));
                  set('bodyEn', v);
                }}
                onAr={(v) => {
                  setAiDrafted((x) => ({ ...x, ar: x.ar && v !== '' }));
                  set('bodyAr', v);
                }}
                onShowAr={(v) => set('showAr', v)}
                errorEn={err('bodyEn')}
                errorAr={err('bodyAr')}
                max={TEXT_MAX}
                soft={BODY_SOFT}
                multiline
                optional
                disabled={readOnly}
                hideToggle
                extraEn={
                  <>
                    {aiButton('en')}
                    {aiNote && <p className={sh.note}>{aiNote}</p>}
                  </>
                }
                extraAr={aiButton('ar')}
              />
            </StepCard>

            <StepCard n={form.kind === 'PRODUCT' || form.kind === 'LIVE_OFFER' ? 5 : 4} title={t('step.media')} id="post-media">
              <p className={sh.hint}>{form.kind === 'VIDEO' ? t('field.videoHint') : t('field.mediaHint')}</p>
              {canUpload || form.media ? (
                <MediaField
                  businessId={biz.businessId}
                  regionId={biz.regionId}
                  kinds={form.kind === 'VIDEO' ? ['VIDEO'] : ['IMAGE', 'VIDEO']}
                  value={form.media ? { id: form.media.id, kind: form.media.kind, url: form.media.url, durationSeconds: form.media.durationSeconds } : null}
                  onChange={(asset) => set('media', asset ? { id: asset.id, kind: asset.kind, url: asset.url } : null)}
                  disabled={readOnly || !canUpload}
                  purpose="post"
                />
              ) : (
                <p className={sh.note}>{t('field.noUpload')}</p>
              )}
              {err('media') && <p className={sh.fieldError}>{err('media')}</p>}
            </StepCard>

            <StepCard n={form.kind === 'PRODUCT' || form.kind === 'LIVE_OFFER' ? 6 : 5} title={t('step.when')} id="post-when">
              <WindowFields
                start={form.start}
                end={form.end}
                onStart={(v) => set('start', v)}
                onEnd={(v) => set('end', v)}
                chips={readOnly ? [] : chips}
                startError={err('start')}
                endError={err('end')}
                endOptional={!strict}
                hint={t('field.endHint')}
                disabled={readOnly}
              />
            </StepCard>
          </div>
        </fieldset>

        <aside className={`${sh.column} ${sh.aside}`} aria-label={t('step.preview')}>
          <section className={sh.preview}>
            <p className={sh.previewLabel}>{t('preview.label')}</p>
            <div className={sh.previewCard}>
              <p className={sh.previewHead}>
                <span className={sh.previewBusiness}>{pickText(biz.business.name, locale).text}</span>
                {branchName && <span>· {branchName}</span>}
                <span>· {t(`kind.${form.kind}`)}</span>
              </p>
              {form.media?.url &&
                (form.media.kind === 'VIDEO' ? (
                  <video className={sh.previewMedia} src={form.media.url} muted playsInline controls preload="metadata" />
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element -- approved media URL from the API
                  <img className={sh.previewMedia} src={form.media.url} alt="" />
                ))}
              <p className={sh.previewTitle} dir="auto">
                {previewTitle}
              </p>
              {previewBody && (
                <p className={sh.previewText} dir="auto">
                  {previewBody}
                </p>
              )}
              {linkedProduct && <p className={sh.previewMeta}>{linkedProduct.name.text}</p>}
              {linkedOffer && <p className={sh.previewMeta}>{(locale === 'ar' && linkedOffer.title.ar) || linkedOffer.title.en}</p>}
              {endMs !== null && (
                <p className={sh.previewMeta}>
                  {t('preview.ends', { date: `${f.date(endMs, 'weekday')} ${f.time(endMs)}` })} {te('uae')}
                </p>
              )}
            </div>
          </section>
        </aside>
      </div>

      {conflict && (
        <Notice tone="danger">
          <span className={sh.inlineRow}>
            <span>{t('err.changed')}</span>
            <Button variant="secondary" size="s" onClick={onReload}>
              {te('common.reload')}
            </Button>
          </span>
        </Notice>
      )}

      {bar && (
        <div className={p.actionBar}>
          {problem ? (
            <div className={p.actionBarText}>
              <ProblemText problem={problem} />
            </div>
          ) : barNote ? (
            <p className={p.actionBarText}>{barNote}</p>
          ) : null}
          {bar}
        </div>
      )}
      {!bar && problem && <ProblemText problem={problem} />}

      {unpublishing && (
        <UnpublishSheet
          open
          onClose={() => setUnpublishing(false)}
          onConfirm={(reason) => unpublish(reason)}
          error={unpublishError ? <ProblemText problem={unpublishError} /> : undefined}
        />
      )}
      <ConfirmSheet
        open={leaving}
        onClose={() => setLeaving(false)}
        title={te('common.unsavedTitle')}
        body={te('common.unsavedBody')}
        confirmLabel={te('common.leave')}
        cancelLabel={te('common.keepEditing')}
        tone="danger"
        onConfirm={() => {
          setLeaving(false);
          router.push(listHref);
        }}
      />
    </div>
  );
}

function postKeyFor(field: PostField, message: string, reason: string): PostErrorKey {
  switch (field) {
    case 'end':
      return /90 days/i.test(message) ? 'tooLong' : /after/i.test(message) ? 'endBeforeStart' : /end instant|needs an end/i.test(message) ? 'endRequired' : 'end';
    case 'start':
      return /365/.test(message) ? 'startFar' : 'start';
    case 'media':
      return reason === 'VIDEO_TOO_LONG' ? 'videoLong' : 'video';
    case 'productId':
      return 'product';
    case 'offerId':
      return 'offer';
    case 'branchId':
      return 'branchClosed';
    case 'titleAr':
    case 'titleEn':
      return 'title';
    case 'bodyEn':
    case 'bodyAr':
      return 'bodyLong';
    default:
      return 'title';
  }
}
