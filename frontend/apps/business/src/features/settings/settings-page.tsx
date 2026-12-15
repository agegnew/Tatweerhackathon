'use client';

// /business/[businessId]/settings — "Shop settings" (13-UI-UX §5, ruling 7): one place that groups the shop profile and
// contact, the shop page QR, locations, team and the person's own account. Each block links to the screen that edits
// it. Logo and cover are not offered: the API has no field for them yet (no placeholder, ruling 7).
import { useState, useSyncExternalStore, type FormEvent } from 'react';
import type { User } from '@liwa/api-client';
import { useLanguageSwitch, useLocale, useT } from '@liwa/i18n';
import { Button, ButtonLink, ErrorState, Field, Input, PageHeader, QrCode, StatusChip, toast } from '@liwa/ui';
import { IconCopy, IconExternal, IconGlobe, IconLogOut } from '@liwa/ui/icons';
import { api } from '@/core/api';
import { useBusiness } from '@/core/business';
import { useCategoryLabel, useCoreT } from '@/core/labels';
import { sectionHref } from '@/core/permissions';
import { isPlaceholderName, useSession } from '@/core/session';
import p from '@/core/page.module.css';
import { settingsCopy } from './copy';
import { OrderCallCard } from './order-call-card';
import s from './settings.module.css';

export function SettingsPage() {
  const t = useT(settingsCopy);
  const tc = useCoreT();
  const biz = useBusiness();
  const { locale } = useLocale();
  const categoryLabel = useCategoryLabel();
  const { business, businessId, status, isVerified, needsChanges } = biz;
  const contact = business.publicContact ?? {};
  const contactRows = [contact.phone, contact.email, contact.website].filter((x): x is string => !!x);
  const activeBranches = biz.branches.filter((b) => b.status === 'ACTIVE').length;
  const canEditProfile = biz.can('business.profile.write') && (status === 'DRAFT' || status === 'REJECTED' || status === 'VERIFIED');

  return (
    <div className={p.form}>
      <PageHeader title={t('title')} subtitle={t('subtitle')} />

      {/* New-order phone calls first: the one switch an owner comes here for during the festival. */}
      {biz.can('business.profile.write') && <OrderCallCard />}

      <section className={p.card} aria-labelledby="set-shop">
        <div className={p.rowBetween}>
          <h2 id="set-shop" className={p.cardTitle}>
            {t('shop.title')}
          </h2>
          <StatusChip family="Business" value={status} label={needsChanges ? tc('banner.needsChangesChip') : undefined} />
        </div>
        <dl className={p.dl}>
          <div>
            <dt>{t('shop.name')}</dt>
            <dd dir="auto" lang={locale === 'ar' && business.name.ar ? 'ar' : 'en'}>
              {locale === 'ar' && business.name.ar ? business.name.ar : business.name.en}
            </dd>
          </div>
          <div>
            <dt>{t('shop.category')}</dt>
            <dd>{categoryLabel(business.category)}</dd>
          </div>
          <div>
            <dt>{t('shop.contact')}</dt>
            <dd>
              {contactRows.length === 0 ? (
                <span className={p.muted}>{t('shop.noContact')}</span>
              ) : (
                <ul className={p.plainList}>
                  {contactRows.map((c) => (
                    <li key={c} dir="ltr" className={s.ltr}>
                      {c}
                    </li>
                  ))}
                </ul>
              )}
            </dd>
          </div>
        </dl>
        <div className={p.actions}>
          <ButtonLink href={sectionHref(businessId, 'profile')} variant="secondary">
            {canEditProfile ? t('shop.edit') : t('shop.view')}
          </ButtonLink>
          {biz.can('business.verification.read') && !isVerified && (
            <ButtonLink href={`${sectionHref(businessId, 'profile')}#review`} variant="ghost">
              {t('shop.reviewOpen')}
            </ButtonLink>
          )}
        </div>
      </section>

      <Storefront />

      {biz.can('branches.read') && (
        <section className={p.card} aria-labelledby="set-locations">
          <h2 id="set-locations" className={p.cardTitle}>
            {t('locations.title')}
          </h2>
          <p className={p.muted}>{t('locations.summary', { count: biz.branches.length, active: activeBranches })}</p>
          <div className={p.actions}>
            <ButtonLink href={sectionHref(businessId, 'branches')} variant="secondary">
              {t('locations.manage')}
            </ButtonLink>
          </div>
        </section>
      )}

      {biz.can('memberships.read') && (
        <section className={p.card} aria-labelledby="set-team">
          <h2 id="set-team" className={p.cardTitle}>
            {t('team.title')}
          </h2>
          <p className={p.muted}>{t('team.body')}</p>
          <div className={p.actions}>
            <ButtonLink href={sectionHref(businessId, 'team')} variant="secondary">
              {t('team.manage')}
            </ButtonLink>
          </div>
        </section>
      )}

      <AccountCard />
    </div>
  );
}

