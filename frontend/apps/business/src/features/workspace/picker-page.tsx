'use client';

// /business (biz-core §3.2, FE-007): one business → straight in; several → choose; none → register or follow an
// invitation. Names and statuses are read per membership (gap G8), in parallel, with skeleton rows meanwhile.
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useLocale, useT } from '@liwa/i18n';
import { Badge, Button, ButtonLink, EmptyState, ErrorState, Notice, Skeleton, StatusChip } from '@liwa/ui';
import { IconPlus, IconShield, IconStore } from '@liwa/ui/icons';
import { useBusinessNames } from '@/core/business-names';
import { useCoreT } from '@/core/labels';
import { useSession } from '@/core/session';
import { BootScreen } from '@/core/shell/boot-screen';
import { Frame } from '@/core/shell/frame';
import { useScopeLabel } from '@/core/shell/scope';
import { LAST_BUSINESS_KEY, LOST_BUSINESS_KEY, readBiz, removeBiz } from '@/core/storage';
import { workspaceCopy } from './copy';
import w from './workspace.module.css';

export function PickerPage() {
  const t = useT(workspaceCopy);
  const tc = useCoreT();
  const { locale } = useLocale();
  const router = useRouter();
  const params = useSearchParams();
  const pick = params.get('pick') === '1';
  const { access, signOut } = useSession();
  const scopeLabel = useScopeLabel();
  const memberships = (access?.businessMemberships ?? []).filter((m) => m.status === 'ACTIVE');
  const [lost] = useState(() => readBiz(LOST_BUSINESS_KEY));
  // One business: straight in (but stay when we just explained a lost access, or `?pick=1` asked for the list).
  const single = memberships.length === 1 && !pick && lost === null ? memberships[0].businessId : null;
  const names = useBusinessNames(single ? [] : memberships.map((m) => m.businessId));
  const [last] = useState(() => readBiz(LAST_BUSINESS_KEY, 'local'));

  useEffect(() => {
    if (lost !== null) removeBiz(LOST_BUSINESS_KEY);
  }, [lost]);

  useEffect(() => {
    if (single) router.replace(`/${single}`);
  }, [single, router]);

  if (single) return <BootScreen label={t('redirecting')} />;

  const lostNotice =
    lost !== null ? (
      <Notice tone="pending" live>
        {lost ? tc('access.lost', { name: lost }) : tc('access.lostUnnamed')}
      </Notice>
    ) : null;

  const regionCard =
    (access?.regionMemberships.length ?? 0) > 0 ? (
      <Notice tone="info" icon={<IconShield size={18} />} title={t('regionTitle')}>
        {t('regionBody')}{' '}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- the admin app is another Next app: plain <a> */}
        <a href="/admin">{t('adminApp')}</a>
      </Notice>
    ) : null;

  if (memberships.length === 0) {
    return (
      <Frame>
        <div className={w.page}>
          {lostNotice}
          <EmptyState
            as="h1"
            icon={<IconStore size={26} />}
            title={t('emptyTitle')}
            body={t('emptyBody')}
            action={
              <ButtonLink href="/start" variant="primary" size="l">
                {t('register')}
              </ButtonLink>
            }
            secondaryAction={
              <ButtonLink href="/" external variant="secondary" size="l">
                {t('visitorApp')}
              </ButtonLink>
            }
          />
          {regionCard}
          <div className={w.footer}>
            <button type="button" className={w.ghostButton} onClick={() => void signOut()}>
              {t('signOut')}
            </button>
          </div>
        </div>
      </Frame>
    );
  }

  return (
    <Frame>
      <div className={w.page}>
        <div className={w.head}>
          <h1 className={w.title}>{t('title')}</h1>
          <p className={w.muted}>{t('subtitle')}</p>
        </div>
        {lostNotice}
        <ul className={w.list}>
          {memberships.map((m) => {
            const b = names.byId[m.businessId];
            const failed = names.failed[m.businessId];
            const primary = b ? (locale === 'ar' && b.name.ar ? b.name.ar : b.name.en) : '';
            const secondary = b && locale === 'en' && b.name.ar ? b.name.ar : null;
            return (
              <li key={m.id} className={w.card}>
                <div>
                  {b ? (
                    <>
                      <h2 className={w.name} lang={locale === 'ar' && b.name.ar ? 'ar' : 'en'}>
                        {primary}
                      </h2>
                      {secondary && (
                        <p className={w.nameAr} lang="ar" dir="rtl">
                          {secondary}
                        </p>
                      )}
                    </>
                  ) : failed ? (
                    <ErrorState error={failed} title={t('loadFailed')} onRetry={names.retry} />
                  ) : (
                    <Skeleton width="60%" height={20} />
                  )}
                  <div className={w.meta}>
                    <Badge tone={m.role === 'OWNER' ? 'ink' : 'neutral'}>{tc(`role.${m.role}`)}</Badge>
                    {b && <StatusChip family="Business" value={b.status} size="s" />}
                    <span>{scopeLabel(m)}</span>
                    {last === m.businessId && <Badge tone="outline">{t('lastOpened')}</Badge>}
                  </div>
                </div>
                <ButtonLink href={`/${m.businessId}`} variant="primary" aria-label={primary ? t('openNamed', { name: primary }) : undefined}>
                  {t('open')}
                </ButtonLink>
              </li>
            );
          })}
        </ul>
        {regionCard}
        <div className={w.footer}>
          <ButtonLink href="/start" variant="secondary" iconStart={<IconPlus size={18} />}>
            {t('registerAnother')}
          </ButtonLink>
          <Button variant="ghost" onClick={() => void signOut()}>
            {t('signOut')}
          </Button>
        </div>
      </div>
    </Frame>
  );
}
