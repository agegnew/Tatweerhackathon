'use client';

// Offer composer: /offers/new (also ?copy=<id>) and /offers/[offerId] (biz-engage §3.2.2). Numbered steps on a phone,
// the form plus a sticky preview on a desktop, and one sticky action bar. The edit page reads the offer from the managed
// list (there is no GET-one route). Terms are checked like the server before anything is sent; a live offer's terms
// change asks first ("Sales already made keep their terms").
import { useRouter, useSearchParams } from 'next/navigation';
import { useMemo, useState, type MouseEvent, type ReactNode } from 'react';
import { pickText, useFormat, useLocale, useT } from '@liwa/i18n';
import {
  BackLink,
  Button,
  ButtonLink,
  ConfirmSheet,
  EmptyState,
  ErrorState,
  Field,
  Input,
  Notice,
  PageHeader,
  Skeleton,
  StatusChip,
  toast,
} from '@liwa/ui';
import { IconCheck, IconTag } from '@liwa/ui/icons';
import { isForbidden, useIntentKey } from '@/core/api';
import { useBusiness, useBusinessQuery } from '@/core/business';
import p from '@/core/page.module.css';
import { NoAccess } from '@/core/shell/no-access';
import { createOffer, fetchCatalog, fetchOffers, publishOffer, updateOffer, type CatalogProduct, type Offer, type OfferInput } from '../shared/api';
import { currentTime, useClock } from '../shared/clock';
import { engageCopy } from '../shared/copy';
import { offerPreset, uaeInputToMs, type OfferPreset } from '../shared/dates';
import { codeOf, detailsOf, statusOf, useProblem, type Problem } from '../shared/errors';
import { OFFER_TONE, offerState, type OfferState } from '../shared/states';
import { BilingualFields, ChoiceTiles, NotVerifiedNote, ProblemText, RadioRows, StepCard, WindowFields, sharedStyles as sh, useBeforeUnload } from '../shared/ui';
import { offersCopy } from './copy';
import { ExampleBasket } from './example-basket';
import {
  AUDIENCES,
  EDITABLE_KINDS,
  TITLE_MAX,
  TITLE_SOFT,
  copyOfferForm,
  emptyOfferForm,
  formFieldOf,
  mathOf,
  offerToForm,
  suggestTitle,
  termsChanged,
  validateOffer,
  type EditableKind,
  type OfferErrorKey,
  type OfferErrors,
  type OfferField,
  type OfferForm,
} from './offer-form';
import { useOfferWords } from './offer-text';

type Mode = 'new' | OfferState;

export function OfferComposerPage({ offerId }: { offerId?: string }) {
  const t = useT(offersCopy);
  const biz = useBusiness();
  const search = useSearchParams();
  const copyId = offerId ? null : search.get('copy');
  const now = useClock();
  const canRead = biz.canAny('offers.read', 'offers.manage');
  const needList = canRead && !!(offerId || copyId);
  const offers = useBusinessQuery(needList ? ['engage', 'offers'] : null, (signal) => fetchOffers(biz.businessId, signal));
  const canCatalog = biz.can('products.read');
  const catalog = useBusinessQuery(canCatalog ? ['engage', 'catalog'] : null, (signal) => fetchCatalog(biz.businessId, signal));
  const back = <BackLink href={`/${biz.businessId}/offers`}>{t('composer.back')}</BackLink>;

  if (!canRead || (offers.error && isForbidden(offers.error))) return <NoAccess kind="section" section="offers" />;

  if (offers.error && !offers.data) {
    return (
      <div className={sh.composer}>
        <PageHeader back={back} title={offerId ? t('composer.editTitle') : t('composer.newTitle')} />
        <ErrorState error={offers.error} onRetry={offers.reload} />
      </div>
    );
  }

  if (now === null || offers.loading || (needList && !offers.data)) {
    return <OfferComposerSkeleton />;
  }

  const existing = offerId ? offers.data?.find((o) => o.id === offerId) : undefined;
  const source = copyId ? offers.data?.find((o) => o.id === copyId) : undefined;
  if (offerId && !existing) {
    return (
      <div className={sh.composer}>
        <PageHeader back={back} title={t('composer.editTitle')} />
        <EmptyState
          icon={<IconTag size={26} />}
          title={t('composer.notFoundTitle')}
          body={t('composer.notFoundBody')}
          action={
            <ButtonLink href={`/${biz.businessId}/offers`} variant="primary">
              {t('composer.back')}
            </ButtonLink>
          }
        />
      </div>
    );
  }

  const initial = existing ? offerToForm(existing) : source ? copyOfferForm(source, now) : emptyOfferForm(now);
  return (
    <OfferEditor
      key={existing ? `${existing.id}:${existing.version}` : `new:${copyId ?? ''}`}
      initial={initial}
      offer={existing ?? null}
      copied={!!source}
      now={now}
      catalog={catalog.data}
      catalogLoading={catalog.loading}
      catalogError={catalog.error}
      canCatalog={canCatalog}
      onReload={offers.reload}
    />
  );
}

