'use client';

// /m/[productId]: what a scan of the sticker opens, at home, weeks after the trip. The camera flies from the whole
// country down to the stall, then a card brings the family: their words, their voice, and the same product at today's
// price with delivery. No sign-in to look; the order itself goes through the normal checkout.
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { use, useMemo, useState, type ReactNode } from 'react';
import { pickText, useFormat, useLocale, useT } from '@liwa/i18n';
import { ApiError, type Page } from '@/core/api';
import { cart } from '@/core/cart';
import { demoText } from '@/core/demo-text';
import { instrument, notoArabic } from '@/core/fonts';
import { businessPhoto } from '@/core/photos';
import { SessionProvider } from '@/core/session';
import { IconBag, IconCheck, IconChevronRight, IconHeart, IconPin, ICON_FLIP_RTL } from '@/core/ui/icons';
import u from '@/core/ui/ui.module.css';
import { useApi } from '@/core/use-api';
import { rememberHomeOrder } from '@/features/checkout';
import {
  businessName,
  isSoldOut,
  productImage,
  productName,
  variantLabel,
  type Branch,
  type Business,
  type Product,
} from '@/features/discovery';
import { useFollows } from '@/features/following';
import { FlightMap, type FlightCamera, type FlightLeg } from '@/features/map';
import { NewsSheet } from '@/features/notifications';
import { useBasketGuard } from '@/features/storefront';
import { makerCopy } from './copy';
import type { ProductMaker } from './types';
import { VoiceNote } from './voice-note';
import s from './maker.module.css';

/** The whole country in view: far enough that the flight reads as a trip, whoever is watching and from wherever. */
const COUNTRY: FlightCamera = { center: [54.5, 24.15], zoom: 6.2, pitch: 0, bearing: 0 };
const FLIGHT_MS = 3800;
/** The card covers this part of a phone screen (maker.module.css `.card`). */
const CARD_SHARE = 0.64;
const WIDE = '(min-width: 900px)';

export function MakerPage({ params }: { params: Promise<{ productId: string }> }) {
  return (
    <SessionProvider>
      <div className={`${u.shell} ${instrument.variable} ${notoArabic.variable}`}>
        <Maker params={params} />
      </div>
    </SessionProvider>
  );
}

