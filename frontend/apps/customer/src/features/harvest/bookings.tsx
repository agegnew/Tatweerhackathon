'use client';

// The visitor's bookings: a section on /orders and the booking page /bookings/[bookingId].
// The page follows the booking through its season: a timeline, the deposit and what is left to pay, who gets the
// Bishara baskets, the Tanbeet care calendar (with Ask Liwa and a calendar file), the made-to-order piece's halfway
// photo and maker credit, and the July invitation back to Liwa.
import Link from 'next/link';
import { use, useState } from 'react';
import { useFormat, useLocale, useT } from '@liwa/i18n';
import { api, errorMessage } from '@/core/api';
import { useSession } from '@/core/session';
import { ICON_FLIP_RTL, IconCalendar, IconCheck, IconChevronRight, IconMic, IconPin, IconStore } from '@/core/ui/icons';
import { ConfirmSheet } from '@/core/ui/sheet';
import u from '@/core/ui/ui.module.css';
import { useApi } from '@/core/use-api';
import { BackLink, ErrorNote, Skeletons } from '@/features/discovery';
import { FollowButton } from '@/features/following';
import { useGuide } from '@/features/guide';
import { KindArt, KindMark } from './art';
import { harvestCopy } from './copy';
import { activeBooking, bookingsChanged, careDates, nextCareStep, useMyBookings } from './data';
import { buildIcs, downloadIcs } from './ics';
import { useWindowLabel } from './offer-card';
import { CARE_STEPS, localized, type CareStep, type SeasonBooking } from './types';
import s from './harvest.module.css';

function useStatusText() {
  const t = useT(harvestCopy);
  return (b: SeasonBooking) => (b.status === 'READY' ? t(`status.READY.${b.offer.kind}`) : t(`status.${b.status}`));
}

function statusTone(b: SeasonBooking): string {
  if (b.status === 'READY') return s.toneReady;
  if (b.status === 'DELIVERED') return s.toneDone;
  if (b.status === 'CANCELLED' || b.status === 'DECLINED') return s.toneOff;
  return s.toneWait;
}

export function BookingRow({ booking }: { booking: SeasonBooking }) {
  const t = useT(harvestCopy);
  const f = useFormat();
  const { locale } = useLocale();
  const status = useStatusText();
  const windowLabel = useWindowLabel();
  const when = booking.dueDate ? f.date(booking.dueDate, 'short') : windowLabel(booking.offer.windowStart, booking.offer.windowEnd);
  return (
    <Link href={`/bookings/${booking.id}`} className={s.bookingRow}>
      <KindMark kind={booking.offer.kind} />
      <span className={s.bookingRowText}>
        <span className={s.bookingRowTitle}>{localized(booking.offer.title, locale)}</span>
        <span className={`${u.caption} ${u.muted}`}>
          {localized(booking.offer.business.name, locale)} · {when}
        </span>
      </span>
      <span className={s.bookingRowSide}>
        <span className={`${s.status} ${statusTone(booking)}`}>{status(booking)}</span>
        <span className={`${u.caption} ${u.muted}`}>{t('card.now', { amount: f.money(booking.depositMinor) })}</span>
      </span>
      <IconChevronRight size={18} className={ICON_FLIP_RTL} />
    </Link>
  );
}

/** "Booked ahead" on /orders: active bookings first. Nothing when the visitor has none. */
export function MyBookingsSection() {
  const t = useT(harvestCopy);
  const all = useMyBookings().data?.data ?? [];
  if (all.length === 0) return null;
  const sorted = [...all].sort((a, b) => Number(activeBooking(b)) - Number(activeBooking(a)));
  return (
    <section aria-labelledby="booked-ahead" className={s.ordersSection}>
      <h2 id="booked-ahead" className={u.h3}>
        {t('booking.orders')}
      </h2>
      <ul className={s.bookingList}>
        {sorted.slice(0, 6).map((b) => (
          <li key={b.id}>
            <BookingRow booking={b} />
          </li>
        ))}
      </ul>
    </section>
  );
}

interface Step {
  key: string;
  label: string;
  at: string | null;
  done: boolean;
}

