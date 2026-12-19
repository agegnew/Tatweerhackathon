'use client';

// /business/[businessId]/seasons/new: open bookings for next season. Choosing a kind fills in a name, a unit and the
// usual window (the owner only changes what differs); champion dates need a current award from the community admin.
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { useFormat, useT } from '@liwa/i18n';
import { BackLink, Button, Field, Input, Notice, PageHeader, TextField, toast } from '@liwa/ui';
import { IconTrophy } from '@liwa/ui/icons';
import { useIntentKey } from '@/core/api';
import { useBusiness, useBusinessQuery } from '@/core/business';
import p from '@/core/page.module.css';
import { NoAccess } from '@/core/shell/no-access';
import { NotVerifiedNote, type Problem, ProblemText, useProblem } from '@/features/engage';
import { createOffer, fetchAwards, KINDS, localized, OCCASIONS, todayDubai, type Award, type Occasion, type SeasonKind } from './api';
import { seasonsCopy } from './copy';
import { useErrorWords } from './errors';
import { KindMark } from './kind-mark';
import { usePlaceWord } from './place';
import s from './seasons.module.css';

const addDays = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** The next season's window for a month-day range: this year if it has not ended yet, else next year. */
function nextWindow(today: string, start: string, end: string): [string, string] {
  const year = Number(today.slice(0, 4));
  const y = `${year}-${end}` < today ? year + 1 : year;
  return [`${y}-${start}`, `${y}-${end}`];
}

function defaultWindow(kind: SeasonKind, today: string): [string, string] {
  if (kind === 'BISHARA') return nextWindow(today, '05-25', '06-25');
  if (kind === 'TANBEET') return nextWindow(today, '02-01', '03-10');
  if (kind === 'CHAMPION') return nextWindow(today, '02-01', '03-05');
  return [addDays(today, 14), addDays(today, 120)];
}

function toMinor(aed: string): number {
  const n = Number(aed.replace(',', '.'));
  return Number.isFinite(n) ? Math.round(n * 100) : NaN;
}

