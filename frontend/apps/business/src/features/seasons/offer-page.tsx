'use client';

// /business/[businessId]/seasons/[offerId]: one season offer and its bookings.
//   Bishara / Tanbeet / champion: one tap tells every customer it is ready ("First rutab picked"), then "All delivered".
//   Made to order: each order is accepted (who makes it) or declined (deposit back), gets a halfway photo, is marked
//   ready and delivered. Gift recipients show with a call button: the farm needs the number to deliver the basket.
import { use, useState } from 'react';
import { useFormat, useT } from '@liwa/i18n';
import { BackLink, Button, ConfirmSheet, EmptyState, ErrorState, Field, Input, MoneyText, Notice, PageHeader, StatusChip, toast, type Tone } from '@liwa/ui';
import { IconCalendar, IconPhone, IconTrophy } from '@liwa/ui/icons';
import { useBusiness, useBusinessQuery } from '@/core/business';
import p from '@/core/page.module.css';
import { NoAccess } from '@/core/shell/no-access';
import { FilterChips, ListSkeleton, type Problem, ProblemText, useProblem } from '@/features/engage';
import { bookingAction, deliverAll, fetchBookings, fetchOffers, localized, markOfferReady, patchOffer, todayDubai, type BookingStatus, type SeasonBooking, type SeasonOffer } from './api';
import { AcceptSheet, DeclineSheet, PhotoSheet } from './booking-sheets';
import { seasonsCopy } from './copy';
import { useErrorWords } from './errors';
import { KindMark } from './kind-mark';
import { usePlaceWord } from './place';
import { OFFER_TONE } from './seasons-page';
import s from './seasons.module.css';

const BOOKING_TONE: Record<BookingStatus, Tone> = {
  BOOKED: 'pending',
  ACCEPTED: 'info',
  READY: 'success',
  DELIVERED: 'neutral',
  CANCELLED: 'ended',
  DECLINED: 'ended',
};
type Filter = 'ALL' | BookingStatus;

