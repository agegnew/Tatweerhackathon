// Route-level placeholder while the catalog screens resolve their params / search params (no data, no hooks).
import { Skeleton, SkeletonRows } from '@liwa/ui';
import c from './catalog.module.css';

export function CatalogSkeleton({ editor = false }: { editor?: boolean }) {
  if (editor) {
    return (
      <div className={c.editor} aria-hidden="true">
        <Skeleton height={36} width="40%" radius={12} />
        <Skeleton height={36} width="70%" radius={12} />
        <div className={c.columns}>
          <div className={c.column}>
            <Skeleton height={160} radius={24} />
            <Skeleton height={360} radius={24} />
          </div>
          <div className={c.column}>
            <Skeleton height={200} radius={24} />
            <Skeleton height={180} radius={24} />
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className={c.editor} aria-hidden="true">
      <Skeleton height={40} width="45%" radius={12} />
      <Skeleton height={44} radius={999} />
      <SkeletonRows count={4} height={88} />
    </div>
  );
}
