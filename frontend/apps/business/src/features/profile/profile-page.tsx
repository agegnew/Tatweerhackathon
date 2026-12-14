'use client';

// /business/[businessId]/profile (biz-core §3.6, FE-008/FE-009): the public profile and the review section.
// Save = PATCH /v1/businesses/{id} with If-Match: only the changed groups, each sent whole (a name without `ar`
// would erase the Arabic name; publicContact replaces the whole object). 412 → conflict sheet, never auto-retried.
// Logo and cover are not offered: the API cannot return them yet (gap G5), so the block is hidden (no dead UI).
import { useEffect, useState, type FormEvent } from 'react';
import type { Business } from '@liwa/api-client';
import { useLocale, useT } from '@liwa/i18n';
import { Button, ButtonLink, ErrorState, Field, Input, Notice, PageHeader, Select, StatusChip, Textarea, toast } from '@liwa/ui';
import { IconExternal } from '@liwa/ui/icons';
import { api, errorCode, isConflict } from '@/core/api';
import { ABOUT_MAX, NAME_MAX, contactBody, contactDraft, contactErrors } from '@/core/business-fields';
import { useBusiness } from '@/core/business';
import { ConflictSheet, type ConflictRow } from '@/core/conflict-sheet';
import { CATEGORY_CODES, isKnownCategory } from '@/core/copy';
import { useCategoryLabel, useCoreT } from '@/core/labels';
import p from '@/core/page.module.css';
import { profileCopy } from './copy';
import { ReviewCard } from './review-card';

interface Draft {
  nameEn: string;
  nameAr: string;
  category: string;
  aboutEn: string;
  aboutAr: string;
  phone: string;
  email: string;
  website: string;
}

type Group = 'name' | 'description' | 'category' | 'publicContact';
type ErrKey = 'nameEn' | 'category' | 'aboutEn' | 'phone' | 'email' | 'website';

function draftOf(b: Business): Draft {
  return {
    nameEn: b.name.en,
    nameAr: b.name.ar ?? '',
    category: b.category,
    aboutEn: b.description?.en ?? '',
    aboutAr: b.description?.ar ?? '',
    ...contactDraft(b),
  };
}

function changedGroups(d: Draft, base: Draft): Group[] {
  const out: Group[] = [];
  if (d.nameEn.trim() !== base.nameEn || d.nameAr.trim() !== base.nameAr) out.push('name');
  if (d.aboutEn.trim() !== base.aboutEn || d.aboutAr.trim() !== base.aboutAr) out.push('description');
  if (d.category !== base.category) out.push('category');
  if (d.phone.trim() !== base.phone || d.email.trim() !== base.email || d.website.trim() !== base.website) out.push('publicContact');
  return out;
}

function patchBody(d: Draft, groups: Group[]) {
  const body: Record<string, unknown> = {};
  if (groups.includes('name')) body.name = d.nameAr.trim() ? { en: d.nameEn.trim(), ar: d.nameAr.trim() } : { en: d.nameEn.trim() };
  if (groups.includes('description')) body.description = d.aboutAr.trim() ? { en: d.aboutEn.trim(), ar: d.aboutAr.trim() } : { en: d.aboutEn.trim() };
  if (groups.includes('category')) body.category = d.category;
  if (groups.includes('publicContact')) body.publicContact = contactBody(d);
  return body;
}

