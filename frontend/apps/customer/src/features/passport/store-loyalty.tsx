'use client';

// For a business page (composed by the storefront owner): the live challenges this shop takes part in, and the
// visitor's own visit code ("At the stall? Collect a visit stamp"). Renders the visit row alone until challenges load,
// and nothing about challenges when there are none.
import { pickText, useLocale, useT } from '@liwa/i18n';
import { IconQr, IconTrophy } from '@/core/ui/icons';
import u from '@/core/ui/ui.module.css';
import { useNow } from '@/core/use-countdown';
import { useRegion } from '@/features/discovery';
import { passportCopy } from './copy';
import { hasStarted, isChallengeEnded, useChallenges } from './data';
import { Row } from './kit';
import k from './loyalty.module.css';

export function StoreLoyalty({ businessId }: { businessId: string }) {
  const t = useT(passportCopy);
  const { locale } = useLocale();
  const { region } = useRegion();
  const challenges = useChallenges(region?.id, []);
  const now = useNow();
  const here = (challenges.live ?? []).filter(
    (c) =>
      !isChallengeEnded(c, now) &&
      hasStarted(c, now) &&
      (!c.rules.eligibleBusinessIds?.length || c.rules.eligibleBusinessIds.includes(businessId) || c.businessId === businessId),
  );

  return (
    <div className={k.list}>
      {here.slice(0, 2).map((c) => (
        <Row
          key={c.id}
          href={`/challenges/${c.id}`}
          lead={
            <span className={k.iconTile}>
              <IconTrophy size={22} />
            </span>
          }
          title={<span dir="auto">{t('store.partOf', { title: pickText(c.title, locale).text })}</span>}
        />
      ))}
      <Row
        href="/passport/code?purpose=VISIT"
        lead={
          <span className={`${k.iconTile} ${k.iconTileInk}`}>
            <IconQr size={22} />
          </span>
        }
        title={<span className={u.small}>{t('store.collectHere')}</span>}
      />
    </div>
  );
}
