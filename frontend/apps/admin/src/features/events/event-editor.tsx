'use client';

// /admin/[regionId]/events/new and /events/[eventId] (admin-ops §3.12): one form with a live preview card. Times are
// entered in the region's zone and sent with their offset. PATCH replaces the whole event, so every field is sent each
// time. Checks mirror the server (end after start, ≤ 180 days, ≤ 2 years ahead, a place before publishing).
import { useRouter } from 'next/navigation';
import { useRef, useState, type ReactNode } from 'react';
import { newIdempotencyKey, type Branch, type Business, type EventInput, type LiwaEvent } from '@liwa/api-client';
import { pickText, useDescribeError, useLocale, useT } from '@liwa/i18n';
import {
  BackLink,
  Button,
  Card,
  ConfirmSheet,
  ErrorState,
  Field,
  Input,
  LoadingArea,
  Notice,
  PageHeader,
  SegmentedControl,
  Select,
  SkeletonRows,
  StatusChip,
  Textarea,
} from '@liwa/ui';
import { IconExternal } from '@liwa/ui/icons';
import { addDays, appUrl, filsToInput, localDateOf, toFils } from '@liwa/utils';
import { adminPath, api, isApiError, isReplay } from '@/core/api';
import { coreCopy } from '@/core/copy';
import { useDomainLabel } from '@/core/domain';
import { toZonedIso, useWhen, zonedParts } from '@/core/format';
import { useRegion, useRegionName } from '@/core/region';
import u from '@/core/ui/admin.module.css';
import { NotInRegion, useReferenceToast } from '@/core/ui/bits';
import { useQuery } from '@/core/use-query';
import { rememberBusinesses } from '@/features/businesses';
import { eventsCopy } from './copy';
import { findRegionalEvent, usePriceText } from './shared';

interface Form {
  titleEn: string;
  titleAr: string;
  descEn: string;
  descAr: string;
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
  where: 'branch' | 'address';
  businessId: string;
  branchId: string;
  address: string;
  lat: string;
  lng: string;
  featuredId: string;
  price: 'free' | 'paid' | 'none';
  amount: string;
  link: string;
}
type FieldKey = 'titleEn' | 'descEn' | 'start' | 'end' | 'where' | 'business' | 'branch' | 'address' | 'coords' | 'amount' | 'link' | 'form';
type Errors = Partial<Record<FieldKey, string>>;

const DAY_MS = 86_400_000;

function blankForm(zone: string): Form {
  const tomorrow = addDays(localDateOf(Date.now(), zone), 1);
  return {
    titleEn: '',
    titleAr: '',
    descEn: '',
    descAr: '',
    startDate: tomorrow,
    startTime: '16:00',
    endDate: tomorrow,
    endTime: '18:00',
    where: 'address',
    businessId: '',
    branchId: '',
    address: '',
    lat: '',
    lng: '',
    featuredId: '',
    price: 'free',
    amount: '',
    link: '',
  };
}

function formOf(e: LiwaEvent, zone: string): Form {
  const s = zonedParts(e.startsAt, zone);
  const end = zonedParts(e.endsAt, zone);
  const branchMode = Boolean(e.branchId);
  return {
    titleEn: e.title.en,
    titleAr: e.title.ar ?? '',
    descEn: e.description.en,
    descAr: e.description.ar ?? '',
    startDate: s.date,
    startTime: s.time,
    endDate: end.date,
    endTime: end.time,
    where: branchMode ? 'branch' : 'address',
    businessId: branchMode ? (e.businessId ?? '') : '',
    branchId: e.branchId ?? '',
    address: e.publicAddress ?? '',
    lat: e.coordinates ? String(e.coordinates.latitude) : '',
    lng: e.coordinates ? String(e.coordinates.longitude) : '',
    featuredId: branchMode ? '' : (e.businessId ?? ''),
    price: e.priceMinor === undefined ? 'none' : e.priceMinor === 0 ? 'free' : 'paid',
    amount: e.priceMinor ? filsToInput(e.priceMinor) : '',
    link: e.bookingUrl ?? '',
  };
}

