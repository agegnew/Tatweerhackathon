'use client';

// A route the guide planned (server data only: a normal route preview). "Show on map" hands it to Plan my day,
// "Save" keeps it on the account (POST /v1/me/routes), and a guest signs in first and saves it there.
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { useFormat, useT } from '@liwa/i18n';
import { api, ApiError, newIdempotencyKey } from '@/core/api';
import { useSession } from '@/core/session';
import { useNow } from '@/core/use-countdown';
import { IconCar, IconCheck, IconPassport, IconRoute, IconWalk } from '@/core/ui/icons';
import u from '@/core/ui/ui.module.css';
import type { Location } from '@/features/discovery';
import { guideCopy, type GuideT } from './copy';
import { dirFor, placeNames } from './format';
import s from './guide.module.css';
import { centreOf, handOffPlan, isPreviewExpired, isWalkingRoute, LIWA_CENTRE, type PlanStart } from './route-plan';
import type { Coordinates, GuideLocale, GuidePlaceCard, RoutePreview } from './types';

/** Routes saved in this page load: reopening the panel keeps showing "Saved". */
const savedPreviews = new Set<string>();

interface Props {
  route: RoutePreview;
  /** The answer that carried the route (its text becomes the plan's summary on the map). */
  answerText: string;
  answerLocale: GuideLocale;
  places: GuidePlaceCard[];
  locations: Location[] | undefined;
  /** Coordinates when the visitor chose "Use my location" for this chat. */
  myPosition: Coordinates | undefined;
  /** Closes the guide before navigating. */
  onLeave: () => void;
}

type SaveState = { status: 'idle' | 'saving' | 'saved' } | { status: 'error'; message: string; signIn?: boolean };

function saveError(err: unknown, t: GuideT): { message: string; signIn?: boolean } {
  if (err instanceof ApiError) {
    if (err.status === 401) return { message: t('route.sessionRequired'), signIn: true };
    if (err.status === 404 || err.status === 410) return { message: t('route.expired') };
    if (err.status === 409) return { message: t('route.stopsChanged') };
    if (err.status === 429) return { message: t('route.tooMany') };
    if (err.status === 0) return { message: t('errors.network') };
    return { message: t('errors.generic') };
  }
  if (err instanceof TypeError) return { message: t('errors.network') };
  return { message: t('errors.generic') };
}