function useSteps() {
  const t = useT(harvestCopy);
  return (b: SeasonBooking): Step[] => {
    const delivered = b.status === 'DELIVERED';
    const ready = b.status === 'READY' || delivered;
    if (b.offer.kind === 'MADE_TO_ORDER') {
      const accepted = b.status === 'ACCEPTED' || ready;
      return [
        { key: 'ordered', label: t('steps.ordered'), at: b.depositPaidAt, done: true },
        { key: 'accepted', label: t('steps.accepted'), at: b.acceptedAt, done: accepted },
        { key: 'halfway', label: t('steps.halfway'), at: b.progress?.at ?? null, done: !!b.progress || ready },
        { key: 'ready', label: t('steps.ready'), at: b.readyAt, done: ready },
        { key: 'delivered', label: t('steps.delivered'), at: b.deliveredAt, done: delivered },
      ];
    }
    const middle = b.offer.kind === 'BISHARA' ? t('steps.picked') : b.offer.kind === 'TANBEET' ? t('steps.sent') : t('steps.packed');
    return [
      { key: 'booked', label: t('steps.booked'), at: b.depositPaidAt, done: true },
      { key: 'ready', label: middle, at: b.offer.kind === 'BISHARA' && b.offer.pickedOn ? b.offer.pickedOn : b.readyAt, done: ready },
      { key: 'delivered', label: t('steps.delivered'), at: b.deliveredAt, done: delivered },
    ];
  };
}