/** Client checks; `publishing` adds the publish gate (a place and an end in the future). */
function check(f: Form, zone: string, publishing: boolean, t: (k: string) => string): { errors: Errors; input?: Omit<EventInput, 'status'> } {
  const errors: Errors = {};
  if (!f.titleEn.trim()) errors.titleEn = t('check.titleEn');
  if (!f.descEn.trim()) errors.descEn = t('check.descEn');
  const startsAt = toZonedIso(f.startDate, f.startTime, zone);
  const endsAt = toZonedIso(f.endDate, f.endTime, zone);
  if (!startsAt) errors.start = t('check.start');
  if (!endsAt) errors.end = t('check.end');
  if (startsAt && endsAt) {
    const s = Date.parse(startsAt);
    const e = Date.parse(endsAt);
    if (e <= s) errors.end = t('check.endAfter');
    else if (e - s > 180 * DAY_MS) errors.end = t('check.tooLong');
    if (s - Date.now() > 730 * DAY_MS) errors.start = t('check.tooFar');
    if (publishing && e <= Date.now()) errors.end = t('check.ended');
  }
  let coordinates: EventInput['coordinates'];
  if (f.where === 'address' && (f.lat.trim() || f.lng.trim())) {
    const lat = Number(f.lat.replace(',', '.'));
    const lng = Number(f.lng.replace(',', '.'));
    if (!f.lat.trim() || !f.lng.trim() || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) errors.coords = t('check.coords');
    else coordinates = { latitude: lat, longitude: lng };
  }
  if (publishing) {
    if (f.where === 'branch' && (!f.businessId || !f.branchId)) errors.branch = t('check.branch');
    if (f.where === 'address' && (!f.address.trim() || !coordinates) && !errors.coords) errors.where = t('check.where');
  }
  let priceMinor: number | undefined;
  if (f.price === 'free') priceMinor = 0;
  if (f.price === 'paid') {
    const fils = toFils(f.amount);
    if (fils === null || fils <= 0) errors.amount = t('check.amount');
    else priceMinor = fils;
  }
  const link = f.link.trim();
  if (link && !/^https?:\/\/[^\s/@:]+(:\d+)?(\/\S*)?$/i.test(link)) errors.link = t('check.link');
  if (Object.keys(errors).length > 0 || !startsAt || !endsAt) return { errors };

  const input: Omit<EventInput, 'status'> = {
    title: { en: f.titleEn.trim(), ...(f.titleAr.trim() ? { ar: f.titleAr.trim() } : {}) },
    description: { en: f.descEn.trim(), ...(f.descAr.trim() ? { ar: f.descAr.trim() } : {}) },
    startsAt,
    endsAt,
    ...(priceMinor !== undefined ? { priceMinor } : {}),
    ...(link ? { bookingUrl: link } : {}),
  };
  if (f.where === 'branch') {
    if (f.businessId) input.businessId = f.businessId;
    if (f.branchId) input.branchId = f.branchId;
  } else {
    if (f.address.trim()) input.publicAddress = f.address.trim();
    if (coordinates) input.coordinates = coordinates;
    if (f.featuredId) input.businessId = f.featuredId;
  }
  return { errors, input };
}

export function NewEventPage() {
  return <EventEditor event={null} />;
}

export function EditEventPage({ eventId }: { eventId: string }) {
  const t = useT(eventsCopy);
  const core = useT(coreCopy);
  const { regionId } = useRegion();
  const q = useQuery<LiwaEvent | null>(`event:${regionId}:${eventId}`, (signal) => findRegionalEvent(regionId, eventId, signal));
  if (q.loading)
    return (
      <div className={u.page}>
        <BackLink href={`/${regionId}/events`}>{t('back')}</BackLink>
        <LoadingArea loading label={core('state.loading')} fallback={<SkeletonRows count={4} height={96} />} />
      </div>
    );
  if (q.data === undefined)
    return (
      <div className={u.page}>
        <BackLink href={`/${regionId}/events`}>{t('back')}</BackLink>
        <ErrorState error={q.error} onRetry={q.reload} />
      </div>
    );
  if (q.data === null)
    return (
      <div className={u.page}>
        <NotInRegion backHref={`/${regionId}/events`} backLabel={core('state.backTo', { section: t('back') })} />
      </div>
    );
  return <EventEditor key={q.data.id} event={q.data} onReload={q.reload} />;
}

