'use client';

// Store page sections that only appear when there is something to show: the shop's live posts and coming events,
// its other branches, and its public contact. Each hides itself while loading, when empty, or when its read fails,
// so the store never breaks because of them.
import Link from 'next/link';
import { useLocale, useT } from '@liwa/i18n';
import type { Page } from '@/core/api';
import { hoursSummary } from '@/core/format';
import { ICON_FLIP_RTL, IconChevronRight, IconExternal, IconMail, IconNavigate } from '@/core/ui/icons';
import { demoText } from '@/core/demo-text';
import u from '@/core/ui/ui.module.css';
import { useApi } from '@/core/use-api';
import { directionsUrl, OpenState, useMinuteClock, type Branch, type Location, type PublicContact } from '@/features/discovery';
import { EventRow, type LiwaEvent } from '@/features/events';
import { PostRow, useBusinessPosts } from '@/features/live';
import { storefrontCopy } from './copy';
import st from './store.module.css';

export function StoreUpdates({
  businessId,
  shopName,
  regionId,
  poster,
  byBusiness,
  byBranch,
}: {
  businessId: string;
  shopName: string;
  regionId: string | undefined;
  poster: string;
  byBusiness: ReadonlyMap<string, Location>;
  byBranch: ReadonlyMap<string, Location>;
}) {
  const t = useT(storefrontCopy);
  const now = useMinuteClock();
  const { posts } = useBusinessPosts(businessId, regionId);
  const events = useApi<Page<LiwaEvent>>(regionId ? `/events?regionId=${regionId}&limit=50` : null);
  const live = posts.filter((p) => !p.endsAt || now === null || Date.parse(p.endsAt) > now).slice(0, 2);
  const coming = (events.data?.data ?? []).filter((e) => e.businessId === businessId && (now === null || Date.parse(e.endsAt) > now)).slice(0, 3);

  return (
    <>
      {live.length > 0 && (
        <section aria-labelledby="store-latest" className={st.section}>
          <h2 id="store-latest" className={u.h2}>
            {t('updates.latest', { shop: shopName })}
          </h2>
          <ul className={st.updateList}>
            {live.map((p) => (
              <li key={p.id}>
                <PostRow post={p} now={now} poster={poster} />
              </li>
            ))}
          </ul>
          <Link href="/feed" className={st.moreLink}>
            {t('updates.seeAll')}
            <IconChevronRight size={16} className={ICON_FLIP_RTL} />
          </Link>
        </section>
      )}
      {coming.length > 0 && (
        <section aria-labelledby="store-coming" className={st.section}>
          <h2 id="store-coming" className={u.h2}>
            {t('updates.comingUp')}
          </h2>
          <ul className={st.updateList}>
            {coming.map((e) => (
              <li key={e.id}>
                <EventRow event={e} byBusiness={byBusiness} byBranch={byBranch} />
              </li>
            ))}
          </ul>
          <Link href="/events" className={st.moreLink}>
            {t('updates.allEvents')}
            <IconChevronRight size={16} className={ICON_FLIP_RTL} />
          </Link>
        </section>
      )}
    </>
  );
}

/** The shop's other pickup points (the first branch stays the pickup point, as before). */
export function AlsoAt({ branches }: { branches: Branch[] }) {
  const t = useT(storefrontCopy);
  const { locale } = useLocale();
  if (branches.length === 0) return null;
  return (
    <section aria-labelledby="store-also" className={st.section}>
      <h2 id="store-also" className={u.h3}>
        {t('alsoAt.title')}
      </h2>
      <ul className={st.alsoList}>
        {branches.map((b) => (
          <li key={b.id} className={st.alsoRow}>
            <span className={st.alsoText}>
              <strong>{demoText(b.name, locale)}</strong>
              <span className={`${u.small} ${u.muted}`}>{demoText(b.publicAddress, locale)}</span>
              <OpenState branch={b} className={u.small} />
              <span className={`${u.caption} ${u.muted}`}>{hoursSummary(b.hours)}</span>
            </span>
            <a
              className={`${u.btn} ${u.btnSecondary} ${st.alsoDirections}`}
              href={directionsUrl(b.coordinates.latitude, b.coordinates.longitude)}
              target="_blank"
              rel="noreferrer"
              aria-label={`${t('directions')}: ${b.name}`}
            >
              <IconNavigate size={18} />
              <span className={st.alsoDirectionsText}>{t('directions')}</span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

const PhoneIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M5 4h3.5l1.5 4.5-2.25 1.5a11 11 0 0 0 6.25 6.25L15.5 14l4.5 1.5V19a1 1 0 0 1-1 1A16 16 0 0 1 4 5a1 1 0 0 1 1-1Z" />
  </svg>
);

/** Phone, email and website from the shop's public contact. Hidden when all are empty (the seed has none). */
export function StoreContact({ contact }: { contact: PublicContact | undefined }) {
  const t = useT(storefrontCopy);
  const phone = contact?.phone?.trim();
  const email = contact?.email?.trim();
  const website = safeWebsite(contact?.website);
  if (!phone && !email && !website) return null;
  return (
    <section aria-labelledby="store-contact" className={st.section}>
      <h2 id="store-contact" className={u.h3}>
        {t('contact.title')}
      </h2>
      <ul className={st.contactList}>
        {phone && (
          <li>
            <a className={st.contactRow} href={`tel:${phone.replace(/[^\d+]/g, '')}`} aria-label={t('contact.call', { phone })}>
              <PhoneIcon />
              <span dir="ltr">{phone}</span>
            </a>
          </li>
        )}
        {email && (
          <li>
            <a className={st.contactRow} href={`mailto:${email}`} aria-label={t('contact.email', { email })}>
              <IconMail size={18} />
              <span dir="ltr">{email}</span>
            </a>
          </li>
        )}
        {website && (
          <li>
            <a className={st.contactRow} href={website.href} target="_blank" rel="noopener noreferrer">
              <IconExternal size={18} />
              <span>
                {t('contact.website')} <span className={`${u.muted} ${u.small}`} dir="ltr">{website.host}</span>
              </span>
              <span className={u.srOnly}>{t('contact.websiteHint')}</span>
            </a>
          </li>
        )}
      </ul>
    </section>
  );
}

/** Only http(s) links, so a stored "javascript:" value can never become a link. */
function safeWebsite(raw: string | undefined): { href: string; host: string } | null {
  const value = raw?.trim();
  if (!value) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    return { href: url.href, host: url.host.replace(/^www\./, '') };
  } catch {
    return null;
  }
}
