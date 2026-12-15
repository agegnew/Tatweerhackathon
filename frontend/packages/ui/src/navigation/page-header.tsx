import type { ReactNode } from 'react';
import { cx } from '../cx';
import s from './navigation.module.css';

export interface PageHeaderProps {
  title: ReactNode;
  /** One muted line ("12 open · 3 ready"). */
  subtitle?: ReactNode;
  /** A <BackLink> above the title on detail pages. */
  back?: ReactNode;
  /** Status chips beside the title. */
  badges?: ReactNode;
  /** At the inline end on desktop: at most one primary Button plus ghost/secondary ones. On phones they wrap below. */
  actions?: ReactNode;
  /** Heading level (default h1). */
  as?: 'h1' | 'h2';
  className?: string;
}

export function PageHeader({ title, subtitle, back, badges, actions, as: Heading = 'h1', className }: PageHeaderProps) {
  // Buttons guide, text does not (rulings): a long description line is never shown; short facts (counts, status) are.
  const shownSubtitle = typeof subtitle === 'string' && subtitle.length > 48 ? null : subtitle;
  return (
    <header className={cx(s.pageHeader, className)}>
      {back && <div className={s.pageBack}>{back}</div>}
      <div className={s.pageMain}>
        <div className={s.pageHeadings}>
          <Heading className={s.pageTitle}>{title}</Heading>
          {badges && <div className={s.pageBadges}>{badges}</div>}
          {shownSubtitle && <p className={s.pageSubtitle}>{shownSubtitle}</p>}
        </div>
        {actions && <div className={s.pageActions}>{actions}</div>}
      </div>
    </header>
  );
}
