import type { CSSProperties, ReactNode } from 'react';
import { cx } from '../cx';
import s from './feedback.module.css';

export interface SkeletonProps {
  width?: CSSProperties['width'];
  height?: CSSProperties['height'];
  /** Corner radius (default 18). */
  radius?: CSSProperties['borderRadius'];
  className?: string;
}

/** Shimmering placeholder (static under reduced motion). Always inside a LoadingArea, which announces the loading. */
export function Skeleton({ width = '100%', height = 16, radius, className }: SkeletonProps) {
  return <span className={cx(s.skeleton, className)} style={{ width, height, borderRadius: radius }} aria-hidden="true" />;
}

/** Text lines; the last one is shorter. */
export function SkeletonText({ lines = 3, className }: { lines?: number; className?: string }) {
  return (
    <span className={cx(s.skeletonStack, className)} aria-hidden="true">
      {Array.from({ length: lines }, (_, i) => (
        <Skeleton key={i} height={14} radius={8} width={i === lines - 1 && lines > 1 ? '62%' : '100%'} />
      ))}
    </span>
  );
}

/** List placeholder: `count` rows of `height` px (default 92, a ListRow). */
export function SkeletonRows({ count = 3, height = 92, className }: { count?: number; height?: number; className?: string }) {
  return (
    <span className={cx(s.skeletonStack, s.skeletonRows, className)} aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <Skeleton key={i} height={height} radius={20} />
      ))}
    </span>
  );
}

export interface LoadingAreaProps {
  loading: boolean;
  /** Read by screen readers while loading ("Loading orders…"). */
  label: string;
  /** Shown while loading (skeletons). */
  fallback: ReactNode;
  children?: ReactNode;
  className?: string;
}

/** Wraps a region that loads: aria-busy plus a hidden live "Loading…" text, then the content. */
export function LoadingArea({ loading, label, fallback, children, className }: LoadingAreaProps) {
  return (
    <div className={className} aria-busy={loading || undefined}>
      <p className={s.srOnly} role="status">
        {loading ? label : ''}
      </p>
      {loading ? fallback : children}
    </div>
  );
}
