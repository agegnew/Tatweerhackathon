'use client';

import type { ReactNode } from 'react';
import { useDescribeError, useT } from '@liwa/i18n';
import { cx } from '../cx';
import { IconAlert } from '../icons';
import s from './feedback.module.css';

export interface ErrorStateProps {
  /** Any thrown value: ApiError (@liwa/api-client or the customer core/api), a fetch TypeError, an Error. */
  error: unknown;
  /** Shows "Try again". */
  onRetry?: () => void;
  /** Replaces the translated title (keep it one sentence). */
  title?: ReactNode;
  /** One more sentence under the title. */
  body?: ReactNode;
  /** Extra action after "Try again" (e.g. a BackLink or a "Go to Home" link). */
  action?: ReactNode;
  /** When the form already shows the field errors, a VALIDATION_ERROR with field details renders nothing. */
  fieldErrorsShown?: boolean;
  className?: string;
}

/**
 * Inline error with a way forward: translated message by error code, "Try again", and "Reference: 1a2b3c4d" (first 8
 * characters of the request id) for support. role="alert". Renders nothing for a cancelled request.
 */
export function ErrorState({ error, onRetry, title, body, action, fieldErrorsShown, className }: ErrorStateProps) {
  const describe = useDescribeError();
  const t = useT();
  const d = describe(error);
  if (!d) return null;
  if (fieldErrorsShown && d.code === 'VALIDATION_ERROR' && Object.keys(d.fieldErrors).length > 0) return null;
  return (
    <div className={cx(s.errorBlock, className)} role="alert">
      <IconAlert size={18} />
      <div className={s.errorText}>
        <p className={s.errorTitle}>{title ?? d.title}</p>
        {body && <p>{body}</p>}
        {(onRetry || action) && (
          <div className={s.errorActions}>
            {onRetry && (
              <button type="button" className={s.errorRetry} onClick={onRetry}>
                {t('ui.retry')}
              </button>
            )}
            {action}
          </div>
        )}
        {d.reference && (
          <p className={s.errorRef}>
            {t('ui.reference', { id: '' })}
            <bdi dir="ltr" className={s.errorRefId}>
              {d.reference}
            </bdi>
          </p>
        )}
      </div>
    </div>
  );
}

/** Alias used by the design spec and platform-fe. */
export const ErrorBlock = ErrorState;
