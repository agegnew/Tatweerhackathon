'use client';

// /business/[businessId]/stickers: the family's message and the stickers that lead to it. Every sticker opens the
// visitor page /m/<productId> on this same site. The screen shows one sticker per product with how many to print; the
// A4 sheets exist only on paper (print styles in stickers.module.css and in the shell).
import { useMemo, useState, useSyncExternalStore, type FormEvent } from 'react';
import type { LocalizedText } from '@liwa/api-client';
import { useLocale, useT } from '@liwa/i18n';
import { Button, ButtonLink, EmptyState, ErrorState, Field, Input, Notice, PageHeader, QrCode, QuantityStepper, Skeleton, Textarea, toast } from '@liwa/ui';
import { IconExternal, IconQr } from '@liwa/ui/icons';
import { api } from '@/core/api';
import { useBusiness } from '@/core/business';
import p from '@/core/page.module.css';
import { sectionHref } from '@/core/permissions';
import { useQuery } from '@/core/query';
import { fetchCatalog, type CatalogProduct } from '@/features/catalog';
import { stickersCopy } from './copy';
import { countOf, MAX_EACH, oneLine, toSheets } from './sheets';
import s from './stickers.module.css';

interface MakerNote {
  speaker: LocalizedText;
  message: LocalizedText;
}

/** Printed on the sticker in both languages, whatever the language of this screen. */
const STICKER_TITLE = { en: 'Meet the maker', ar: 'تعرّف على صاحب المنتج' };

export function StickersPage() {
  const t = useT(stickersCopy);
  const { isVerified, can } = useBusiness();
  return (
    <div className={p.list}>
      <div className={s.screenOnly}>
        <PageHeader title={t('title')} subtitle={t('subtitle')} />
      </div>
      {isVerified ? (
        <>
          {/* The message first: it is what a visitor reads after scanning, so it comes before printing. */}
          {can('business.profile.write') && <MessageCard />}
          <StickerSheet />
        </>
      ) : (
        <EmptyState icon={<IconQr />} title={t('notYet.title')} body={t('notYet.body')} />
      )}
    </div>
  );
}

const subscribeNothing = () => () => undefined;
const readOrigin = () => window.location.origin;
const noOrigin = () => '';
const onlyThisComputer = (origin: string) => /^https?:\/\/(localhost|127\.|\[::1\])/.test(origin);

function StickerSheet() {
  const t = useT(stickersCopy);
  const { locale } = useLocale();
  const { businessId } = useBusiness();
  const origin = useSyncExternalStore(subscribeNothing, readOrigin, noOrigin);
  const catalog = useQuery(`${businessId}.stickers`, (signal) => fetchCatalog(businessId, signal));
  const [counts, setCounts] = useState<Record<string, number>>({});
  const products = useMemo(() => (catalog.data ?? []).filter((x) => x.status === 'ACTIVE'), [catalog.data]);
  const sheets = toSheets(products.map((x) => x.id), counts);
  const byId = new Map(products.map((x) => [x.id, x]));
  const total = sheets.reduce((n, sheet) => n + sheet.length, 0);

  if (catalog.error && !catalog.data) return <ErrorState error={catalog.error} onRetry={catalog.reload} />;
  if (!catalog.data || !origin) return <Skeleton height={320} />;
  if (products.length === 0) {
    return (
      <EmptyState
        icon={<IconQr />}
        title={t('sheet.none')}
        body={t('sheet.noneBody')}
        action={<ButtonLink href={sectionHref(businessId, 'catalog')}>{t('sheet.products')}</ButtonLink>}
      />
    );
  }

  return (
    <>
      <section className={`${p.card} ${s.screenOnly}`} aria-labelledby="stickers-sheet">
        <div className={p.rowBetween}>
          <div className={p.stackTight}>
            <h2 id="stickers-sheet" className={p.cardTitle}>
              {t('sheet.title')}
            </h2>
            <p className={p.muted} role="status">
              {t('sheet.body', { count: total, sheets: sheets.length })}
            </p>
          </div>
          <Button variant="primary" iconStart={<IconQr size={18} />} onClick={() => window.print()} disabled={total === 0}>
            {t('sheet.print')}
          </Button>
        </div>
        {onlyThisComputer(origin) && <Notice tone="info">{t('sheet.localOnly')}</Notice>}
        <ul className={s.products}>
          {products.map((product) => {
            const name = (locale === 'ar' && product.name.ar) || product.name.en;
            return (
              <li key={product.id} className={s.product}>
                <div className={s.paper}>
                  <Sticker product={product} origin={origin} />
                </div>
                <div className={s.productRow}>
                  <QuantityStepper
                    name={t('sheet.count', { name })}
                    value={countOf(product.id, counts)}
                    max={MAX_EACH}
                    onChange={(n) => setCounts((c) => ({ ...c, [product.id]: n }))}
                  />
                  <ButtonLink href={`/m/${product.id}`} external variant="ghost" size="s" iconEnd={<IconExternal size={16} />}>
                    {t('sheet.preview')}
                  </ButtonLink>
                </div>
              </li>
            );
          })}
        </ul>
      </section>
      <div className={s.print} aria-hidden="true">
        {sheets.map((sheet, i) => (
          <div key={i} className={s.sheet}>
            {sheet.map((id, j) => (
              <Sticker key={j} product={byId.get(id)!} origin={origin} />
            ))}
          </div>
        ))}
      </div>
    </>
  );
}