export function OfferPage({ params }: { params: Promise<{ businessId: string; offerId: string }> }) {
  const { offerId } = use(params);
  const t = useT(seasonsCopy);
  const f = useFormat();
  const biz = useBusiness();
  const canRead = biz.can('offers.read');
  const canManage = biz.can('offers.manage');
  const canOrders = biz.can('orders.read');
  const canFulfill = biz.can('orders.fulfill');
  const offers = useBusinessQuery(canRead ? ['seasons', 'offers'] : null, (signal) => fetchOffers(biz.businessId, signal), { refetchOnFocus: true });
  const bookings = useBusinessQuery(canOrders ? ['seasons', 'bookings', offerId] : null, (signal) => fetchBookings(biz.businessId, offerId, signal), {
    refetchOnFocus: true,
  });
  const problemOf = useProblem();
  const errorWords = useErrorWords();
  const placeWord = usePlaceWord();
  const [filter, setFilter] = useState<Filter>('ALL');
  const [confirm, setConfirm] = useState<'ready' | 'deliverAll' | 'close' | null>(null);
  const [pickedOn, setPickedOn] = useState(() => todayDubai());
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [rowProblem, setRowProblem] = useState<Record<string, Problem | null>>({});
  const [accepting, setAccepting] = useState<SeasonBooking | null>(null);
  const [declining, setDeclining] = useState<SeasonBooking | null>(null);
  const [photo, setPhoto] = useState<SeasonBooking | null>(null);

  if (!canRead) return <NoAccess kind="section" section="seasons" />;
  const back = <BackLink href={`/${biz.businessId}/seasons`}>{t('detail.back')}</BackLink>;
  if (offers.loading && !offers.data) return <ListSkeleton label={t('loading')} count={3} height={120} />;
  if (offers.error && !offers.data) return <ErrorState error={offers.error} title={t('loadFailed')} onRetry={offers.reload} />;
  const offer = (offers.data ?? []).find((o) => o.id === offerId);
  if (!offer) {
    return (
      <div className={p.list}>
        <PageHeader title={t('detail.notFound')} back={back} />
      </div>
    );
  }

  const o: SeasonOffer = offer;
  const list = bookings.data ?? [];
  const live = list.filter((b) => b.status !== 'CANCELLED' && b.status !== 'DECLINED');
  const deposits = live.reduce((sum, b) => sum + b.depositMinor, 0);
  const due = live.filter((b) => b.status !== 'DELIVERED').reduce((sum, b) => sum + b.balanceMinor, 0);
  const filters: Filter[] = ['ALL', ...(['BOOKED', 'ACCEPTED', 'READY', 'DELIVERED', 'CANCELLED', 'DECLINED'] as const).filter((st) => list.some((b) => b.status === st))];
  const shown = filter === 'ALL' ? list : list.filter((b) => b.status === filter);
  const oneByOne = o.kind === 'MADE_TO_ORDER';
  const readyCount = list.filter((b) => b.status === 'READY').length;

  function updateOffer(next: SeasonOffer) {
    offers.setData((prev) => prev?.map((x) => (x.id === next.id ? { ...x, ...next } : x)));
  }
  function updateBooking(next: SeasonBooking) {
    bookings.setData((prev) => prev?.map((x) => (x.id === next.id ? next : x)));
    offers.reload();
  }

  async function run(key: string, fn: () => Promise<void>) {
    setBusy(key);
    setProblem(null);
    try {
      await fn();
    } catch (err) {
      setProblem(problemOf(err, errorWords));
    } finally {
      setBusy(null);
      setConfirm(null);
    }
  }

  async function onBooking(b: SeasonBooking, action: 'ready' | 'deliver') {
    setBusy(b.id);
    setRowProblem((r) => ({ ...r, [b.id]: null }));
    try {
      updateBooking(await bookingAction(biz.businessId, b.id, action));
      toast.success(action === 'ready' ? t('toast.ready') : t('toast.delivered'));
    } catch (err) {
      setRowProblem((r) => ({ ...r, [b.id]: problemOf(err, errorWords) }));
    } finally {
      setBusy(null);
    }
  }

  const headerActions = canManage ? (
    <>
      {!oneByOne && (o.status === 'OPEN' || o.status === 'PAUSED') && (
        <Button variant="green" onClick={() => setConfirm('ready')} disabled={busy !== null} iconStart={<IconCalendar size={18} />}>
          {t(`detail.markReady.${o.kind as 'BISHARA' | 'TANBEET' | 'CHAMPION'}`)}
        </Button>
      )}
      {!oneByOne && o.status === 'READY' && readyCount > 0 && canFulfill && (
        <Button variant="primary" onClick={() => setConfirm('deliverAll')} disabled={busy !== null}>
          {t('detail.deliverAll')}
        </Button>
      )}
      {(o.status === 'OPEN' || o.status === 'PAUSED') && (
        <Button
          variant="secondary"
          loading={busy === 'pause'}
          disabled={busy !== null}
          onClick={() =>
            void run('pause', async () => {
              updateOffer(await patchOffer(biz.businessId, o.id, { status: o.status === 'OPEN' ? 'PAUSED' : 'OPEN' }));
              toast.success(o.status === 'OPEN' ? t('toast.paused') : t('toast.opened'));
            })
          }
        >
          {o.status === 'OPEN' ? t('detail.pause') : t('detail.resume')}
        </Button>
      )}
      {o.status !== 'CLOSED' && (
        <Button variant="ghost" onClick={() => setConfirm('close')} disabled={busy !== null}>
          {t('detail.close')}
        </Button>
      )}
    </>
  ) : undefined;

  return (
    <div className={p.list}>
      <PageHeader
        back={back}
        title={localized(o.title, f.locale)}
        subtitle={`${t(`kind.${o.kind}`)} · ${t('window', { start: f.date(o.windowStart, 'short'), end: f.date(o.windowEnd, 'short') })}`}
        badges={<StatusChip tone={OFFER_TONE[o.status]} label={t(`status.${o.status}`)} size="s" />}
        actions={headerActions}
      />
      {o.award && (
        <span className={s.headMark}>
          <span className={s.badge}>
            <IconTrophy size={14} />
            {t('award', { category: localized(o.award.category, f.locale), place: placeWord(o.award.place), year: o.award.seasonYear })}
          </span>
        </span>
      )}
      {problem && <ProblemText problem={problem} />}

      <dl className={s.stats}>
        <div>
          <dt>{t('detail.booked')}</dt>
          <dd>
            {o.booked}
            <span className={s.statOf}> / {o.capacity}</span>
          </dd>
        </div>
        <div>
          <dt>{t('detail.deposits')}</dt>
          <dd>
            <MoneyText minor={deposits} />
          </dd>
        </div>
        <div>
          <dt>{t('detail.due')}</dt>
          <dd>
            <MoneyText minor={due} />
          </dd>
        </div>
      </dl>

      <section className={p.stack} aria-labelledby="bookings-title">
        <h2 id="bookings-title" className={p.sectionTitle}>
          {t('detail.bookings')}
        </h2>
        {!canOrders ? null : bookings.loading && !bookings.data ? (
          <ListSkeleton label={t('loading')} count={2} height={140} />
        ) : bookings.error && !bookings.data ? (
          <ErrorState error={bookings.error} title={t('loadFailed')} onRetry={bookings.reload} />
        ) : list.length === 0 ? (
          <EmptyState icon={<KindMark kind={o.kind} size={32} />} title={t('detail.noBookings')} />
        ) : (
          <>
            {filters.length > 2 && (
              <FilterChips<Filter>
                label={t('detail.filter')}
                value={filter}
                onChange={setFilter}
                options={filters.map((k) => ({
                  value: k,
                  label: k === 'ALL' ? t('detail.all') : t(`bookingStatus.${k}`),
                  count: k === 'ALL' ? list.length : list.filter((b) => b.status === k).length,
                }))}
              />
            )}
            <ul className={s.bookings}>
              {shown.map((b) => (
                <BookingCard
                  key={b.id}
                  booking={b}
                  offer={o}
                  busy={busy === b.id}
                  problem={rowProblem[b.id] ?? null}
                  canAct={canFulfill}
                  onAccept={() => setAccepting(b)}
                  onDecline={() => setDeclining(b)}
                  onPhoto={() => setPhoto(b)}
                  onReady={() => void onBooking(b, 'ready')}
                  onDeliver={() => void onBooking(b, 'deliver')}
                />
              ))}
            </ul>
          </>
        )}
        <Notice tone="info">{t('simulated')}</Notice>
      </section>

      <ConfirmSheet
        open={confirm === 'ready'}
        onClose={() => setConfirm(null)}
        title={o.kind === 'MADE_TO_ORDER' ? '' : t(`detail.readyTitle.${o.kind}`)}
        body={t('detail.readyBody')}
        confirmLabel={o.kind === 'MADE_TO_ORDER' ? '' : t(`detail.markReady.${o.kind}`)}
        tone="green"
        busy={busy === 'ready'}
        onConfirm={() =>
          run('ready', async () => {
            updateOffer(await markOfferReady(biz.businessId, o.id, o.kind === 'BISHARA' ? pickedOn : undefined));
            bookings.reload();
            toast.success(t('toast.ready'));
          })
        }
      >
        {o.kind === 'BISHARA' && (
          <Field label={t('detail.pickedOn')}>
            <Input type="date" value={pickedOn} max={todayDubai()} onChange={(e) => setPickedOn(e.target.value)} />
          </Field>
        )}
      </ConfirmSheet>
      <ConfirmSheet
        open={confirm === 'deliverAll'}
        onClose={() => setConfirm(null)}
        title={t('detail.deliverAllTitle')}
        body={t('detail.deliverAllBody')}
        confirmLabel={t('detail.deliverAll')}
        tone="green"
        busy={busy === 'deliverAll'}
        onConfirm={() =>
          run('deliverAll', async () => {
            await deliverAll(biz.businessId, o.id);
            bookings.reload();
            toast.success(t('toast.delivered'));
          })
        }
      />
      <ConfirmSheet
        open={confirm === 'close'}
        onClose={() => setConfirm(null)}
        title={t('detail.closeTitle')}
        body={t('detail.closeBody')}
        confirmLabel={t('detail.close')}
        tone="danger"
        busy={busy === 'close'}
        onConfirm={() =>
          run('close', async () => {
            updateOffer(await patchOffer(biz.businessId, o.id, { status: 'CLOSED' }));
            toast.success(t('toast.closed'));
          })
        }
      />
      <AcceptSheet booking={accepting} onClose={() => setAccepting(null)} onDone={updateBooking} />
      <DeclineSheet booking={declining} onClose={() => setDeclining(null)} onDone={updateBooking} />
      <PhotoSheet booking={photo} onClose={() => setPhoto(null)} onDone={updateBooking} />
    </div>
  );
}