function Maker({ params }: { params: Promise<{ productId: string }> }) {
  const { productId } = use(params);
  const t = useT(makerCopy);
  const { locale, setLocale } = useLocale();
  const id = encodeURIComponent(productId);
  const maker = useApi<{ data: ProductMaker }>(`/products/${id}/maker`);
  const businessId = maker.data?.data.businessId ?? null;
  const product = useApi<{ data: Product }>(`/products/${id}`);
  const business = useApi<{ data: Business }>(businessId ? `/businesses/${businessId}` : null);
  const branches = useApi<Page<Branch>>(businessId ? `/businesses/${businessId}/branches` : null);
  const [landed, setLanded] = useState(false);

  const shop = business.data?.data;
  const branch = branches.data?.data[0];
  // Product or no product, shop and place decide the flight; a shop between two seasons has no branch, so no flight.
  const placeKnown = !!shop && !!branches.data;
  const item = product.data?.data;
  const photo = productImage(item, productName(item), businessPhoto(shop), 'lg').src;

  const places = useMemo(
    () =>
      branch && shop
        ? [{ id: branch.id, lng: branch.coordinates.longitude, lat: branch.coordinates.latitude, title: businessName(shop), photo }]
        : [],
    [branch, shop, photo],
  );
  const legs = useMemo<FlightLeg[]>(() => {
    if (!branch) return [];
    const wide = typeof window !== 'undefined' && window.matchMedia(WIDE).matches;
    const covered = typeof window === 'undefined' ? 0 : Math.round(window.innerHeight * CARD_SHARE);
    return [
      {
        center: [branch.coordinates.longitude, branch.coordinates.latitude],
        zoom: 13.7,
        pitch: 64,
        bearing: 24,
        duration: FLIGHT_MS,
        padding: wide ? { top: 0, bottom: 0, left: 0, right: 460 } : { top: 40, bottom: covered - 40, left: 0, right: 0 },
      },
    ];
  }, [branch]);

  const failure = maker.error ?? business.error ?? branches.error;
  if (failure) {
    const missing = failure instanceof ApiError && failure.status === 404;
    return (
      <main className={s.missing}>
        <h1 className={u.title}>{missing ? t('missingTitle') : t('failedTitle')}</h1>
        {missing && <p className={u.muted}>{t('missingBody')}</p>}
        {missing ? (
          <Link href="/" className={u.btn}>
            {t('explore')}
          </Link>
        ) : (
          <button
            type="button"
            className={u.btn}
            onClick={() => {
              maker.reload();
              business.reload();
              branches.reload();
            }}
          >
            {t('retry')}
          </button>
        )}
      </main>
    );
  }

  const ready = placeKnown && (!!product.data || !!product.error);
  const showCard = ready && (landed || !branch);

  return (
    <main className={s.page} data-landed={showCard || undefined}>
      <div className={s.map}>
        <FlightMap from={COUNTRY} legs={legs} places={places} playing={placeKnown && !!branch && !landed} onDone={() => setLanded(true)} drift={showCard} label={t('map')} />
      </div>
      <div className={s.top}>
        <button type="button" className={s.pill} lang={locale === 'ar' ? 'en' : 'ar'} onClick={() => setLocale(locale === 'ar' ? 'en' : 'ar')}>
          {t('language')}
        </button>
        {!showCard && (
          <button type="button" className={s.pill} onClick={() => setLanded(true)} disabled={!ready}>
            {t('skip')}
          </button>
        )}
      </div>
      {!showCard && (
        <div className={s.flying} role="status">
          <p className={s.flyingTitle}>{t('flying')}</p>
          <p className={s.flyingShop}>{shop ? businessName(shop, locale) : t('loading')}</p>
        </div>
      )}
      {showCard && shop && <MakerCard shop={shop} branch={branch} product={item} note={maker.data?.data.note ?? null} photo={photo} productId={productId} />}
    </main>
  );
}

