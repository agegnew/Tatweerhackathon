'use client';

// /events/[eventId]: one Return to Liwa event. Times always say "UAE time". Cancelled and ended events stay readable
// with a plain banner and lose their actions (calendar, booking, report). "Add to calendar" is a file made here: no
// server call, no consent. The only server-side "reminder" is the region's news opt-in, which starts off.
import Link from 'next/link';
import { use, useMemo } from 'react';
import { LocalizedText, useFormat, useLocale, useT } from '@liwa/i18n';
import { ApiError, type Page } from '@/core/api';
import { businessArabic, photoUrl } from '@/core/photos';
import { ICON_FLIP_RTL, IconCalendar, IconChevronRight, IconClock, IconExternal, IconInfo, IconNavigate, IconPin, IconTag } from '@/core/ui/icons';
import { demoText } from '@/core/demo-text';
import u from '@/core/ui/ui.module.css';
import { useApi } from '@/core/use-api';
import {
  BackLink,
  businessImage,
  clockTime,
  directionsUrl,
  ErrorNote,
  fullDate,
  liwaDay,
  localName,
  Skeletons,
  StickyBar,
  timeRange,
  useLocationIndex,
  useMinuteClock,
  useToast,
  type Branch,
  type Business,
} from '@/features/discovery';
import { FollowButton } from '@/features/following';
import { LiwaMap } from '@/features/map';
import { StoreOffers } from '@/features/offers';
import { ReportButton } from '@/features/reports';
import { eventsCopy } from './copy';
import { RegionNewsCard } from './events-page';
import { downloadIcs, eventIcs } from './ics';
import type { LiwaEvent } from './types';
import ev from './events.module.css';

