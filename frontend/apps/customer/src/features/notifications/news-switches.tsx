'use client';

// One sender's news switches (cust-social §2.6), used on the store sheet, after a review, on /saved, on
// /notifications/settings and by cust-discovery's events page (REGION sender).
// - Every switch starts off unless the visitor already chose it; nothing here is ever turned on for them.
// - IN_APP always; EMAIL / SMS only for a verified email or phone (or to turn off an older choice). Never PUSH.
// - A tap saves at once (PUT /v1/me/consents), shows "Saved", and puts the switch back with a reason if it failed.
// - While the stored choices are unknown (loading, failed) no switch is drawn, so "off" is never shown by mistake.
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useId, useState } from 'react';
import { useT } from '@liwa/i18n';
import { ApiError } from '@/core/api';
import { useSession, type Me } from '@/core/session';
import u from '@/core/ui/ui.module.css';
import { useConsents } from './consents-store';
import { newsCopy } from './copy';
import n from './notifications.module.css';
import type { Channel, Sender } from './types';

const ORDER: readonly Channel[] = ['IN_APP', 'EMAIL', 'SMS'];

/** `GET /v1/me` carries `verifiedChannels` (the session type may not list it yet). */
function verifiedChannels(me: Me | null): readonly string[] {
  const list = (me as (Me & { verifiedChannels?: unknown }) | null)?.verifiedChannels;
  return Array.isArray(list) ? list.filter((c): c is string => typeof c === 'string') : [];
}

/** The channels this visitor can receive news on, plus any channel they once turned on (so it can be turned off). */
export function useOfferedChannels(sender?: Sender): Channel[] {
  const { me } = useSession();
  const consents = useConsents();
  const verified = verifiedChannels(me);
  return ORDER.filter(
    (c) =>
      c === 'IN_APP' ||
      (c === 'EMAIL' && verified.includes('EMAIL')) ||
      (c === 'SMS' && verified.includes('PHONE')) ||
      (sender !== undefined && consents.isGranted(sender, c)),
  );
}

/** "News: In Liwa, Email" or "News: Off" for one sender. Empty while the choices are unknown. */
export function useNewsSummary(sender: Sender): string {
  const t = useT(newsCopy);
  const consents = useConsents();
  const offered = useOfferedChannels(sender);
  if (consents.status !== 'ready') return '';
  const on = consents.grantedChannels(sender, offered);
  return on.length ? t('summary', { channels: on.map((c) => t(`channelShort.${c}`)).join(', ') }) : t('summaryOff');
}

export interface NewsSwitchesProps {
  sender: Sender;
  /** Where the choice is made, recorded with it: e.g. 'customer-web/store'. */
  source: string;
  className?: string;
}

export function NewsSwitches({ sender, source, className }: NewsSwitchesProps) {
  const t = useT(newsCopy);
  const path = usePathname();
  const id = useId();
  const consents = useConsents();
  const offered = useOfferedChannels(sender);
  const [errors, setErrors] = useState<Partial<Record<Channel, string>>>({});
  // Bumped on every save: shows "Saved" for 2 s (a counter, so two quick saves restart the timer).
  const [savedAt, setSavedAt] = useState(0);

  useEffect(() => {
    if (!savedAt) return;
    const timer = window.setTimeout(() => setSavedAt(0), 2000);
    return () => window.clearTimeout(timer);
  }, [savedAt]);

  if (consents.status === 'signed-out') {
    return (
      <Link href={`/sign-in?next=${encodeURIComponent(path)}`} className={`${u.btn} ${u.btnSecondary} ${u.btnBlock} ${className ?? ''}`}>
        {t('signIn')}
      </Link>
    );
  }

  if (consents.status === 'loading') {
    return (
      <div className={`${n.switches} ${className ?? ''}`} aria-busy="true">
        {offered.map((c) => (
          <div key={c} className={`${u.skeleton} ${n.switchSkeleton}`} />
        ))}
      </div>
    );
  }

  if (consents.status === 'error') {
    return (
      <div className={`${u.error} ${n.inlineError} ${className ?? ''}`} role="alert">
        <p>{t('loadFailed')}</p>
        <button type="button" className={`${u.textButton} ${n.retry}`} onClick={consents.reload}>
          {t('ui.retry')}
        </button>
      </div>
    );
  }

  async function toggle(channel: Channel) {
    const next = !consents.isGranted(sender, channel);
    setErrors((e) => ({ ...e, [channel]: undefined }));
    try {
      await consents.set(sender, channel, next, source);
      setSavedAt((x) => x + 1);
    } catch (err) {
      let message = t('errors.failed');
      if (err instanceof ApiError && err.status === 404 && next) message = sender.kind === 'BUSINESS' ? t('errors.businessGone') : t('errors.regionGone');
      else if (err instanceof ApiError && err.status === 429) message = t('errors.tooMany');
      setErrors((e) => ({ ...e, [channel]: message }));
    }
  }

  return (
    <div className={`${n.switches} ${className ?? ''}`} role="group" aria-describedby={`${id}-status`}>
      {offered.map((c) => {
        const on = consents.isGranted(sender, c);
        const busy = consents.isPending(sender, c);
        return (
          <div key={c} className={n.switchItem}>
            <button
              type="button"
              role="switch"
              aria-checked={on}
              aria-label={t(`switchLabel.${c}`, { name: sender.name })}
              aria-busy={busy || undefined}
              disabled={busy}
              className={n.switchRow}
              onClick={() => void toggle(c)}
            >
              <span className={n.switchText}>{t(`channel.${c}`)}</span>
              <span className={n.switchState} aria-hidden="true">
                {on ? t('turnedOn') : t('turnedOff')}
              </span>
              <span className={n.track} aria-hidden="true">
                <span className={n.knob} />
              </span>
            </button>
            {errors[c] && (
              <p className={`${u.small} ${n.switchError}`} role="alert">
                {errors[c]}
              </p>
            )}
          </div>
        );
      })}
      <p id={`${id}-status`} className={`${u.caption} ${n.savedNote}`} aria-live="polite">
        {savedAt ? t('saved') : ''}
      </p>
    </div>
  );
}
