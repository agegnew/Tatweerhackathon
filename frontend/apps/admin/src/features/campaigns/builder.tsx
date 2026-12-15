'use client';

// The Liwa Box terms form (admin-programs §2.3): one scrolling form in four cards (basics, the box, fulfillment, cost
// limits) with the live rule sentence and the affordability estimate. Used by /campaigns/new (POST with an
// Idempotency-Key, kept while the body is unchanged) and by the Edit sheet on the detail page (PATCH with If-Match and
// the full input). Editing a sealed version asks first, because it creates version N+1.
import { useRouter } from 'next/navigation';
import { useRef, useState, type ReactNode } from 'react';
import { isApiError, newIdempotencyKey, type Campaign, type CampaignInput } from '@liwa/api-client';
import { useFormat, useT } from '@liwa/i18n';
import { BackLink, Button, Card, Field, Input, Notice, PageHeader, Textarea, Toggle } from '@liwa/ui';
import { IconClose, IconPlus } from '@liwa/ui/icons';
import { adminPath, api, seg } from '@/core/api';
import { useRegion } from '@/core/region';
import { useReferenceToast } from '@/core/ui/bits';
import u from '@/core/ui/admin.module.css';
import { NoAccess, useBusinessNames } from '@/features/programs';
import { campaignsCopy } from './copy';
import { CampaignError, useCampaignErrors } from './errors';
import { MODES, buildInput, emptyForm, fieldFor, formFromCampaign, liveNumbers, materialChange, type FieldErrors, type TermsForm } from './terms';
import s from './campaigns.module.css';

interface BuilderOptions {
  /** Edit an existing campaign (PATCH), else create one (POST). */
  campaign?: Campaign;
  /** The latest version is sealed (offered to merchants or published): a material edit creates version N+1. */
  sealed?: boolean;
  /** The version customers see now (for the sealed-edit warning). */
  servedVersion?: number;
  onSaved: (c: Campaign, requestId?: string | null) => void;
  /** 412 / If-Match problems: the parent refetches the campaign. */
  onReload?: () => void;
}