export function BookingPage({ params }: { params: Promise<{ bookingId: string }> }) {
  const { bookingId } = use(params);
  const t = useT(harvestCopy);
  const f = useFormat();
  const { locale } = useLocale();
  const { me, checking } = useSession();
  const res = useApi<{ data: SeasonBooking }>(me ? `/me/season-bookings/${bookingId}` : null);
  const [local, setLocal] = useState<SeasonBooking | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelError, setCancelError] = useState('');
  const status = useStatusText();
  const steps = useSteps();
  const windowLabel = useWindowLabel();
  const b = local && local.id === bookingId ? local : res.data?.data;

  if (!checking && !me) {
    return (
      <div className={`${u.narrow} ${u.stack}`}>
        <BackLink href="/orders" label={t('booking.back')} />
        <Link className={`${u.btn} ${u.btnBlock}`} href={`/sign-in?next=${encodeURIComponent(`/bookings/${bookingId}`)}`}>
          {t('sheet.signIn')}
        </Link>
      </div>
    );
  }
  if (res.error && !b) {
    return (
      <div className={`${u.narrow} ${u.stack}`}>
        <BackLink href="/orders" label={t('booking.back')} />
        <ErrorNote error={res.error} title={t('booking.notFound')} onRetry={res.reload} />
      </div>
    );
  }
  if (!b) {
    return (
      <div className={`${u.narrow} ${u.stack}`}>
        <Skeletons heights={[220, 120, 160]} />
      </div>
    );
  }

  const kind = b.offer.kind;
  const shop = localized(b.offer.business.name, locale);
  const closed = b.status === 'CANCELLED' || b.status === 'DECLINED';
  const forYou = b.quantity - b.recipients.length;
  const list = steps(b);
  const current = closed ? -1 : list.findIndex((x) => !x.done);

  async function cancel() {
    setCancelError('');
    try {
      const r = await api.post<{ data: SeasonBooking }>(`/me/season-bookings/${b!.id}/cancel`);
      setLocal(r.data);
      setCancelOpen(false);
      bookingsChanged();
    } catch (err) {
      setCancelError(errorMessage(err));
      throw err;
    }
  }

  return (
    <div className={`${u.narrow} ${s.bookingPage}`}>
      <BackLink href="/orders" label={t('booking.back')} />

      <header className={s.ticket}>
        <span className={s.ticketArt}>
          <KindArt kind={kind} className={s.ticketArtSvg} />
        </span>
        <div className={s.ticketBody}>
          <span className={`${s.status} ${statusTone(b)}`}>{status(b)}</span>
          <h1 className={s.ticketTitle}>{localized(b.offer.title, locale)}</h1>
          <Link href={`/businesses/${b.businessId}`} className={s.ticketShop}>
            <IconStore size={16} />
            {shop}
          </Link>
          <div className={s.ticketFacts}>
            <span>
              <IconCalendar size={15} />
              {b.dueDate ? t('booking.neededBy', { date: f.date(b.dueDate, 'medium') }) : `${t(`when.${kind}`)} ${windowLabel(b.offer.windowStart, b.offer.windowEnd)}`}
            </span>
            <span className={s.ticketRef}>{t('sheet.ref', { ref: b.reference })}</span>
          </div>
        </div>
      </header>

      {!closed && (
        <ol className={s.timeline} aria-label={t('booking.orders')}>
          {list.map((step, i) => (
            <li key={step.key} className={`${s.tlStep} ${step.done ? s.tlDone : ''} ${i === current ? s.tlNow : ''}`}>
              <span className={s.tlDot} aria-hidden="true">
                {step.done && <IconCheck size={14} />}
              </span>
              <span className={s.tlLabel}>{step.label}</span>
              {step.done && step.at && <span className={s.tlAt}>{f.date(step.at, 'short')}</span>}
            </li>
          ))}
        </ol>
      )}

      <section className={`${u.card} ${u.cardPad} ${s.money}`}>
        <div className={s.sumRow}>
          <span>
            {b.quantity} × {localized(b.offer.unit, locale)}
          </span>
          <span className={u.tabular}>{f.money(b.totalMinor)}</span>
        </div>
        <div className={s.sumRow}>
          <span>
            {t('booking.deposit')} · {t(`method.${b.paymentMethod}`)}
          </span>
          <span className={u.tabular}>{f.money(b.depositMinor)}</span>
        </div>
        {closed ? (
          <div className={`${s.sumRow} ${s.sumStrong}`}>
            <span>{t('booking.refunded')}</span>
            <span className={u.tabular}>{f.money(b.refundedMinor)}</span>
          </div>
        ) : (
          <div className={`${s.sumRow} ${s.sumStrong}`}>
            <span>{t('booking.balance')}</span>
            <span className={u.tabular}>{b.status === 'DELIVERED' ? f.money(0) : f.money(b.balanceMinor)}</span>
          </div>
        )}
      </section>

      {(b.recipients.length > 0 || (kind === 'BISHARA' && forYou > 0)) && (
        <section className={s.block}>
          <h2 className={u.h3}>{t('booking.goingTo')}</h2>
          <ul className={s.recipients}>
            {b.recipients.map((r, i) => (
              <li key={i} className={s.recipient}>
                <span className={s.recipientAvatar} aria-hidden="true">
                  {r.name.trim().charAt(0).toUpperCase()}
                </span>
                <span className={s.recipientText}>
                  <strong>{r.name}</strong>
                  <span className={`${u.caption} ${u.muted}`}>
                    <IconPin size={13} /> {t(`city.${r.city}`)}
                    {r.phoneLast4 ? ` · •••${r.phoneLast4}` : ''}
                  </span>
                </span>
              </li>
            ))}
            {forYou > 0 && (
              <li className={s.recipient}>
                <span className={s.recipientAvatar} aria-hidden="true">
                  ★
                </span>
                <span className={s.recipientText}>
                  <strong>
                    {t('booking.you')}
                    {forYou > 1 ? ` × ${forYou}` : ''}
                  </strong>
                </span>
              </li>
            )}
          </ul>
          {kind === 'BISHARA' && (
            <div className={s.giftCard}>
              <span className={s.giftArt}>
                <KindArt kind="BISHARA" className={s.giftArtSvg} />
              </span>
              <span className={s.giftText}>
                <span className={s.giftLine}>{t('sheet.giftLine', { farm: shop })}</span>
                {b.offer.pickedOn && <span className={`${u.caption} ${u.muted}`}>{f.date(b.offer.pickedOn, 'long')}</span>}
                {b.giftMessage && <span className={s.giftMessage}>“{b.giftMessage}”</span>}
                <span className={s.giftFrom}>{me?.displayName ? t('sheet.giftFrom', { name: me.displayName.split(' ')[0] }) : t('sheet.giftFromYou')}</span>
              </span>
            </div>
          )}
        </section>
      )}

      {kind === 'TANBEET' && !closed && <CareCalendar booking={b} onChange={setLocal} />}

      {kind === 'MADE_TO_ORDER' && <MadeToOrderDetails booking={b} />}

      {kind !== 'MADE_TO_ORDER' && !closed && (
        <section className={s.invite}>
          <span className={s.inviteText}>
            <strong>{t('booking.july')}</strong>
            <span>{t('booking.julyLine')}</span>
          </span>
          <FollowButton businessId={b.businessId} businessName={shop} variant="secondary" newsSource="customer-web/booking" />
        </section>
      )}

      {b.status === 'BOOKED' && (
        <button type="button" className={`${u.textButton} ${s.cancel}`} onClick={() => setCancelOpen(true)}>
          {t('booking.cancel')}
        </button>
      )}
      <ConfirmSheet
        open={cancelOpen}
        onClose={() => setCancelOpen(false)}
        title={t('booking.cancelTitle')}
        body={t('booking.cancelBody', { amount: f.money(b.depositMinor) })}
        confirmLabel={t('booking.cancel')}
        cancelLabel={t('booking.keep')}
        tone="danger"
        onConfirm={cancel}
      >
        {cancelError && <p className={s.formError}>{cancelError}</p>}
      </ConfirmSheet>
    </div>
  );
}