function BookingCard({
  booking: b,
  offer: o,
  busy,
  problem,
  canAct,
  onAccept,
  onDecline,
  onPhoto,
  onReady,
  onDeliver,
}: {
  booking: SeasonBooking;
  offer: SeasonOffer;
  busy: boolean;
  problem: Problem | null;
  canAct: boolean;
  onAccept: () => void;
  onDecline: () => void;
  onPhoto: () => void;
  onReady: () => void;
  onDeliver: () => void;
}) {
  const t = useT(seasonsCopy);
  const f = useFormat();
  const forThem = b.quantity - b.recipients.length;
  const mto = o.kind === 'MADE_TO_ORDER';
  return (
    <li className={s.booking}>
      <div className={s.bookingTop}>
        <span className={s.bookingWho}>
          <span className={s.bookingName}>{b.customer?.displayName ?? '—'}</span>
          <span className={s.ref}>
            <bdi dir="ltr">{b.reference}</bdi> · {t('booking.qty', { n: b.quantity, unit: localized(o.unit, f.locale) })}
          </span>
        </span>
        <StatusChip tone={BOOKING_TONE[b.status]} label={t(`bookingStatus.${b.status}`)} size="s" />
      </div>

      <dl className={s.facts}>
        {b.dueDate && (
          <div>
            <dt>{t('booking.neededByLabel')}</dt>
            <dd>
              {f.date(b.dueDate, 'medium')}
              {b.occasion ? ` · ${t(`occasion.${b.occasion}`)}` : ''}
            </dd>
          </div>
        )}
        {b.note && (
          <div>
            <dt>{t('booking.wishes')}</dt>
            <dd>{b.note}</dd>
          </div>
        )}
        {b.madeBy && (
          <div>
            <dt>{t('booking.madeBy')}</dt>
            <dd>{b.madeBy}</dd>
          </div>
        )}
        {b.giftMessage && (
          <div>
            <dt>{t('booking.card')}</dt>
            <dd>“{b.giftMessage}”</dd>
          </div>
        )}
      </dl>

      {(b.recipients.length > 0 || (o.kind === 'BISHARA' && forThem > 0)) && (
        <ul className={s.people} aria-label={t('booking.giftTo')}>
          {b.recipients.map((r, i) => (
            <li key={i} className={s.person}>
              <span className={s.personText}>
                <strong>{r.name}</strong> · {t(`city.${r.city as 'ABU_DHABI'}`)}
                {r.phone ? (
                  <>
                    {' · '}
                    <bdi dir="ltr">{r.phone}</bdi>
                  </>
                ) : null}
              </span>
              {r.phone && (
                <a className={s.call} href={`tel:${r.phone.replace(/\s/g, '')}`} aria-label={t('booking.call', { name: r.name })}>
                  <IconPhone size={18} />
                </a>
              )}
            </li>
          ))}
          {o.kind === 'BISHARA' && forThem > 0 && (
            <li className={s.person}>
              <span className={s.personText}>{t('booking.forThem', { n: forThem })}</span>
            </li>
          )}
        </ul>
      )}

      {b.progress && (
        // eslint-disable-next-line @next/next/no-img-element -- the maker's own uploaded photo
        <img className={s.photo} src={b.progress.photoUrl} alt={t('booking.halfway')} />
      )}

      {problem && <ProblemText problem={problem} />}

      {canAct && (
        <div className={s.actions}>
          {mto && b.status === 'BOOKED' && (
            <>
              <Button variant="primary" size="s" onClick={onAccept} disabled={busy}>
                {t('booking.accept')}
              </Button>
              <Button variant="ghost" size="s" onClick={onDecline} disabled={busy}>
                {t('booking.decline')}
              </Button>
            </>
          )}
          {mto && b.status === 'ACCEPTED' && (
            <>
              <Button variant={b.progress ? 'secondary' : 'primary'} size="s" onClick={onPhoto} disabled={busy}>
                {b.progress ? t('booking.changePhoto') : t('booking.halfway')}
              </Button>
              <Button variant={b.progress ? 'primary' : 'secondary'} size="s" loading={busy} onClick={onReady}>
                {t('booking.ready')}
              </Button>
            </>
          )}
          {b.status === 'READY' && (
            <Button variant="green" size="s" loading={busy} onClick={onDeliver}>
              {t('booking.deliver')}
            </Button>
          )}
        </div>
      )}
    </li>
  );
}