export function OfferComposerSkeleton() {
  const t = useT(offersCopy);
  return (
    <div className={sh.composer} aria-busy="true">
      <p className="liwa-sr-only" role="status">
        {t('composer.loading')}
      </p>
      <Skeleton height={28} width="45%" />
      <div className={sh.columns}>
        <div className={sh.column}>
          <Skeleton height={220} radius={20} />
          <Skeleton height={160} radius={20} />
        </div>
        <Skeleton height={300} radius={20} />
      </div>
    </div>
  );
}

const STEP_OF: Record<OfferField, string> = {
  kind: 'offer-kind',
  percent: 'offer-kind',
  fixed: 'offer-kind',
  buy: 'offer-kind',
  free: 'offer-kind',
  bundleSize: 'offer-kind',
  bundlePrice: 'offer-kind',
  variantIds: 'offer-products',
  minSpend: 'offer-limits',
  perCustomer: 'offer-limits',
  maxTotal: 'offer-limits',
  start: 'offer-when',
  end: 'offer-when',
  titleEn: 'offer-name',
  titleAr: 'offer-name',
};
const FIELD_ORDER = Object.keys(STEP_OF) as OfferField[];

interface EditorProps {
  initial: OfferForm;
  offer: Offer | null;
  copied: boolean;
  now: number;
  catalog: CatalogProduct[] | undefined;
  catalogLoading: boolean;
  catalogError: unknown;
  canCatalog: boolean;
  onReload: () => void;
}

