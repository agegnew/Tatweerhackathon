'use client';

// /story: the visitor's own trip as a short film. The camera goes to the shops where they really got a stamp, a gold
// line grows behind it and each stamp lands; then comes a picture to share and the way to order again from home.
// Nothing new is stored: it plays the stamps of the passport (build-story.ts).
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useFormat, useLocale, useT } from '@liwa/i18n';
import { api } from '@/core/api';
import { demoText } from '@/core/demo-text';
import { instrument, notoArabic } from '@/core/fonts';
import { businessPhoto, photoUrl } from '@/core/photos';
import { SessionProvider, useSession } from '@/core/session';
import { IconClose, IconDownload, IconRefresh, IconShare } from '@/core/ui/icons';
import u from '@/core/ui/ui.module.css';
import { rememberHomeOrder } from '@/features/checkout';
import { businessName, useLocationIndex, type Location } from '@/features/discovery';
import { FlightMap } from '@/features/map';
import { isNotOpened, usePassport } from '../data';
import { buildStory, canPlay, storyLegs, storyLine, storyStart, type Story, type StoryStop } from './build-story';
import { storyCopy } from './copy';
import { drawSeal, type Seal } from './seal';
import { drawShareCard, loadFont, MAX_SEALS } from './share-card';
import s from './story.module.css';

export function StoryPage() {
  return (
    <SessionProvider>
      <div className={`${u.shell} ${instrument.variable} ${notoArabic.variable}`}>
        <StoryScreen />
      </div>
    </SessionProvider>
  );
}

function StoryScreen() {
  const t = useT(storyCopy);
  const { me, checking } = useSession();
  const places = useLocationIndex();
  const programId = places.region?.passportProgramId ?? null;
  const pass = usePassport(programId, !!me);
  const [run, setRun] = useState(0);

  const story = useMemo(() => {
    if (!pass.passport || !places.locations) return null;
    const where = new Map([...places.byBusiness].map(([id, { branch }]) => [id, { lng: branch.coordinates.longitude, lat: branch.coordinates.latitude }]));
    return buildStory(pass.stamps, where);
  }, [pass.passport, pass.stamps, places.locations, places.byBusiness]);

  if (!checking && !me) return <Instead title={t('signInTitle')} body={t('signInBody')} href="/sign-in?next=/story" action={t('signIn')} />;
  if ((story && !canPlay(story)) || isNotOpened(pass.error) || (places.region && !programId)) {
    return <Instead title={t('fewTitle')} body={t('fewBody')} href="/" action={t('explore')} />;
  }
  if (!story && (pass.error || places.error)) {
    return (
      <main className={s.instead}>
        <h1 className={u.title}>{t('failedTitle')}</h1>
        <button type="button" className={u.btn} onClick={() => window.location.reload()}>
          {t('retry')}
        </button>
      </main>
    );
  }
  if (!story) {
    return (
      <main className={s.page}>
        <p className={s.loading} role="status">
          {t('loading')}
        </p>
      </main>
    );
  }
  return <Film key={run} story={story} shops={places.byBusiness} onReplay={() => setRun((n) => n + 1)} />;
}

/** No film to show: say why in one line and lead on. */
function Instead({ title, body, href, action }: { title: string; body: string; href: string; action: string }) {
  const t = useT(storyCopy);
  return (
    <main className={s.instead}>
      <h1 className={u.title}>{title}</h1>
      <p className={u.muted}>{body}</p>
      <Link href={href} className={u.btn}>
        {action}
      </Link>
      <Link href="/passport" className={u.link}>
        {t('passport')}
      </Link>
    </main>
  );
}

