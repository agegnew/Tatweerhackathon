'use client';

// /business/[businessId]/catalog/[productId] (biz-catalog §2.3): one product, top to bottom the way a merchant thinks
// — photos → what it is → prices → stock — with exactly one primary action in the sticky bar:
//   dirty details → Save · clean DRAFT → Publish · clean ACTIVE → Hide (secondary) · ARCHIVED → Restore as draft.
// Photos and option/stock changes save on their own (each with its own call); the details form is a full-field
// PATCH with If-Match from the version the edit started on, so another device's change is never silently overwritten
// (412 → three-way merge: silent when the changes don't overlap, otherwise a per-field choice). Unsaved details are
// mirrored to sessionStorage (liwa.biz.productDraft.<id>) and offered back after a reload.
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { use, useEffect, useId, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { useLocale } from '@liwa/i18n';
import { BackLink, Button, ButtonLink, ConfirmSheet, EmptyState, ErrorState, Field, Input, Notice, PageHeader, Skeleton, StatusChip, Textarea, toast } from '@liwa/ui';
import { IconArchive, IconChevronDown, IconCube, IconShield, IconSparkle } from '@liwa/ui/icons';
import { errorStatus, fieldErrorsOf, isApiError, isConflict } from '@/core/api';
import { useBusiness, useBusinessQuery } from '@/core/business';
import { useCoreT } from '@/core/labels';
import p from '@/core/page.module.css';
import { readBiz, removeBiz, writeBiz } from '@/core/storage';
import { MediaStrip, type MediaItem } from '@/features/media';
import { AiDraftSheet } from './ai-draft-sheet';
import { useAiDraftsOn } from './ai-availability';
import { fetchProduct, updateProduct } from './catalog-api';
import { ConflictReview, type ConflictChoice } from './conflict-review';
import { PRODUCT_CATEGORIES } from './copy';
import { ChipChoice } from './fields';
import { useCatalogError, useCatalogT, useProductName } from './labels';
import {
  activeVariants,
  detailsOf,
  mergeDetails,
  productPatch,
  sameDetails,
  withVariant,
  type CatalogProduct,
  type DetailField,
  type DetailsForm,
  type ProductStatus,
} from './model';
import { OptionsCard } from './options-card';
import { ProductStatusChip } from './product-row';
import { StockCard, useStockTitle } from './stock-card';
import c from './catalog.module.css';

const DESC_MAX = 4000;

interface StoredDraft {
  v: number;
  base: DetailsForm;
  form: DetailsForm;
}

function isDetails(x: unknown): x is DetailsForm {
  if (!x || typeof x !== 'object') return false;
  const o = x as Record<string, unknown>;
  return ['nameEn', 'nameAr', 'category', 'descEn', 'descAr'].every((k) => typeof o[k] === 'string');
}

function readDraft(key: string): StoredDraft | null {
  const raw = readBiz(key, 'session');
  if (!raw) return null;
  try {
    const d = JSON.parse(raw) as Partial<StoredDraft>;
    return typeof d.v === 'number' && isDetails(d.base) && isDetails(d.form) ? (d as StoredDraft) : null;
  } catch {
    return null;
  }
}

const mediaIdsOf = (prod: CatalogProduct) => prod.mediaIds ?? prod.media.map((m) => m.id);

export function ProductPage({ params }: { params: Promise<{ businessId: string; productId: string }> }) {
  const { productId } = use(params);
  return <ProductEditor key={productId} productId={productId} />;
}

function ProductEditor({ productId }: { productId: string }) {
  const t = useCatalogT();
  const core = useCoreT();
  const describe = useCatalogError();
  const nameOf = useProductName();
  const { locale } = useLocale();
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const { businessId, regionId, can, status: bizStatus, isVerified, recheckAccess } = useBusiness();
  const stockTitle = useStockTitle();
  const aiOn = useAiDraftsOn();

  const q = useBusinessQuery(['product', productId], (signal) => fetchProduct(businessId, productId, signal), { refetchOnFocus: true });
  const product = q.data;
  const draftKey = `productDraft.${productId}`;

  // The newest server copy, for PATCH bodies built inside async handlers (photo attaches are queued back to back).
  const serverRef = useRef<CatalogProduct | null>(null);
  useEffect(() => {
    if (product && (!serverRef.current || product.version >= serverRef.current.version)) serverRef.current = product;
  }, [product]);

  const [form, setForm] = useState<DetailsForm | null>(null);
  const [base, setBase] = useState<{ version: number; details: DetailsForm } | null>(null);
  const [stored, setStored] = useState<StoredDraft | null>(() => readDraft(draftKey));
  const [errors, setErrors] = useState<Partial<Record<DetailField, string>>>({});
  const [aiTags, setAiTags] = useState<Partial<Record<'descEn' | 'descAr', boolean>>>({});
  const [aiFor, setAiFor] = useState<'en' | 'ar' | null>(null);
  const [saving, setSaving] = useState(false);
  const [statusBusy, setStatusBusy] = useState(false);
  const [barError, setBarError] = useState<string | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<{ fields: DetailField[]; theirs: DetailsForm; mine: DetailsForm; merged: DetailsForm; version: number } | null>(null);
  const [conflictError, setConflictError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<'hide' | 'archive' | 'leave' | null>(null);
  const [setup, setSetup] = useState<string | null>(() => search.get('setup'));

  // ---- loading / failure states --------------------------------------------------------------------------------
  if (!product) {
    if (q.error) {
      const notFound = errorStatus(q.error) === 404;
      const forbidden = errorStatus(q.error) === 403;
      if (notFound || forbidden) {
        return (
          <EmptyState
            as="h1"
            centered
            icon={notFound ? <IconCube size={26} /> : <IconShield size={26} />}
            title={notFound ? t('errors.notFound') : t('forbidden')}
            action={
              <ButtonLink href={`/${businessId}/catalog`} variant="primary">
                {t('editor.back')}
              </ButtonLink>
            }
          />
        );
      }
      return (
        <div className={c.editor}>
          <BackLink href={`/${businessId}/catalog`}>{t('editor.back')}</BackLink>
          <ErrorState error={q.error} onRetry={q.reload} />
        </div>
      );
    }
    return <EditorSkeleton backLabel={t('editor.back')} businessId={businessId} />;
  }

  // ---- derived -------------------------------------------------------------------------------------------------
  const saved = detailsOf(product);
  const dirty = form !== null && base !== null && !sameDetails(form, base.details);
  const shown = dirty ? form : saved;
  const canWrite = can('products.write') && bizStatus !== 'ARCHIVED';
  const archived = product.status === 'ARCHIVED';
  const editable = canWrite && !archived;
  const showAi = aiOn && editable && can('content.write');
  const name = nameOf(product);
  const restoreOffer = stored && !dirty && !sameDetails(stored.form, saved) ? stored : null;

  // ---- server copy helpers -------------------------------------------------------------------------------------
  function applyServer(next: CatalogProduct) {
    serverRef.current = next;
    q.setData(next);
    // Our own photo/status change keeps the details: the edit continues on the new version.
    setBase((b) => (b && sameDetails(detailsOf(next), b.details) ? { version: next.version, details: b.details } : b));
  }

  async function reloadProduct(): Promise<CatalogProduct | null> {
    try {
      const fresh = await fetchProduct(businessId, productId);
      applyServer(fresh);
      return fresh;
    } catch {
      return null;
    }
  }

  function updateLocal(fn: (prod: CatalogProduct) => CatalogProduct) {
    const cur = serverRef.current ?? product;
    if (!cur) return;
    const next = fn(cur);
    serverRef.current = next;
    q.setData(next);
  }

  function failed(err: unknown): string {
    if (errorStatus(err) === 403) recheckAccess();
    return describe(err);
  }

  // ---- details form --------------------------------------------------------------------------------------------
  function setField(f: DetailField, value: string) {
    if (!product) return;
    const startBase = dirty && base ? base : { version: product.version, details: saved };
    const next = { ...(dirty && form ? form : startBase.details), [f]: value };
    setBase(startBase);
    setForm(next);
    setStored(null);
    setErrors((e) => ({ ...e, [f]: undefined }));
    writeBiz(draftKey, JSON.stringify({ v: startBase.version, base: startBase.details, form: next } satisfies StoredDraft), 'session');
  }

  function clearEdits() {
    setForm(null);
    setBase(null);
    setErrors({});
    setAiTags({});
    setConflict(null);
    removeBiz(draftKey, 'session');
  }

  function validate(f: DetailsForm, server: CatalogProduct): Partial<Record<DetailField, string>> {
    const e: Partial<Record<DetailField, string>> = {};
    if (!f.nameEn.trim()) e.nameEn = t('errors.nameEn');
    if (f.nameAr.trim().length > 200) e.nameAr = t('errors.label');
    if (!f.category.trim()) e.category = t('errors.category');
    else if (f.category.trim().length > 100) e.category = t('errors.categoryOther');
    if (!f.descEn.trim() && f.descAr.trim()) e.descEn = t('errors.descArOnly');
    else if (!f.descEn.trim() && server.description?.en?.trim()) e.descEn = t('errors.descKeep');
    return e;
  }

  /** PATCH the details. mode: first try, after an automatic merge, or after the person chose per field. */
  async function commit(f: DetailsForm, version: number, baseDetails: DetailsForm, mode: 'first' | 'merged' | 'chosen'): Promise<boolean> {
    const server = serverRef.current ?? product;
    if (!server) return false;
    try {
      const next = await updateProduct(businessId, productId, productPatch(server, f), version);
      serverRef.current = next;
      q.setData(next);
      clearEdits();
      toast.success(mode !== 'first' ? t('editor.savedMerged') : next.status === 'ACTIVE' ? t('editor.savedLive') : t('editor.saved'));
      return true;
    } catch (err) {
      if (isConflict(err)) {
        let fresh: CatalogProduct;
        try {
          fresh = await fetchProduct(businessId, productId);
        } catch {
          setBarError(t('errors.changedElsewhere'));
          return false;
        }
        serverRef.current = fresh;
        q.setData(fresh);
        const theirs = detailsOf(fresh);
        const { merged, conflicts } = mergeDetails(baseDetails, theirs, f);
        setBase({ version: fresh.version, details: theirs });
        setForm(merged);
        writeBiz(draftKey, JSON.stringify({ v: fresh.version, base: theirs, form: merged } satisfies StoredDraft), 'session');
        if (conflicts.length === 0 && mode !== 'merged') return commit(merged, fresh.version, theirs, 'merged');
        if (conflicts.length === 0) {
          setBarError(t('errors.changedElsewhere'));
          return false;
        }
        setConflictError(null);
        setConflict({ fields: conflicts, theirs, mine: f, merged, version: fresh.version });
        return false;
      }
      const fields = fieldErrorsOf(err);
      if (Object.keys(fields).length > 0) {
        setErrors({
          nameEn: fields['name.en'] || fields.name ? t('errors.nameEn') : undefined,
          nameAr: fields['name.ar'] ? t('errors.label') : undefined,
          category: fields.category ? t('errors.categoryOther') : undefined,
          descEn: fields['description.en'] || fields.description ? t('errors.descKeep') : undefined,
        });
      }
      if (mode === 'chosen') setConflictError(failed(err));
      else setBarError(failed(err));
      return false;
    }
  }

  async function save(): Promise<boolean> {
    if (!dirty || !form || !base || saving) return false;
    const server = serverRef.current ?? product;
    if (!server) return false;
    const e = validate(form, server);
    setErrors(e);
    if (Object.values(e).some(Boolean)) {
      setBarError(t('errors.checkFields'));
      return false;
    }
    setSaving(true);
    setBarError(null);
    try {
      return await commit(form, base.version, base.details, 'first');
    } finally {
      setSaving(false);
    }
  }

  async function resolveConflict(choice: ConflictChoice) {
    if (!conflict) return;
    const final = { ...conflict.merged };
    for (const f of conflict.fields) final[f] = choice[f] === 'theirs' ? conflict.theirs[f] : conflict.mine[f];
    setForm(final);
    setSaving(true);
    try {
      const ok = await commit(final, conflict.version, conflict.theirs, 'chosen');
      if (ok) setConflict(null);
    } finally {
      setSaving(false);
    }
  }

  // ---- status (publish / hide / restore / archive): never saves half-typed details -------------------------------
  async function setStatus(next: ProductStatus) {
    const server = serverRef.current ?? product;
    if (!server) return;
    const from = server.status;
    setStatusBusy(true);
    setBarError(null);
    try {
      const updated = await updateProduct(businessId, productId, productPatch(server, null, { status: next }), server.version);
      applyServer(updated);
      if (next === 'ARCHIVED') clearEdits();
      toast.success(
        next === 'ACTIVE' ? t('editor.published') : next === 'ARCHIVED' ? t('editor.archivedToast') : from === 'ARCHIVED' ? t('editor.restored') : t('editor.hidden'),
      );
    } catch (err) {
      if (isConflict(err)) {
        await reloadProduct();
        setBarError(t('errors.changedElsewhere'));
      } else {
        setBarError(failed(err));
      }
    } finally {
      setStatusBusy(false);
      setConfirm(null);
    }
  }

  // ---- photos: each change is saved at once, from the server copy (form = null) ---------------------------------
  async function patchMedia(build: (server: CatalogProduct) => string[], retryOnConflict: boolean): Promise<CatalogProduct> {
    const drop = new Set<string>();
    for (let attempt = 0; ; attempt++) {
      const server = serverRef.current ?? product!;
      const ids = build(server).filter((id) => !drop.has(id));
      try {
        const next = await updateProduct(businessId, productId, productPatch(server, null, { mediaIds: ids }), server.version);
        applyServer(next);
        return next;
      } catch (err) {
        if (attempt < 2 && retryOnConflict && isConflict(err)) {
          const fresh = await fetchProduct(businessId, productId);
          applyServer(fresh);
          continue;
        }
        if (attempt < 2 && isApiError(err) && err.code === 'MEDIA_NOT_ATTACHABLE') {
          const bad = err.details.map((d) => (d as { assetId?: unknown }).assetId).filter((x): x is string => typeof x === 'string');
          if (bad.length > 0 && bad.some((id) => ids.includes(id))) {
            bad.forEach((id) => drop.add(id));
            toast.info(t('errors.mediaGone'));
            continue;
          }
        }
        throw err;
      }
    }
  }

  const mediaItems: MediaItem[] = mediaIdsOf(product).map((id) => {
    const m = product.media.find((x) => x.id === id);
    if (!m) return { id, kind: null, url: null };
    return { id, kind: m.kind, url: m.url, alt: (locale === 'ar' ? m.altText?.ar : undefined) || m.altText?.en || '', durationSeconds: m.durationSeconds };
  });

  // ---- writing help --------------------------------------------------------------------------------------------
  async function openAi(target: 'en' | 'ar') {
    setBarError(null);
    if (dirty && !(await save())) return;
    setAiFor(target);
  }

  function applyDraftText(text: string) {
    const field = aiFor === 'ar' ? 'descAr' : 'descEn';
    setField(field, text);
    setAiTags((tags) => ({ ...tags, [field]: true }));
    setAiFor(null);
  }

  const savedDescEn = !!product.description?.en?.trim();
  const aiLabel = (target: 'en' | 'ar') =>
    target === 'ar'
      ? dirty
        ? t('ai.saveAndArabic')
        : savedDescEn
          ? t('ai.writeArabic')
          : t('ai.writeArabicFresh')
      : dirty
        ? t('ai.saveAndEnglish')
        : savedDescEn
          ? t('ai.improveEnglish')
          : t('ai.writeEnglish');

  // ---- leaving with unsaved details ------------------------------------------------------------------------------
  function onBack(e: MouseEvent<HTMLAnchorElement>) {
    if (!dirty) return;
    e.preventDefault();
    setConfirm('leave');
  }

  // ---- sticky bar: exactly one primary action ------------------------------------------------------------------
  const hasActive = activeVariants(product).length > 0;
  const publishBlock = !hasActive
    ? t('editor.needsPrice')
    : bizStatus === 'SUSPENDED'
      ? t('editor.suspended')
      : !isVerified
        ? t('editor.needsVerification')
        : null;
  let barText: ReactNode;
  let barActions: ReactNode;
  if (dirty && !archived) {
    barText = t('editor.unsaved');
    barActions = (
      <>
        <Button variant="ghost" onClick={clearEdits} disabled={saving}>
          {t('editor.undo')}
        </Button>
        <Button variant="primary" size="l" loading={saving} onClick={() => void save()}>
          {product.status === 'ACTIVE' ? t('editor.saveLive') : t('editor.save')}
        </Button>
      </>
    );
  } else if (archived) {
    barText = t('editor.archivedBar');
    barActions = (
      <Button variant="primary" size="l" loading={statusBusy} onClick={() => void setStatus('DRAFT')}>
        {t('editor.restoreDraftAction')}
      </Button>
    );
  } else if (product.status === 'DRAFT') {
    barText = publishBlock ?? (product.media.length === 0 ? t('editor.photoHint') : t('editor.draftNote'));
    barActions = (
      <Button variant="primary" size="l" loading={statusBusy} disabled={publishBlock !== null} onClick={() => void setStatus('ACTIVE')}>
        {t('editor.publish')}
      </Button>
    );
  } else {
    barText = t('editor.liveNote');
    barActions = (
      <Button variant="secondary" size="l" loading={statusBusy} onClick={() => setConfirm('hide')}>
        {t('editor.hide')}
      </Button>
    );
  }

  const categoryOptions = PRODUCT_CATEGORIES.map((code) => ({ value: code, label: t(`category.${code}`) }));
  const moderation = product.moderation?.hidden ? product.moderation : null;
  const setupText = setup === 'price' && product.variants.length === 0 ? t('setup.priceFailed') : setup === 'stock' ? t('setup.stockFailed') : null;

  return (
    <div className={c.editor} data-action-bar={canWrite ? '' : undefined}>
      <PageHeader
        back={
          <BackLink href={`/${businessId}/catalog`} onClick={onBack}>
            {t('editor.back')}
          </BackLink>
        }
        title={
          <span lang={name.lang} dir="auto">
            {name.text}
          </span>
        }
        badges={
          <>
            <ProductStatusChip status={product.status} size="m" />
            {moderation && <StatusChip tone="danger" label={t('hiddenByLiwa')} />}
          </>
        }
      />

      {setupText && (
        <Notice tone="pending">
          <span>{setupText}</span>{' '}
          <button
            type="button"
            className={c.linkButton}
            onClick={() => {
              setSetup(null);
              router.replace(pathname, { scroll: false });
            }}
          >
            {t('ui.close')}
          </button>
        </Notice>
      )}
      {moderation && (
        <Notice tone="danger">{moderation.reason ? t('editor.moderation', { reason: moderation.reason }) : t('editor.moderationNoReason')}</Notice>
      )}
      {archived && <Notice tone="neutral">{t('editor.archived')}</Notice>}
      {!can('products.write') && <Notice tone="info">{t('editor.readOnly')}</Notice>}
      {restoreOffer && editable && (
        <Notice tone="info" title={t('editor.restoreDraft')}>
          <div className={c.inlineActions}>
            <Button
              variant="secondary"
              size="s"
              className={c.touch}
              onClick={() => {
                setBase({ version: restoreOffer.v, details: restoreOffer.base });
                setForm(restoreOffer.form);
                setStored(null);
              }}
            >
              {t('editor.restore')}
            </Button>
            <Button
              variant="ghost"
              size="s"
              className={c.touch}
              onClick={() => {
                removeBiz(draftKey, 'session');
                setStored(null);
              }}
            >
              {t('editor.discard')}
            </Button>
          </div>
        </Notice>
      )}

      <div className={c.columns}>
        <div className={c.column}>
          <Section title={t('editor.photos')}>
            <MediaStrip
              businessId={businessId}
              regionId={regionId}
              items={mediaItems}
              max={12}
              canUpload={editable && can('media.upload')}
              canEdit={editable}
              purpose="product"
              emptyNote={t('editor.photosNone')}
              onAttach={async (asset) => {
                setPhotoError(null);
                const next = await patchMedia((s) => [...mediaIdsOf(s).filter((id) => id !== asset.id), asset.id], true);
                toast.success(next.status === 'ACTIVE' ? t('editor.photoAddedLive') : t('editor.photoAdded'));
              }}
              onReorder={async (ids) => {
                setPhotoError(null);
                try {
                  await patchMedia(() => ids, false);
                  toast.success(t('editor.photosSaved'));
                } catch (err) {
                  if (isConflict(err)) {
                    await reloadProduct();
                    setPhotoError(t('errors.changedElsewhere'));
                  } else setPhotoError(failed(err));
                }
              }}
              onRemove={async (id) => {
                setPhotoError(null);
                try {
                  await patchMedia((s) => mediaIdsOf(s).filter((x) => x !== id), true);
                  toast.success(t('editor.photoRemoved'));
                } catch (err) {
                  setPhotoError(failed(err));
                }
              }}
            />
            {photoError && (
              <p className={c.fieldError} role="alert">
                {photoError}
              </p>
            )}
          </Section>

          <Section title={t('editor.about')}>
            <div className={c.detailsForm}>
              <Field label={t('form.nameEn')} error={errors.nameEn} required>
                <Input
                  value={shown.nameEn}
                  onChange={(e) => setField('nameEn', e.target.value)}
                  maxLength={200}
                  disabled={!editable}
                  lang="en"
                  dir="ltr"
                  autoComplete="off"
                  autoCapitalize="sentences"
                  enterKeyHint="next"
                />
              </Field>
              <Field label={t('form.nameAr')} hint={shown.nameAr.trim() ? undefined : t('form.nameArEmpty')} error={errors.nameAr} optional>
                <Input
                  value={shown.nameAr}
                  onChange={(e) => setField('nameAr', e.target.value)}
                  maxLength={200}
                  disabled={!editable}
                  lang="ar"
                  dir="rtl"
                  autoComplete="off"
                  enterKeyHint="next"
                />
              </Field>
              <ChipChoice
                label={t('form.category')}
                options={categoryOptions}
                value={shown.category}
                onChange={(v) => setField('category', v)}
                otherChip={t('category.OTHER')}
                otherLabel={t('form.categoryOther')}
                otherMaxLength={100}
                error={errors.category}
                disabled={!editable}
              />
              <div className={c.descField}>
                <Field label={t('form.descEn')} hint={t('form.descHint')} error={errors.descEn} optional>
                  <Textarea
                    value={shown.descEn}
                    onChange={(e) => setField('descEn', e.target.value)}
                    maxLength={DESC_MAX}
                    rows={4}
                    disabled={!editable}
                    lang="en"
                    dir="ltr"
                  />
                </Field>
                <div className={c.descTools}>
                  {aiTags.descEn && dirty && <StatusChip tone="pending" label={t('ai.notSaved')} size="s" />}
                  {showAi && (
                    <Button variant="ghost" size="s" className={c.touch} iconStart={<IconSparkle size={16} />} disabled={saving} onClick={() => void openAi('en')}>
                      {aiLabel('en')}
                    </Button>
                  )}
                </div>
              </div>
              <div className={c.descField}>
                <Field label={t('form.descAr')} error={errors.descAr} optional>
                  <Textarea
                    value={shown.descAr}
                    onChange={(e) => setField('descAr', e.target.value)}
                    maxLength={DESC_MAX}
                    rows={4}
                    disabled={!editable}
                    lang="ar"
                    dir="rtl"
                  />
                </Field>
                <div className={c.descTools}>
                  {aiTags.descAr && dirty && <StatusChip tone="pending" label={t('ai.notSaved')} size="s" />}
                  {showAi && (
                    <Button variant="ghost" size="s" className={c.touch} iconStart={<IconSparkle size={16} />} disabled={saving} onClick={() => void openAi('ar')}>
                      {aiLabel('ar')}
                    </Button>
                  )}
                </div>
              </div>
            </div>
          </Section>
        </div>

        <div className={c.column}>
          <Section title={t('editor.options')}>
            <OptionsCard
              product={product}
              archived={archived}
              onVariant={(v) => updateLocal((prod) => withVariant(prod, v))}
              reloadProduct={reloadProduct}
            />
          </Section>
          {can('inventory.read') && (
            <Section title={stockTitle}>
              <StockCard product={product} archived={archived} />
            </Section>
          )}
        </div>
      </div>

      {editable && (
        <div className={c.archiveRow}>
          <Button variant="ghost" className={c.dangerQuiet} iconStart={<IconArchive size={18} />} onClick={() => setConfirm('archive')} disabled={statusBusy}>
            {t('editor.archive')}
          </Button>
        </div>
      )}

      {canWrite && (
        <div className={p.actionBar}>
          <p className={barError ? `${p.actionBarText} ${p.danger}` : p.actionBarText} role={barError ? 'alert' : undefined}>
            {barError ?? barText}
          </p>
          {barActions}
        </div>
      )}

      {aiFor && (
        <AiDraftSheet key={aiFor} product={product} locale={aiFor} onClose={() => setAiFor(null)} onUse={applyDraftText} />
      )}
      {conflict && (
        <ConflictReview
          fields={conflict.fields}
          theirs={conflict.theirs}
          mine={conflict.mine}
          busy={saving}
          error={conflictError}
          onClose={() => setConflict(null)}
          onResolve={(choice) => void resolveConflict(choice)}
        />
      )}
      <ConfirmSheet
        open={confirm === 'hide'}
        onClose={() => setConfirm(null)}
        title={t('editor.hideTitle')}
        body={t('editor.hideBody')}
        confirmLabel={t('editor.hide')}
        tone="primary"
        onConfirm={() => setStatus('DRAFT')}
      />
      <ConfirmSheet
        open={confirm === 'archive'}
        onClose={() => setConfirm(null)}
        title={t('editor.archiveTitle')}
        body={t('editor.archiveBody')}
        confirmLabel={t('editor.archiveConfirm')}
        tone="danger"
        onConfirm={() => setStatus('ARCHIVED')}
      />
      <ConfirmSheet
        open={confirm === 'leave'}
        onClose={() => setConfirm(null)}
        title={core('common.unsavedTitle')}
        body={core('common.unsavedBody')}
        confirmLabel={core('common.leave')}
        cancelLabel={core('common.keepEditing')}
        tone="danger"
        onConfirm={() => {
          clearEdits();
          setConfirm(null);
          router.push(`/${businessId}/catalog`);
        }}
      />
    </div>
  );
}

/** A card with a heading that folds on tap (phones: long pages stay scannable). Content stays mounted. */
function Section({ title, children }: { title: ReactNode; children: ReactNode }) {
  const id = useId().replace(/:/g, '');
  const [open, setOpen] = useState(true);
  return (
    <section className={`${p.card} ${c.section}`} aria-labelledby={`${id}-h`}>
      <h2 className={c.sectionHead} id={`${id}-h`}>
        <button type="button" className={c.sectionToggle} aria-expanded={open} aria-controls={`${id}-b`} onClick={() => setOpen((o) => !o)}>
          <span>{title}</span>
          <IconChevronDown size={20} className={open ? `${c.chevron} ${c.chevronOpen}` : c.chevron} aria-hidden="true" />
        </button>
      </h2>
      <div id={`${id}-b`} className={c.sectionBody} hidden={!open}>
        {children}
      </div>
    </section>
  );
}

function EditorSkeleton({ backLabel, businessId }: { backLabel: string; businessId: string }) {
  return (
    <div className={c.editor} aria-busy="true">
      <BackLink href={`/${businessId}/catalog`}>{backLabel}</BackLink>
      <Skeleton height={36} width="60%" radius={12} />
      <div className={c.columns}>
        <div className={c.column}>
          <Skeleton height={160} radius={24} />
          <Skeleton height={360} radius={24} />
        </div>
        <div className={c.column}>
          <Skeleton height={200} radius={24} />
          <Skeleton height={180} radius={24} />
        </div>
      </div>
    </div>
  );
}
