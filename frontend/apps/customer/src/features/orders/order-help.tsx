'use client';

// "Need help?" on the order detail: how to reach the merchant (their public contact, else their Liwa page), the refund
// note (refunds are merchant-initiated, so there is no customer refund button), and the support-case request from
// features/support, passed in as `children` (admin-ops' HelpRequest is the single "Get help with this order").
import Link from 'next/link';
import type { ReactNode } from 'react';
import { useT } from '@liwa/i18n';
import { ICON_FLIP_RTL, IconChevronRight, IconExternal, IconMail, IconStore } from '@/core/ui/icons';
import u from '@/core/ui/ui.module.css';
import { ordersCopy } from './copy';
import o from './orders.module.css';
import type { Order, Seller } from './types';

function IconPhone({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2" />
    </svg>
  );
}

/** Only http(s) websites become links. */
function safeWebsite(raw: string | undefined): string | null {
  if (!raw) return null;
  const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  try {
    const url = new URL(withScheme);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

export function OrderHelp({ order, seller, name, children }: { order: Order; seller?: Seller; name: string; children?: ReactNode }) {
  const t = useT(ordersCopy);
  const contact = seller?.publicContact ?? {};
  const website = safeWebsite(contact.website);
  const phone = contact.phone?.trim();
  const email = contact.email?.trim();
  const open = order.status !== 'COMPLETED' && order.status !== 'CANCELLED';

  return (
    <section className={u.stack} aria-labelledby="help-title">
      <h2 id="help-title" className={u.h2}>
        {t('help.title')}
      </h2>
      {open && <p className={`${u.small} ${u.muted}`}>{t('help.late', { name })}</p>}
      <p className={`${u.small} ${u.muted}`}>{t('help.refundNote')}</p>
      <ul className={o.helpLinks}>
        {phone && (
          <li>
            <a className={o.helpLink} href={`tel:${phone.replace(/[^\d+]/g, '')}`}>
              <IconPhone />
              <span className={o.helpLinkText}>
                <span>{t('help.call', { name })}</span>
                <bdi className={`${u.caption} ${u.muted}`} dir="ltr">
                  {phone}
                </bdi>
              </span>
              <IconChevronRight size={18} className={ICON_FLIP_RTL} />
            </a>
          </li>
        )}
        {email && (
          <li>
            <a className={o.helpLink} href={`mailto:${email}`}>
              <IconMail size={20} />
              <span className={o.helpLinkText}>
                <span>{t('help.email', { name })}</span>
                <bdi className={`${u.caption} ${u.muted}`} dir="ltr">
                  {email}
                </bdi>
              </span>
              <IconChevronRight size={18} className={ICON_FLIP_RTL} />
            </a>
          </li>
        )}
        {website && (
          <li>
            <a className={o.helpLink} href={website} target="_blank" rel="noreferrer">
              <IconExternal size={20} />
              <span className={o.helpLinkText}>
                <span>{t('help.website', { name })}</span>
              </span>
              <IconChevronRight size={18} className={ICON_FLIP_RTL} />
            </a>
          </li>
        )}
        {!phone && !email && !website && (
          <li>
            <Link className={o.helpLink} href={`/businesses/${order.businessId}`}>
              <IconStore size={20} />
              <span className={o.helpLinkText}>
                <span>{t('help.visit', { name })}</span>
              </span>
              <IconChevronRight size={18} className={ICON_FLIP_RTL} />
            </Link>
          </li>
        )}
      </ul>
      {children}
    </section>
  );
}
