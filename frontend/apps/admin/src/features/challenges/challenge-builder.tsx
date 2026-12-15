'use client';

// /admin/[regionId]/challenges/new (admin-ops §3.13): one form, a plain-language summary that updates as you type,
// then Publish (create with key A + publish with key B) or Save as draft. Rules are frozen once published, so the
// confirm says so. Never sends businessId (regional), never an empty eligibleBusinessIds list.
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { newIdempotencyKey, type Business, type Challenge, type ChallengeInput, type ChallengeRules } from '@liwa/api-client';
import { pickText, useDescribeError, useT } from '@liwa/i18n';
import { BackLink, Button, Card, Checkbox, ConfirmSheet, EmptyState, ErrorState, Field, Input, LoadingArea, Notice, PageHeader, SkeletonRows, Toggle } from '@liwa/ui';
import { IconGift, IconTrophy } from '@liwa/ui/icons';
import { localDateOf, addDays, toFils } from '@liwa/utils';
import { adminPath, api, isApiError } from '@/core/api';
import { coreCopy } from '@/core/copy';
import { toZonedIso, useWhen, zonedParts } from '@/core/format';
import { useRegion, useRegionName } from '@/core/region';
import u from '@/core/ui/admin.module.css';
import { useReferenceToast } from '@/core/ui/bits';
import { useQuery } from '@/core/use-query';
import { knownBusinessName, rememberBusinesses } from '@/features/businesses';
import { challengesCopy } from './copy';
import { saveDraft, useRuleSummary } from './shared';

type Kind = ChallengeRules['eligibleStampKinds'][number];
type Assurance = ChallengeRules['allowedAssurance'][number];
const KINDS: Kind[] = ['PURCHASE', 'VISIT', 'EXPERIENCE'];
const ASSURANCE: Assurance[] = ['MERCHANT_CONFIRMED', 'PROVIDER_VERIFIED', 'SIMULATED'];

interface Form {
  titleEn: string;
  titleAr: string;
  kinds: Kind[];
  target: string;
  distinctOn: boolean;
  distinct: string;
  scope: 'any' | 'listed';
  businessIds: string[];
  spend: string;
  assurance: Assurance[];
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
  historical: boolean;
}
type FieldKey = 'title' | 'kinds' | 'target' | 'distinct' | 'businesses' | 'spend' | 'assurance' | 'start' | 'end' | 'form';
type Errors = Partial<Record<FieldKey, string>>;

function initialForm(zone: string): Form {
  const now = zonedParts(new Date(Date.now() + 3_600_000).toISOString(), zone);
  const end = addDays(localDateOf(Date.now(), zone), 30);
  return {
    titleEn: '',
    titleAr: '',
    kinds: ['PURCHASE', 'VISIT'],
    target: '3',
    distinctOn: true,
    distinct: '3',
    scope: 'any',
    businessIds: [],
    spend: '',
    assurance: ['MERCHANT_CONFIRMED', 'PROVIDER_VERIFIED', 'SIMULATED'],
    startDate: now.date,
    startTime: `${now.time.slice(0, 2)}:00`,
    endDate: end,
    endTime: '23:00',
    historical: false,
  };
}

const whole = (s: string) => (/^\s*\d{1,4}\s*$/.test(s) ? Number(s) : NaN);

function buildRules(f: Form): Partial<ChallengeRules> {
  const target = whole(f.target);
  const distinct = whole(f.distinct);
  const spend = f.spend.trim() ? toFils(f.spend) : null;
  return {
    eligibleStampKinds: f.kinds,
    targetCount: Number.isFinite(target) ? target : 0,
    ...(f.distinctOn && Number.isFinite(distinct) && distinct > 1 ? { minimumDistinctBusinesses: distinct } : {}),
    ...(f.scope === 'listed' && f.businessIds.length > 0 ? { eligibleBusinessIds: f.businessIds } : {}),
    ...(f.kinds.includes('PURCHASE') && spend ? { minimumNetMerchandiseMinor: spend } : {}),
    allowedAssurance: f.assurance,
    allowHistoricalStamps: f.historical,
    repeatable: false,
    ruleVersion: 1,
  };
}