export function OfferFormPage() {
  const t = useT(seasonsCopy);
  const f = useFormat();
  const biz = useBusiness();
  const router = useRouter();
  const intent = useIntentKey();
  const problemOf = useProblem();
  const errorWords = useErrorWords();
  const placeWord = usePlaceWord();
  const today = useMemo(() => todayDubai(), []);
  const awards = useBusinessQuery(['seasons', 'awards'], (signal) => fetchAwards(biz.businessId, signal));

  const [kind, setKind] = useState<SeasonKind>('BISHARA');
  const [titleEn, setTitleEn] = useState(t('suggest.BISHARA.en'));
  const [titleAr, setTitleAr] = useState(t('suggest.BISHARA.ar'));
  const [unitEn, setUnitEn] = useState(t('suggest.BISHARA.unitEn'));
  const [unitAr, setUnitAr] = useState(t('suggest.BISHARA.unitAr'));
  const [variety, setVariety] = useState('');
  const [price, setPrice] = useState('');
  const [deposit, setDeposit] = useState('');
  const [capacity, setCapacity] = useState('30');
  const [maxPer, setMaxPer] = useState('6');
  const [[start, end], setWindow] = useState<[string, string]>(() => defaultWindow('BISHARA', today));
  const [occasions, setOccasions] = useState<Occasion[]>(['EID_AL_FITR']);
  const [awardId, setAwardId] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);

  if (!biz.can('offers.manage')) return <NoAccess kind="section" section="seasons" />;

  const current = (awards.data ?? []) as Award[];
  const chosenAward = awardId ?? current[0]?.id ?? null;

  function pickKind(next: SeasonKind) {
    // Replace only what the owner has not changed from the previous suggestion.
    const swap = (value: string, key: 'en' | 'ar' | 'unitEn' | 'unitAr', set: (v: string) => void) => {
      if (!value.trim() || value === t(`suggest.${kind}.${key}`)) set(t(`suggest.${next}.${key}`));
    };
    swap(titleEn, 'en', setTitleEn);
    swap(titleAr, 'ar', setTitleAr);
    swap(unitEn, 'unitEn', setUnitEn);
    swap(unitAr, 'unitAr', setUnitAr);
    const [ds, de] = defaultWindow(kind, today);
    if (start === ds && end === de) setWindow(defaultWindow(next, today));
    if (next === 'MADE_TO_ORDER' && maxPer === '6') setMaxPer('2');
    if (kind === 'MADE_TO_ORDER' && next !== 'MADE_TO_ORDER' && maxPer === '2') setMaxPer('6');
    setKind(next);
    setProblem(null);
  }

  const priceMinor = toMinor(price);
  const depositMinor = toMinor(deposit);
  const errors = {
    titleEn: titleEn.trim().length < 2 ? t('form.required') : undefined,
    unitEn: unitEn.trim().length < 1 ? t('form.required') : undefined,
    price: !(priceMinor >= 100) ? t('form.required') : undefined,
    deposit: !(depositMinor >= 100) ? t('form.required') : depositMinor > priceMinor ? t('err.DEPOSIT_OVER_PRICE') : undefined,
    capacity: !(Number(capacity) >= 1) ? t('form.required') : undefined,
    window: !start || !end ? t('form.required') : end < start ? t('err.WINDOW_ORDER') : undefined,
    occasions: kind === 'MADE_TO_ORDER' && occasions.length === 0 ? t('err.OCCASION_REQUIRED') : undefined,
    award: kind === 'CHAMPION' && !chosenAward ? t('err.AWARD_REQUIRED') : undefined,
  };
  const valid = Object.values(errors).every((e) => !e);
  const show = (e: string | undefined) => (tried ? e : undefined);

  async function submit() {
    setTried(true);
    if (!valid || busy) return;
    setBusy(true);
    setProblem(null);
    const body = {
      kind,
      title: { en: titleEn.trim(), ...(titleAr.trim() ? { ar: titleAr.trim() } : {}) },
      unit: { en: unitEn.trim(), ...(unitAr.trim() ? { ar: unitAr.trim() } : {}) },
      ...(variety.trim().length >= 2 && kind !== 'MADE_TO_ORDER' ? { variety: variety.trim() } : {}),
      priceMinor,
      depositMinor,
      capacity: Math.round(Number(capacity)),
      maxPerBooking: Math.min(20, Math.max(1, Math.round(Number(maxPer) || 1))),
      windowStart: start,
      windowEnd: end,
      occasions: kind === 'MADE_TO_ORDER' ? occasions : [],
      ...(kind === 'CHAMPION' && chosenAward ? { awardId: chosenAward } : {}),
    };
    try {
      const created = await createOffer(biz.businessId, body, intent.keyFor(body));
      intent.reset();
      toast.success(t('form.created'));
      router.push(`/${biz.businessId}/seasons/${created.id}`);
    } catch (err) {
      setProblem(problemOf(err, errorWords));
      setBusy(false);
    }
  }

  return (
    <div className={p.narrow} data-action-bar="">
      <PageHeader title={t('form.title')} back={<BackLink href={`/${biz.businessId}/seasons`}>{t('form.back')}</BackLink>} />
      <NotVerifiedNote />

      <section className={p.card} aria-labelledby="kind-label">
        <h2 id="kind-label" className={p.cardTitle}>
          {t('form.kind')}
        </h2>
        <div className={s.kinds} role="radiogroup" aria-labelledby="kind-label">
          {KINDS.map((k) => (
            <button key={k} type="button" role="radio" aria-checked={kind === k} className={s.kind} onClick={() => pickKind(k)}>
              <KindMark kind={k} />
              <span className={s.kindText}>
                <span className={s.kindName}>{t(`kind.${k}`)}</span>
                <span className={s.kindHint}>{t(`kindHint.${k}`)}</span>
              </span>
            </button>
          ))}
        </div>
      </section>

      {kind === 'CHAMPION' && (
        <section className={p.card} aria-labelledby="award-label">
          <h2 id="award-label" className={p.cardTitle}>
            {t('form.award')}
          </h2>
          {awards.data && current.length === 0 ? (
            <Notice tone="info" title={t('form.noAward')}>
              {t('form.noAwardBody')}
            </Notice>
          ) : (
            <div className={s.awards} role="radiogroup" aria-labelledby="award-label">
              {current.map((a) => (
                <button key={a.id} type="button" role="radio" aria-checked={chosenAward === a.id} className={s.awardOption} onClick={() => setAwardId(a.id)}>
                  <span className={s.medal}>
                    <IconTrophy size={16} />
                  </span>
                  <span>
                    {localized(a.category, f.locale)} · {placeWord(a.place)} · {localized(a.competition, f.locale)} {a.seasonYear}
                  </span>
                </button>
              ))}
            </div>
          )}
          {show(errors.award) && current.length > 0 && <p className={s.formError}>{errors.award}</p>}
        </section>
      )}

      <section className={p.card}>
        <h2 className={p.cardTitle}>{t('form.name')}</h2>
        <div className={s.two}>
          <TextField label={t('form.nameEn')} value={titleEn} maxLength={60} onChange={(e) => setTitleEn(e.target.value)} error={show(errors.titleEn)} lang="en" dir="ltr" />
          <TextField label={t('form.nameAr')} value={titleAr} maxLength={60} onChange={(e) => setTitleAr(e.target.value)} optional lang="ar" dir="rtl" />
        </div>
        <div className={s.two}>
          <TextField label={`${t('form.unit')} · ${t('form.nameEn')}`} hint={t('form.unitHint')} value={unitEn} maxLength={40} onChange={(e) => setUnitEn(e.target.value)} error={show(errors.unitEn)} lang="en" dir="ltr" />
          <TextField label={`${t('form.unit')} · ${t('form.nameAr')}`} value={unitAr} maxLength={40} onChange={(e) => setUnitAr(e.target.value)} optional lang="ar" dir="rtl" />
        </div>
        {kind !== 'MADE_TO_ORDER' && <TextField label={t('form.variety')} value={variety} maxLength={40} onChange={(e) => setVariety(e.target.value)} optional placeholder="Khalas" />}
      </section>

      <section className={p.card}>
        <div className={s.two}>
          <TextField label={t('form.price')} inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value.replace(/[^\d.,]/g, ''))} error={show(errors.price)} dir="ltr" />
          <TextField
            label={t('form.deposit')}
            hint={t('form.depositHint')}
            inputMode="decimal"
            value={deposit}
            onChange={(e) => setDeposit(e.target.value.replace(/[^\d.,]/g, ''))}
            error={show(errors.deposit)}
            dir="ltr"
          />
        </div>
        <div className={s.two}>
          <TextField label={t('form.capacity')} inputMode="numeric" value={capacity} onChange={(e) => setCapacity(e.target.value.replace(/\D/g, ''))} error={show(errors.capacity)} dir="ltr" />
          <TextField label={t('form.maxPer')} inputMode="numeric" value={maxPer} onChange={(e) => setMaxPer(e.target.value.replace(/\D/g, ''))} dir="ltr" />
        </div>
      </section>

      <section className={p.card}>
        <h2 className={p.cardTitle}>{t('form.when')}</h2>
        <div className={s.two}>
          <Field label={t('form.start')} error={show(errors.window)}>
            <Input type="date" value={start} min={today} onChange={(e) => setWindow([e.target.value, end])} />
          </Field>
          <Field label={t('form.end')}>
            <Input type="date" value={end} min={start || today} onChange={(e) => setWindow([start, e.target.value])} />
          </Field>
        </div>
        {kind === 'MADE_TO_ORDER' && (
          <Field label={t('form.occasions')} error={show(errors.occasions)}>
            <div className={s.chips}>
              {OCCASIONS.map((o) => (
                <button
                  key={o}
                  type="button"
                  className={s.chip}
                  aria-pressed={occasions.includes(o)}
                  onClick={() => setOccasions((list) => (list.includes(o) ? list.filter((x) => x !== o) : [...list, o]))}
                >
                  {t(`occasion.${o}`)}
                </button>
              ))}
            </div>
          </Field>
        )}
      </section>

      {problem && <ProblemText problem={problem} />}
      <Notice tone="info">{t('simulated')}</Notice>

      <div className={p.actionBar}>
        <Button variant="primary" size="l" loading={busy} disabled={!biz.isVerified || (kind === 'CHAMPION' && current.length === 0)} onClick={() => void submit()}>
          {t('form.create')}
        </Button>
      </div>
    </div>
  );
}
