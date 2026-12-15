'use client';

// App-feel pieces for the loyalty screens (the same look as the pay screens' kit, kept inside this feature so the
// passport does not depend on another area's internals): a back pill with a 44px hit area, a sticky bottom action bar
// above the tab bar, skeletons, an error with "Try again" and a support reference, a toast, a bilingual title,
// full-width tappable rows, and business names in the reader's language.
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { pickText, useDescribeError, useLocale, useT, type Locale } from '@liwa/i18n';
import { ApiError } from '@/core/api';
import { cleanName, text, type LocalizedText } from '@/core/format';
import { businessArabic, businessPhoto, type PhotoKey } from '@/core/photos';
import { ICON_FLIP_RTL, IconCheckCircle, IconChevronLeft, IconChevronRight } from '@/core/ui/icons';
import u from '@/core/ui/ui.module.css';
import { uniqueBusinesses, useLocations, type Location, type Region } from '@/features/discovery';
import { useBusinessFallback, type ShopSummary } from './data';
import k from './loyalty.module.css';

export function BackLink({ href, label }: { href: string; label: string }) {
  return (
    <Link href={href} className={k.back}>
      <IconChevronLeft size={18} className={ICON_FLIP_RTL} />
      {label}
    </Link>
  );
}

/** The screen's one primary action, pinned above the tab bar on phones (safe-area aware); a plain block on desktop. */
export function ActionBar({ children, note }: { children: ReactNode; note?: ReactNode }) {
  return (
    <div className={k.actionBar} data-floating-bar="">
      {note}
      {children}
    </div>
  );
}

/** Grey placeholder blocks while a screen loads, announced once to screen readers. */
export function Skeletons({ heights, label, radius }: { heights: number[]; label: string; radius?: number }) {
  return (
    <div className={u.stack} aria-busy="true">
      <p className={u.srOnly} role="status">
        {label}
      </p>
      {heights.map((h, i) => (
        <div key={i} className={u.skeleton} style={{ height: h, borderRadius: radius }} />
      ))}
    </div>
  );
}

/** An error in plain words (or `message` when the screen has better words), "Try again" when it helps, and a reference. */
export function ErrorNote({ error, message, onRetry }: { error?: unknown; message?: string | null; onRetry?: () => void }) {
  const t = useT();
  const describe = useDescribeError();
  const described = error ? describe(error) : null;
  const words = message ?? described?.title;
  if (!words) return null;
  const reference = error instanceof ApiError && error.requestId ? error.requestId.slice(0, 8) : undefined;
  return (
    <div className={`${u.error} ${k.errorNote}`} role="alert">
      <p>{words}</p>
      {(onRetry || reference) && (
        <span className={k.errorFoot}>
          {onRetry && (
            <button type="button" className={`${u.textButton} ${k.errorRetry}`} onClick={onRetry}>
              {t('ui.retry')}
            </button>
          )}
          {reference && <span className={u.caption}>{t('ui.reference', { id: reference })}</span>}
        </span>
      )}
    </div>
  );
}

const TOAST_MS = 4000;

/** `const [toast, showToast] = useToast(); … showToast('Code cancelled'); … {toast}` (confirmations only). */
export function useToast(): [ReactNode, (message: string) => void] {
  const [message, setMessage] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (!message) return;
    const id = setTimeout(() => setMessage(null), TOAST_MS);
    return () => clearTimeout(id);
  }, [message, nonce]);

  const show = useCallback((words: string) => {
    setMessage(words);
    setNonce((n) => n + 1);
  }, []);

  const node = (
    <div className={k.toastRegion} role="status" aria-live="polite">
      {message && (
        <div key={nonce} className={k.toast}>
          <IconCheckCircle size={18} />
          <span>{message}</span>
        </div>
      )}
    </div>
  );
  return [node, show];
}

/** Page title in the reader's language with the other language beside it, as on Nati's passport header. */
export function PageTitle({ title, other, sub }: { title: string; other: string; sub?: ReactNode }) {
  const { locale } = useLocale();
  const otherLang: Locale = locale === 'ar' ? 'en' : 'ar';
  return (
    <header className={k.header}>
      <div className={k.headerRow}>
        <h1 className={u.display}>{title}</h1>
        <span className={`${k.headerOther} ${otherLang === 'ar' ? u.arabic : ''}`} lang={otherLang} dir={otherLang === 'ar' ? 'rtl' : 'ltr'}>
          {other}
        </span>
      </div>
      {sub}
    </header>
  );
}

/** Server text `{ en, ar }` in the reader's language; in English the Arabic line shows underneath when there is one. */
export function ApiTitle({ value, as: Tag = 'span', className }: { value: LocalizedText | string | undefined; as?: 'span' | 'h1' | 'h2' | 'h3'; className?: string }) {
  const { locale } = useLocale();
  const picked = pickText(value, locale);
  const arabic = locale === 'en' && typeof value === 'object' ? value?.ar?.trim() : undefined;
  // A heading needs a block wrapper; inside links and cards everything stays phrasing content.
  const Wrap = Tag === 'span' ? 'span' : 'div';
  return (
    <Wrap className={k.apiTitle}>
      <Tag className={className} lang={picked.lang} dir="auto">
        {picked.text}
      </Tag>
      {arabic && arabic !== picked.text && (
        <span className={`${u.arabic} ${k.apiArabic}`} lang="ar">
          {arabic}
        </span>
      )}
    </Wrap>
  );
}

