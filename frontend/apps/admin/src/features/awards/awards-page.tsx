'use client';

// /admin/[regionId]/awards: the official festival results of the region (Liwa Dates Festival and the like). Each one
// becomes a verified badge on the farm's page, lets the farm open "champion dates" bookings, and is what Ask Liwa
// answers "who has the best Khalas" from. Revoking removes the badge and pauses the farm's champion offers.
import { useState } from 'react';
import type { Business } from '@liwa/api-client';
import { useLocale, useT } from '@liwa/i18n';
import { Button, ConfirmSheet, EmptyState, ErrorState, Field, Input, PageHeader, Select, Sheet, StatusChip, TextField, toast } from '@liwa/ui';
import { IconExternal, IconPlus, IconTrophy } from '@liwa/ui/icons';
import { adminPath, api, isApiError } from '@/core/api';
import { useWhen } from '@/core/format';
import { useRegion, useRegionName } from '@/core/region';
import u from '@/core/ui/admin.module.css';
import { ListLoading } from '@/core/ui/bits';
import { useQuery } from '@/core/use-query';
import { awardsCopy } from './copy';
import s from './awards.module.css';

interface Localized {
  en: string;
  ar?: string | null;
}

interface Award {
  id: string;
  businessId: string;
  business: { name: Localized };
  competition: Localized;
  category: Localized;
  place: number;
  seasonYear: number;
  sourceUrl: string | null;
  validUntil: string;
  revokedAt?: string | null;
}

/** The varieties judged at the Liwa Dates Festival (the admin can type any other). */
const CATEGORIES: ReadonlyArray<{ en: string; ar: string }> = [
  { en: 'Khalas', ar: 'خلاص' },
  { en: 'Dabbas', ar: 'دباس' },
  { en: 'Fard', ar: 'فرض' },
  { en: 'Naghal', ar: 'نغال' },
  { en: 'Khenaizi', ar: 'خنيزي' },
  { en: 'Shishi', ar: 'شيشي' },
  { en: 'Bumaan', ar: 'بومعان' },
];
const FESTIVAL = { en: 'Liwa Dates Festival', ar: 'مهرجان ليوا للرطب' };

const pick = (v: Localized, locale: 'en' | 'ar') => (locale === 'ar' && v.ar?.trim()) || v.en;

function usePlace() {
  const t = useT(awardsCopy);
  return (n: number) => (n === 1 ? t('place.first') : n === 2 ? t('place.second') : n === 3 ? t('place.third') : t('place.n', { n }));
}

