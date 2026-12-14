'use client';

// Small shared admin pieces: the reference toast after every write, "Load more", filter chips, relative ages with the
// absolute zoned time as a tooltip, and the "not in this region" state.
import { useCallback, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useT } from '@liwa/i18n';
import { Button, ButtonLink, EmptyState, ErrorState, LoadingArea, SkeletonRows, toast } from '@liwa/ui';
import { IconFlag } from '@liwa/ui/icons';
import { shortRef } from '../api';
import { coreCopy } from '../copy';
import { useWhen } from '../format';
import { useRegion, useRegionName } from '../region';
import s from './admin.module.css';

/**
 * "{Outcome}. Reference 1a2b3c4d. Recorded in the activity log." with "See activity" (Overview #activity) when the
 * person can read the log. The reference is the decision reference when the API returns one, else X-Request-Id.
 */
export function useReferenceToast() {
  const t = useT(coreCopy);
  const router = useRouter();
  const { regionId, can } = useRegion();
  const canAudit = can('region.audit.read');
  return useCallback(
    (outcome: string, reference?: string | null, replayed?: boolean) => {
      const sentence = /[.!؟?]$/.test(outcome.trim()) ? outcome.trim() : `${outcome.trim()}.`;
      const parts = [sentence];
      if (reference) parts.push(t('toast.reference', { ref: shortRef(reference) }));
      parts.push(t('toast.logged'));
      if (replayed) parts.push(t('toast.replayed'));
      toast.success(parts.join(' '), {
        action: canAudit ? { label: t('toast.seeActivity'), onClick: () => router.push(`/${regionId}#activity`) } : undefined,
      });
    },
    [t, router, regionId, canAudit],
  );
}

export function LoadMore({ hasMore, loading, error, onLoad }: { hasMore: boolean; loading: boolean; error?: unknown; onLoad: () => void }) {
  const t = useT(coreCopy);
  if (!hasMore) return null;
  return (
    <div className={s.listFooter}>
      <div className={s.stack} style={{ justifyItems: 'center' }}>
        {error !== undefined && error !== null && <ErrorState error={error} />}
        <Button variant="secondary" size="s" loading={loading} loadingLabel={t('state.loadingMore')} onClick={onLoad}>
          {t('state.loadMore')}
        </Button>
      </div>
    </div>
  );
}

export interface ChipOption<V extends string> {
  value: V;
  label: ReactNode;
  count?: number;
}

/** Toggle chips that filter a list (one selected). */
export function FilterChips<V extends string>({ options, value, onChange, label }: { options: ReadonlyArray<ChipOption<V>>; value: V; onChange: (v: V) => void; label: string }) {
  return (
    <div className={s.chips} role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" className={s.chip} aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
          <span>{o.label}</span>
          {o.count !== undefined && <span className={s.chipCount}>{o.count}</span>}
        </button>
      ))}
    </div>
  );
}

/** "3 days ago" with the zoned absolute time as the tooltip. */
export function AgeText({ value, className }: { value: string | null | undefined; className?: string }) {
  const w = useWhen();
  if (!value) return null;
  return (
    <time dateTime={new Date(value).toISOString()} title={w.whenZoned(value, true)} className={className}>
      {w.relative(value)}
    </time>
  );
}

/** "This isn't in {Region}." with a way back (a record of another region answers 404, like a missing one). */
export function NotInRegion({ backHref, backLabel }: { backHref: string; backLabel: string }) {
  const t = useT(coreCopy);
  const regionName = useRegionName();
  return (
    <EmptyState
      icon={<IconFlag size={26} />}
      title={t('state.notFound', { region: regionName })}
      action={
        <ButtonLink href={backHref} variant="secondary">
          {backLabel}
        </ButtonLink>
      }
    />
  );
}

/** Skeleton rows while a list loads (announced once). */
export function ListLoading({ label, count = 4, height = 72 }: { label?: string; count?: number; height?: number }) {
  const t = useT(coreCopy);
  return <LoadingArea loading label={label ?? t('state.loading')} fallback={<SkeletonRows count={count} height={height} />} />;
}