const subscribeNothing = () => () => undefined;
const readOrigin = () => window.location.origin;
const noOrigin = () => '';

function Storefront() {
  const t = useT(settingsCopy);
  const { businessId, isVerified } = useBusiness();
  // The visitor app lives on the same origin (no basePath): a plain <a href>.
  const path = `/businesses/${businessId}`;
  const origin = useSyncExternalStore(subscribeNothing, readOrigin, noOrigin);
  const url = `${origin}${path}`;

  if (!isVerified) {
    return (
      <section className={p.card} aria-labelledby="set-storefront">
        <h2 id="set-storefront" className={p.cardTitle}>
          {t('storefront.title')}
        </h2>
        <p className={p.muted}>{t('storefront.notYet')}</p>
      </section>
    );
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      toast.success(t('storefront.copied'));
    } catch {
      // Clipboard blocked: the QR and the link still work.
    }
  }

  return (
    <section className={p.card} aria-labelledby="set-storefront">
      <h2 id="set-storefront" className={p.cardTitle}>
        {t('storefront.title')}
      </h2>
      <p className={p.muted}>{t('storefront.body')}</p>
      <div className={s.storefront}>
        {origin && (
          <div className={s.qr}>
            <QrCode value={url} size={180} label={t('storefront.qr')} />
          </div>
        )}
        <div className={p.stackTight}>
          <span className={`${s.ltr} ${p.small}`} dir="ltr">
            {url || path}
          </span>
          <div className={p.actions}>
            <Button variant="secondary" iconStart={<IconCopy size={18} />} onClick={() => void copy()}>
              {t('storefront.copy')}
            </Button>
            <ButtonLink href={path} external variant="ghost" iconEnd={<IconExternal size={16} />}>
              {t('storefront.open')}
            </ButtonLink>
          </div>
        </div>
      </div>
    </section>
  );
}

function AccountCard() {
  const t = useT(settingsCopy);
  const { me, updateMe, signOut } = useSession();
  const lang = useLanguageSwitch();
  const initial = me && !isPlaceholderName(me.displayName) ? (me.displayName ?? '') : '';
  const [name, setName] = useState(initial);
  const [error, setError] = useState<string | undefined>();
  const [failure, setFailure] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const dirty = name.trim() !== initial.trim();

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      setError(t('account.nameError'));
      return;
    }
    setError(undefined);
    setFailure(null);
    setBusy(true);
    try {
      const res = await api.patch<{ data: User }>('/me', { displayName: name.trim() });
      updateMe(res.data);
      toast.success(t('account.saved'));
    } catch (err) {
      setFailure(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={p.card} aria-labelledby="set-account">
      <h2 id="set-account" className={p.cardTitle}>
        {t('account.title')}
      </h2>
      <form className={p.stackTight} onSubmit={save} noValidate>
        <Field label={t('account.name')} hint={t('account.nameHint')} error={error}>
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} autoComplete="name" dir="auto" disabled={busy} />
        </Field>
        {failure !== null && <ErrorState error={failure} fieldErrorsShown />}
        {dirty && (
          <div>
            <Button type="submit" variant="primary" loading={busy} loadingLabel={t('account.saving')}>
              {t('account.save')}
            </Button>
          </div>
        )}
      </form>
      <div className={s.accountActions}>
        <Button variant="secondary" iconStart={<IconGlobe size={18} />} onClick={lang.toggle} aria-label={lang.ariaLabel}>
          <span lang={lang.other}>{lang.label}</span>
        </Button>
        <ButtonLink href="/" external variant="ghost" iconEnd={<IconExternal size={16} />}>
          {t('account.visitorApp')}
        </ButtonLink>
        <Button
          variant="ghost"
          className={p.danger}
          iconStart={<IconLogOut size={18} />}
          loading={leaving}
          loadingLabel={t('account.signingOut')}
          onClick={() => {
            setLeaving(true);
            void signOut();
          }}
        >
          {t('account.signOut')}
        </Button>
      </div>
    </section>
  );
}