/** Black on white and left to right in both languages, so it prints the same from any phone and any printer. */
function Sticker({ product, origin }: { product: CatalogProduct; origin: string }) {
  const t = useT(stickersCopy);
  const { business } = useBusiness();
  return (
    <div className={s.sticker} dir="ltr">
      <QrCode value={`${origin}/m/${product.id}`} label={t('sheet.qr', { name: product.name.en })} className={s.qr} />
      <p className={s.stickerTitle}>{STICKER_TITLE.en}</p>
      <p className={s.stickerTitle} lang="ar" dir="rtl">
        {STICKER_TITLE.ar}
      </p>
      <p className={s.stickerShop}>
        <span>{business.name.en}</span>
        {business.name.ar && (
          <span lang="ar" dir="rtl">
            {business.name.ar}
          </span>
        )}
      </p>
      <p className={s.stickerProduct}>{product.name.en}</p>
    </div>
  );
}

function MessageCard() {
  const t = useT(stickersCopy);
  const { businessId } = useBusiness();
  const saved = useQuery<{ data: MakerNote | null }>(`${businessId}.makerNote`, (signal) => api.get(`/businesses/${businessId}/management/maker-note`, { signal }));
  return (
    <section className={`${p.card} ${s.screenOnly}`} aria-labelledby="stickers-message">
      <div className={p.stackTight}>
        <h2 id="stickers-message" className={p.cardTitle}>
          {t('message.title')}
        </h2>
        <p className={p.muted}>{t('message.body')}</p>
      </div>
      {saved.data ? (
        <MessageForm
          key={JSON.stringify(saved.data.data)}
          note={saved.data.data}
          save={async (next) => {
            saved.setData(await api.put<{ data: MakerNote }>(`/businesses/${businessId}/maker-note`, next));
            toast.success(t('message.saved'));
          }}
        />
      ) : saved.error ? (
        <ErrorState error={saved.error} onRetry={saved.reload} />
      ) : (
        <Skeleton height={220} />
      )}
    </section>
  );
}

const localized = (en: string, ar: string): LocalizedText => (oneLine(ar) ? { en: oneLine(en), ar: oneLine(ar) } : { en: oneLine(en) });

function MessageForm({ note, save }: { note: MakerNote | null; save: (next: MakerNote) => Promise<void> }) {
  const t = useT(stickersCopy);
  const first = { speakerEn: note?.speaker.en ?? '', speakerAr: note?.speaker.ar ?? '', messageEn: note?.message.en ?? '', messageAr: note?.message.ar ?? '' };
  const [draft, setDraft] = useState(first);
  const [checked, setChecked] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const changed = (Object.keys(first) as (keyof typeof first)[]).some((k) => oneLine(draft[k]) !== first[k]);
  const missing = (text: string) => (checked && !oneLine(text) ? t('message.required') : undefined);
  const set = (k: keyof typeof first) => (e: { target: { value: string } }) => setDraft((d) => ({ ...d, [k]: e.target.value }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    setChecked(true);
    if (!oneLine(draft.speakerEn) || !oneLine(draft.messageEn)) return;
    setBusy(true);
    setFailure(null);
    try {
      await save({ speaker: localized(draft.speakerEn, draft.speakerAr), message: localized(draft.messageEn, draft.messageAr) });
    } catch (err) {
      setFailure(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className={p.stack} onSubmit={submit} noValidate>
      <div className={p.grid2}>
        <Field label={t('message.messageEn')} error={missing(draft.messageEn)} required>
          <Textarea value={draft.messageEn} onChange={set('messageEn')} maxLength={280} showCount rows={3} lang="en" dir="ltr" disabled={busy} />
        </Field>
        <Field label={t('message.messageAr')} optional>
          <Textarea value={draft.messageAr} onChange={set('messageAr')} maxLength={280} showCount rows={3} lang="ar" dir="rtl" disabled={busy} />
        </Field>
        <Field label={t('message.speakerEn')} error={missing(draft.speakerEn)} required>
          <Input value={draft.speakerEn} onChange={set('speakerEn')} maxLength={80} lang="en" dir="ltr" autoComplete="off" disabled={busy} />
        </Field>
        <Field label={t('message.speakerAr')} optional>
          <Input value={draft.speakerAr} onChange={set('speakerAr')} maxLength={80} lang="ar" dir="rtl" autoComplete="off" disabled={busy} />
        </Field>
      </div>
      {failure !== null && <ErrorState error={failure} />}
      {changed && (
        <div>
          <Button type="submit" variant="secondary" loading={busy} loadingLabel={t('message.saving')}>
            {t('message.save')}
          </Button>
        </div>
      )}
    </form>
  );
}
