'use client';

// Book ahead: one bottom sheet for the four kinds.
//   Bishara       → who gets a basket (+ one for me), the card message with a live preview → pay the deposit
//   Made for you  → occasion, the date it is needed, wishes → pay the deposit
//   Tanbeet / Champion → how many → pay the deposit
// The deposit goes through the AirPay simulator (like every payment in the demo); the rest is paid on delivery.
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useFormat, useLocale, useT } from '@liwa/i18n';
import { api, ApiError, errorMessage } from '@/core/api';
import { useSession } from '@/core/session';
import { IconBag, IconCheck, IconMinus, IconPlus, IconShield, IconTrash, IconUser } from '@/core/ui/icons';
import { Sheet } from '@/core/ui/sheet';
import u from '@/core/ui/ui.module.css';
import { KindArt } from './art';
import { harvestCopy } from './copy';
import { bookingsChanged } from './data';
import { useWindowLabel } from './offer-card';
import { CITIES, localized, type City, type DepositMethod, type Occasion, type SeasonBooking, type SeasonOffer } from './types';
import s from './harvest.module.css';

interface Person {
  key: number;
  name: string;
  city: City;
  phone: string;
}

type Step = 'details' | 'pay' | 'done';

/** Approximate 2027 dates (moon sighting decides): a made-to-order piece is suggested a few days before. */
const OCCASION_DAYS: Partial<Record<Occasion, string>> = { EID_AL_FITR: '2027-03-09', EID_AL_ADHA: '2027-05-16', NATIONAL_DAY: '2027-12-02' };
const METHODS: DepositMethod[] = ['APPLE_PAY', 'GOOGLE_PAY', 'PROVIDER_CARD'];
const KNOWN_ERRORS = ['SOLD_OUT', 'TOO_MANY', 'OFFER_CLOSED', 'DUE_DATE_OUT_OF_WINDOW', 'RATE_LIMITED'] as const;

const addDays = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const todayDubai = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date());
const clampDate = (d: string, min: string, max: string) => (d < min ? min : d > max ? max : d);

function suggestDue(o: Occasion | null, min: string, maxDate: string): string {
  const day = o ? OCCASION_DAYS[o] : undefined;
  return clampDate(day ? addDays(day, -3) : min, min, maxDate);
}

function MethodGlyph({ method }: { method: DepositMethod }) {
  if (method === 'PROVIDER_CARD') {
    return (
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" aria-hidden="true">
        <rect x="3" y="5.5" width="18" height="13" rx="2.5" />
        <path d="M3 10h18M7 15h3" />
      </svg>
    );
  }
  return <IconBag size={22} />;
}

export function BookSheet({ offer, onClose }: { offer: SeasonOffer | null; onClose: () => void }) {
  // Remount per offer so every booking starts clean.
  return offer ? <BookFlow key={offer.id} offer={offer} onClose={onClose} /> : null;
}