/** Form state, its sections, and the save button; the caller places them (page or sheet). */
export function useCampaignBuilder({ campaign, sealed = false, servedVersion, onSaved, onReload }: BuilderOptions) {
  const t = useT(campaignsCopy);
  const f = useFormat();
  const { regionId, zone } = useRegion();
  const { nameOf } = useBusinessNames();
  const describe = useCampaignErrors(nameOf);
  const [form, setForm] = useState<TermsForm>(() => (campaign ? formFromCampaign(campaign, zone) : emptyForm(zone)));
  const [errors, setErrors] = useState<FieldErrors>({});
  const [failure, setFailure] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState<CampaignInput | null>(null);
  const [area, setArea] = useState('');
  const createKey = useRef<{ body: string; key: string } | null>(null);
  const set = <K extends keyof TermsForm>(key: K, value: TermsForm[K]) => setForm((x) => ({ ...x, [key]: value }));
  const check = (key: Parameters<typeof t>[0], vars?: Record<string, string | number>) => t(key, vars);

  async function send(input: CampaignInput) {
    setBusy(true);
    setFailure(null);
    try {
      if (campaign) {
        const res = await api.requestMeta<{ data: Campaign }>('PATCH', adminPath(regionId, `campaigns/${seg(campaign.id)}`), { body: input, ifMatch: campaign.version });
        onSaved(res.body.data, res.requestId);
      } else {
        const text = JSON.stringify(input);
        if (!createKey.current || createKey.current.body !== text) createKey.current = { body: text, key: newIdempotencyKey() };
        const res = await api.requestMeta<{ data: Campaign }>('POST', adminPath(regionId, 'campaigns'), { body: input, idempotencyKey: createKey.current.key });
        onSaved(res.body.data, res.requestId);
      }
    } catch (err) {
      setConfirming(null);
      if (isApiError(err) && err.code === 'VALIDATION_ERROR') {
        const mapped: FieldErrors = {};
        for (const d of err.details) {
          const key = d.field ? fieldFor(d.field) : null;
          if (key && !mapped[key]) mapped[key] = t('builder.summary');
        }
        if (Object.keys(mapped).length > 0) {
          setErrors(mapped);
          setFailure(null);
          return;
        }
      }
      setFailure(err);
    } finally {
      setBusy(false);
    }
  }

  function save() {
    const { input, errors: found } = buildInput(form, zone, check);
    setErrors(found);
    if (!input) {
      setFailure(null);
      return;
    }
    if (campaign && sealed && materialChange(campaign, input)) {
      setConfirming(input);
      return;
    }
    void send(input);
  }

  const n = liveNumbers(form);
  const ruleReady = n.price !== null && n.price > 0 && n.itemCount && n.minShops && n.maxShops && n.maxPerSku;
  const ruleSentence = ruleReady
    ? t('builder.rule', {
        items: n.itemCount!,
        shops: n.minShops === n.maxShops ? String(n.minShops) : t('builder.shopsRange', { min: n.minShops!, max: n.maxShops! }),
        perSku: n.maxPerSku!,
        price: f.money(n.price!),
      })
    : t('builder.ruleIncomplete');
  const revenue = n.price !== null && n.delivery !== null ? n.price + n.delivery : null;
  const room = revenue !== null && n.costs !== null ? revenue - n.costs : null;

  const hasErrors = Object.keys(errors).length > 0;
  const money = (key: 'price' | 'delivery' | 'packaging' | 'costDelivery' | 'providerFee' | 'other' | 'reserve', label: string, hint?: string) => (
    <Field label={label} hint={hint} error={errors[key]}>
      <Input inputMode="decimal" dir="ltr" autoComplete="off" enterKeyHint="next" placeholder="0" value={form[key]} invalid={!!errors[key]} onChange={(e) => set(key, e.target.value)} />
    </Field>
  );
  const count = (key: 'itemCount' | 'minShops' | 'maxShops' | 'maxPerSku' | 'maxBoxes', label: string, hint?: string) => (
    <Field label={label} hint={hint} error={errors[key]}>
      <Input inputMode="numeric" dir="ltr" autoComplete="off" enterKeyHint="next" value={form[key]} invalid={!!errors[key]} onChange={(e) => set(key, e.target.value)} />
    </Field>
  );
  const addArea = () => {
    const v = area.trim();
    if (!v || form.coverage.includes(v) || form.coverage.length >= 50) return;
    set('coverage', [...form.coverage, v.slice(0, 200)]);
    setArea('');
  };

  const sections = (
    <>
      <Card as="section" pad className={s.formCard} aria-labelledby="cb-basics">
        <header className={s.formHead}>
          <h2 id="cb-basics" className={u.h3}>
            {t('builder.basics')}
          </h2>
          <p className={`${u.small} ${u.muted}`}>{t('builder.basicsHint')}</p>
        </header>
        <div className={u.formGrid}>
          <div className={u.twoCols}>
            <Field label={t('builder.nameEn')} error={errors.nameEn} required>
              <Input value={form.nameEn} dir="ltr" lang="en" autoComplete="off" maxLength={4000} invalid={!!errors.nameEn} onChange={(e) => set('nameEn', e.target.value)} data-autofocus />
            </Field>
            <Field label={t('builder.nameAr')} optional>
              <Input value={form.nameAr} dir="rtl" lang="ar" autoComplete="off" maxLength={4000} onChange={(e) => set('nameAr', e.target.value)} />
            </Field>
          </div>
          <fieldset className={u.fieldset}>
            <legend className={u.legend}>{t('builder.starts')}</legend>
            <div className={s.dateTime}>
              <Field label={t('builder.date')} labelHidden error={errors.start}>
                <Input type="date" value={form.startDate} invalid={!!errors.start} onChange={(e) => set('startDate', e.target.value)} />
              </Field>
              <Field label={t('builder.time')} labelHidden>
                <Input type="time" value={form.startTime} onChange={(e) => set('startTime', e.target.value)} />
              </Field>
            </div>
          </fieldset>
          <fieldset className={u.fieldset}>
            <legend className={u.legend}>{t('builder.ends')}</legend>
            <div className={s.dateTime}>
              <Field label={t('builder.date')} labelHidden error={errors.end} hint={t('builder.windowHint')}>
                <Input type="date" value={form.endDate} min={form.startDate} invalid={!!errors.end} onChange={(e) => set('endDate', e.target.value)} />
              </Field>
              <Field label={t('builder.time')} labelHidden>
                <Input type="time" value={form.endTime} onChange={(e) => set('endTime', e.target.value)} />
              </Field>
            </div>
          </fieldset>
        </div>
      </Card>

      <Card as="section" pad className={s.formCard} aria-labelledby="cb-box">
        <header className={s.formHead}>
          <h2 id="cb-box" className={u.h3}>
            {t('builder.box')}
          </h2>
          <p className={`${u.small} ${u.muted}`}>{t('builder.boxHint')}</p>
        </header>
        <div className={u.formGrid}>
          <div className={u.twoCols}>
            {money('price', t('builder.price'))}
            {count('itemCount', t('builder.itemCount'), t('builder.itemCountHint'))}
            {count('minShops', t('builder.minShops'))}
            {count('maxShops', t('builder.maxShops'))}
            {count('maxPerSku', t('builder.maxPerSku'))}
            {count('maxBoxes', t('builder.maxBoxes'))}
          </div>
          <Toggle checked={form.combine} onChange={(v) => set('combine', v)} label={t('builder.combine')} description={t('builder.combineHint')} />
          <p className={s.ruleSentence} aria-live="polite">
            {ruleSentence}
          </p>
        </div>
      </Card>

      <Card as="section" pad className={s.formCard} aria-labelledby="cb-fulfillment">
        <header className={s.formHead}>
          <h2 id="cb-fulfillment" className={u.h3}>
            {t('builder.fulfillment')}
          </h2>
          <p className={`${u.small} ${u.muted}`}>{t('builder.fulfillmentHint')}</p>
        </header>
        <div className={u.formGrid}>
          <fieldset className={u.fieldset}>
            <legend className={u.legend}>{t('builder.mode')}</legend>
            <div className={s.modeCards}>
              {MODES.map((m) => (
                <label key={m} className={s.modeCard}>
                  <input type="radio" name="cb-mode" value={m} checked={form.mode === m} onChange={() => set('mode', m)} />
                  <span className={u.radioText}>
                    <span className={s.modeTitle}>{t(`modeLong.${m}`)}</span>
                    <span className={u.radioHint}>{t(`modeHint.${m}`)}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <Field label={t('builder.operatorName')} hint={t('builder.operatorHint')} error={errors.operatorName}>
            <Input value={form.operatorName} maxLength={300} autoComplete="organization" invalid={!!errors.operatorName} onChange={(e) => set('operatorName', e.target.value)} />
          </Field>
          <Field label={t('builder.instructions')} optional error={errors.instructions}>
            <Textarea value={form.instructions} maxLength={2000} rows={3} showCount onChange={(e) => set('instructions', e.target.value)} />
          </Field>
          <Field label={t('builder.coverage')} hint={t('builder.coverageHint')} optional error={errors.coverage}>
            <div className={s.coverageRow}>
              <Input
                value={area}
                maxLength={200}
                enterKeyHint="done"
                autoComplete="off"
                placeholder={t('builder.coveragePlaceholder')}
                onChange={(e) => setArea(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addArea();
                  }
                }}
              />
              <Button variant="secondary" iconStart={<IconPlus size={18} />} onClick={addArea} disabled={!area.trim() || form.coverage.length >= 50}>
                {t('builder.addArea')}
              </Button>
            </div>
          </Field>
          {form.coverage.length > 0 && (
            <ul className={s.areaChips}>
              {form.coverage.map((c) => (
                <li key={c} className={s.areaChip}>
                  <bdi>{c}</bdi>
                  <button type="button" aria-label={t('builder.removeArea', { area: c })} onClick={() => set('coverage', form.coverage.filter((x) => x !== c))}>
                    <IconClose size={16} />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className={u.twoCols}>
            {money('delivery', t('builder.delivery'))}
            <Field label={t('builder.cutoff')} hint={t('builder.cutoffHint')} optional error={errors.cutoff}>
              <div className={s.dateTime}>
                <Input type="date" aria-label={t('builder.date')} value={form.cutoffDate} min={form.startDate} max={form.endDate} invalid={!!errors.cutoff} onChange={(e) => set('cutoffDate', e.target.value)} />
                <Input type="time" aria-label={t('builder.time')} value={form.cutoffTime} disabled={!form.cutoffDate} onChange={(e) => set('cutoffTime', e.target.value)} />
              </div>
            </Field>
          </div>
          <Toggle checked onChange={() => undefined} disabled label={t('builder.simulated')} description={t('builder.simulatedHint')} />
        </div>
      </Card>

      <Card as="section" pad className={s.formCard} aria-labelledby="cb-costs">
        <header className={s.formHead}>
          <h2 id="cb-costs" className={u.h3}>
            {t('builder.costs')}
          </h2>
          <p className={`${u.small} ${u.muted}`}>{t('builder.costsHint')}</p>
        </header>
        <div className={u.formGrid}>
          <div className={u.twoCols}>
            {money('packaging', t('builder.packaging'))}
            {money('costDelivery', t('builder.costDelivery'))}
            {money('providerFee', t('builder.providerFee'))}
            {money('other', t('builder.other'))}
            {money('reserve', t('builder.reserve'))}
          </div>
          {room !== null && n.itemCount ? (
            <div className={room > 0 ? s.afford : `${s.afford} ${s.affordBad}`} aria-live="polite">
              <p className={s.affordLabel}>{t('builder.estimate')}</p>
              <p>
                {room > 0
                  ? t('builder.afford', { room: f.money(room), perItem: f.money(Math.floor(room / n.itemCount)) })
                  : t('builder.affordNegative', { revenue: f.money(revenue ?? 0) })}
              </p>
            </div>
          ) : null}
        </div>
      </Card>
    </>
  );

  const notice: ReactNode = (
    <>
      {hasErrors && !failure && (
        <Notice tone="danger" live>
          {t('builder.summary')}
        </Notice>
      )}
      {failure !== null && <CampaignError error={failure} describe={describe} onReload={onReload} />}
    </>
  );

  const label = campaign ? t('builder.saveChanges') : t('builder.save');
  const next = (campaign?.version ?? 0) + 1;
  const confirmBlock: ReactNode = confirming ? (
    <div className={s.sealed} role="alertdialog" aria-labelledby="cb-sealed-title">
      <p id="cb-sealed-title" className={u.h3}>
        {t('builder.sealedTitle', { next })}
      </p>
      <p className={u.small}>{t('builder.sealedBody', { next, served: servedVersion ?? campaign?.version ?? 1 })}</p>
      <div className={u.formActions}>
        <Button variant="primary" size="l" loading={busy} onClick={() => void send(confirming)}>
          {t('builder.sealedConfirm', { next })}
        </Button>
        <Button variant="ghost" size="l" disabled={busy} onClick={() => setConfirming(null)}>
          {t('builder.editTitle')}
        </Button>
      </div>
    </div>
  ) : null;

  const primary = (
    <Button variant="primary" size="l" block loading={busy} loadingLabel={t('builder.saving')} onClick={save}>
      {label}
    </Button>
  );

  return { sections, notice, primary, confirmBlock, confirming: confirming !== null };
}

/** /admin/[regionId]/campaigns/new */
export function NewCampaignPage() {
  const { can } = useRegion();
  if (!can('region.campaigns.manage')) return <NoAccess section="nav.campaigns" needs={['region.campaigns.manage']} />;
  return <NewCampaign />;
}

function NewCampaign() {
  const t = useT(campaignsCopy);
  const router = useRouter();
  const { regionId } = useRegion();
  const toastRef = useReferenceToast();
  const b = useCampaignBuilder({
    onSaved: (c, requestId) => {
      toastRef(t('builder.saved'), requestId);
      router.push(`/${regionId}/campaigns/${c.id}`);
    },
  });
  return (
    <div className={`${u.page} ${u.pageForm}`}>
      <BackLink href={`/${regionId}/campaigns`}>{t('builder.back')}</BackLink>
      <PageHeader title={t('builder.newTitle')} />
      {b.notice}
      <form
        className={u.stackLoose}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
        }}
      >
        {b.sections}
      </form>
      <div className={`${u.formActions} ${u.desktopOnly}`}>{b.primary}</div>
      <div className={u.actionBar} data-action-bar>
        {b.primary}
      </div>
    </div>
  );
}