function MadeToOrderDetails({ booking: b }: { booking: SeasonBooking }) {
  const t = useT(harvestCopy);
  return (
    <section className={s.block}>
      <dl className={s.facts}>
        {b.occasion && (
          <div>
            <dt>{t('sheet.occasion')}</dt>
            <dd>{t(`occasion.${b.occasion}`)}</dd>
          </div>
        )}
        {b.madeBy && (
          <div>
            <dt>{t('booking.madeBy')}</dt>
            <dd>{b.madeBy}</dd>
          </div>
        )}
        {b.note && (
          <div>
            <dt>{t('booking.yourWishes')}</dt>
            <dd>{b.note}</dd>
          </div>
        )}
        {b.makerNote && (
          <div>
            <dt>{t('booking.makerNote')}</dt>
            <dd>{b.makerNote}</dd>
          </div>
        )}
      </dl>
      {b.progress && (
        <figure className={s.progress}>
          {/* eslint-disable-next-line @next/next/no-img-element -- the maker's own photo */}
          <img src={b.progress.photoUrl} alt={t('booking.halfway')} className={s.progressImg} />
          <figcaption>
            <strong>{t('booking.halfway')}</strong>
            {b.progress.note && <span>{b.progress.note}</span>}
          </figcaption>
        </figure>
      )}
    </section>
  );
}

function CareCalendar({ booking: b, onChange }: { booking: SeasonBooking; onChange: (b: SeasonBooking) => void }) {
  const t = useT(harvestCopy);
  const f = useFormat();
  const { locale } = useLocale();
  const guide = useGuide();
  const [busy, setBusy] = useState<CareStep | null>(null);
  const [error, setError] = useState('');
  const dates = careDates(b.offer);
  const next = nextCareStep(b.careDone);

  async function toggle(step: CareStep, done: boolean) {
    setBusy(step);
    setError('');
    try {
      const r = await api.put<{ data: SeasonBooking }>(`/me/season-bookings/${b.id}/care`, { step, done });
      onChange(r.data);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  function addToCalendar() {
    const shop = localized(b.offer.business.name, locale);
    const ics = buildIcs(
      `${t('care.title')} · ${shop}`,
      CARE_STEPS.map((step) => ({
        uid: `${b.id}-${step}`,
        title: `${t(`care.step.${step}.name`)} · Liwa`,
        description: t(`care.step.${step}.tip`),
        start: dates[step].start,
        end: dates[step].end,
      })),
    );
    downloadIcs(`tanbeet-${b.reference}.ics`, ics);
  }

  return (
    <section className={s.block} aria-labelledby="care-title">
      <div className={u.spread}>
        <h2 id="care-title" className={u.h3}>
          {t('care.title')}
        </h2>
        <span className={`${u.caption} ${u.muted}`}>
          {b.careDone.length}/{CARE_STEPS.length}
        </span>
      </div>
      <div className={s.careBar} aria-hidden="true">
        <span style={{ width: `${(b.careDone.length / CARE_STEPS.length) * 100}%` }} />
      </div>
      <ul className={s.care}>
        {CARE_STEPS.map((step) => {
          const done = b.careDone.includes(step);
          const d = dates[step];
          return (
            <li key={step} className={`${s.careStep} ${done ? s.careDone : ''} ${step === next ? s.careNext : ''}`}>
              <button
                type="button"
                className={s.careCheck}
                role="checkbox"
                aria-checked={done}
                aria-label={t(`care.step.${step}.name`)}
                disabled={busy !== null}
                onClick={() => void toggle(step, !done)}
              >
                {done ? <IconCheck size={16} /> : null}
              </button>
              <span className={s.careText}>
                <span className={s.careName}>{t(`care.step.${step}.name`)}</span>
                <span className={`${u.caption} ${u.muted}`}>
                  {t(`care.step.${step}.when`)} · {f.date(d.start, 'short')}
                </span>
                {step === next && <span className={s.careTip}>{t(`care.step.${step}.tip`)}</span>}
              </span>
            </li>
          );
        })}
      </ul>
      {error && <p className={s.formError}>{error}</p>}
      <div className={s.footRow}>
        {guide.available && (
          <button type="button" className={`${u.btn} ${u.btnSecondary}`} onClick={() => guide.open({ question: t('care.question') })}>
            <IconMic size={18} />
            {t('care.ask')}
          </button>
        )}
        <button type="button" className={`${u.btn} ${u.btnSecondary}`} onClick={addToCalendar}>
          <IconCalendar size={18} />
          {t('care.calendar')}
        </button>
      </div>
    </section>
  );
}