function validate(f: Form, zone: string, publishing: boolean, t: (k: string, v?: Record<string, string | number>) => string): Errors {
  const e: Errors = {};
  if (!f.titleEn.trim()) e.title = t('check.title');
  if (f.kinds.length === 0) e.kinds = t('check.kinds');
  const target = whole(f.target);
  if (!Number.isFinite(target) || target < 1 || target > 1000) e.target = t('check.target');
  if (f.distinctOn) {
    const d = whole(f.distinct);
    if (!Number.isFinite(d) || d < 1 || d > 100) e.distinct = t('check.target');
    else if (Number.isFinite(target) && d > target) e.distinct = t('check.distinct');
    else if (f.scope === 'listed' && f.businessIds.length < d) e.businesses = t('check.businesses', { count: d });
  }
  if (f.scope === 'listed' && f.businessIds.length === 0) e.businesses = t('check.businesses', { count: 1 });
  if (f.kinds.includes('PURCHASE') && f.spend.trim()) {
    const fils = toFils(f.spend);
    if (fils === null || fils <= 0) e.spend = t('check.spend');
  }
  if (f.assurance.length === 0) e.assurance = t('check.assurance');
  const s = toZonedIso(f.startDate, f.startTime, zone);
  const en = toZonedIso(f.endDate, f.endTime, zone);
  if (!s) e.start = t('check.start');
  if (!en) e.end = t('check.end');
  if (s && en) {
    if (Date.parse(en) <= Date.parse(s)) e.end = t('check.endAfter');
    else if (publishing && Date.parse(en) <= Date.now()) e.end = t('check.ended');
  }
  return e;
}

export function NewChallengePage() {
  const t = useT(challengesCopy);
  const core = useT(coreCopy);
  const { regionId, region } = useRegion();
  // programId = region.passportProgramId; fallback: the region's first active passport program.
  const fallback = useQuery<string | null>(region?.passportProgramId ? null : `passport-program:${regionId}`, async (signal) => {
    const res = await api.get<{ data: Array<{ id: string; active?: boolean }> }>(`/regions/${encodeURIComponent(regionId)}/passport-programs`, { signal });
    return res.data.find((p) => p.active !== false)?.id ?? null;
  });
  const programId = region?.passportProgramId ?? fallback.data ?? null;
  if (programId) return <Builder programId={programId} />;
  return (
    <div className={u.page}>
      <BackLink href={`/${regionId}/challenges`}>{t('back')}</BackLink>
      {fallback.loading ? (
        <LoadingArea loading label={core('state.loading')} fallback={<SkeletonRows count={3} height={96} />} />
      ) : fallback.data === undefined && fallback.error !== undefined ? (
        <ErrorState error={fallback.error} onRetry={fallback.reload} />
      ) : (
        <EmptyState icon={<IconTrophy size={26} />} title={t('newTitle')} body={t('errors.noProgram')} />
      )}
    </div>
  );
}