function EventEditor({ event, onReload }: { event: LiwaEvent | null; onReload?: () => void }) {
  const t = useT(eventsCopy);
  const describeGeneric = useDescribeError();
  const label = useDomainLabel();
  const router = useRouter();
  const regionName = useRegionName();
  const { regionId, zone } = useRegion();
  const w = useWhen();
  const toastRef = useReferenceToast();
  const [current, setCurrent] = useState<LiwaEvent | null>(event);
  const [version, setVersion] = useState<number | undefined>(undefined);
  const [form, setForm] = useState<Form>(() => (event ? formOf(event, zone) : blankForm(zone)));
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState<'publish' | 'draft' | 'save' | 'cancel' | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [stale, setStale] = useState(false);
  const intent = useRef<{ body: string; key: string } | null>(null);

  const status = current?.status;
  const readOnly = status === 'CANCELLED' || status === 'ENDED';
  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((f) => ({ ...f, [key]: value }));

  const businesses = useQuery<Business[]>(`event-businesses:${regionId}`, async (signal) => {
    const res = await api.get<{ data: Business[] }>('/businesses', { query: { regionId, limit: 100 }, signal });
    rememberBusinesses(res.data);
    return res.data;
  });
  const branches = useQuery<Branch[]>(form.where === 'branch' && form.businessId ? `event-branches:${form.businessId}` : null, async (signal) => {
    const res = await api.get<{ data: Branch[] }>(`/businesses/${encodeURIComponent(form.businessId)}/branches`, { signal });
    return res.data;
  });

  function mapServerError(err: unknown): Errors {
    if (!isApiError(err)) return { form: describeGeneric(err)?.title ?? '' };
    switch (err.code) {
      case 'EVENT_LOCATION_REQUIRED':
        return { where: t('errors.location') };
      case 'EVENT_ALREADY_ENDED':
        return { end: t('errors.ended') };
      case 'BUSINESS_NOT_IN_REGION':
        return { business: t('errors.notInRegion', { region: regionName }) };
      case 'BRANCH_NOT_ELIGIBLE':
        return { branch: t('errors.branchNotEligible', { region: regionName }) };
      case 'BRANCH_NOT_AVAILABLE':
        return { branch: t('errors.branchNotAvailable') };
      case 'BUSINESS_NOT_OPERATIONAL':
        return { business: t('errors.notOperational') };
      case 'REGION_NOT_ACTIVE':
        return { form: t('errors.regionInactive') };
      case 'INVALID_STATUS_TRANSITION':
        return { form: t('errors.transition') };
      case 'EVENT_NOT_EDITABLE':
        onReload?.();
        return { form: t('errors.notEditable') };
    }
    if (err.code === 'VALIDATION_ERROR' && err.fieldErrors) {
      const out: Errors = {};
      const fe = err.fieldErrors as Record<string, string>;
      if (fe['title.en']) out.titleEn = t('check.titleEn');
      if (fe['description.en']) out.descEn = t('check.descEn');
      if (fe.startsAt) out.start = t('check.start');
      if (fe.endsAt) out.end = t('check.endAfter');
      if (fe.bookingUrl) out.link = t('check.link');
      if (fe.publicAddress) out.where = t('check.where');
      if (fe['coordinates.latitude'] || fe['coordinates.longitude'] || fe.coordinates) out.coords = t('check.coords');
      if (Object.keys(out).length > 0) return out;
    }
    return { form: describeGeneric(err)?.title ?? err.message };
  }

  async function submit(kind: 'publish' | 'draft' | 'save' | 'cancel') {
    const publishing = kind === 'publish' || (kind === 'save' && status === 'PUBLISHED');
    const { errors: found, input } = check(form, zone, publishing, (k) => t(k as 'check.titleEn'));
    if (!input) {
      setErrors(found);
      return;
    }
    setErrors({});
    setStale(false);
    const statusField: EventInput['status'] | undefined =
      kind === 'publish' ? 'PUBLISHED' : kind === 'cancel' ? 'CANCELLED' : kind === 'draft' ? 'DRAFT' : undefined;
    const body: EventInput = { ...input, ...(statusField ? { status: statusField } : {}) };
    setBusy(kind);
    try {
      if (!current) {
        const text = JSON.stringify(body);
        if (!intent.current || intent.current.body !== text) intent.current = { body: text, key: newIdempotencyKey() };
        const res = await api.requestMeta<{ data: LiwaEvent }>('POST', adminPath(regionId, 'events'), { body, idempotencyKey: intent.current.key });
        toastRef(kind === 'publish' ? t('published') : t('draftSaved'), res.requestId, isReplay(res));
        router.replace(`/${regionId}/events/${res.body.data.id}`);
        return;
      }
      const res = await api.requestMeta<{ data: LiwaEvent }>('PATCH', adminPath(regionId, `events/${encodeURIComponent(current.id)}`), {
        body,
        ifMatch: version,
      });
      setCurrent(res.body.data);
      setVersion(res.etag);
      setForm(formOf(res.body.data, zone));
      toastRef(kind === 'publish' ? t('published') : kind === 'cancel' ? t('cancelled') : kind === 'draft' ? t('draftSaved') : t('saved'), res.requestId);
    } catch (err) {
      if (isApiError(err) && err.status === 412) {
        setStale(true);
        onReload?.();
      } else setErrors(mapServerError(err));
    } finally {
      setBusy(null);
      setConfirmCancel(false);
    }
  }

  const title = current ? (readOnly ? t('readOnlyTitle') : t('editTitle')) : t('newTitle');
  const zoneLabel = w.zoneLabel;
  const businessOptions = (businesses.data ?? []).map((b) => ({ value: b.id, label: pickText(b.name, w.locale).text }));
  const branchOptions = (branches.data ?? []).map((b) => ({ value: b.id, label: `${b.name} · ${b.publicAddress}` }));

  const actions: ReactNode = readOnly ? null : !current || status === 'DRAFT' ? (
    <>
      <Button variant="primary" size="l" loading={busy === 'publish'} disabled={busy !== null} onClick={() => void submit('publish')}>
        {t('publish')}
      </Button>
      <Button variant="secondary" size="l" loading={busy === 'draft'} disabled={busy !== null} onClick={() => void submit('draft')}>
        {current ? t('saveDraft') : t('saveAsDraft')}
      </Button>
    </>
  ) : (
    <>
      <Button variant="primary" size="l" loading={busy === 'save'} disabled={busy !== null} onClick={() => void submit('save')}>
        {t('saveChanges')}
      </Button>
      <Button variant="ghost" size="l" disabled={busy !== null} onClick={() => setConfirmCancel(true)}>
        {t('cancelEvent')}
      </Button>
    </>
  );

  return (
    <div className={`${u.page} ${u.pageWide}`}>
      <BackLink href={`/${regionId}/events`}>{t('back')}</BackLink>
      <PageHeader
        title={title}
        badges={status ? <StatusChip family="Content" value={status} label={label('eventStatus', status)} /> : undefined}
        actions={
          current && status !== 'DRAFT' ? (
            <a className={u.linkButton} href={appUrl('customer', `/events/${current.id}`)} target="_blank" rel="noreferrer">
              {t('view')} <IconExternal size={16} />
            </a>
          ) : undefined
        }
      />
      {stale && (
        <Notice tone="pending" live>
          {t('errors.stale')}
        </Notice>
      )}
      {readOnly && <Notice tone="neutral">{t('readOnly', { status: status === 'CANCELLED' ? t('statusCancelled') : t('statusOver') })}</Notice>}
      {errors.form && (
        <Notice tone="danger" live>
          {errors.form}
        </Notice>
      )}

      <div className={u.split}>
        {readOnly ? (
          <div />
        ) : (
          <form
            className={u.stackLoose}
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              void submit(!current || status === 'DRAFT' ? 'publish' : 'save');
            }}
          >
            <Card pad as="section">
              <div className={u.formGrid}>
                <Field label={t('fields.titleEn')} error={errors.titleEn} required>
                  <Input value={form.titleEn} maxLength={120} dir="ltr" onChange={(e) => set('titleEn', e.target.value)} />
                </Field>
                <Field label={t('fields.titleAr')} hint={t('fields.optional')} optional>
                  <Input value={form.titleAr} maxLength={120} dir="rtl" lang="ar" onChange={(e) => set('titleAr', e.target.value)} />
                </Field>
                <Field label={t('fields.descEn')} error={errors.descEn} required>
                  <Textarea value={form.descEn} maxLength={2000} showCount rows={4} dir="ltr" onChange={(e) => set('descEn', e.target.value)} />
                </Field>
                <Field label={t('fields.descAr')} hint={t('fields.optional')} optional>
                  <Textarea value={form.descAr} maxLength={2000} showCount rows={4} dir="rtl" lang="ar" onChange={(e) => set('descAr', e.target.value)} />
                </Field>
              </div>
            </Card>

            <Card pad as="section">
              <div className={u.formGrid}>
                <p className={`${u.small} ${u.muted}`}>{t('fields.timesIn', { zone: zoneLabel })}</p>
                <fieldset className={u.fieldset}>
                  <legend className={u.legend}>{t('fields.starts')}</legend>
                  <div className={u.twoCols}>
                    <Field label={t('fields.date')} error={errors.start}>
                      <Input
                        type="date"
                        value={form.startDate}
                        onChange={(e) => {
                          const v = e.target.value;
                          setForm((f) => ({ ...f, startDate: v, endDate: f.endDate < v ? v : f.endDate }));
                        }}
                      />
                    </Field>
                    <Field label={t('fields.time')}>
                      <Input type="time" value={form.startTime} onChange={(e) => set('startTime', e.target.value)} />
                    </Field>
                  </div>
                </fieldset>
                <fieldset className={u.fieldset}>
                  <legend className={u.legend}>{t('fields.ends')}</legend>
                  <div className={u.twoCols}>
                    <Field label={t('fields.date')} error={errors.end}>
                      <Input type="date" value={form.endDate} min={form.startDate} onChange={(e) => set('endDate', e.target.value)} />
                    </Field>
                    <Field label={t('fields.time')}>
                      <Input type="time" value={form.endTime} onChange={(e) => set('endTime', e.target.value)} />
                    </Field>
                  </div>
                </fieldset>
              </div>
            </Card>

            <Card pad as="section">
              <div className={u.formGrid}>
                <span className={u.legend}>{t('fields.where')}</span>
                <SegmentedControl<'branch' | 'address'>
                  label={t('fields.where')}
                  value={form.where}
                  onChange={(v) => set('where', v)}
                  options={[
                    { value: 'address', label: t('fields.whereAddress') },
                    { value: 'branch', label: t('fields.whereBranch') },
                  ]}
                />
                {errors.where && (
                  <p className={u.small} role="alert" style={{ color: 'var(--danger)' }}>
                    {errors.where}
                  </p>
                )}
                {form.where === 'branch' ? (
                  <>
                    <Field label={t('fields.business')} error={errors.business}>
                      <Select
                        value={form.businessId}
                        placeholder={t('fields.chooseBusiness')}
                        options={businessOptions}
                        onChange={(e) => setForm((f) => ({ ...f, businessId: e.target.value, branchId: '' }))}
                      />
                    </Field>
                    {form.businessId && (
                      <Field
                        label={t('fields.branch')}
                        error={errors.branch}
                        hint={!branches.loading && branchOptions.length === 0 ? t('fields.noBranches') : undefined}
                      >
                        <Select value={form.branchId} placeholder={t('fields.chooseBranch')} options={branchOptions} onChange={(e) => set('branchId', e.target.value)} />
                      </Field>
                    )}
                    {!form.businessId && errors.branch && (
                      <p className={u.small} role="alert" style={{ color: 'var(--danger)' }}>
                        {errors.branch}
                      </p>
                    )}
                  </>
                ) : (
                  <>
                    <Field label={t('fields.address')} hint={t('fields.addressHint')} error={errors.address}>
                      <Input value={form.address} maxLength={300} dir="auto" onChange={(e) => set('address', e.target.value)} />
                    </Field>
                    <div className={u.twoCols}>
                      <Field label={t('fields.latitude')} error={errors.coords}>
                        <Input inputMode="decimal" dir="ltr" value={form.lat} placeholder="23.113" onChange={(e) => set('lat', e.target.value)} />
                      </Field>
                      <Field label={t('fields.longitude')}>
                        <Input inputMode="decimal" dir="ltr" value={form.lng} placeholder="53.784" onChange={(e) => set('lng', e.target.value)} />
                      </Field>
                    </div>
                    <p className={`${u.caption} ${u.muted}`}>{t('fields.pinHint')}</p>
                    <Field label={t('fields.featured')} error={errors.business} optional>
                      <Select value={form.featuredId} options={[{ value: '', label: t('fields.noFeatured') }, ...businessOptions]} onChange={(e) => set('featuredId', e.target.value)} />
                    </Field>
                  </>
                )}
              </div>
            </Card>

            <Card pad as="section">
              <div className={u.formGrid}>
                <fieldset className={u.fieldset}>
                  <legend className={u.legend}>{t('fields.price')}</legend>
                  <div className={u.choiceList}>
                    {(['free', 'paid', 'none'] as const).map((p) => (
                      <label key={p} className={u.radioRow}>
                        <input type="radio" name="price" value={p} checked={form.price === p} onChange={() => set('price', p)} />
                        <span className={u.radioText}>{p === 'free' ? t('fields.priceFree') : p === 'paid' ? t('fields.pricePaid') : t('fields.priceNone')}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
                {form.price === 'paid' && (
                  <Field label={t('fields.amount')} error={errors.amount}>
                    <Input inputMode="decimal" dir="ltr" value={form.amount} placeholder="15.00" onChange={(e) => set('amount', e.target.value)} />
                  </Field>
                )}
                <Field label={t('fields.link')} hint={t('fields.linkHint')} error={errors.link} optional>
                  <Input type="url" inputMode="url" dir="ltr" value={form.link} placeholder="https://" onChange={(e) => set('link', e.target.value)} />
                </Field>
              </div>
            </Card>

            <div className={`${u.formActions} ${u.desktopOnly}`}>{actions}</div>
          </form>
        )}

        <div className={`${u.stack} ${u.sticky}`}>
          <h2 className={u.h3}>{t('preview')}</h2>
          <Preview form={form} zone={zone} businesses={businesses.data} />
          <p className={`${u.caption} ${u.muted}`}>{t('previewNote')}</p>
        </div>
      </div>

      {!readOnly && (
        <div className={u.actionBar} data-action-bar>
          {actions}
        </div>
      )}

      <ConfirmSheet
        open={confirmCancel}
        onClose={() => setConfirmCancel(false)}
        title={t('cancelTitle', { name: form.titleEn || t('untitled') })}
        body={t('cancelBody')}
        confirmLabel={t('cancelEvent')}
        cancelLabel={t('cancelKeep')}
        tone="danger"
        busy={busy === 'cancel'}
        onConfirm={() => submit('cancel')}
      />
    </div>
  );
}

function Preview({ form, zone, businesses }: { form: Form; zone: string; businesses: Business[] | undefined }) {
  const t = useT(eventsCopy);
  const { locale } = useLocale();
  const w = useWhen();
  const regionName = useRegionName();
  const price = usePriceText();
  const start = toZonedIso(form.startDate, form.startTime, zone);
  const end = toZonedIso(form.endDate, form.endTime, zone);
  const title = locale === 'ar' && form.titleAr.trim() ? form.titleAr : form.titleEn;
  const business = businesses?.find((b) => b.id === (form.where === 'branch' ? form.businessId : form.featuredId));
  const place =
    form.where === 'address' ? form.address.trim() : business ? t('atBusiness', { business: pickText(business.name, locale).text }) : '';
  const priceMinor = form.price === 'free' ? 0 : form.price === 'paid' ? (toFils(form.amount) ?? undefined) : undefined;
  return (
    <div className={u.preview} aria-live="polite">
      <span className={u.kicker}>{t('kicker')}</span>
      <strong className={u.h3} dir="auto">
        {title.trim() || t('untitled')}
      </strong>
      {start && end && Date.parse(end) > Date.parse(start) && <span className={u.small}>{w.range(start, end)}</span>}
      {place && (
        <span className={`${u.small} ${u.muted}`} dir="auto">
          {place}
        </span>
      )}
      {priceMinor !== undefined && <span className={u.small}>{price(priceMinor)}</span>}
      <span className={`${u.caption} ${u.muted}`}>{t('organizedByRegion', { region: regionName })}</span>
    </div>
  );
}