function BookFlow({ offer, onClose }: { offer: SeasonOffer; onClose: () => void }) {
  const t = useT(harvestCopy);
  const f = useFormat();
  const { locale } = useLocale();
  const { me } = useSession();
  const router = useRouter();
  const path = usePathname();
  const windowLabel = useWindowLabel();

  const kind = offer.kind;
  const hasDetails = kind === 'BISHARA' || kind === 'MADE_TO_ORDER';
  const max = Math.max(1, Math.min(offer.maxPerBooking, offer.left));
  const shop = localized(offer.business.name, locale);

  const [step, setStep] = useState<Step>(hasDetails ? 'details' : 'pay');
  const [people, setPeople] = useState<Person[]>([{ key: 1, name: '', city: 'ABU_DHABI', phone: '' }]);
  const [forMe, setForMe] = useState(false);
  const [message, setMessage] = useState('');
  const [quantity, setQuantity] = useState(1);
  const minDue = useMemo(() => {
    const lead = addDays(todayDubai(), 14);
    return lead > offer.windowStart ? lead : offer.windowStart;
  }, [offer.windowStart]);
  const [occasion, setOccasion] = useState<Occasion | null>(offer.occasions[0] ?? null);
  const [due, setDue] = useState<string>(() => suggestDue(offer.occasions[0] ?? null, minDue, offer.windowEnd));
  const [wishes, setWishes] = useState('');
  const [method, setMethod] = useState<DepositMethod>('APPLE_PAY');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [tried, setTried] = useState(false);
  const [booking, setBooking] = useState<SeasonBooking | null>(null);
  // The Sheet must mount closed and then open (as every other sheet does): mounted already open, React's dev
  // re-run of effects closes the <dialog>, and that close event would dismiss the sheet at once.
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  // Each step starts at its top (the details step can be scrolled far down when the visitor taps Continue).
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => {
    top.current?.scrollIntoView({ block: 'start' });
  }, [step]);

  function go(next: Step) {
    setError('');
    setStep(next);
  }

  const count = kind === 'BISHARA' ? people.length + (forMe ? 1 : 0) : quantity;
  const peopleValid = people.every((p) => p.name.trim().length >= 2);
  const detailsValid = kind === 'BISHARA' ? count >= 1 && count <= max && peopleValid : kind === 'MADE_TO_ORDER' ? !!occasion && !!due : true;
  const total = offer.priceMinor * count;
  const deposit = offer.depositMinor * count;

  function setPerson(key: number, patch: Partial<Person>) {
    setPeople((list) => list.map((p) => (p.key === key ? { ...p, ...patch } : p)));
  }

  function next() {
    setTried(true);
    if (!detailsValid) return;
    go('pay');
  }

  async function pay() {
    if (busy) return;
    setBusy(true);
    setError('');
    const started = Date.now();
    try {
      const body =
        kind === 'BISHARA'
          ? {
              quantity: count,
              paymentMethod: method,
              recipients: people.map((p) => ({ name: p.name.trim(), city: p.city, ...(p.phone.trim() ? { phone: p.phone.trim() } : {}) })),
              ...(message.trim() ? { giftMessage: message.trim() } : {}),
            }
          : kind === 'MADE_TO_ORDER'
            ? { quantity: count, paymentMethod: method, occasion, dueDate: due, ...(wishes.trim() ? { note: wishes.trim() } : {}) }
            : { quantity: count, paymentMethod: method };
      const res = await api.post<{ data: SeasonBooking }>(`/season-offers/${offer.id}/bookings`, body);
      // The AirPay simulator answers at once; a short beat keeps the moment readable.
      const wait = 900 - (Date.now() - started);
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      setBooking(res.data);
      setStep('done');
      bookingsChanged();
      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) navigator.vibrate?.(18);
    } catch (err) {
      const code = err instanceof ApiError ? err.code : '';
      const known = (KNOWN_ERRORS as readonly string[]).includes(code) ? (code as (typeof KNOWN_ERRORS)[number]) : null;
      setError(known ? t(`errors.${known}`) : errorMessage(err) || t('sheet.failed'));
    } finally {
      setBusy(false);
    }
  }

  const giftName = me?.displayName?.split(' ')[0] ?? '';
  const giftCard = (
    <div className={s.giftCard} aria-hidden="true">
      <span className={s.giftArt}>
        <KindArt kind="BISHARA" className={s.giftArtSvg} />
      </span>
      <span className={s.giftText}>
        <span className={s.giftLine}>{t('sheet.giftLine', { farm: shop })}</span>
        {message.trim() && <span className={s.giftMessage}>“{message.trim()}”</span>}
        <span className={s.giftFrom}>{giftName ? t('sheet.giftFrom', { name: giftName }) : t('sheet.giftFromYou')}</span>
      </span>
    </div>
  );

  const header = (
    <div className={s.sheetHead}>
      <span className={s.sheetArt}>
        <KindArt kind={kind} className={s.sheetArtSvg} />
      </span>
      <span className={s.sheetHeadText}>
        <span className={s.sheetKind}>{t(`kind.${kind}`)}</span>
        <span className={s.sheetShop}>{shop}</span>
        <span className={s.sheetWindow}>
          {t(`when.${kind}`)} {windowLabel(offer.windowStart, offer.windowEnd)}
        </span>
      </span>
    </div>
  );

  let body: ReactNode;
  let footer: ReactNode;

  if (step === 'done' && booking) {
    body = (
      <div className={s.done}>
        <span className={s.doneCheck} aria-hidden="true">
          <IconCheck size={34} />
        </span>
        <h3 className={s.doneTitle}>{t('sheet.done')}</h3>
        <p className={s.doneRef}>{t('sheet.ref', { ref: booking.reference })}</p>
        <p className={`${u.small} ${u.muted}`}>{t('sheet.doneHint')}</p>
        {kind === 'BISHARA' && giftCard}
      </div>
    );
    footer = (
      <div className={s.footRow}>
        <button type="button" className={`${u.btn} ${u.btnSecondary}`} onClick={onClose}>
          {t('sheet.close')}
        </button>
        <button type="button" className={u.btn} onClick={() => router.push(`/bookings/${booking.id}`)}>
          {t('sheet.seeBooking')}
        </button>
      </div>
    );
  } else if (step === 'details' && kind === 'BISHARA') {
    body = (
      <div className={s.sheetBody} ref={top}>
        {header}
        <section className={s.block} aria-labelledby="who-title">
          <div className={s.blockHead}>
            <h3 id="who-title" className={u.h3}>
              {t('sheet.who')}
            </h3>
            <span className={`${u.caption} ${u.muted}`}>{t('sheet.whoHint')}</span>
          </div>
          <ul className={s.people}>
            {people.map((p, i) => {
              const bad = tried && p.name.trim().length < 2;
              return (
                <li key={p.key} className={s.person}>
                  <span className={s.personNo} aria-hidden="true">
                    {i + 1}
                  </span>
                  <div className={s.personFields}>
                    <label className={s.field}>
                      <span className={s.fieldLabel}>{t('sheet.name')}</span>
                      <input
                        className={`${u.input} ${bad ? s.inputBad : ''}`}
                        value={p.name}
                        maxLength={60}
                        autoComplete="off"
                        data-autofocus={i === 0 ? true : undefined}
                        aria-invalid={bad || undefined}
                        onChange={(e) => setPerson(p.key, { name: e.target.value })}
                      />
                    </label>
                    <div className={s.personRow}>
                      <label className={s.field}>
                        <span className={s.fieldLabel}>{t('sheet.city')}</span>
                        <select className={u.input} value={p.city} onChange={(e) => setPerson(p.key, { city: e.target.value as City })}>
                          {CITIES.map((c) => (
                            <option key={c} value={c}>
                              {t(`city.${c}`)}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className={s.field}>
                        <span className={s.fieldLabel}>{t('sheet.phone')}</span>
                        <input
                          className={u.input}
                          value={p.phone}
                          inputMode="tel"
                          autoComplete="off"
                          placeholder="+971"
                          maxLength={16}
                          dir="ltr"
                          onChange={(e) => setPerson(p.key, { phone: e.target.value.replace(/[^\d+ ]/g, '') })}
                        />
                        <span className={`${u.caption} ${u.muted}`}>{t('sheet.phoneHint')}</span>
                      </label>
                    </div>
                  </div>
                  {people.length > 1 && (
                    <button
                      type="button"
                      className={s.personRemove}
                      aria-label={t('sheet.remove', { name: p.name || String(i + 1) })}
                      onClick={() => setPeople((list) => list.filter((x) => x.key !== p.key))}
                    >
                      <IconTrash size={18} />
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
          <div className={s.peopleActions}>
            <button
              type="button"
              className={s.addPerson}
              disabled={count >= max}
              onClick={() => setPeople((list) => [...list, { key: Math.max(0, ...list.map((x) => x.key)) + 1, name: '', city: list[list.length - 1]?.city ?? 'ABU_DHABI', phone: '' }])}
            >
              <IconPlus size={18} />
              {t('sheet.addPerson')}
            </button>
            <label className={s.forMe}>
              <input type="checkbox" checked={forMe} disabled={!forMe && count >= max} onChange={(e) => setForMe(e.target.checked)} />
              <IconUser size={18} />
              {t('sheet.forMe')}
            </label>
          </div>
          {tried && !peopleValid && <p className={s.formError}>{t('sheet.nameNeeded')}</p>}
        </section>
        <section className={s.block}>
          <label className={s.field}>
            <span className={s.fieldLabel}>{t('sheet.cardMessage')}</span>
            <input className={u.input} value={message} maxLength={140} placeholder={t('sheet.cardPlaceholder')} onChange={(e) => setMessage(e.target.value)} />
          </label>
          {giftCard}
        </section>
      </div>
    );
    footer = (
      <div className={s.footStack}>
        <div className={s.footTotal}>
          <span>{t('card.now', { amount: f.money(deposit) })}</span>
          <span className={u.muted}>
            {count} × {localized(offer.unit, locale)}
          </span>
        </div>
        <button type="button" className={`${u.btn} ${u.btnBlock}`} onClick={next} disabled={count < 1}>
          {t('sheet.next')}
        </button>
      </div>
    );
  } else if (step === 'details') {
    body = (
      <div className={s.sheetBody} ref={top}>
        {header}
        <section className={s.block} aria-labelledby="occasion-title">
          <h3 id="occasion-title" className={u.h3}>
            {t('sheet.occasion')}
          </h3>
          <div className={s.choiceRow} role="radiogroup" aria-labelledby="occasion-title">
            {offer.occasions.map((o) => (
              <button
                key={o}
                type="button"
                role="radio"
                aria-checked={occasion === o}
                className={s.choice}
                onClick={() => {
                  setOccasion(o);
                  setDue(suggestDue(o, minDue, offer.windowEnd));
                }}
              >
                {t(`occasion.${o}`)}
              </button>
            ))}
          </div>
        </section>
        <section className={s.block}>
          <label className={s.field}>
            <span className={s.fieldLabel}>{t('sheet.neededBy')}</span>
            <input className={u.input} type="date" value={due} min={minDue} max={offer.windowEnd} onChange={(e) => setDue(e.target.value)} />
          </label>
          <label className={s.field}>
            <span className={s.fieldLabel}>{t('sheet.wishes')}</span>
            <textarea className={`${u.input} ${s.textarea}`} rows={2} maxLength={280} value={wishes} placeholder={t('sheet.wishesPlaceholder')} onChange={(e) => setWishes(e.target.value)} />
          </label>
        </section>
      </div>
    );
    footer = (
      <div className={s.footStack}>
        <div className={s.footTotal}>
          <span>{t('card.now', { amount: f.money(deposit) })}</span>
          <span className={u.muted}>{f.money(total)}</span>
        </div>
        <button type="button" className={`${u.btn} ${u.btnBlock}`} onClick={next} disabled={!detailsValid}>
          {t('sheet.next')}
        </button>
      </div>
    );
  } else {
    body = (
      <div className={s.sheetBody} ref={top}>
        {header}
        {!hasDetails && (
          <section className={s.block}>
            <div className={u.spread}>
              <h3 className={u.h3}>{t('sheet.howMany')}</h3>
              <div className={s.qty} role="group" aria-label={t('sheet.howMany')}>
                <button type="button" aria-label="−" disabled={quantity <= 1} onClick={() => setQuantity((q) => Math.max(1, q - 1))}>
                  <IconMinus size={18} />
                </button>
                <output aria-live="polite">{quantity}</output>
                <button type="button" aria-label="+" disabled={quantity >= max} onClick={() => setQuantity((q) => Math.min(max, q + 1))}>
                  <IconPlus size={18} />
                </button>
              </div>
            </div>
            <span className={`${u.caption} ${u.muted}`}>{localized(offer.unit, locale)}</span>
          </section>
        )}
        <section className={s.summary}>
          <div className={s.sumRow}>
            <span>
              {count} × {localized(offer.title, locale)}
            </span>
            <span className={u.tabular}>{f.money(total)}</span>
          </div>
          <div className={`${s.sumRow} ${s.sumStrong}`}>
            <span>{t('sheet.depositNow')}</span>
            <span className={u.tabular}>{f.money(deposit)}</span>
          </div>
          <div className={`${s.sumRow} ${u.muted}`}>
            <span>{t('sheet.onDelivery')}</span>
            <span className={u.tabular}>{f.money(total - deposit)}</span>
          </div>
        </section>
        <fieldset className={s.methods} disabled={busy}>
          <legend className={s.fieldLabel}>{t('sheet.payWith')}</legend>
          {METHODS.map((m) => (
            <label key={m} className={s.method}>
              <input type="radio" name="deposit-method" value={m} checked={method === m} onChange={() => setMethod(m)} />
              <span className={s.methodIcon}>
                <MethodGlyph method={m} />
              </span>
              <span className={s.methodName}>{t(`method.${m}`)}</span>
              <span className={s.radio} aria-hidden="true" />
            </label>
          ))}
        </fieldset>
        <ul className={s.assure}>
          <li>
            <IconShield size={16} />
            {t('sheet.refund')}
          </li>
          <li>
            <IconCheck size={16} />
            {t('sheet.simulated')}
          </li>
        </ul>
        {error && (
          <p className={s.formError} role="alert">
            {error}
          </p>
        )}
      </div>
    );
    footer = me ? (
      <div className={s.footRow}>
        {hasDetails && (
          <button type="button" className={`${u.btn} ${u.btnSecondary}`} onClick={() => go('details')} disabled={busy}>
            {t('sheet.back')}
          </button>
        )}
        <button type="button" className={`${u.btn} ${s.payBtn}`} onClick={() => void pay()} disabled={busy} aria-busy={busy || undefined}>
          {busy ? <span className={s.spinner} aria-hidden="true" /> : null}
          {busy ? t('sheet.paying') : t('sheet.pay', { amount: f.money(deposit) })}
        </button>
      </div>
    ) : (
      <Link className={`${u.btn} ${u.btnBlock}`} href={`/sign-in?next=${encodeURIComponent(path || '/harvest')}`}>
        {t('sheet.signIn')}
      </Link>
    );
  }

  return (
    <Sheet open={shown} onClose={onClose} title={localized(offer.title, locale)} footer={footer} dismissible={!busy} variant="side" className={s.sheet}>
      {body}
    </Sheet>
  );
}