export type PillTone = 'green' | 'muted' | 'ink' | 'amber' | 'danger';

/** A status in words (never colour alone). */
export function Pill({ tone = 'muted', children }: { tone?: PillTone; children: ReactNode }) {
  const cls = tone === 'green' ? `${u.pill} ${u.pillGreen}` : `${u.pill} ${k[`pill_${tone}`] ?? ''}`;
  return <span className={cls}>{children}</span>;
}

/** Full-width tappable row: leading visual, two lines, an optional trailing pill, and a chevron. */
export function Row({
  href,
  lead,
  title,
  sub,
  end,
  muted,
  label,
}: {
  href: string;
  lead?: ReactNode;
  title: ReactNode;
  sub?: ReactNode;
  end?: ReactNode;
  muted?: boolean;
  label?: string;
}) {
  return (
    <Link href={href} className={`${k.row} ${muted ? k.rowMuted : ''}`} aria-label={label}>
      {lead && <span className={k.rowLead}>{lead}</span>}
      <span className={k.rowText}>
        <span className={k.rowTitle}>{title}</span>
        {sub && <span className={k.rowSub}>{sub}</span>}
      </span>
      {end && <span className={k.rowEnd}>{end}</span>}
      <IconChevronRight size={20} className={`${ICON_FLIP_RTL} ${k.rowChevron}`} />
    </Link>
  );
}

/** Explanation + sign-in for a private screen (no fabricated data). */
export function SignInPrompt({ title, body, next }: { title: string; body: string; next: string }) {
  const t = useT();
  return (
    <>
      <div className={u.stack} style={{ gap: '0.5rem' }}>
        <h1 className={u.title}>{title}</h1>
        <p className={u.muted}>{body}</p>
      </div>
      <ActionBar>
        <Link className={`${u.btn} ${u.btnBlock}`} href={`/sign-in?next=${encodeURIComponent(next)}`}>
          {t('ui.signIn')}
        </Link>
      </ActionBar>
    </>
  );
}

// ---------- Business names ----------

type NamedBusiness = { name?: LocalizedText | string; slug?: string };

/** A business name without the seed's "Demo " prefix, in the reader's language. */
export function shopNameIn(b: NamedBusiness | undefined, locale: Locale): string {
  if (!b) return '';
  if (locale === 'ar') {
    const ar = (typeof b.name === 'object' ? b.name?.ar?.trim() : '') || businessArabic(b as Parameters<typeof businessArabic>[0]);
    if (ar) return ar;
  }
  return cleanName(text(b.name));
}

export interface MapShops {
  region: Region | undefined;
  locations: Location[] | undefined;
  /** One location (first branch) per business on the map. */
  byId: Map<string, Location>;
  /** Business ids the map knows; null until the map answered. */
  known: ReadonlySet<string> | null;
  error: unknown;
}

/** The region and every business on the map (one entry per business). */
export function useMapShops(): MapShops {
  const { region, locations, error } = useLocations();
  const byId = useMemo(() => new Map(uniqueBusinesses(locations).map((l) => [l.business.id, l])), [locations]);
  const known = useMemo(() => (locations ? new Set(byId.keys()) : error ? new Set<string>() : null), [locations, byId, error]);
  return { region, locations, byId, known, error };
}

export interface Shops extends MapShops {
  ready: boolean;
  /** Name in the reader's language; empty while unknown. */
  name: (businessId: string) => string;
  /** The Arabic name (shown under the English one). */
  arabic: (businessId: string) => string;
  photo: (businessId: string) => PhotoKey;
}

/** Names and photos for business ids: from the map, and ids the map lacks are fetched once (GET /businesses/{id}). */
export function useShopNames(base: MapShops, ids: readonly string[]): Shops {
  const { locale } = useLocale();
  const fallback = useBusinessFallback(ids, base.known);
  const { byId } = base;

  const find = useCallback((id: string): NamedBusiness | ShopSummary | undefined => byId.get(id)?.business ?? fallback.get(id), [byId, fallback]);
  const name = useCallback((id: string) => shopNameIn(find(id), locale), [find, locale]);
  const arabic = useCallback(
    (id: string) => {
      const b = find(id);
      return b ? businessArabic(b as Parameters<typeof businessArabic>[0]) : '';
    },
    [find],
  );
  const photo = useCallback((id: string) => businessPhoto(find(id) as Parameters<typeof businessPhoto>[0]), [find]);

  return { ...base, ready: base.known !== null, name, arabic, photo };
}

/** Both at once, when the ids do not depend on the region. */
export function useShops(ids: readonly string[] = []): Shops {
  return useShopNames(useMapShops(), ids);
}