function MakerCard({
  shop,
  branch,
  product,
  note,
  photo,
  productId,
}: {
  shop: Business;
  branch: Branch | undefined;
  product: Product | undefined;
  note: ProductMaker['note'];
  photo: string;
  productId: string;
}) {
  const t = useT(makerCopy);
  const f = useFormat();
  const { locale } = useLocale();
  const router = useRouter();
  const { guard, sheet } = useBasketGuard(shop.id);
  const options = useApi<{ data: { delivery: boolean; deliveryFeeMinor: number } }>(branch ? `/businesses/${shop.id}/branches/${branch.id}/fulfillment` : null);
  const delivery = options.data?.data.delivery ? options.data.data : null;

  const name = businessName(shop, locale);
  const otherName = businessName(shop, locale === 'ar' ? 'en' : 'ar');
  const variants = product?.variants.filter((v) => v.active) ?? [];
  const variant = variants.find((v) => !isSoldOut(v)) ?? variants[0];
  const canOrder = !!branch && !!variant && !isSoldOut(variant);
  const message = note ? pickText(note.message, locale) : null;
  const other = note && note.message.en && note.message.ar ? (message?.lang === 'ar' ? { lang: 'en', text: note.message.en } : { lang: 'ar', text: note.message.ar }) : null;

  function orderAgain() {
    if (!branch || !product || !variant) return;
    guard(() => {
      cart.setQuantity(
        { businessId: shop.id, businessName: businessName(shop), branchId: branch.id, branchName: branch.name },
        { variantId: variant.id, productName: productName(product), label: variantLabel(productName(product), variant), unitPriceMinor: variant.priceMinor },
        1,
      );
      rememberHomeOrder();
      router.push('/checkout');
    });
  }

  return (
    <section className={s.card} aria-labelledby="maker-name">
      <div className={s.scroll}>
        <header className={s.head}>
          <div className={s.names}>
            <h1 id="maker-name" className={s.name}>
              {name}
            </h1>
            {otherName !== name && (
              <p className={s.otherName} lang={locale === 'ar' ? 'en' : 'ar'} dir={locale === 'ar' ? 'ltr' : 'rtl'}>
                {otherName}
              </p>
            )}
          </div>
          <p className={s.place}>
            <IconPin size={15} />
            <span>{branch ? demoText(branch.publicAddress, locale) : t('inLiwa')}</span>
            {shop.isDemo && <span className={s.demo}>{t('ui.demoData')}</span>}
          </p>
        </header>

        {message && note && (
          <figure className={s.quote}>
            <blockquote lang={message.lang} dir={message.lang === 'ar' ? 'rtl' : 'ltr'}>
              {message.text}
            </blockquote>
            {other && (
              <blockquote className={s.quoteOther} lang={other.lang} dir={other.lang === 'ar' ? 'rtl' : 'ltr'}>
                {other.text}
              </blockquote>
            )}
            <figcaption>{pickText(note.speaker, locale).text}</figcaption>
          </figure>
        )}
        {note?.voice && <VoiceNote voice={note.voice} />}

        {product && variant ? (
          <div className={s.item}>
            {/* eslint-disable-next-line @next/next/no-img-element -- merchant photo (absolute API URL) or a placeholder */}
            <img src={photo} alt="" className={s.itemPhoto} />
            <span className={s.itemText}>
              <span className={s.itemName}>{productName(product, locale)}</span>
              <span className={s.itemHow}>
                {!canOrder ? t('soldOut') : delivery ? (delivery.deliveryFeeMinor > 0 ? t('delivered', { price: f.money(delivery.deliveryFeeMinor) }) : t('deliveredFree')) : t('pickup')}
              </span>
            </span>
            <span className={s.price}>{f.money(variant.priceMinor)}</span>
          </div>
        ) : (
          <p className={u.muted}>{t('gone')}</p>
        )}
      </div>

      <footer className={s.actions}>
        {canOrder ? (
          <button type="button" className={`${u.btn} ${u.btnBlock}`} onClick={orderAgain}>
            <IconBag size={19} />
            {t('again')}
          </button>
        ) : (
          <Link href={`/businesses/${shop.id}`} className={`${u.btn} ${u.btnBlock}`}>
            {t('shop')}
            <IconChevronRight size={18} className={ICON_FLIP_RTL} />
          </Link>
        )}
        <MakerNews shop={shop} name={name} productId={productId} />
      </footer>
      {sheet}
    </section>
  );
}

/** Follow, then choose how to hear from them. Following alone never sends messages, so the choice opens straight away. */
function MakerNews({ shop, name, productId }: { shop: Business; name: string; productId: string }) {
  const t = useT(makerCopy);
  const follows = useFollows();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const following = follows.status === 'ready' && follows.isFollowing(shop.id);
  const label: ReactNode = (
    <>
      {following ? <IconCheck size={18} /> : <IconHeart size={18} />}
      {following ? t('newsOn') : shop.category === 'DATES_AND_HONEY' ? t('harvest') : t('news')}
    </>
  );
  const look = `${u.btn} ${u.btnSecondary} ${u.btnBlock}`;

  if (follows.status === 'signed-out') {
    return (
      <Link href={`/sign-in?next=${encodeURIComponent(`/m/${productId}`)}`} className={look}>
        {label}
      </Link>
    );
  }

  async function choose() {
    if (!following) {
      setBusy(true);
      try {
        await follows.follow(shop.id);
      } catch {
        // The sheet still lets them choose; a follow can be repeated any time.
      } finally {
        setBusy(false);
      }
    }
    setOpen(true);
  }

  return (
    <>
      <button type="button" className={look} onClick={() => void choose()} disabled={busy || follows.status === 'loading'}>
        {label}
      </button>
      <NewsSheet open={open} onClose={() => setOpen(false)} sender={{ kind: 'BUSINESS', businessId: shop.id, name }} source="customer-web/maker" />
    </>
  );
}
