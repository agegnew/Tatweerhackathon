'use client';

// /admin (admin-ops §3.2): one grant → straight to that region; several → a card per region with the role and a
// one-line summary of what this person can do there; the last used region first. No grant is handled by ConsoleGate.
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { pickText, useLocale, useT } from '@liwa/i18n';
import { PageHeader, StatusChip } from '@liwa/ui';
import { IconChevronRight, IconPin, ICON_FLIP_RTL } from '@liwa/ui/icons';
import { AccessGate } from '@/core/shell/boot';
import { BarePage, LanguageButton, useRoleLabel } from '@/core/shell/no-access';
import { regionDisplayName } from '@/core/region';
import { useSession, type RegionGrant } from '@/core/session';
import u from '@/core/ui/admin.module.css';
import { regionsCopy } from './copy';

const SUMMARY: Array<[keyof typeof regionsCopy.en.can, string[]]> = [
  ['verify', ['region.businesses.verify']],
  ['suspend', ['region.businesses.suspend']],
  ['moderate', ['region.content.moderate']],
  ['help', ['region.support.read']],
  ['events', ['region.events.manage']],
  ['challenges', ['region.challenges.manage']],
  ['campaigns', ['region.campaigns.manage', 'region.fulfillment.read', 'region.fulfillment.operate', 'region.fulfillment.manage']],
  ['money', ['region.campaigns.finance', 'region.payments.support']],
  ['insights', ['region.analytics.read']],
];

function readLastRegion(): string | null {
  try {
    return localStorage.getItem('liwa.admin.lastRegion');
  } catch {
    return null;
  }
}

export function RegionPicker() {
  const t = useT(regionsCopy);
  const { locale } = useLocale();
  const router = useRouter();
  const roleLabel = useRoleLabel();
  const { access, regions } = useSession();
  const grants = access?.regionMemberships ?? [];
  const single = grants.length === 1 ? grants[0].regionId : null;
  const [last] = useState(readLastRegion);

  useEffect(() => {
    if (single) router.replace(`/${single}`);
  }, [single, router]);

  if (single) return <AccessGate />;

  const ordered: RegionGrant[] = [...grants].sort((a, b) => Number(b.regionId === last) - Number(a.regionId === last));
  return (
    <BarePage top={<LanguageButton />}>
      <PageHeader title={t('title')} subtitle={t('subtitle')} />
      <ul className={u.list}>
        {ordered.map((g) => {
          const region = regions.find((r) => r.id === g.regionId);
          const name = regionDisplayName(region, g.regionId, locale);
          const other = pickText(region?.name, locale === 'ar' ? 'en' : 'ar');
          const can = SUMMARY.filter(([, perms]) => perms.some((p) => g.permissions.includes(p))).map(([k]) => t(`can.${k}`));
          return (
            <li key={g.regionId} className={u.row}>
              <span className={u.rowMain}>
                <span className={u.rowTitle}>
                  <IconPin size={18} />
                  <Link href={`/${g.regionId}`} className={u.rowLink} aria-label={t('open', { region: name })}>
                    {name}
                  </Link>
                  {g.regionId === last && <StatusChip tone="info" label={t('lastUsed')} size="s" />}
                </span>
                {other.text && other.text !== name && (
                  <span className={u.rowArabic} lang={other.lang}>
                    {other.text}
                  </span>
                )}
                <span className={u.rowMeta}>
                  <span>{roleLabel(g.role)}</span>
                  {region?.timezone && <span dir="ltr">{region.timezone}</span>}
                </span>
                {can.length > 0 && <span className={u.rowMeta}>{can.join(' · ')}</span>}
              </span>
              <span className={u.rowActions} aria-hidden="true">
                <IconChevronRight size={20} className={ICON_FLIP_RTL} />
              </span>
            </li>
          );
        })}
      </ul>
    </BarePage>
  );
}