export function ProfilePage() {
  const t = useT(profileCopy);
  const tc = useCoreT();
  const { locale } = useLocale();
  const categoryLabel = useCategoryLabel();
  const biz = useBusiness();
  const { business, businessId, status, can, needsChanges } = biz;

  const current = draftOf(business);
  // The form edits a copy of the profile at one version. While it is untouched it follows the business (save,
  // refresh on focus); once edited, it keeps that version so a save over someone else's change answers 412.
  const [baseline, setBaseline] = useState<{ version: number; draft: Draft }>({ version: business.version, draft: current });
  const [draft, setDraft] = useState<Draft>(current);
  const [errors, setErrors] = useState<Partial<Record<ErrKey, string>>>({});
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const [conflict, setConflict] = useState<{ theirs: Business; groups: Group[] } | null>(null);
  const base = baseline.draft;
  if (baseline.version !== business.version && changedGroups(draft, base).length === 0) {
    setBaseline({ version: business.version, draft: current });
    setDraft(current);
  }

  const editableStatus = status === 'DRAFT' || status === 'REJECTED' || status === 'VERIFIED';
  const canEdit = editableStatus && can('business.profile.write');
  const groups = canEdit ? changedGroups(draft, base) : [];
  const dirty = groups.length > 0;

  // Jump to the review section when the URL asks for it (#review from the banner and the checklist).
  useEffect(() => {
    if (window.location.hash === '#review') document.getElementById('review')?.focus();
  }, []);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));

  function validate(): boolean {
    const e: Partial<Record<ErrKey, string>> = {};
    if (!draft.nameEn.trim()) e.nameEn = t('errors.nameEn');
    if (!draft.category) e.category = t('errors.category');
    if (!draft.aboutEn.trim() && draft.aboutAr.trim()) e.aboutEn = t('errors.aboutEnRequired');
    if (!draft.aboutEn.trim() && !draft.aboutAr.trim() && base.aboutEn) e.aboutEn = t('errors.aboutKeep');
    const c = contactErrors(draft);
    if (c.phone) e.phone = t('errors.phone');
    if (c.email) e.email = t('errors.email');
    if (c.website) e.website = t('errors.website');
    setErrors(e);
    return Object.keys(e).length === 0;
  }

  async function save(version: number, which: Group[]) {
    setBusy(true);
    setFailure(null);
    try {
      const res = await api.patch<{ data: Business }>(`/businesses/${businessId}`, patchBody(draft, which), { ifMatch: version });
      biz.setBusiness(res.data);
      setBaseline({ version: res.data.version, draft: draftOf(res.data) });
      setDraft(draftOf(res.data));
      setConflict(null);
      toast.success(tc('common.savedPublic'));
    } catch (err) {
      if (isConflict(err)) {
        const theirs = await biz.reloadBusiness();
        if (theirs) setConflict({ theirs, groups: which });
        else setFailure(err);
      } else {
        setFailure(err);
        if (errorCode(err) === 'BUSINESS_NOT_EDITABLE') void biz.reloadBusiness();
      }
    } finally {
      setBusy(false);
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!dirty || !validate()) return;
    void save(baseline.version, groups);
  }

  const conflictRows: ConflictRow[] = conflict
    ? (() => {
        const theirs = draftOf(conflict.theirs);
        const rows: ConflictRow[] = [];
        const add = (label: string, a: string, b: string) => {
          if (a.trim() !== b.trim()) rows.push({ label, theirs: a, yours: b });
        };
        add(t('form.nameEn'), theirs.nameEn, draft.nameEn);
        add(t('form.nameAr'), theirs.nameAr, draft.nameAr);
        add(t('form.category'), categoryLabel(theirs.category), categoryLabel(draft.category));
        add(t('form.aboutEn'), theirs.aboutEn, draft.aboutEn);
        add(t('form.aboutAr'), theirs.aboutAr, draft.aboutAr);
        add(t('form.phone'), theirs.phone, draft.phone);
        add(t('form.email'), theirs.email, draft.email);
        add(t('form.website'), theirs.website, draft.website);
        return rows;
      })()
    : [];

  const readOnlyNote = !editableStatus
    ? status === 'PENDING_REVIEW' || status === 'SUSPENDED' || status === 'ARCHIVED'
      ? t(`readOnly.${status}`)
      : null
    : !can('business.profile.write')
      ? t('readOnly.permission')
      : null;

  const nameShown = locale === 'ar' && business.name.ar ? business.name.ar : business.name.en;
  const categoryOptions = [
    ...CATEGORY_CODES.map((c) => ({ value: c, label: tc(`category.${c}`) })),
    ...(!isKnownCategory(base.category) && base.category ? [{ value: base.category, label: base.category }] : []),
  ];

  return (
    <div className={p.form}>
      <PageHeader
        title={t('title')}
        subtitle={
          <span lang={locale === 'ar' && business.name.ar ? 'ar' : 'en'} dir="auto">
            {nameShown}
          </span>
        }
        badges={<StatusChip family="Business" value={status} label={needsChanges ? tc('banner.needsChangesChip') : undefined} />}
        actions={
          status === 'VERIFIED' ? (
            <ButtonLink href={`/businesses/${businessId}`} external variant="secondary" iconEnd={<IconExternal size={16} />}>
              {t('publicPage')}
            </ButtonLink>
          ) : undefined
        }
      />

      {readOnlyNote && <Notice tone={status === 'SUSPENDED' || status === 'ARCHIVED' ? 'danger' : 'info'}>{readOnlyNote}</Notice>}

      <form className={p.stack} onSubmit={onSubmit} noValidate data-action-bar={canEdit ? '' : undefined}>
        <fieldset className={`${p.card} ${p.fieldset}`} disabled={!canEdit}>
          <h2 className={p.cardTitle}>{t('form.title')}</h2>
          <div className={p.grid2}>
            <Field label={t('form.nameEn')} error={errors.nameEn} required>
              <Input value={draft.nameEn} onChange={(e) => set({ nameEn: e.target.value })} maxLength={Math.max(NAME_MAX, base.nameEn.length)} lang="en" dir="ltr" />
            </Field>
            <Field label={t('form.nameAr')} hint={t('form.nameArHint')} optional>
              <Input value={draft.nameAr} onChange={(e) => set({ nameAr: e.target.value })} maxLength={Math.max(NAME_MAX, base.nameAr.length)} lang="ar" dir="rtl" />
            </Field>
          </div>
          <Field label={t('form.category')} error={errors.category} required>
            <Select value={draft.category} onChange={(e) => set({ category: e.target.value })} options={categoryOptions} />
          </Field>
          <Field label={t('form.aboutEn')} hint={t('form.aboutHint')} error={errors.aboutEn}>
            <Textarea
              value={draft.aboutEn}
              onChange={(e) => set({ aboutEn: e.target.value })}
              maxLength={Math.max(ABOUT_MAX, base.aboutEn.length)}
              showCount
              rows={5}
              lang="en"
              dir="ltr"
            />
          </Field>
          <Field label={t('form.aboutAr')} optional>
            <Textarea
              value={draft.aboutAr}
              onChange={(e) => set({ aboutAr: e.target.value })}
              maxLength={Math.max(ABOUT_MAX, base.aboutAr.length)}
              showCount
              rows={5}
              lang="ar"
              dir="rtl"
            />
          </Field>
        </fieldset>

        <fieldset className={`${p.card} ${p.fieldset}`} disabled={!canEdit}>
          <div className={p.stackTight}>
            <h2 className={p.cardTitle}>{t('form.contactTitle')}</h2>
            <p className={`${p.muted} ${p.small}`}>{t('form.contactHint')}</p>
          </div>
          <Field label={t('form.phone')} error={errors.phone} optional>
            <Input type="tel" inputMode="tel" maxLength={30} value={draft.phone} onChange={(e) => set({ phone: e.target.value })} />
          </Field>
          <Field label={t('form.email')} error={errors.email} optional>
            <Input type="email" maxLength={320} value={draft.email} onChange={(e) => set({ email: e.target.value })} />
          </Field>
          <Field label={t('form.website')} error={errors.website} optional>
            <Input type="url" inputMode="url" maxLength={1000} placeholder="https://" value={draft.website} onChange={(e) => set({ website: e.target.value })} />
          </Field>
        </fieldset>

        {failure !== null && (
          <ErrorState error={failure} title={errorCode(failure) === 'BUSINESS_NOT_EDITABLE' ? t('errors.notEditable') : undefined} fieldErrorsShown />
        )}

        {canEdit && (
          <div className={p.actionBar}>
            <p className={p.actionBarText} aria-live="polite">
              {dirty ? t('form.unsaved') : t('form.noChanges')}
            </p>
            {dirty && (
              <Button type="button" variant="ghost" onClick={() => setDraft(base)} disabled={busy}>
                {tc('ui.cancel')}
              </Button>
            )}
            <Button type="submit" variant="primary" disabled={!dirty} loading={busy} loadingLabel={t('form.saving')}>
              {t('form.save')}
            </Button>
          </div>
        )}
      </form>

      <ReviewCard />

      <ConflictSheet
        open={conflict !== null}
        rows={conflictRows}
        busy={busy}
        onClose={() => setConflict(null)}
        onKeepTheirs={() => {
          if (!conflict) return;
          setBaseline({ version: conflict.theirs.version, draft: draftOf(conflict.theirs) });
          setDraft(draftOf(conflict.theirs));
          setConflict(null);
        }}
        onUseMine={() => {
          if (!conflict) return;
          const which = changedGroups(draft, draftOf(conflict.theirs));
          if (which.length === 0) {
            setBaseline({ version: conflict.theirs.version, draft: draftOf(conflict.theirs) });
            setConflict(null);
            return;
          }
          void save(conflict.theirs.version, which);
        }}
      />
    </div>
  );
}