function Film({ story, shops, onReplay }: { story: Story; shops: ReadonlyMap<string, Location>; onReplay: () => void }) {
  const t = useT(storyCopy);
  const f = useFormat();
  const { locale } = useLocale();
  const { stops } = story;
  const font = (locale === 'ar' ? notoArabic : instrument).style.fontFamily;
  /** The stop the camera arrived at last; -1 on the way to the first one. */
  const [at, setAt] = useState(-1);
  const [done, setDone] = useState(false);

  const nameOf = (stop: StoryStop) => businessName(shops.get(stop.businessId)?.business, locale);
  const places = useMemo(
    () =>
      stops.map((stop) => {
        const shop = shops.get(stop.businessId)?.business;
        return { id: stop.businessId, lng: stop.lng, lat: stop.lat, title: businessName(shop), photo: photoUrl(businessPhoto(shop), 'sm') };
      }),
    [stops, shops],
  );
  const from = useMemo(() => storyStart(stops), [stops]);
  const legs = useMemo(() => storyLegs(stops), [stops]);
  const line = useMemo(() => storyLine(stops), [stops]);

  const headline = t('stops', { count: story.total });
  const under = t('placeDays', { count: story.days });
  const title = t('title', { count: story.days });
  const sealOf = (stop: StoryStop, under: string): Seal => ({ name: nameOf(stop), under, category: shops.get(stop.businessId)?.business.category });
  // The flight passes some shops by; the picture has a stamp from each.
  const seals = story.all.slice(0, MAX_SEALS).map((stop) => sealOf(stop, locale === 'ar' ? 'ليوا' : 'LIWA'));
  const card = useShareCard(seals, { title, headline, under, rtl: locale === 'ar', font });
  const fromHome = useHomeDelivery(story.all, shops);

  const stop = at >= 0 ? stops[at] : undefined;
  const branch = stop && shops.get(stop.businessId)?.branch;

  return (
    <main className={s.page} data-done={done || undefined}>
      <div className={s.map}>
        <FlightMap
          from={from}
          legs={legs}
          places={places}
          line={line}
          playing={!done}
          onLeg={(i) => setAt(Math.min(i, stops.length - 1))}
          onDone={() => setDone(true)}
          label={t('map')}
        />
      </div>

      <div className={s.bars} aria-hidden="true">
        {stops.map((x, i) => (
          <i key={x.businessId} data-on={i <= at || done || undefined} style={{ '--for': `${(legs[i].hold ?? 0) + legs[i + 1].duration}ms` } as CSSProperties} />
        ))}
      </div>
      <div className={s.top}>
        <Link href="/passport" className={s.round} aria-label={t('close')}>
          <IconClose size={20} />
        </Link>
        {done ? (
          <button type="button" className={s.pill} onClick={onReplay}>
            <IconRefresh size={17} />
            {t('replay')}
          </button>
        ) : (
          <button type="button" className={s.pill} onClick={() => setDone(true)}>
            {t('skip')}
          </button>
        )}
      </div>

      {!done && (
        <>
          {stop && <Landing key={stop.businessId} seal={sealOf(stop, f.date(stop.at, 'medium'))} place={at} font={font} rtl={locale === 'ar'} />}
          <div className={s.caption} role="status">
            {stop ? (
              <div key={stop.businessId} className={s.words}>
                <p className={s.big}>{nameOf(stop)}</p>
                {branch && <p>{demoText(branch.publicAddress, locale)}</p>}
              </div>
            ) : (
              <div className={s.words}>
                <p className={s.big}>{title}</p>
                <p>{headline}</p>
              </div>
            )}
          </div>
        </>
      )}

      {done && (
        <section className={s.end} aria-labelledby="story-headline">
          <h1 id="story-headline" className={u.srOnly}>
            {headline}
          </h1>
          <div className={s.picture}>
            {card?.url ? (
              // eslint-disable-next-line @next/next/no-img-element -- drawn in this browser a moment ago
              <img src={card.url} alt={t('picture', { stops: headline, shops: seals.map((x) => x.name).join(locale === 'ar' ? '، ' : ', ') })} />
            ) : (
              <p className={s.big}>{headline}</p>
            )}
          </div>
          {card?.file && card.url && <ShareButton file={card.file} url={card.url} />}
          {fromHome.length > 0 && (
            <div className={s.again}>
              <h2>{t('again')}</h2>
              <ul>
                {fromHome.slice(0, 4).map(({ business }) => (
                  <li key={business.id}>
                    <Link href={`/businesses/${business.id}`} onClick={rememberHomeOrder}>
                      {/* eslint-disable-next-line @next/next/no-img-element -- merchant photo or a placeholder */}
                      <img src={photoUrl(businessPhoto(business), 'sm')} alt="" />
                      <span>{businessName(business, locale)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}
    </main>
  );
}

const SEAL_SIZE = 230;

/** The stamp comes down on the shop, stays while the camera does, and is gone before the next one. */
function Landing({ seal, place, font, rtl }: { seal: Seal; place: number; font: string; rtl: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { name, under, category } = seal;
  useEffect(() => {
    let cancelled = false;
    void loadFont(font, `${name} ${under}`).then(() => {
      const node = canvas.current;
      const ctx = node?.getContext('2d');
      if (cancelled || !node || !ctx) return;
      const sharp = Math.min(3, window.devicePixelRatio || 1);
      node.width = SEAL_SIZE * sharp;
      node.height = SEAL_SIZE * sharp;
      ctx.scale(sharp, sharp);
      ctx.direction = rtl ? 'rtl' : 'ltr';
      drawSeal(ctx, { name, under, category }, { x: SEAL_SIZE / 2, y: SEAL_SIZE / 2 - 6, r: SEAL_SIZE / 2 - 22, tilt: place % 2 ? 6 : -8, ink: place }, font);
    });
    return () => {
      cancelled = true;
    };
  }, [name, under, category, place, font, rtl]);
  return <canvas ref={canvas} className={s.seal} style={{ width: SEAL_SIZE, height: SEAL_SIZE }} aria-hidden="true" />;
}

/**
 * Drawn while the film plays, because an iPhone only opens its share sheet straight after a tap: the picture has to
 * be there before the button is.
 */
function useShareCard(seals: readonly Seal[], words: { title: string; headline: string; under: string; rtl: boolean; font: string }) {
  const [card, setCard] = useState<{ file: File; url: string } | null>(null);
  const key = JSON.stringify([seals, words]);
  useEffect(() => {
    let cancelled = false;
    let url = '';
    const [drawn, said] = JSON.parse(key) as [Seal[], typeof words];
    void drawShareCard(drawn, said).then((file) => {
      if (cancelled || !file) return;
      url = URL.createObjectURL(file);
      setCard({ file, url });
    });
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [key]);
  return card;
}

function ShareButton({ file, url }: { file: File; url: string }) {
  const t = useT(storyCopy);
  // Only rendered after the film, so the browser is here to ask.
  const canShare = typeof navigator.share === 'function' && navigator.canShare?.({ files: [file] }) === true;
  if (!canShare) {
    return (
      <a href={url} download={file.name} className={s.share}>
        <IconDownload size={20} />
        {t('save')}
      </a>
    );
  }
  return (
    <button type="button" className={s.share} onClick={() => void navigator.share({ files: [file] }).catch(() => undefined)}>
      <IconShare size={20} />
      {t('share')}
    </button>
  );
}

/** Shops of the trip that send things home. A dune ride cannot be ordered again from the sofa, so it is not offered. */
function useHomeDelivery(visited: readonly StoryStop[], shops: ReadonlyMap<string, Location>): Location[] {
  const [found, setFound] = useState<Location[]>([]);
  useEffect(() => {
    const controller = new AbortController();
    const trip = visited.map((x) => shops.get(x.businessId)).filter((x) => x !== undefined);
    const asks = trip.map(({ business, branch }) =>
      api.get<{ data: { delivery: boolean } }>(`/businesses/${business.id}/branches/${branch.id}/fulfillment`, { signal: controller.signal }).then((res) => res.data.delivery),
    );
    void Promise.allSettled(asks).then((answers) => {
      if (controller.signal.aborted) return;
      setFound(trip.filter((_, i) => answers[i].status === 'fulfilled' && answers[i].value));
    });
    return () => controller.abort();
  }, [visited, shops]);
  return found;
}
