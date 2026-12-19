'use client';

// /wall: the big screen at the festival. Somebody pays on a phone, and the shop lights up here within a few seconds.
// It asks the server every second and a half; an order exists as soon as its payment succeeded. Nothing is invented:
// without a sale it waits, test payments are named, and a real shop's amounts never arrive here (live-sales.queries.ts).
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useFormat, useLocale, useT } from '@liwa/i18n';
import { api, ApiError } from '@/core/api';
import { instrument, notoArabic } from '@/core/fonts';
import { businessPhoto, photoUrl } from '@/core/photos';
import { QrCode } from '@/core/ui/qr-code';
import u from '@/core/ui/ui.module.css';
import { useNow } from '@/core/use-countdown';
import { usePoll } from '@/core/use-poll';
import { businessName, useLocationIndex } from '@/features/discovery';
import { wallCopy } from './copy';
import { CountUp } from './count-up';
import { freshSales, playTime, shownNow, type LiveSale, type LiveSales } from './queue';
import { useScreenAwake } from './use-screen-awake';
import { WallMap, type WallPlay, type WallShop } from './wall-map';
import s from './wall.module.css';

const ASK_EVERY_MS = 1500;
const LIST_LENGTH = 4;

const subscribeNothing = () => () => undefined;
const readOrigin = () => window.location.origin;
const noOrigin = () => '';

export function WallPage() {
  return (
    <div className={`${u.shell} ${instrument.variable} ${notoArabic.variable}`}>
      <Wall />
    </div>
  );
}