function OfferEditor({ initial, offer, copied, now, catalog, catalogLoading, catalogError, canCatalog, onReload }: EditorProps) {
  const t = useT(offersCopy);
  const te = useT(engageCopy);
  const tc = useT();
  const f = useFormat();
  const { locale } = useLocale();
  const router = useRouter();
  const biz = useBusiness();
  const problemOf = useProblem();
  const words = useOfferWords(catalog);
  const createKey = useIntentKey();
  const actionKey = useIntentKey();

  const [form, setForm] = useState<OfferForm>(initial);
  const [current, setCurrent] = useState<Offer | null>(offer);
  // What "unchanged" looks like: the initial form with its suggested title filled in (see `effective` below).
  const [baseline, setBaseline] = useState<string>(() =>
    JSON.stringify({
      ...initial,
      titleEn: initial.titleEn || suggestTitle(initial, null, 'en'),
      titleAr: initial.titleAr || (initial.showAr ? suggestTitle(initial, null, 'ar') : ''),
    }),
  );
  // A new offer's title follows the terms until the merchant types their own.
  const [titleTouched, setTitleTouched] = useState({ en: !!initial.titleEn, ar: !!initial.titleAr });
  const [attempt, setAttempt] = useState<'draft' | 'publish' | null>(null);
  const [serverErrors, setServerErrors] = useState<OfferErrors>({});
  const [problem, setProblem] = useState<Problem | null>(null);
  const [conflict, setConflict] = useState(false);
  const [busy, setBusy] = useState<'draft' | 'publish' | 'save' | null>(null);
  const [confirm, setConfirm] = useState<null | { input: OfferInput; publish: boolean }>(null);
  const [leaving, setLeaving] = useState(false);

  const mode: Mode = current ? offerState(current, now) : 'new';
  const canManage = biz.can('offers.manage');
  const readOnly = !canManage || mode === 'ENDED';
  const listHref = `/${biz.businessId}/offers`;

  // ---- title suggestion -----------------------------------------------------------------------------------------
  const singleProduct = useMemo(() => {
    if (form.scope !== 'SOME' || form.variantIds.length !== 1) return null;
    const product = catalog?.find((pr) => pr.variants.some((v) => v.id === form.variantIds[0]));
    return product ? { en: product.name.en, ar: product.name.ar ?? undefined } : null;
  }, [catalog, form.scope, form.variantIds]);
  const suggestEn = suggestTitle(form, singleProduct, 'en');
  const suggestAr = suggestTitle(form, singleProduct, 'ar');
  const effective: OfferForm = {
    ...form,
    titleEn: titleTouched.en ? form.titleEn : suggestEn,
    titleAr: titleTouched.ar ? form.titleAr : form.showAr ? suggestAr : '',
  };
  const dirty = JSON.stringify(effective) !== baseline;
  useBeforeUnload(dirty && !readOnly);

  // ---- validation (live after the first attempt) ------------------------------------------------------------------
  const strict = attempt === 'publish' || mode === 'LIVE' || mode === 'SCHEDULED';
  const checked = validateOffer(effective, now, { requireFutureEnd: strict });
  const clientErrors: OfferErrors = attempt ? { ...checked.errors, ...extraChecks(effective, catalog, strict) } : {};
  const errors: OfferErrors = { ...serverErrors, ...clientErrors };
  const err = (field: OfferField) => (errors[field] ? t(`err.${errors[field]}` as `err.${OfferErrorKey}`) : undefined);

  function set<K extends keyof OfferForm>(key: K, value: OfferForm[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
    setServerErrors({});
    setProblem(null);
  }

  // ---- products -----------------------------------------------------------------------------------------------------
  const sellable = useMemo(() => {
    const rows: Array<{ id: string; name: string; lang: string; price: number }> = [];
    for (const pr of catalog ?? []) {
      if (pr.status !== 'ACTIVE') continue;
      const name = pickText(pr.name, locale);
      for (const v of pr.variants) {
        if (v.active === false) continue;
        rows.push({ id: v.id, name: pr.variants.length > 1 && v.label ? `${name.text} · ${v.label}` : name.text, lang: name.lang, price: v.priceMinor });
      }
    }
    return rows;
  }, [catalog, locale]);

  function toggleVariant(id: string, on: boolean) {
    set('variantIds', on ? [...form.variantIds.filter((x) => x !== id), id] : form.variantIds.filter((x) => x !== id));
  }

  // ---- saving ---------------------------------------------------------------------------------------------------------
  function firstErrorStep(errs: OfferErrors) {
    const field = FIELD_ORDER.find((k) => errs[k]);
    if (!field) return;
    const el = document.getElementById(STEP_OF[field]);
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  }

  function submit(publish: boolean) {
    const kind = publish ? 'publish' : 'draft';
    setAttempt(kind);
    setProblem(null);
    setServerErrors({});
    const strictNow = publish || mode === 'LIVE' || mode === 'SCHEDULED';
    const res = validateOffer(effective, currentTime(), { requireFutureEnd: strictNow });
    const errs = { ...res.errors, ...extraChecks(effective, catalog, strictNow) };
    if (!res.input || Object.keys(errs).length) {
      setProblem({ text: t('err.fixFields') });
      firstErrorStep(errs);
      return;
    }
    if (current && (mode === 'LIVE' || mode === 'SCHEDULED') && termsChanged(current, res.input)) {
      setConfirm({ input: res.input, publish });
      return;
    }
    void save(res.input, publish);
  }

  async function save(input: OfferInput, publish: boolean) {
    setBusy(publish ? 'publish' : mode === 'new' || mode === 'DRAFT' ? 'draft' : 'save');
    let saved = current;
    try {
      if (!saved) {
        saved = await createOffer(biz.businessId, input, createKey.keyFor(input));
        createKey.reset();
        setCurrent(saved);
        // The draft exists now: later saves edit it, and a refresh opens it.
        window.history.replaceState(null, '', window.location.pathname.replace(/\/new\/?$/, `/${saved.id}`));
      } else if (dirty) {
        saved = await updateOffer(biz.businessId, saved.id, input, saved.version);
        setCurrent(saved);
      }
      setBaseline(JSON.stringify(effective));
      if (publish) {
        const published = await publishOffer(biz.businessId, saved.id, actionKey.keyFor({ publish: saved.id, version: saved.version }));
        actionKey.reset();
        setCurrent(published);
        const startsLater = Date.parse(published.startsAt) > currentTime();
        toast.success(startsLater ? t('toast.scheduled', { date: f.dateTime(published.startsAt) }) : t('toast.published'));
        router.push(listHref);
        return;
      }
      if (mode === 'LIVE' || mode === 'SCHEDULED') {
        toast.success(t('toast.saved'));
        router.push(listHref);
        return;
      }
      toast.success(mode === 'PAUSED' ? t('toast.savedPending') : t('toast.draftSaved'));
    } catch (e) {
      showServerError(e, publish);
    } finally {
      setBusy(null);
    }
  }

  function showServerError(e: unknown, publish: boolean) {
    const code = codeOf(e);
    const status = statusOf(e);
    if (status === 412 || code === 'VERSION_CONFLICT') {
      setConflict(true);
      return;
    }
    const mapped: OfferErrors = {};
    if (code === 'VALIDATION_ERROR' || code === 'OFFER_NOT_PUBLISHABLE' || code === 'VARIANT_UNAVAILABLE') {
      for (const d of detailsOf(e)) {
        const path = typeof d.field === 'string' ? d.field : '';
        const reason = typeof d.reason === 'string' ? d.reason : '';
        const message = typeof d.message === 'string' ? d.message : '';
        if (code === 'VARIANT_UNAVAILABLE') mapped.variantIds = 'variantUnavailable';
        else if (reason === 'INVALID_DISCOUNT_MATH') mapped.bundlePrice = 'bundleMath';
        else if (reason === 'EXPIRED') mapped.end = 'expired';
        else if (reason === 'NO_SELLABLE_VARIANT') mapped.variantIds = 'noSellable';
        else {
          const field = path === 'rules.buyQuantity' ? (effective.kind === 'BOGO' ? 'buy' : 'bundleSize') : formFieldOf(path);
          if (field) mapped[field] = serverKey(field, message);
        }
      }
    }
    if (Object.keys(mapped).length) {
      setServerErrors(mapped);
      setProblem({ text: t('err.fixFields') });
      firstErrorStep(mapped);
      return;
    }
    setProblem(
      problemOf(e, {
        OFFER_STATE_CONFLICT: t('err.ended'),
        INVALID_TRANSITION: publish ? t('err.cantPublish') : t('err.cantPause'),
      }),
    );
  }

  // ---- leaving with unsaved changes -------------------------------------------------------------------------------
  function onBack(e: MouseEvent<HTMLAnchorElement>) {
    if (!dirty || readOnly) return;
    e.preventDefault();
    setLeaving(true);
  }

  // ---- preview data ---------------------------------------------------------------------------------------------------
  const math = mathOf(effective);
  const terms = math
    ? {
        kind: math.kind,
        rules: {
          ...math.rules,
          audience: effective.audience,
          perCustomerLimit: Number(effective.perCustomer) || 1,
          maxRedemptions: Number(effective.maxTotal) || 1,
          stackable: false,
        },
      }
    : null;
  const endMs = uaeInputToMs(effective.end);

  const chips = (['today', 'weekend', 'days7', 'days30'] as const).map((preset: OfferPreset) => ({
    key: preset,
    label: te(`window.${preset}`),
    apply: () => {
      const w = offerPreset(preset, currentTime());
      setForm((prev) => ({ ...prev, start: w.start, end: w.end }));
      setServerErrors({});
    },
  }));

  const title =
    mode === 'new' ? (copied ? t('composer.copyTitle') : t('composer.newTitle')) : t('composer.editTitle');
  const disabledBusy = busy !== null;

  // ---- sticky bar -------------------------------------------------------------------------------------------------------
  let bar: ReactNode = null;
  if (canManage) {
    if (mode === 'ENDED') {
      bar = (
        <ButtonLink href={`/${biz.businessId}/offers/new?copy=${current!.id}`} variant="primary" size="l">
          {t('action.copy')}
        </ButtonLink>
      );
    } else if (mode === 'new' || mode === 'DRAFT') {
      bar = (
        <>
          <Button variant="secondary" size="l" loading={busy === 'draft'} disabled={disabledBusy} onClick={() => submit(false)}>
            {mode === 'new' ? t('btn.saveDraft') : t('btn.save')}
          </Button>
          <Button variant="primary" size="l" loading={busy === 'publish'} disabled={disabledBusy || !biz.isVerified} onClick={() => submit(true)}>
            {t('btn.publish')}
          </Button>
        </>
      );
    } else if (mode === 'PAUSED') {
      bar = (
        <>
          <Button variant="secondary" size="l" loading={busy === 'save'} disabled={disabledBusy || !dirty} onClick={() => submit(false)}>
            {t('btn.save')}
          </Button>
          <Button variant="primary" size="l" loading={busy === 'publish'} disabled={disabledBusy || !biz.isVerified} onClick={() => submit(true)}>
            {t('btn.publishAgain')}
          </Button>
        </>
      );
    } else {
      bar = (
        <Button variant="primary" size="l" loading={busy === 'save'} disabled={disabledBusy || !dirty} onClick={() => submit(false)}>
          {t('btn.saveChanges')}
        </Button>
      );
    }
  }

  const barNote = conflict
    ? null
    : problem
      ? null
      : mode === 'LIVE' || mode === 'SCHEDULED'
        ? t('facts.termsKept')
        : mode === 'PAUSED'
          ? t('composer.pausedNote')
          : null;

  return (
    <div className={sh.composer} data-action-bar={bar ? '' : undefined}>
      <PageHeader
        back={
          <BackLink href={listHref} onClick={onBack}>
            {t('composer.back')}
          </BackLink>
        }
        title={title}
        badges={mode !== 'new' ? <StatusChip tone={OFFER_TONE[mode]} label={t(`state.${mode}`)} /> : undefined}
      />

      {!canManage && <Notice tone="info">{t('composer.readOnly')}</Notice>}
      {canManage && mode === 'ENDED' && <Notice tone="info">{t('composer.ended')}</Notice>}
      {canManage && (mode === 'LIVE' || mode === 'SCHEDULED') && <Notice tone="info">{t('composer.liveNote')}</Notice>}
      {canManage && !readOnly && <NotVerifiedNote />}

      <div className={sh.columns}>
        <fieldset className={sh.bareFieldset} disabled={readOnly}>
          <div className={sh.column}>
            <StepCard n={1} title={t('step.kind')} id="offer-kind">
              <ChoiceTiles<EditableKind>
                legend={<span className="liwa-sr-only">{t('step.kind')}</span>}
                value={form.kind}
                onChange={(k) => set('kind', k)}
                options={EDITABLE_KINDS.map((k) => ({ value: k, title: t(`kind.${k}`), body: t(`kindBody.${k}`) }))}
              />
              {form.kind === 'PERCENT' && (
                <Field label={t('field.percent')} error={err('percent')}>
                  <Input value={form.percent} onChange={(e) => set('percent', e.target.value)} inputMode="decimal" autoComplete="off" enterKeyHint="next" dir="ltr" />
                </Field>
              )}
              {form.kind === 'FIXED' && (
                <Field label={t('field.fixed')} error={err('fixed')}>
                  <Input value={form.fixed} onChange={(e) => set('fixed', e.target.value)} inputMode="decimal" autoComplete="off" enterKeyHint="next" dir="ltr" placeholder="5.00" />
                </Field>
              )}
              {form.kind === 'BOGO' && (
                <>
                  <div className={sh.grid2}>
                    <Field label={t('field.buy')} error={err('buy')}>
                      <Input value={form.buy} onChange={(e) => set('buy', e.target.value)} inputMode="numeric" autoComplete="off" enterKeyHint="next" dir="ltr" />
                    </Field>
                    <Field label={t('field.free')} error={err('free')}>
                      <Input value={form.free} onChange={(e) => set('free', e.target.value)} inputMode="numeric" autoComplete="off" enterKeyHint="next" dir="ltr" />
                    </Field>
                  </div>
                  <p className={sh.hint}>{t('help.bogo')}</p>
                </>
              )}
              {form.kind === 'BUNDLE' && (
                <>
                  <div className={sh.grid2}>
                    <Field label={t('field.bundleSize')} error={err('bundleSize')}>
                      <Input value={form.bundleSize} onChange={(e) => set('bundleSize', e.target.value)} inputMode="numeric" autoComplete="off" enterKeyHint="next" dir="ltr" />
                    </Field>
                    <Field label={t('field.bundlePrice')} error={err('bundlePrice')}>
                      <Input value={form.bundlePrice} onChange={(e) => set('bundlePrice', e.target.value)} inputMode="decimal" autoComplete="off" enterKeyHint="next" dir="ltr" />
                    </Field>
                  </div>
                  <p className={sh.hint}>{t('help.bundle')}</p>
                </>
              )}
            </StepCard>

            <StepCard n={2} title={t('step.products')} id="offer-products">
              <RadioRows<'ALL' | 'SOME'>
                legend={<span className="liwa-sr-only">{t('scopeLabel')}</span>}
                value={form.scope}
                onChange={(v) => set('scope', v)}
                options={[
                  { value: 'ALL', label: t('scope.ALL') },
                  { value: 'SOME', label: t('scope.SOME') },
                ]}
                error={form.scope === 'ALL' ? err('variantIds') : undefined}
              />
              {form.scope === 'SOME' &&
                (!canCatalog ? (
                  <p className={sh.note}>{t('noCatalogAccess')}</p>
                ) : catalogLoading ? (
                  <Skeleton height={120} radius={12} />
                ) : catalogError && !catalog ? (
                  <p className={sh.dangerText}>{t('productsFailed')}</p>
                ) : sellable.length === 0 ? (
                  <p className={sh.note}>{t('noProducts')}</p>
                ) : (
                  <>
                    <p className={sh.hint}>
                      {t('productsHint')} {t('chosen', { count: form.variantIds.length })}
                    </p>
                    <ul className={sh.checklist} aria-label={t('scopeLabel')}>
                      {sellable.map((row) => (
                        <li key={row.id}>
                          <label className={sh.checkRow}>
                            <input type="checkbox" checked={form.variantIds.includes(row.id)} onChange={(e) => toggleVariant(row.id, e.target.checked)} />
                            <span className={sh.checkName} lang={row.lang} dir="auto">
                              {row.name}
                            </span>
                            <span className={sh.checkMeta}>{f.money(row.price)}</span>
                          </label>
                        </li>
                      ))}
                    </ul>
                    {err('variantIds') && <p className={sh.fieldError}>{err('variantIds')}</p>}
                  </>
                ))}
            </StepCard>

            <StepCard n={3} title={t('step.who')} id="offer-who">
              <RadioRows
                legend={<span className="liwa-sr-only">{t('step.who')}</span>}
                value={form.audience}
                onChange={(v) => set('audience', v)}
                options={AUDIENCES.map((a) => ({ value: a, label: t(`audience.${a}`), help: t(`audienceHelp.${a}`) }))}
                hint={form.audience !== 'ALL' ? t('signInNote') : undefined}
              />
            </StepCard>

            <StepCard n={4} title={t('step.limits')} id="offer-limits">
              <Field label={t('field.minSpend')} hint={t('help.minSpend')} error={err('minSpend')}>
                <Input value={form.minSpend} onChange={(e) => set('minSpend', e.target.value)} inputMode="decimal" autoComplete="off" enterKeyHint="next" dir="ltr" />
              </Field>
              <div className={sh.grid2}>
                <Field label={t('field.perCustomer')} error={err('perCustomer')}>
                  <Input value={form.perCustomer} onChange={(e) => set('perCustomer', e.target.value)} inputMode="numeric" autoComplete="off" enterKeyHint="next" dir="ltr" />
                </Field>
                <Field label={t('field.total')} hint={t('help.total')} error={err('maxTotal')}>
                  <Input value={form.maxTotal} onChange={(e) => set('maxTotal', e.target.value)} inputMode="numeric" autoComplete="off" enterKeyHint="next" dir="ltr" />
                </Field>
              </div>
            </StepCard>

            <StepCard n={5} title={t('step.when')} id="offer-when">
              <WindowFields
                start={form.start}
                end={form.end}
                onStart={(v) => set('start', v)}
                onEnd={(v) => set('end', v)}
                chips={readOnly ? [] : chips}
                startError={err('start')}
                endError={err('end')}
                disabled={readOnly}
              />
            </StepCard>

            <StepCard n={6} title={t('step.name')} id="offer-name">
              <BilingualFields
                labelEn={te('text.titleEn')}
                labelAr={te('text.titleAr')}
                en={effective.titleEn}
                ar={effective.titleAr}
                showAr={form.showAr}
                onEn={(v) => {
                  setTitleTouched((x) => ({ ...x, en: true }));
                  set('titleEn', v);
                }}
                onAr={(v) => {
                  setTitleTouched((x) => ({ ...x, ar: true }));
                  set('titleAr', v);
                }}
                onShowAr={(v) => set('showAr', v)}
                errorEn={err('titleEn')}
                errorAr={err('titleAr')}
                max={TITLE_MAX}
                soft={TITLE_SOFT}
                disabled={readOnly}
                extraEn={
                  titleTouched.en && suggestEn && suggestEn !== form.titleEn && !readOnly ? (
                    <p className={sh.suggestion}>
                      <span>{t('suggestion', { title: suggestEn })}</span>
                      <Button
                        variant="ghost"
                        size="s"
                        onClick={() => {
                          setTitleTouched({ en: false, ar: false });
                          setServerErrors({});
                        }}
                      >
                        {t('useSuggestion')}
                      </Button>
                    </p>
                  ) : null
                }
              />
            </StepCard>

            <StepCard title={t('step.facts')} id="offer-facts">
              <ul className={sh.facts}>
                {(['noStacking', 'youPay', 'termsKept'] as const).map((k) => (
                  <li key={k}>
                    <IconCheck size={18} className={sh.factIcon} aria-hidden="true" />
                    <span>{t(`facts.${k}`)}</span>
                  </li>
                ))}
              </ul>
            </StepCard>
          </div>
        </fieldset>

        <aside className={`${sh.column} ${sh.aside}`} aria-label={t('step.preview')}>
          <section className={sh.preview}>
            <p className={sh.previewLabel}>{t('preview.shopPage')}</p>
            <div className={sh.previewCard}>
              <p className={sh.previewTitle} dir="auto" lang={locale === 'ar' && effective.titleAr ? 'ar' : 'en'}>
                {(locale === 'ar' && effective.titleAr) || effective.titleEn || t('preview.untitled')}
              </p>
              {terms ? (
                <>
                  <p className={sh.previewText}>{words.headline(terms)}</p>
                  <p className={sh.previewMeta}>{words.limits(terms)}</p>
                  <p className={sh.previewMeta}>{words.audience(terms)}</p>
                </>
              ) : (
                <p className={sh.previewMeta}>{t('preview.fillBenefit')}</p>
              )}
              {endMs !== null && (
                <p className={sh.previewMeta}>
                  {t('preview.endsAt', { date: f.dateTime(endMs) })} {te('uae')}
                </p>
              )}
              <p className={sh.previewMeta}>{t('noStacking')}</p>
            </div>
          </section>
          <section className={sh.preview}>
            <p className={sh.previewLabel}>{t('preview.example')}</p>
            {!math ? (
              <p className={sh.note}>{t('preview.fillBenefit')}</p>
            ) : !canCatalog || !catalog ? (
              <p className={sh.note}>{catalogLoading ? t('productsLoading') : t('preview.noItems')}</p>
            ) : (
              <ExampleBasket kind={math.kind} rules={math.rules} catalog={catalog} />
            )}
          </section>
        </aside>
      </div>

      {conflict && (
        <Notice tone="danger">
          <span className={sh.inlineRow}>
            <span>{te('err.versionConflict')}</span>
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

      <ConfirmSheet
        open={confirm !== null}
        onClose={() => setConfirm(null)}
        title={t('confirmTerms.title')}
        body={t('confirmTerms.body')}
        confirmLabel={t('confirmTerms.confirm')}
        cancelLabel={tc('ui.cancel')}
        busy={busy !== null}
        onConfirm={async () => {
          const c = confirm;
          if (!c) return;
          setConfirm(null);
          await save(c.input, c.publish);
        }}
      />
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

/** Checks that need the catalog (publishing only): a bundle must save money, BOGO/BUNDLE need something on sale. */
function extraChecks(form: OfferForm, catalog: CatalogProduct[] | undefined, strict: boolean): OfferErrors {
  if (!strict || !catalog || (form.kind !== 'BUNDLE' && form.kind !== 'BOGO')) return {};
  const scope = form.scope === 'SOME' ? new Set(form.variantIds) : null;
  let max = -1;
  for (const pr of catalog) {
    if (pr.status !== 'ACTIVE') continue;
    for (const v of pr.variants) if (v.active !== false && (!scope || scope.has(v.id))) max = Math.max(max, v.priceMinor);
  }
  if (max < 0) return form.scope === 'SOME' && form.variantIds.length === 0 ? {} : { variantIds: 'noSellable' };
  const m = mathOf(form);
  if (form.kind === 'BUNDLE' && m?.rules.bundlePriceMinor !== undefined && m.rules.buyQuantity !== undefined) {
    if (m.rules.bundlePriceMinor >= m.rules.buyQuantity * max) return { bundlePrice: 'bundleMath' };
  }
  return {};
}

/** The sentence for a server validation error on a form field (never the raw server text). */
function serverKey(field: OfferField, message: string): OfferErrorKey {
  switch (field) {
    case 'perCustomer':
      return /exceed/i.test(message) ? 'perOverTotal' : 'perCustomer';
    case 'end':
      return /366/.test(message) ? 'tooLong' : /after/i.test(message) ? 'endBeforeStart' : 'invalidDate';
    case 'start':
      return 'invalidDate';
    case 'variantIds':
      return 'chooseProducts';
    case 'maxTotal':
      return 'total';
    case 'titleEn':
    case 'titleAr':
      return /long|4000/i.test(message) ? 'titleLong' : 'title';
    case 'kind':
      return 'percent';
    default:
      return field;
  }
}
