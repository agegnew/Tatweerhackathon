'use client';

// /business/invite/[token] (biz-core §3.4, FE-045). Anyone can open it; accepting needs the invited identity signed
// in. The token is only ever sent to the API: it is never shown, logged or stored.
import { useRouter } from 'next/navigation';
import { use, useState } from 'react';
import type { Branch, Business, Membership } from '@liwa/api-client';
import { useLocale, useT } from '@liwa/i18n';
import { Avatar, Button, ButtonLink, ErrorState, Notice } from '@liwa/ui';
import { IconCheckCircle, IconUsers } from '@liwa/ui/icons';
import { api, errorCode, useIntentKey } from '@/core/api';
import { usePermissionLabel } from '@/core/labels';
import { sortPermissions } from '@/core/permissions';
import { useSession } from '@/core/session';
import { BootScreen } from '@/core/shell/boot-screen';
import { Frame } from '@/core/shell/frame';
import { useScopeLabel } from '@/core/shell/scope';
import p from '@/core/page.module.css';
import { inviteCopy } from './copy';

type Joined = { membership: Membership; business: Business | null; branches: Branch[] };

const ERROR_TEXT: Record<string, 'invalid' | 'expired' | 'revoked' | 'stale' | 'used' | 'alreadyMember' | 'mismatch' | 'rateLimited'> = {
  INVALID_TOKEN_FORMAT: 'invalid',
  NOT_FOUND: 'invalid',
  INVITATION_EXPIRED: 'expired',
  INVITATION_REVOKED: 'revoked',
  INVITATION_STALE: 'stale',
  INVITATION_ALREADY_ACCEPTED: 'used',
  ALREADY_MEMBER: 'alreadyMember',
  INVITATION_IDENTITY_MISMATCH: 'mismatch',
  RATE_LIMITED: 'rateLimited',
};

export function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const t = useT(inviteCopy);
  const tc = useT();
  const { locale } = useLocale();
  const router = useRouter();
  const { status, me, error: sessionError, refresh, refreshAccess, signOut } = useSession();
  const permissionLabel = usePermissionLabel();
  const scopeLabel = useScopeLabel();
  const intent = useIntentKey();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const [joined, setJoined] = useState<Joined | null>(null);
  const invitePath = `/invite/${encodeURIComponent(token)}`;

  async function accept() {
    setBusy(true);
    setFailure(null);
    try {
      const body = { token };
      const res = await api.post<{ data: Membership }>(`/invitations/${encodeURIComponent(token)}/accept`, undefined, {
        idempotencyKey: intent.keyFor(body),
      });
      intent.reset();
      const membership = res.data;
      await refreshAccess();
      const [b, br] = await Promise.allSettled([
        api.get<{ data: Business }>(`/businesses/${membership.businessId}/management`, { quiet: true }),
        api.get<{ data: Branch[] }>(`/businesses/${membership.businessId}/management/branches`, { quiet: true, query: { limit: 100 } }),
      ]);
      setJoined({
        membership,
        business: b.status === 'fulfilled' ? b.value.data : null,
        branches: br.status === 'fulfilled' ? br.value.data : [],
      });
    } catch (err) {
      setFailure(err);
    } finally {
      setBusy(false);
    }
  }

  if (status === 'checking') return <BootScreen />;
  if (status === 'error') {
    return (
      <Frame>
        <ErrorState error={sessionError} onRetry={() => void refresh()} />
      </Frame>
    );
  }

  if (status !== 'signed-in') {
    return (
      <Frame>
        <section className={p.card} aria-labelledby="invite-title">
          <span aria-hidden="true">
            <IconUsers size={28} />
          </span>
          <h1 id="invite-title" className={p.sectionTitle}>
            {t('signedOutTitle')}
          </h1>
          <p className={p.muted}>{t('signedOutBody')}</p>
          <ButtonLink href={`/sign-in?next=${encodeURIComponent(invitePath)}`} variant="primary" size="l" block>
            {t('signInToAccept')}
          </ButtonLink>
        </section>
      </Frame>
    );
  }

  if (joined) {
    const { membership, business } = joined;
    const role = tc(`role.${membership.role}`);
    const name = business ? (locale === 'ar' && business.name.ar ? business.name.ar : business.name.en) : null;
    const perms = sortPermissions(membership.permissions.filter((x) => x !== 'business.read'));
    return (
      <Frame>
        <section className={p.card} aria-labelledby="joined-title">
          <span aria-hidden="true" style={{ color: 'var(--green)' }}>
            <IconCheckCircle size={32} />
          </span>
          <h1 id="joined-title" className={p.sectionTitle} role="status">
            {name ? t('joinedTitle', { name, role }) : t('joinedFallback', { role })}
          </h1>
          <div className={p.stackTight}>
            <h2 className={p.cardTitle}>{t('canDo')}</h2>
            <ul className={p.bullets}>
              {perms.map((x) => (
                <li key={x}>{permissionLabel(x)}</li>
              ))}
            </ul>
          </div>
          <p className={p.muted}>{t('locations', { scope: scopeLabel(membership, joined.branches) })}</p>
          <ButtonLink href={`/${membership.businessId}`} variant="primary" size="l" block>
            {t('openWorkspace')}
          </ButtonLink>
        </section>
      </Frame>
    );
  }

  const code = errorCode(failure);
  const known = code ? ERROR_TEXT[code] : undefined;
  return (
    <Frame>
      <section className={p.card} aria-labelledby="invite-title">
        <span aria-hidden="true">
          <IconUsers size={28} />
        </span>
        <h1 id="invite-title" className={p.sectionTitle}>
          {t('title')}
        </h1>
        <p className={p.muted}>{t('body')}</p>
        <div className={p.row}>
          <Avatar name={me?.displayName} size={32} />
          <span className={`${p.muted} ${p.small}`}>{t('signedInAs', { name: me?.displayName ?? '' })}</span>
        </div>
        {failure !== null &&
          (known ? (
            <Notice tone={known === 'alreadyMember' || known === 'used' ? 'info' : 'danger'} live>
              {t(`errors.${known}`)}
            </Notice>
          ) : (
            <ErrorState error={failure} onRetry={() => void accept()} />
          ))}
        {known === 'mismatch' ? (
          <Button variant="primary" size="l" block onClick={() => void signOut({ next: invitePath })}>
            {t('switchAccount')}
          </Button>
        ) : known === 'alreadyMember' || known === 'used' ? (
          <ButtonLink href="/?pick=1" variant="primary" size="l" block>
            {t('toBusinesses')}
          </ButtonLink>
        ) : known ? null : (
          <Button variant="primary" size="l" block loading={busy} loadingLabel={t('accepting')} onClick={() => void accept()}>
            {t('accept')}
          </Button>
        )}
        <Button variant="ghost" block onClick={() => router.push('/')}>
          {t('notNow')}
        </Button>
      </section>
    </Frame>
  );
}
