import type { ReactNode } from 'react';
import { brief } from '../brief';
import { cx } from '../cx';
import { IconAlert, IconCheckCircle, IconClock, IconInfo } from '../icons';
import s from './feedback.module.css';

export type MessageTone = 'neutral' | 'info' | 'pending' | 'success' | 'danger';

const ICONS: Record<MessageTone, ReactNode> = {
  neutral: <IconInfo size={18} />,
  info: <IconInfo size={18} />,
  pending: <IconClock size={18} />,
  success: <IconCheckCircle size={18} />,
  danger: <IconAlert size={18} />,
};

export interface BannerProps {
  tone?: MessageTone;
  /** Replaces the tone's icon; pass `null` for none. */
  icon?: ReactNode;
  /** One sentence. */
  children: ReactNode;
  /** One ghost-style action at the end ("See status", "Try again"). */
  action?: ReactNode;
  /** `status` (default, polite) or `alert` (interrupts: use only for something that just went wrong). */
  role?: 'status' | 'alert';
  className?: string;
}

/** Full-width strip under the top bar: business status, offline, "Your access has changed". */
export function Banner({ tone = 'neutral', icon, children, action, role = 'status', className }: BannerProps) {
  return (
    <div className={cx(s.banner, s[`tone_${tone}`], className)} role={role}>
      {icon === undefined ? ICONS[tone] : icon}
      <div className={s.bannerText}>{children}</div>
      {action && <div className={s.bannerAction}>{action}</div>}
    </div>
  );
}

export interface NoticeProps {
  tone?: MessageTone;
  icon?: ReactNode;
  title?: ReactNode;
  children?: ReactNode;
  className?: string;
  /** Announce politely when it appears (e.g. after an action). */
  live?: boolean;
}

/** Inline note inside a page or card (Nati's `.notice`). */
export function Notice({ tone = 'neutral', icon, title, children, className, live }: NoticeProps) {
  return (
    <div className={cx(s.notice, s[`tone_${tone}`], className)} role={live ? 'status' : undefined}>
      {icon === undefined ? ICONS[tone] : icon}
      <div className={s.noticeText}>
        {title && <p className={s.noticeTitle}>{title}</p>}
        {children}
      </div>
    </div>
  );
}

export interface EmptyStateProps {
  /** 26px icon shown in a 56px tile. */
  icon?: ReactNode;
  title: ReactNode;
  /** What will appear here and how to get it. */
  body?: ReactNode;
  /** At most one primary action. */
  action?: ReactNode;
  /** Optional ghost action. */
  secondaryAction?: ReactNode;
  /** Heading level (default h2). */
  as?: 'h1' | 'h2' | 'h3';
  /** Centre it (whole-page states). */
  centered?: boolean;
  className?: string;
}

export function EmptyState({ icon, title, body, action, secondaryAction, as: Heading = 'h2', centered, className }: EmptyStateProps) {
  return (
    <div className={cx(s.empty, centered && s.emptyCentered, className)}>
      {icon && (
        <span className={s.emptyIcon} aria-hidden="true">
          {icon}
        </span>
      )}
      <Heading className={s.emptyTitle}>{title}</Heading>
      {brief(body, 70) && <p className={s.emptyBody}>{body}</p>}
      {(action || secondaryAction) && (
        <div className={s.emptyActions}>
          {action}
          {secondaryAction}
        </div>
      )}
    </div>
  );
}