export function EventPage({ params }: { params: Promise<{ eventId: string }> }) {
  const { eventId } = use(params);
  const t = useT(eventsCopy);
  const f = useFormat();
  const { locale } = useLocale();
  const now = useMinuteClock();
  const [toast, showToast] = useToast();
  const res = useApi<{ data: LiwaEvent }>(`/events/${encodeURIComponent(eventId)}`);
  const event = res.data?.data;
  const { region, byBusiness, byBranch, loading: locationsLoading } = useLocationIndex();

  // Where: the event's own address + coordinates, else its branch pin, else the organizer's branches by id.
  const pin = event?.branchId ? byBranch.get(event.branchId) : undefined;
  const needBranches = Boolean(event && !event.coordinates && event.branchId && event.businessId && !pin && !locationsLoading);
  const branches = useApi<Page<Branch>>(needBranches && event?.businessId ? `/businesses/${event.businessId}/branches` : null);
  const branch = pin?.branch ?? branches.data?.data.find((b) => b.id === event?.branchId);
  const coordinates = event?.coordinates ?? branch?.coordinates;
  const address = demoText(event?.publicAddress ?? branch?.publicAddress, locale) || undefined;

  // Who: the organizer as the map knows it, else the public business read (only when it has no pin).
  const organizerPin = event?.businessId ? byBusiness.get(event.businessId)?.business : undefined;
  const organizerRead = useApi<{ data: Business }>(event?.businessId && !organizerPin && !locationsLoading ? `/businesses/${event.businessId}` : null);
  const organizer: Business | undefined = organizerPin ?? organizerRead.data?.data;
  const organizerName = organizer ? localName(organizer.name, locale) : '';

  const pinPhoto = organizer ? businessImage(organizer, 'sm') : photoUrl('dunes', 'sm');
  const pins = useMemo(
    () =>
      coordinates ? [{ id: event?.id ?? 'event', lat: coordinates.latitude, lng: coordinates.longitude, title: localName(event?.title, locale), photo: pinPhoto }] : [],
    [coordinates, event?.id, event?.title, locale, pinPhoto],
  );

  if (res.error) {
    const missing = res.error instanceof ApiError && res.error.status === 404;
    return (
      <div className={ev.page}>
        <BackLink href="/events" label={t('detail.back')} />
        {missing ? (
          <div className={ev.empty}>
            <span className={ev.emptyIcon} aria-hidden="true">
              <IconCalendar size={26} />
            </span>
            <h1 className={u.title}>{t('detail.notFoundTitle')}</h1>
            <p className={u.muted}>{t('detail.notFoundBody')}</p>
            <Link className={u.btn} href="/events">
              {t('detail.seeUpcoming')}
            </Link>
          </div>
        ) : (
          <>
            <h1 className={u.title}>{t('detail.loadFailed')}</h1>
            <ErrorNote error={res.error} onRetry={res.reload} />
          </>
        )}
      </div>
    );
  }

  if (!event || now === null) {
    return (
      <div className={ev.page}>
        <BackLink href="/events" label={t('detail.back')} />
        <Skeletons heights={[40, 22, 22, 180, 52]} label={t('detail.loading')} radius={14} />
      </div>
    );
  }

  const start = Date.parse(event.startsAt);
  const end = Date.parse(event.endsAt);
  const cancelled = event.status === 'CANCELLED';
  const over = !cancelled && (event.status === 'ENDED' || end <= now);
  const happening = event.status === 'PUBLISHED' && start <= now && now < end;
  const active = !cancelled && !over;
  const sameDay = liwaDay(event.startsAt) === liwaDay(event.endsAt);
  const price = event.priceMinor === undefined ? '' : event.priceMinor === 0 ? t('free') : f.money(event.priceMinor);
  const arabicName = organizer && locale === 'en' ? businessArabic(organizer) : '';

  const addToCalendar = () => {
    const url = `${window.location.origin}/events/${event.id}`;
    const ics = eventIcs(
      {
        id: event.id,
        title: localName(event.title, locale),
        description: localName(event.description, locale),
        startsAt: event.startsAt,
        endsAt: event.endsAt,
        place: [organizerName, address].filter(Boolean).join(', '),
        url,
      },
      new Date(),
    );
    downloadIcs(ics, `liwa-event-${liwaDay(event.startsAt)}.ics`);
    showToast(t('detail.calendarSaved'));
  };

  return (
    <div className={ev.detail}>
      <div className={ev.detailMain}>
        <BackLink href="/events" label={t('detail.back')} />

        {cancelled && (
          <p className={`${u.error} ${ev.banner}`} role="status">
            <IconInfo size={18} />
            {t('detail.cancelled')}
          </p>
        )}
        {over && (
          <p className={`${u.notice} ${ev.banner}`} role="status">
            <IconInfo size={18} />
            {t('detail.over')}
          </p>
        )}
        {happening && (
          <span className={`${u.pill} ${u.pillGreen} ${ev.happening}`}>
            <span className={u.openDot} />
            {t('detail.happening')}
          </span>
        )}

        <header className={ev.titleBlock}>
          <h1 className={u.title}>
            <LocalizedText value={event.title} />
          </h1>
          {locale === 'en' && event.title.ar && (
            <p className={`${u.arabic} ${ev.arabicTitle}`} lang="ar">
              {event.title.ar}
            </p>
          )}
        </header>

        <dl className={ev.facts}>
          <div className={ev.fact}>
            <dt>
              <IconClock size={18} />
              <span className={u.srOnly}>{t('detail.when')}</span>
            </dt>
            <dd>
              {sameDay ? (
                <>
                  <span>{fullDate(event.startsAt, locale)}</span>
                  <span className={u.muted}>
                    {timeRange(event.startsAt, event.endsAt, locale)} {f.zoneLabel}
                  </span>
                </>
              ) : (
                <>
                  <span>{t('detail.fromTo', { start: `${fullDate(event.startsAt, locale)}, ${clockTime(event.startsAt, locale)}` })}</span>
                  <span>{t('detail.until', { end: `${fullDate(event.endsAt, locale)}, ${clockTime(event.endsAt, locale)}` })}</span>
                  <span className={u.muted}>{f.zoneLabel}</span>
                </>
              )}
            </dd>
          </div>
          <div className={ev.fact}>
            <dt>
              <IconPin size={18} />
              <span className={u.srOnly}>{t('detail.where')}</span>
            </dt>
            <dd>
              {organizerName && event.businessId && <span>{organizerName}</span>}
              <span className={organizerName ? u.muted : undefined}>{address ?? (locationsLoading || branches.loading ? '' : t('placeTba'))}</span>
            </dd>
          </div>
          {price && (
            <div className={ev.fact}>
              <dt>
                <IconTag size={18} />
                <span className={u.srOnly}>{t('detail.price')}</span>
              </dt>
              <dd>
                <span className={event.priceMinor === 0 ? u.green : undefined}>{price}</span>
              </dd>
            </div>
          )}
        </dl>

        {coordinates && (
          <div className={ev.mapCard}>
            <div className={ev.miniMap}>
              <LiwaMap places={pins} interactive={false} label={t('detail.mapOf', { place: localName(event.title, locale) })} />
            </div>
            <a
              className={`${u.btn} ${u.btnSecondary} ${ev.directions}`}
              href={directionsUrl(coordinates.latitude, coordinates.longitude)}
              target="_blank"
              rel="noreferrer"
            >
              <IconNavigate size={18} />
              {t('detail.directions')}
            </a>
          </div>
        )}

        {active && (
          <StickyBar>
            <button type="button" className={`${u.btn} ${u.btnBlock}`} onClick={addToCalendar}>
              <IconCalendar size={20} />
              {t('detail.addToCalendar')}
            </button>
            <span className={`${u.hint} ${ev.barHint}`}>{t('detail.calendarHint')}</span>
          </StickyBar>
        )}

        {active && event.bookingUrl && (
          <div className={ev.booking}>
            <a className={`${u.btn} ${u.btnSecondary} ${u.btnBlock}`} href={event.bookingUrl} target="_blank" rel="noopener noreferrer">
              {t('detail.book')}
              <IconExternal size={18} />
            </a>
            <span className={u.hint}>{t('detail.bookHint')}</span>
          </div>
        )}

        {localName(event.description, locale) && (
          <section className={ev.section} aria-labelledby="event-about">
            <h2 id="event-about" className={u.h2}>
              {t('detail.about')}
            </h2>
            <LocalizedText value={event.description} as="p" className={ev.description} />
          </section>
        )}
      </div>

      <aside className={ev.detailSide}>
        {event.businessId ? (
          <section className={`${u.card} ${u.cardPad}`} aria-labelledby="event-host">
            <h2 id="event-host" className={`${u.caption} ${u.muted} ${ev.eyebrow}`}>
              {t('detail.hostedBy')}
            </h2>
            {organizer ? (
              <div className={ev.host}>
                <Link href={`/businesses/${event.businessId}`} className={ev.hostLink}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- merchant cover/logo or a placeholder photo */}
                  <img className={ev.hostPhoto} src={businessImage(organizer, 'sm')} alt="" loading="lazy" />
                  <span className={ev.hostText}>
                    <span className={ev.hostName}>{organizerName}</span>
                    {arabicName && (
                      <span className={`${u.arabic} ${u.muted} ${u.small}`} lang="ar">
                        {arabicName}
                      </span>
                    )}
                    <span className={`${u.small} ${ev.hostVisit}`}>{t('detail.visitStore')}</span>
                  </span>
                  <IconChevronRight size={18} className={ICON_FLIP_RTL} />
                </Link>
                <FollowButton businessId={event.businessId} businessName={organizerName} variant="compact" newsSource="customer-web/event" />
              </div>
            ) : (
              <div className={u.skeleton} style={{ height: 64 }} aria-hidden="true" />
            )}
            {organizer && <StoreOffers businessId={event.businessId} shopName={organizerName} variant="organizer" />}
          </section>
        ) : (
          <p className={`${u.notice} ${ev.community}`}>
            <IconInfo size={18} />
            {region ? t('detail.announcedBy', { region: localName(region.name, locale) }) : t('detail.announcedByLiwa')}
          </p>
        )}

        {region && <RegionNewsCard regionId={region.id} regionName={localName(region.name, locale)} />}

        {event.status === 'PUBLISHED' && active && (
          <div className={ev.report}>
            <ReportButton resourceType="EVENT" resourceId={event.id} />
          </div>
        )}
      </aside>
      {toast}
    </div>
  );
}