function Wall() {
  const t = useT(wallCopy);
  const f = useFormat();
  const { locale, setLocale } = useLocale();
  const { region, locations, byBusiness, error: placesError } = useLocationIndex();
  const origin = useSyncExternalStore(subscribeNothing, readOrigin, noOrigin);
  const card = useRef<HTMLDivElement>(null);
  const seen = useRef<Set<string> | null>(null);
  const [waiting, setWaiting] = useState<LiveSale[]>([]);
  const [landed, setLanded] = useState<string | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const [clockOffset, setClockOffset] = useState(0);
  useScreenAwake();

  const poll = usePoll((signal) => api.get<{ data: LiveSales }>(`/admin/regions/${region!.id}/live-sales`, { signal }), {
    intervalMs: ASK_EVERY_MS,
    enabled: !!region,
    key: region?.id,
    onData: ({ data }) => {
      const fresh = freshSales(seen.current, data.sales);
      seen.current = new Set([...(seen.current ?? []), ...data.sales.map((x) => x.id)]);
      // "2 seconds ago" counts from the server's clock: a projector laptop's own clock may be wrong.
      setClockOffset(Date.parse(data.serverNow) - Date.now());
      if (fresh.length) setWaiting((w) => [...w, ...fresh]);
    },
  });
  const live = poll.data?.data;

  // One sale after the other. The time is decided when a sale starts, so a later arrival never cuts it short.
  const current = waiting[0];
  const currentId = current?.id;
  const queueLength = useRef(0);
  useEffect(() => {
    queueLength.current = waiting.length;
  });
  useEffect(() => {
    if (!currentId) return;
    const timer = window.setTimeout(() => setWaiting((w) => w.slice(1)), playTime(queueLength.current));
    return () => window.clearTimeout(timer);
  }, [currentId]);

  const shown = useMemo(() => live && shownNow(live, new Set(waiting.filter((x) => x.id !== landed).map((x) => x.id))), [live, waiting, landed]);
  const nameOf = useCallback(
    (sale: LiveSale) => (byBusiness.get(sale.businessId) ? businessName(byBusiness.get(sale.businessId)!.business, locale) : (locale === 'ar' && sale.businessName.ar) || sale.businessName.en),
    [byBusiness, locale],
  );
  const photoOf = useCallback((sale: LiveSale) => photoUrl(businessPhoto(byBusiness.get(sale.businessId)?.business ?? { name: sale.businessName }), 'sm'), [byBusiness]);

  const litKey = [...new Set(shown?.sales.map((x) => x.businessId))].sort().join();
  const shops = useMemo<WallShop[]>(() => {
    const lit = new Set(litKey.split(','));
    return (locations ?? []).map(({ business, branch }) => ({
      id: business.id,
      lng: branch.coordinates.longitude,
      lat: branch.coordinates.latitude,
      name: businessName(business, locale),
      photo: photoUrl(businessPhoto(business), 'sm'),
      lit: lit.has(business.id),
    }));
  }, [locations, locale, litKey]);

  const detail = current ? (current.amountMinor === null ? t('newSale') : `+ ${f.money(current.amountMinor)}`) : '';
  const play = useMemo<WallPlay | null>(
    () =>
      current
        ? { id: current.id, shopId: current.businessId, lng: current.coordinates.longitude, lat: current.coordinates.latitude, fromAfar: current.homeDelivery, detail }
        : null,
    [current, detail],
  );

  const error = poll.error ?? placesError;
  if (error && !live) {
    const closed = error instanceof ApiError && [401, 403, 404].includes(error.status);
    return (
      <main className={s.note}>
        <h1 className={u.title}>{closed ? t('closedTitle') : t('failedTitle')}</h1>
        {closed && <p>{t('closedBody')}</p>}
        {closed ? (
          <Link href="/demo" className={u.btn}>
            {t('signIn')}
          </Link>
        ) : (
          <button type="button" className={u.btn} onClick={() => window.location.reload()}>
            {t('retry')}
          </button>
        )}
      </main>
    );
  }

  return (
    <main className={s.wall} data-ready={mapReady || undefined}>
      <WallMap shops={shops} play={play} origin={card} onLand={setLanded} onReady={() => setMapReady(true)} label={t('map')} />
      <section className={s.numbers}>
        <h1 className={s.live}>
          <span className={s.dot} aria-hidden="true" />
          {t('live')}
          {poll.failures >= 3 && <span className={s.chip}>{t('reconnecting')}</span>}
        </h1>
        {shown && (
          <>
            <p className={s.total}>
              {shown.today.totalMinor === null ? (
                <CountUp value={shown.today.orders} format={f.number} />
              ) : (
                <>
                  <span className={s.currency}>{locale === 'ar' ? 'د.إ.' : 'AED'}</span>
                  <CountUp value={Math.round(shown.today.totalMinor / 100)} format={f.number} />
                </>
              )}
            </p>
            <p className={s.caption}>{shown.today.totalMinor === null ? t('sales') : t('spent')}</p>
            {shown.today.hasSimulated && <p className={s.chip}>{t('test')}</p>}
          </>
        )}
      </section>
      {shown && (
        <section className={s.feed} aria-live="polite">
          {shown.sales.length === 0 && <p className={s.quiet}>{t('waiting')}</p>}
          <ul>
            {shown.sales.slice(0, LIST_LENGTH).map((sale) => (
              <li key={sale.id} data-new={sale.id === landed || undefined}>
                {/* eslint-disable-next-line @next/next/no-img-element -- a small decorative photo of the shop */}
                <img src={photoOf(sale)} alt="" />
                <span className={s.saleText}>
                  <span className={s.saleName}>{nameOf(sale)}</span>
                  <span className={s.saleWhen}>
                    <Ago at={sale.paidAt} offset={clockOffset} />
                    {sale.homeDelivery && <span className={s.home}>{t('homeDelivery')}</span>}
                  </span>
                </span>
                {sale.amountMinor !== null && <span className={s.amount}>{f.money(sale.amountMinor)}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
      <div ref={card} className={s.card}>
        {origin && <QrCode value={`${origin}/try`} size={400} label={t('qr')} className={s.qr} />}
        <p className={s.cardTitle}>{t('scan')}</p>
        <p className={s.cardBody}>{t('scanBody')}</p>
      </div>
      <div className={s.controls}>
        <button type="button" onClick={() => void document.documentElement.requestFullscreen?.().catch(() => undefined)}>
          {t('fullScreen')}
        </button>
        <button type="button" lang={locale === 'ar' ? 'en' : 'ar'} onClick={() => setLocale(locale === 'ar' ? 'en' : 'ar')}>
          {t('language')}
        </button>
      </div>
      <p className={s.credit} dir="ltr">Imagery © Esri, Maxar, Earthstar Geographics. Terrain © Mapzen, AWS Terrain Tiles.</p>
    </main>
  );
}

function Ago({ at, offset }: { at: string; offset: number }) {
  const f = useFormat();
  const now = useNow();
  // The two clocks can differ by a moment: a sale is never "in 1 second".
  return <span>{now === null ? '' : f.relative(at, Math.max(now + offset, Date.parse(at)))}</span>;
}
