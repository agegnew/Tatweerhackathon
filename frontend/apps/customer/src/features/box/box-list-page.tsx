'use client';

// /box: the open Liwa Box campaigns of the region (public). One card per box with its rule in one glance, then
// "Build your box". Real loading, empty and error states; no box is ever invented.
import Link from 'next/link';
import { useFormat, useLocale, useT } from '@liwa/i18n';
import { photoUrl, productPhoto, type PhotoKey } from '@/core/photos';
import { ICON_FLIP_RTL, IconBag, IconCalendar, IconChevronLeft, IconPin, IconStore } from '@/core/ui/icons';
import u from '@/core/ui/ui.module.css';
import { boxCopy } from './copy';
import { localName, useBoxCampaigns } from './data';
import type { Campaign } from './types';
import b from './box.module.css';

export function BoxHeading() {
  const t = useT(boxCopy);
  const { locale } = useLocale();
  return (
    <div className={b.heading}>
      <h1 className={u.display}>{t('name')}</h1>
      {locale === 'en' && (
        <span className={`${u.arabic} ${b.arabicName}`} lang="ar">
          {t('nameAr')}
        </span>
      )}
    </div>
  );
}

function ShopsRange({ campaign }: { campaign: Campaign }) {
  const t = useT(boxCopy);
  const { minimumDistinctBusinesses: min, maximumDistinctBusinesses: max } = campaign.rules;
  return <>{min === max ? t('rule.summaryShopsExact', { count: min }) : t('rule.summaryShops', { min, max })}</>;
}

function CampaignCard({ campaign, index }: { campaign: Campaign; index: number }) {
  const t = useT(boxCopy);
  const f = useFormat();
  const { locale } = useLocale();
  const plan = campaign.fulfillmentPlan;
  const delivery = plan.deliveryMinor ?? 0;
  const fallback: PhotoKey[] = ['dates', 'honey', 'weaving'];
  const photos = [...campaign.eligibleProducts.map((p) => productPhoto(p.variant.label, 'dunes')), ...fallback]
    .filter((key, i, all) => key !== 'dunes' && all.indexOf(key) === i)
    .slice(0, 3);
  const operator = plan.operatorName ?? '';
  const name = localName(campaign.name, locale);
  return (
    <article className={b.campaign} style={{ animationDelay: `${index * 60}ms` }} aria-labelledby={`box-${campaign.id}`}>
      <div className={b.collage} aria-hidden="true">
        {photos.map((key, i) => (
          // eslint-disable-next-line @next/next/no-img-element -- placeholder photos until merchants upload their own
          <img key={`${key}-${i}`} src={photoUrl(key, i === 0 ? 'lg' : 'sm')} alt="" />
        ))}
      </div>
      <div className={b.campaignBody}>
        <div className={u.spread} style={{ alignItems: 'flex-start' }}>
          <h2 id={`box-${campaign.id}`} className={u.h2} dir="auto">
            {name}
          </h2>
          {plan.isSimulated && <span className={b.simPill}>{t('rule.simulated')}</span>}
        </div>
        <ul className={b.facts}>
          <li>
            <IconBag size={18} />
            <span>
              {t('rule.chooseExactly', {
                count: campaign.rules.itemCount,
                price: delivery > 0 ? t('rule.plusDelivery', { price: f.money(campaign.priceMinor), fee: f.money(delivery) }) : f.money(campaign.priceMinor),
              })}
            </span>
          </li>
          <li>
            <IconStore size={18} />
            <span>
              <ShopsRange campaign={campaign} /> ·{' '}
              {campaign.rules.maximumPerSku === 1 ? t('rule.onePerItem') : t('rule.upToPerItem', { max: campaign.rules.maximumPerSku })}
            </span>
          </li>
          {operator && (
            <li>
              <IconPin size={18} />
              <span dir="auto">{plan.mode === 'HUB_PICKUP' ? t('rule.collectAt', { operator }) : t('rule.deliveredBy', { operator })}</span>
            </li>
          )}
          {campaign.endsAt && (
            <li>
              <IconCalendar size={18} />
              <span>{t('rule.openUntil', { date: f.dateTime(campaign.endsAt) })}</span>
            </li>
          )}
        </ul>
        <Link className={`${u.btn} ${u.btnBlock}`} href={`/box/${campaign.id}`} style={{ height: 52 }}>
          {t('list.build')}
        </Link>
      </div>
    </article>
  );
}

export function BoxListPage() {
  const t = useT(boxCopy);
  const { boxes, error, loading, reload } = useBoxCampaigns();

  return (
    <div className={b.page}>
      <Link href="/" className={b.back}>
        <IconChevronLeft size={18} className={ICON_FLIP_RTL} />
        {t('back.explore')}
      </Link>
      <BoxHeading />
      <p className={u.muted}>{t('list.intro')}</p>

      {loading && (
        <div aria-busy="true">
          <div className={u.skeleton} style={{ height: 280, borderRadius: 24 }} />
          <p className={u.srOnly} role="status">
            {t('ui.loading')}
          </p>
        </div>
      )}

      {error && (
        <div className={u.error} role="alert">
          <p>{t('state.loadFailed')}</p>
          <button type="button" className={u.textButton} style={{ color: 'inherit' }} onClick={reload}>
            {t('ui.retry')}
          </button>
        </div>
      )}

      {boxes && boxes.length === 0 && (
        <div className={`${u.card} ${u.cardPad}`}>
          <p>{t('list.empty')}</p>
          <Link className={`${u.btn} ${u.btnSecondary}`} href="/" style={{ justifySelf: 'start' }}>
            {t('list.backToMap')}
          </Link>
        </div>
      )}

      {boxes?.map((campaign, i) => <CampaignCard key={campaign.id} campaign={campaign} index={i} />)}

      <section className={b.how} aria-labelledby="how-title">
        <h2 id="how-title" className={u.h3}>
          {t('list.how')}
        </h2>
        <ol className={b.howSteps}>
          {[t('list.step1'), t('list.step2'), t('list.step3')].map((label, i) => (
            <li key={label} className={b.howStep}>
              <span className={b.stepNum}>{i + 1}</span>
              {label}
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