export function AwardsPage() {
  const t = useT(awardsCopy);
  const { locale } = useLocale();
  const regionName = useRegionName();
  const { regionId } = useRegion();
  const w = useWhen();
  const place = usePlace();
  const awards = useQuery(`awards:${regionId}`, async (signal) => (await api.get<{ data: Award[] }>(adminPath(regionId, 'awards'), { signal })).data);
  const [adding, setAdding] = useState(false);
  const [revoking, setRevoking] = useState<Award | null>(null);

  const list = awards.data ?? [];
  const addButton = (
    <Button variant="primary" iconStart={<IconPlus size={18} />} onClick={() => setAdding(true)}>
      {t('add')}
    </Button>
  );

  return (
    <div className={u.page}>
      <PageHeader title={t('title')} subtitle={t('subtitle', { region: regionName })} actions={addButton} />

      {awards.loading ? (
        <ListLoading />
      ) : awards.error !== undefined && !awards.data ? (
        <ErrorState error={awards.error} title={t('loadFailed')} onRetry={awards.reload} />
      ) : list.length === 0 ? (
        <EmptyState icon={<IconTrophy size={26} />} title={t('empty')} body={t('emptyBody')} action={addButton} />
      ) : (
        <ul className={u.list}>
          {list.map((a) => {
            const revoked = Boolean(a.revokedAt);
            return (
              <li key={a.id} className={revoked ? `${u.row} ${s.revoked}` : u.row}>
                <span className={u.rowMain}>
                  <span className={u.rowTitle}>
                    <span className={`${s.medal} ${a.place === 1 ? s.gold : a.place === 2 ? s.silver : a.place === 3 ? s.bronze : ''}`} aria-hidden="true">
                      {a.place <= 3 ? <IconTrophy size={15} /> : a.place}
                    </span>
                    <span>{pick(a.business.name, locale)}</span>
                    <StatusChip tone={revoked ? 'ended' : 'success'} label={revoked ? t('revoked') : t('current')} size="s" />
                  </span>
                  <span className={u.small}>
                    {pick(a.category, locale)} · {place(a.place)} · {pick(a.competition, locale)} {a.seasonYear}
                  </span>
                  <span className={u.rowMeta}>
                    {!revoked && <span>{t('until', { date: w.day(a.validUntil, true) })}</span>}
                    {a.sourceUrl && (
                      <a className={s.source} href={a.sourceUrl} target="_blank" rel="noreferrer">
                        {t('source')}
                        <IconExternal size={13} />
                      </a>
                    )}
                  </span>
                </span>
                {!revoked && (
                  <span className={u.rowActions}>
                    <Button variant="ghost" size="s" onClick={() => setRevoking(a)}>
                      {t('revoke')}
                    </Button>
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <AddSheet
        open={adding}
        onClose={() => setAdding(false)}
        onAdded={(a) => {
          awards.setData((cur) => [a, ...(cur ?? [])]);
          setAdding(false);
        }}
      />
      <ConfirmSheet
        open={revoking !== null}
        onClose={() => setRevoking(null)}
        title={t('revokeTitle')}
        body={t('revokeBody')}
        confirmLabel={t('revoke')}
        tone="danger"
        onConfirm={async () => {
          if (!revoking) return;
          const updated = (await api.post<{ data: Award }>(adminPath(regionId, `awards/${encodeURIComponent(revoking.id)}/revoke`), {})).data;
          awards.setData((cur) => cur?.map((x) => (x.id === updated.id ? { ...x, ...updated, revokedAt: updated.revokedAt ?? new Date().toISOString() } : x)));
          toast.success(t('revokedToast'));
          setRevoking(null);
        }}
      />
    </div>
  );
}

function AddSheet({ open, onClose, onAdded }: { open: boolean; onClose: () => void; onAdded: (a: Award) => void }) {
  const t = useT(awardsCopy);
  const { locale } = useLocale();
  const { regionId } = useRegion();
  const year = new Date().getFullYear();
  const businesses = useQuery(open ? `award-farms:${regionId}` : null, async (signal) => {
    const res = await api.get<{ data: Business[] }>('/businesses', { query: { regionId, limit: 100 }, signal });
    return res.data.filter((b) => b.status === 'VERIFIED');
  });
  const [businessId, setBusinessId] = useState('');
  const [competitionEn, setCompetitionEn] = useState(FESTIVAL.en);
  const [competitionAr, setCompetitionAr] = useState(FESTIVAL.ar);
  const [categoryEn, setCategoryEn] = useState('Khalas');
  const [categoryAr, setCategoryAr] = useState('خلاص');
  const [place, setPlace] = useState('1');
  const [seasonYear, setSeasonYear] = useState(String(year));
  const [sourceUrl, setSourceUrl] = useState('');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const errors = {
    businessId: businessId ? undefined : t('form.required'),
    competition: competitionEn.trim().length >= 2 ? undefined : t('form.required'),
    category: categoryEn.trim().length >= 2 ? undefined : t('form.required'),
    place: Number(place) >= 1 && Number(place) <= 50 ? undefined : t('form.required'),
    seasonYear: Number(seasonYear) >= 2000 && Number(seasonYear) <= year + 1 ? undefined : t('form.required'),
    sourceUrl: /^https:\/\/\S+$/.test(sourceUrl.trim()) ? undefined : sourceUrl.trim() ? t('form.badUrl') : t('form.required'),
  };
  const show = (e: string | undefined) => (tried ? e : undefined);

  async function save() {
    setTried(true);
    if (Object.values(errors).some(Boolean) || busy) return;
    setBusy(true);
    setError('');
    try {
      const body = {
        businessId,
        competition: { en: competitionEn.trim(), ...(competitionAr.trim() ? { ar: competitionAr.trim() } : {}) },
        category: { en: categoryEn.trim(), ...(categoryAr.trim() ? { ar: categoryAr.trim() } : {}) },
        place: Number(place),
        seasonYear: Number(seasonYear),
        sourceUrl: sourceUrl.trim(),
      };
      const created = (await api.post<{ data: Award }>(adminPath(regionId, 'awards'), body)).data;
      toast.success(t('form.saved'));
      onAdded(created);
      setBusinessId('');
      setPlace('1');
      setSourceUrl('');
      setTried(false);
    } catch (err) {
      const code = isApiError(err) ? err.code : '';
      setError(
        code === 'BUSINESS_NOT_IN_REGION' || code === 'BUSINESS_NOT_VERIFIED' || code === 'AWARD_EXISTS'
          ? t(`err.${code}`)
          : isApiError(err)
            ? err.message
            : String(err),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={t('form.title')}
      dismissible={!busy}
      footer={
        <Button variant="primary" block loading={busy} onClick={() => void save()}>
          {t('form.save')}
        </Button>
      }
    >
      <div className={s.form}>
        <Field label={t('form.business')} error={show(errors.businessId)}>
          <Select
            value={businessId}
            onChange={(e) => setBusinessId(e.target.value)}
            placeholder={t('form.choose')}
            options={(businesses.data ?? []).map((b) => ({ value: b.id, label: pick(b.name as Localized, locale) }))}
          />
        </Field>
        <div className={s.two}>
          <TextField label={t('form.competition')} value={competitionEn} maxLength={80} onChange={(e) => setCompetitionEn(e.target.value)} error={show(errors.competition)} dir="ltr" />
          <TextField label={t('form.competitionAr')} value={competitionAr} maxLength={80} onChange={(e) => setCompetitionAr(e.target.value)} optional dir="rtl" lang="ar" />
        </div>
        <Field label={t('form.category')}>
          <div className={s.chips}>
            {CATEGORIES.map((c) => (
              <button
                key={c.en}
                type="button"
                className={s.chip}
                aria-pressed={categoryEn === c.en}
                onClick={() => {
                  setCategoryEn(c.en);
                  setCategoryAr(c.ar);
                }}
              >
                {locale === 'ar' ? c.ar : c.en}
              </button>
            ))}
          </div>
        </Field>
        <div className={s.two}>
          <TextField label={t('form.categoryEn')} value={categoryEn} maxLength={40} onChange={(e) => setCategoryEn(e.target.value)} error={show(errors.category)} dir="ltr" />
          <TextField label={t('form.categoryAr')} value={categoryAr} maxLength={40} onChange={(e) => setCategoryAr(e.target.value)} optional dir="rtl" lang="ar" />
        </div>
        <div className={s.two}>
          <TextField label={t('form.place')} inputMode="numeric" value={place} onChange={(e) => setPlace(e.target.value.replace(/\D/g, ''))} error={show(errors.place)} dir="ltr" />
          <Field label={t('form.year')} error={show(errors.seasonYear)}>
            <Input inputMode="numeric" value={seasonYear} onChange={(e) => setSeasonYear(e.target.value.replace(/\D/g, '').slice(0, 4))} dir="ltr" />
          </Field>
        </div>
        <TextField
          label={t('form.sourceUrl')}
          hint={t('form.sourceHint')}
          type="url"
          inputMode="url"
          value={sourceUrl}
          onChange={(e) => setSourceUrl(e.target.value)}
          error={show(errors.sourceUrl)}
          placeholder="https://"
          dir="ltr"
        />
        {error && (
          <p className={s.error} role="alert">
            {error}
          </p>
        )}
      </div>
    </Sheet>
  );
}