export function RouteCard({ route, answerText, answerLocale, places, locations, myPosition, onLeave }: Props) {
  const t = useT(guideCopy);
  const f = useFormat();
  const router = useRouter();
  const { me, checking } = useSession();
  const now = useNow();
  const [save, setSave] = useState<SaveState>({ status: savedPreviews.has(route.id) ? 'saved' : 'idle' });
  // One key per route: a second tap (or "Try again") replays instead of saving twice.
  const keyRef = useRef<string | null>(null);

  const stops = route.stops;
  const first = stops[0];
  const last = stops[stops.length - 1];
  const expired = now !== null && isPreviewExpired(route, now);
  const walking = isWalkingRoute(route);

  const byBranch = new Map((locations ?? []).map((l) => [l.branch.id, l]));
  const byBusiness = new Map((locations ?? []).map((l) => [l.business.id, l]));
  const cardFor = new Map(places.map((p) => [p.businessId, p]));

  function nameOf(branchId: string, businessId: string) {
    const loc = byBranch.get(branchId) ?? byBusiness.get(businessId);
    const name = loc?.business.name ?? cardFor.get(businessId)?.name;
    const names = name ? placeNames(name, f.locale) : null;
    return names?.primary ? { text: names.primary, lang: names.primaryLang } : { text: t('businessFallback'), lang: f.locale };
  }

  function start(): PlanStart {
    // `label` is the English fallback; Plan my day names the start from `place` in the reader's language.
    if (myPosition) return { lat: myPosition.latitude, lng: myPosition.longitude, label: 'Your location', mine: true, place: 'mine' };
    const centre = centreOf((locations ?? []).map((l) => l.branch.coordinates)) ?? LIWA_CENTRE;
    return { ...centre, label: 'Centre of Liwa', mine: false, place: 'centre' };
  }

  function handOff() {
    handOffPlan({
      source: 'guide',
      text: '',
      start: start(),
      preview: route,
      ai: { summary: answerText, stopNotes: [], followUps: [], understood: null, locale: answerLocale },
    });
  }

  function showOnMap() {
    handOff();
    onLeave();
    router.push('/plan?from=guide');
  }

  async function saveRoute() {
    if (save.status === 'saving' || save.status === 'saved') return;
    keyRef.current ??= newIdempotencyKey();
    setSave({ status: 'saving' });
    try {
      await api.post('/me/routes', { previewId: route.id }, { idempotencyKey: keyRef.current });
      savedPreviews.add(route.id);
      setSave({ status: 'saved' });
    } catch (err) {
      setSave({ status: 'error', ...saveError(err, t) });
    }
  }

  if (!first || !last) return null;

  const signInHref = `/sign-in?next=${encodeURIComponent('/plan?from=guide')}`;

  return (
    <section className={s.routeCard} aria-label={t('route.title')}>
      <div className={s.routeHead}>
        <IconRoute size={22} />
        <span className={s.routeTitle}>{t('route.title')}</span>
        <span className={`${u.caption} ${u.muted} ${u.tabular}`}>
          {t('route.span', { stops: t('route.stops', { count: stops.length }), from: f.time(first.arrivalAt), to: f.time(last.departureAt) })}
        </span>
      </div>

      <ol className={s.routeStops} aria-label={t('route.listLabel')}>
        {stops.map((stop, i) => {
          const name = nameOf(stop.branchId, stop.businessId);
          return (
            <li key={`${stop.branchId}-${i}`} className={s.routeStop}>
              <span className={s.stopNumber} aria-hidden="true">
                {i + 1}
              </span>
              <span className={s.stopBody}>
                <span className={s.stopName} lang={name.lang} dir={dirFor(name.lang)}>
                  {name.text}
                </span>
                <span className={`${s.stopLine} ${u.tabular}`}>{t('route.arrive', { time: f.time(stop.arrivalAt) })}</span>
                {stop.challengeIds?.length ? (
                  <span className={s.stopChallenge}>
                    <IconPassport size={14} />
                    {t('route.challenge')}
                  </span>
                ) : null}
              </span>
            </li>
          );
        })}
      </ol>

      <div className={s.routeTotals}>
        {route.estimatedTravelSeconds !== undefined && (
          <span>
            {walking ? <IconWalk size={16} /> : <IconCar size={16} />}
            <bdi>{t(walking ? 'route.walk' : 'route.drive', { duration: f.duration(route.estimatedTravelSeconds) })}</bdi>
          </span>
        )}
        {route.estimatedSpendMinor > 0 && (
          <span>
            <bdi className={u.tabular}>{t('route.spend', { amount: f.money(route.estimatedSpendMinor) })}</bdi>
          </span>
        )}
      </div>
      <p className={`${u.caption} ${u.muted}`}>{expired ? t('route.expired') : t('route.estimates')}</p>

      <div className={s.routeActions}>
        <button type="button" className={`${u.btn} ${u.btnSmall}`} onClick={showOnMap}>
          {t('route.showOnMap')}
        </button>
        {expired || checking ? null : me ? (
          <button
            type="button"
            className={`${u.btn} ${u.btnSecondary} ${u.btnSmall}`}
            onClick={() => void saveRoute()}
            disabled={save.status === 'saving' || save.status === 'saved'}
            aria-busy={save.status === 'saving' || undefined}
          >
            {save.status === 'saved' ? (
              <>
                <IconCheck size={16} />
                {t('route.saved')}
              </>
            ) : save.status === 'saving' ? (
              t('route.saving')
            ) : (
              t('route.save')
            )}
          </button>
        ) : (
          <Link
            href={signInHref}
            className={`${u.btn} ${u.btnSecondary} ${u.btnSmall}`}
            onClick={() => {
              handOff();
              onLeave();
            }}
          >
            {t('route.signInToSave')}
          </Link>
        )}
      </div>
      {save.status === 'error' && (
        <p className={u.error} role="alert">
          {save.message}{' '}
          {save.signIn && (
            <Link
              href={signInHref}
              className={u.link}
              onClick={() => {
                handOff();
                onLeave();
              }}
            >
              {t('route.signInToSave')}
            </Link>
          )}
        </p>
      )}
    </section>
  );
}
