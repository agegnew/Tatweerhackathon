'use client';

// /business/start (biz-core §3.3, FE-008): three short steps — you, your business, how visitors contact you — then
// POST /v1/businesses (one Idempotency-Key per intent), refresh access (the new OWNER membership) and open its Home,
// where the setup checklist leads to "Send for review". Never promises approval.
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import type { Business, User } from '@liwa/api-client';
import { useLocale, useT } from '@liwa/i18n';
import { Button, ButtonLink, ErrorState, Field, Input, ProgressSteps, Select, Textarea, toast } from '@liwa/ui';
import { api, errorCode, fieldErrorsOf, useIntentKey } from '@/core/api';
import { ABOUT_MAX, NAME_MAX, contactBody, contactErrors, localizedBody, type ContactDraft } from '@/core/business-fields';
import { useBusinessNames } from '@/core/business-names';
import { CATEGORY_CODES } from '@/core/copy';
import { useCoreT } from '@/core/labels';
import { useRegions } from '@/core/regions';
import { isPlaceholderName, useSession } from '@/core/session';
import { Frame } from '@/core/shell/frame';
import p from '@/core/page.module.css';
import { onboardingCopy } from './copy';

type Step = 0 | 1 | 2;
type ErrKey = 'name' | 'nameEn' | 'category' | 'region' | 'phone' | 'email' | 'website';

