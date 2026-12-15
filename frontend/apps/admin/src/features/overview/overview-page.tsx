'use client';

// TEMPORARY region index (admin-ops §3.3): greeting, Needs attention and Activity. admin-programs replaces
// app/(console)/[regionId]/page.tsx with its Impact dashboard and embeds <AttentionStrip /> and <ActivityFeed />.
import { useMemo } from 'react';
import { useT } from '@liwa/i18n';
import { PageHeader } from '@liwa/ui';
import { useWhen } from '@/core/format';
import { useRegionName } from '@/core/region';
import { firstName, useSession } from '@/core/session';
import u from '@/core/ui/admin.module.css';
import { ActivityFeed } from '@/features/activity';
import { AttentionStrip } from './attention-strip';
import { overviewCopy } from './copy';

function useGreeting(): string {
  const t = useT(overviewCopy);
  const { me } = useSession();
  const { zone } = useWhen();
  return useMemo(() => {
    const name = firstName(me);
    if (!name) return t('hello');
    const hour = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: zone }).format(new Date()));
    return t(hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening', { name });
  }, [me, zone, t]);
}

export function OverviewPage() {
  const t = useT(overviewCopy);
  const w = useWhen();
  const regionName = useRegionName();
  const greeting = useGreeting();
  return (
    <div className={u.page}>
      <PageHeader title={greeting} subtitle={t('today', { region: regionName, date: w.day(new Date(), true) })} />
      <AttentionStrip />
      <ActivityFeed />
    </div>
  );
}