function Builder({ programId }: { programId: string }) {
  const t = useT(challengesCopy);
  const describeGeneric = useDescribeError();
  const router = useRouter();
  const regionName = useRegionName();
  const { regionId, zone } = useRegion();
  const w = useWhen();
  const summary = useRuleSummary();
  const toastRef = useReferenceToast();
  const [form, setForm] = useState<Form>(() => initialForm(zone));
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState<'publish' | 'draft' | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const createKey = useRef<{ body: string; key: string } | null>(null);
  const created = useRef<Challenge | null>(null);
  const publishKey = useRef<string | null>(null);
  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((f) => ({ ...f, [key]: value }));

  const businesses = useQuery<Business[]>(`challenge-businesses:${regionId}`, async (signal) => {
    const res = await api.get<{ data: Business[] }>('/businesses', { query: { regionId, limit: 100 }, signal });
    rememberBusinesses(res.data);
    return res.data;
  });

  const startsAt = toZonedIso(form.startDate, form.startTime, zone);
  const endsAt = toZonedIso(form.endDate, form.endTime, zone);
  const rules = buildRules(form);

  function mapError(err: unknown): Errors {
    if (!isApiError(err)) return { form: describeGeneric(err)?.title ?? '' };
    if (err.code === 'INELIGIBLE') {
      const biz = err.details.find((d) => typeof d.businessId === 'string')?.businessId as string | undefined;
      if (biz) {
        const name = knownBusinessName(biz);
        return { businesses: t('errors.ineligibleBusiness', { name: name ? pickText(name, w.locale).text : biz.slice(-6), region: regionName }) };
      }
      if (err.details.some((d) => d.field === 'programId')) return { form: t('errors.programInactive') };
      if (/ended/i.test(err.message)) return { end: t('errors.ended') };
    }
    if (err.code === 'CHALLENGE_NOT_DRAFT') return { form: t('errors.notDraft') };
    const fe = err.fieldErrors;
    const out: Errors = {};
    if (fe['title.en']) out.title = t('check.title');
    if (fe['rules.targetCount']) out.target = t('check.target');
    if (fe['rules.minimumDistinctBusinesses']) out.distinct = t('check.distinct');
    if (fe['rules.eligibleBusinessIds']) out.businesses = t('check.businesses', { count: whole(form.distinct) || 1 });
    if (fe.endsAt) out.end = t('check.endAfter');
    if (Object.keys(out).length > 0) return out;
    return { form: describeGeneric(err)?.title ?? err.message };
  }

  async function create(): Promise<Challenge> {
    if (created.current) return created.current;
    const body: ChallengeInput = {
      programId,
      title: { en: form.titleEn.trim(), ...(form.titleAr.trim() ? { ar: form.titleAr.trim() } : {}) },
      rules: rules as ChallengeRules,
      startsAt: startsAt!,
      endsAt: endsAt!,
    };
    const text = JSON.stringify(body);
    if (!createKey.current || createKey.current.body !== text) createKey.current = { body: text, key: newIdempotencyKey() };
    const res = await api.requestMeta<{ data: Challenge }>('POST', adminPath(regionId, 'challenges'), { body, idempotencyKey: createKey.current.key });
    created.current = res.body.data;
    saveDraft(regionId, res.body.data);
    return res.body.data;
  }

  async function run(kind: 'publish' | 'draft') {
    const found = validate(form, zone, kind === 'publish', (k, v) => t(k as 'check.title', v));
    setErrors(found);
    if (Object.keys(found).length > 0) {
      setConfirm(false);
      return;
    }
    setBusy(kind);
    try {
      const draft = await create();
      if (kind === 'draft') {
        toastRef(t('draftSaved'));
        router.push(`/${regionId}/challenges/${draft.id}`);
        return;
      }
      publishKey.current ??= newIdempotencyKey();
      try {
        const res = await api.requestMeta<{ data: Challenge }>('POST', adminPath(regionId, `challenges/${encodeURIComponent(draft.id)}/publish`), {
          idempotencyKey: publishKey.current,
        });
        saveDraft(regionId, res.body.data);
        toastRef(t('published'), res.requestId);
        router.push(`/${regionId}/challenges/${draft.id}`);
      } catch (err) {
        // The draft exists (and is kept on this device); a retry only re-sends the publish with the same key.
        setConfirm(false);
        setRetrying(true);
        const mapped = mapError(err);
        setErrors({ ...mapped, form: `${t('publishFailed')} ${mapped.form ?? ''}`.trim() });
      }
    } catch (err) {
      setConfirm(false);
      setErrors(mapError(err));
    } finally {
      setBusy(null);
    }
  }

  const options = businesses.data ?? [];
  const summaryText = summary(rules, startsAt, endsAt);
  const titleText = form.titleEn.trim() || t('untitled');
  const actions = (
    <>
      <Button
        variant="primary"
        size="l"
        disabled={busy !== null}
        onClick={() => {
          const found = validate(form, zone, true, (k, v) => t(k as 'check.title', v));
          setErrors(found);
          if (Object.keys(found).length === 0) setConfirm(true);
        }}
      >
        {retrying ? t('retryPublish') : t('publishChallenge')}
      </Button>
      <Button variant="secondary" size="l" loading={busy === 'draft'} disabled={busy !== null} onClick={() => void run('draft')}>
        {t('saveDraft')}
      </Button>
    </>
  );

  return (
    <div className={`${u.page} ${u.pageWide}`}>
      <BackLink href={`/${regionId}/challenges`}>{t('back')}</BackLink>
      <PageHeader title={t('newTitle')} />
      {errors.form && (
        <Notice tone="danger" live>
          {errors.form}
        </Notice>
      )}
      <div className={u.split}>
        <form
          className={u.stackLoose}
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
          }}
        >
          <Card pad as="section">
            <div className={u.formGrid}>
              <Field label={t('fields.titleEn')} error={errors.title} required>
                <Input value={form.titleEn} maxLength={80} dir="ltr" onChange={(e) => set('titleEn', e.target.value)} />
              </Field>
              <Field label={t('fields.titleAr')} hint={t('fields.optional')} optional>
                <Input value={form.titleAr} maxLength={80} dir="rtl" lang="ar" onChange={(e) => set('titleAr', e.target.value)} />
              </Field>
            </div>
          </Card>

          <Card pad as="section">
            <div className={u.formGrid}>
              <fieldset className={u.fieldset}>
                <legend className={u.legend}>{t('card.what')}</legend>
                {KINDS.map((k) => (
                  <Checkbox
                    key={k}
                    label={t(`kinds.${k}`)}
                    checked={form.kinds.includes(k)}
                    onChange={(e) => set('kinds', e.target.checked ? [...form.kinds, k] : form.kinds.filter((x) => x !== k))}
                  />
                ))}
                {errors.kinds && (
                  <p className={u.small} role="alert" style={{ color: 'var(--danger)' }}>
                    {errors.kinds}
                  </p>
                )}
              </fieldset>
              <Field label={t('fields.target')} hint={t('fields.targetHint')} error={errors.target}>
                <Input inputMode="numeric" dir="ltr" value={form.target} onChange={(e) => set('target', e.target.value)} style={{ maxInlineSize: 140 }} />
              </Field>
              <Toggle checked={form.distinctOn} onChange={(v) => set('distinctOn', v)} label={t('fields.distinctOn')} />
              {form.distinctOn && (
                <Field label={t('fields.distinct')} error={errors.distinct}>
                  <Input inputMode="numeric" dir="ltr" value={form.distinct} onChange={(e) => set('distinct', e.target.value)} style={{ maxInlineSize: 140 }} />
                </Field>
              )}
            </div>
          </Card>

          <Card pad as="section">
            <div className={u.formGrid}>
              <fieldset className={u.fieldset}>
                <legend className={u.legend}>{t('card.which')}</legend>
                <div className={u.choiceList}>
                  {(['any', 'listed'] as const).map((s) => (
                    <label key={s} className={u.radioRow}>
                      <input type="radio" name="scope" value={s} checked={form.scope === s} onChange={() => set('scope', s)} />
                      <span className={u.radioText}>{s === 'any' ? t('fields.anyBusiness') : t('fields.onlyThese')}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
              {form.scope === 'listed' && (
                <fieldset className={u.fieldset}>
                  <legend className={u.legend}>{t('fields.chooseBusinesses')}</legend>
                  {options.length === 0 && !businesses.loading && <p className={`${u.small} ${u.muted}`}>{t('fields.noBusinesses')}</p>}
                  {options.map((b) => (
                    <Checkbox
                      key={b.id}
                      label={pickText(b.name, w.locale).text}
                      checked={form.businessIds.includes(b.id)}
                      onChange={(e) =>
                        set('businessIds', e.target.checked ? [...form.businessIds, b.id] : form.businessIds.filter((x) => x !== b.id))
                      }
                    />
                  ))}
                </fieldset>
              )}
              {errors.businesses && (
                <p className={u.small} role="alert" style={{ color: 'var(--danger)' }}>
                  {errors.businesses}
                </p>
              )}
              {form.kinds.includes('PURCHASE') && (
                <Field label={t('fields.spend')} hint={t('fields.spendHint')} error={errors.spend} optional>
                  <Input inputMode="decimal" dir="ltr" value={form.spend} placeholder="5.00" onChange={(e) => set('spend', e.target.value)} style={{ maxInlineSize: 180 }} />
                </Field>
              )}
              <fieldset className={u.fieldset}>
                <legend className={u.legend}>{t('card.payments')}</legend>
                {ASSURANCE.map((a) => (
                  <Checkbox
                    key={a}
                    label={t(`assurance.${a}`)}
                    description={a === 'SIMULATED' && form.assurance.includes('SIMULATED') ? t('fields.demoWarning') : undefined}
                    checked={form.assurance.includes(a)}
                    onChange={(e) => set('assurance', e.target.checked ? [...form.assurance, a] : form.assurance.filter((x) => x !== a))}
                  />
                ))}
                {errors.assurance && (
                  <p className={u.small} role="alert" style={{ color: 'var(--danger)' }}>
                    {errors.assurance}
                  </p>
                )}
              </fieldset>
            </div>
          </Card>

          <Card pad as="section">
            <div className={u.formGrid}>
              <p className={`${u.small} ${u.muted}`}>{t('fields.timesIn', { zone: w.zoneLabel })}</p>
              <fieldset className={u.fieldset}>
                <legend className={u.legend}>{t('fields.starts')}</legend>
                <div className={u.twoCols}>
                  <Field label={t('fields.date')} error={errors.start}>
                    <Input type="date" value={form.startDate} onChange={(e) => set('startDate', e.target.value)} />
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
              <Toggle checked={form.historical} onChange={(v) => set('historical', v)} label={t('fields.historical')} description={t('fields.historicalHint')} />
            </div>
          </Card>

          <Notice tone="info" icon={<IconGift size={18} />} title={t('reward')}>
            {t('rewardNote')}
          </Notice>
          <div className={`${u.formActions} ${u.desktopOnly}`}>{actions}</div>
        </form>

        <div className={`${u.stack} ${u.sticky}`}>
          <h2 className={u.h3}>{t('summaryTitle')}</h2>
          <div className={u.preview} aria-live="polite">
            <span className={u.kicker}>{regionName}</span>
            <strong className={u.h3} dir="auto">
              {titleText}
            </strong>
            <p className={u.small}>{summaryText}</p>
          </div>
        </div>
      </div>

      <div className={u.actionBar} data-action-bar>
        {actions}
      </div>

      <ConfirmSheet
        open={confirm}
        onClose={() => setConfirm(false)}
        title={t('confirmTitle', { name: titleText })}
        body={t('confirmBody')}
        effects={[summaryText]}
        confirmLabel={t('confirmLabel')}
        busy={busy === 'publish'}
        onConfirm={() => run('publish')}
      />
    </div>
  );
}