export function StartPage() {
  const t = useT(onboardingCopy);
  const tc = useCoreT();
  const { locale } = useLocale();
  const router = useRouter();
  const { me, access, updateMe, refreshAccess } = useSession();
  const regions = useRegions();
  const intent = useIntentKey();

  // A draft this person already owns comes first ("Continue setting up …").
  const owned = (access?.businessMemberships ?? []).filter((m) => m.status === 'ACTIVE' && m.role === 'OWNER').map((m) => m.businessId);
  const names = useBusinessNames(owned);
  const draft = owned.map((id) => names.byId[id]).find((b): b is Business => b?.status === 'DRAFT');
  const [registerAnother, setRegisterAnother] = useState(false);

  const [step, setStep] = useState<Step>(0);
  const [name, setName] = useState(() => (isPlaceholderName(me?.displayName) ? '' : (me?.displayName ?? '')));
  const [nameEn, setNameEn] = useState('');
  const [nameAr, setNameAr] = useState('');
  const [category, setCategory] = useState('');
  const [aboutEn, setAboutEn] = useState('');
  const [aboutAr, setAboutAr] = useState('');
  const [regionChoice, setRegionChoice] = useState('');
  const [contact, setContact] = useState<ContactDraft>({ phone: '', email: '', website: '' });
  const [errors, setErrors] = useState<Partial<Record<ErrKey, string>>>({});
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);

  const regionList = regions.data ?? [];
  const regionId = regionChoice || (regionList.length === 1 ? regionList[0].id : '');

  function check(s: Step): boolean {
    const e: Partial<Record<ErrKey, string>> = {};
    if (s === 0 && !name.trim()) e.name = t('errors.name');
    if (s === 1) {
      if (!nameEn.trim()) e.nameEn = t('errors.nameEn');
      if (!category) e.category = t('errors.category');
      if (!regionId) e.region = t('errors.region');
    }
    if (s === 2) {
      const c = contactErrors(contact);
      if (c.phone) e.phone = t('errors.phone');
      if (c.email) e.email = t('errors.email');
      if (c.website) e.website = t('errors.website');
    }
    setErrors(e);
    return Object.keys(e).length === 0;
  }

  async function saveName(): Promise<boolean> {
    const clean = name.trim();
    if (clean === me?.displayName) return true;
    try {
      const res = await api.patch<{ data: User }>('/me', { displayName: clean });
      updateMe(res.data);
      return true;
    } catch (err) {
      setFailure(err);
      return false;
    }
  }

  async function onNext(e: FormEvent) {
    e.preventDefault();
    setFailure(null);
    if (!check(step)) return;
    if (step === 0) {
      setBusy(true);
      const ok = await saveName();
      setBusy(false);
      if (!ok) return;
    }
    if (step < 2) {
      setStep((step + 1) as Step);
      return;
    }
    await create();
  }

  async function create() {
    if (!check(1)) {
      setStep(1);
      return;
    }
    const body = {
      regionId,
      name: localizedBody(nameEn, nameAr)!,
      category,
      ...(localizedBody(aboutEn, aboutAr) ? { description: localizedBody(aboutEn, aboutAr) } : {}),
      ...(Object.keys(contactBody(contact)).length ? { publicContact: contactBody(contact) } : {}),
    };
    setBusy(true);
    try {
      const res = await api.post<{ data: Business }>('/businesses', body, { idempotencyKey: intent.keyFor(body) });
      intent.reset();
      await refreshAccess();
      toast.success(t('created'));
      router.replace(`/${res.data.id}`);
    } catch (err) {
      setBusy(false);
      const fields = fieldErrorsOf(err);
      const e: Partial<Record<ErrKey, string>> = {};
      if (fields['name.en'] || fields.name) e.nameEn = t('errors.nameEn');
      if (fields.category) e.category = t('errors.category');
      if (fields['publicContact.phone']) e.phone = t('errors.phone');
      if (fields['publicContact.email']) e.email = t('errors.email');
      if (fields['publicContact.website']) e.website = t('errors.website');
      if (errorCode(err) === 'INVALID_REGION') e.region = t('errors.region');
      setErrors(e);
      if (e.nameEn || e.category || e.region) setStep(1);
      else if (Object.keys(e).length === 0) setFailure(err);
    }
  }

  if (draft && !registerAnother) {
    const draftName = locale === 'ar' && draft.name.ar ? draft.name.ar : draft.name.en;
    return (
      <Frame wide>
        <div className={p.narrow}>
          <section className={p.card} aria-labelledby="draft-title">
            <h1 id="draft-title" className={p.sectionTitle}>
              {t('draftTitle', { name: draftName })}
            </h1>
            <p className={p.muted}>{t('draftBody')}</p>
            <div className={p.actions}>
              <ButtonLink href={`/${draft.id}`} variant="primary" size="l">
                {t('draftContinue')}
              </ButtonLink>
              <Button variant="ghost" onClick={() => setRegisterAnother(true)}>
                {t('registerAnother')}
              </Button>
            </div>
          </section>
        </div>
      </Frame>
    );
  }

  const steps = [
    { key: 'you', label: t('steps.you') },
    { key: 'business', label: t('steps.business') },
    { key: 'contact', label: t('steps.contact') },
  ];

  return (
    <Frame wide>
      <form className={p.form} onSubmit={onNext} noValidate>
        <div className={p.stackTight}>
          <h1 className={p.sectionTitle}>{t('title')}</h1>
          <p className={p.muted}>{t('intro')}</p>
        </div>
        <ProgressSteps steps={steps} current={step} label={t('progress')} />
        <p className={`${p.muted} ${p.small}`} aria-live="polite">
          {t('stepOf', { current: step + 1, total: 3 })}
        </p>

        {step === 0 && (
          <section className={p.card} aria-labelledby="step-you">
            <h2 id="step-you" className={p.cardTitle}>
              {t('you.title')}
            </h2>
            <Field label={t('you.name')} hint={t('you.nameHint')} error={errors.name} required>
              <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} autoComplete="name" dir="auto" />
            </Field>
          </section>
        )}

        {step === 1 && (
          <section className={p.card} aria-labelledby="step-business">
            <h2 id="step-business" className={p.cardTitle}>
              {t('business.title')}
            </h2>
            <div className={p.grid2}>
              <Field label={t('business.nameEn')} error={errors.nameEn} required>
                <Input value={nameEn} onChange={(e) => setNameEn(e.target.value)} maxLength={NAME_MAX} lang="en" dir="ltr" autoComplete="organization" />
              </Field>
              <Field label={t('business.nameAr')} hint={t('business.nameArHint')} optional>
                <Input value={nameAr} onChange={(e) => setNameAr(e.target.value)} maxLength={NAME_MAX} lang="ar" dir="rtl" />
              </Field>
            </div>
            <Field label={t('business.category')} error={errors.category} required>
              <Select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                placeholder={t('business.categoryPlaceholder')}
                options={CATEGORY_CODES.map((c) => ({ value: c, label: tc(`category.${c}`) }))}
              />
            </Field>
            <Field label={t('business.aboutEn')} hint={t('business.aboutHint')} optional>
              <Textarea value={aboutEn} onChange={(e) => setAboutEn(e.target.value)} maxLength={ABOUT_MAX} showCount rows={4} lang="en" dir="ltr" />
            </Field>
            <Field label={t('business.aboutAr')} optional>
              <Textarea value={aboutAr} onChange={(e) => setAboutAr(e.target.value)} maxLength={ABOUT_MAX} showCount rows={4} lang="ar" dir="rtl" />
            </Field>
            {regions.error ? (
              <ErrorState error={regions.error} title={t('errors.regionsFailed')} onRetry={regions.reload} />
            ) : regionList.length > 1 ? (
              <Field label={t('business.region')} error={errors.region} required>
                <Select
                  value={regionId}
                  onChange={(e) => setRegionChoice(e.target.value)}
                  placeholder={t('business.regionPlaceholder')}
                  options={regionList.map((r) => ({ value: r.id, label: locale === 'ar' && r.name.ar ? r.name.ar : r.name.en }))}
                />
              </Field>
            ) : regionList.length === 1 ? (
              <p className={`${p.muted} ${p.small}`}>
                {t('business.region')}: {locale === 'ar' && regionList[0].name.ar ? regionList[0].name.ar : regionList[0].name.en}
              </p>
            ) : null}
            {errors.region && regionList.length <= 1 && <p className={`${p.danger} ${p.small}`}>{errors.region}</p>}
          </section>
        )}

        {step === 2 && (
          <section className={p.card} aria-labelledby="step-contact">
            <div className={p.stackTight}>
              <h2 id="step-contact" className={p.cardTitle}>
                {t('contact.title')}
              </h2>
              <p className={`${p.muted} ${p.small}`}>{t('contact.explainer')}</p>
            </div>
            <Field label={t('contact.phone')} error={errors.phone} optional>
              <Input type="tel" inputMode="tel" autoComplete="tel" maxLength={30} value={contact.phone} onChange={(e) => setContact({ ...contact, phone: e.target.value })} />
            </Field>
            <Field label={t('contact.email')} error={errors.email} optional>
              <Input type="email" autoComplete="email" maxLength={320} value={contact.email} onChange={(e) => setContact({ ...contact, email: e.target.value })} />
            </Field>
            <Field label={t('contact.website')} error={errors.website} optional>
              <Input
                type="url"
                inputMode="url"
                maxLength={1000}
                placeholder={t('contact.websitePlaceholder')}
                value={contact.website}
                onChange={(e) => setContact({ ...contact, website: e.target.value })}
              />
            </Field>
          </section>
        )}

        {failure !== null && <ErrorState error={failure} title={errorCode(failure) === 'RATE_LIMITED' ? t('errors.rateLimited') : undefined} />}

        <div className={p.rowBetween}>
          {step > 0 ? (
            <Button type="button" variant="ghost" onClick={() => setStep((step - 1) as Step)} disabled={busy}>
              {t('back')}
            </Button>
          ) : (
            <span />
          )}
          <Button type="submit" variant="primary" size="l" loading={busy} loadingLabel={step === 2 ? t('creating') : undefined}>
            {step === 2 ? t('create') : t('next')}
          </Button>
        </div>
      </form>
    </Frame>
  );
}
