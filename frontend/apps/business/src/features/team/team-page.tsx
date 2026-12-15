'use client';

// /business/[businessId]/team (biz-core §3.8, FE-045): people, waiting invitations, former members.
// Names: the API returns only user ids (gap G2), so other people show as "Team member ####" until it does.
import { useState } from 'react';
import type { Membership } from '@liwa/api-client';
import { useFormat, useLocale, useT } from '@liwa/i18n';
import { Avatar, Badge, Button, ConfirmSheet, EmptyState, ErrorState, PageHeader, Skeleton, StatusChip, toast } from '@liwa/ui';
import { IconShield, IconUsers } from '@liwa/ui/icons';
import { useNow } from '@liwa/utils/hooks';
import { api, errorCode, isForbidden } from '@/core/api';
import { useBusiness, useBusinessQuery } from '@/core/business';
import { useCoreT, usePermissionLabel } from '@/core/labels';
import { useSession } from '@/core/session';
import { useScopeLabel } from '@/core/shell/scope';
import { NoAccess } from '@/core/shell/no-access';
import p from '@/core/page.module.css';
import { teamCopy } from './copy';
import { InviteSheet } from './invite-sheet';
import { MemberSheet } from './member-sheet';
import { summaryPermissions } from './summary';
import s from './team.module.css';

interface Invitation {
  id: string;
  expiresAt: string;
  status: string;
  deliveryStatus: 'SIMULATED' | 'QUEUED' | 'SENT' | string;
}

const ROLE_ORDER = { OWNER: 0, MANAGER: 1, STAFF: 2 } as const;

export function TeamPage() {
  const t = useT(teamCopy);
  const tc = useCoreT();
  const permLabel = usePermissionLabel();
  const fmt = useFormat();
  const { locale } = useLocale();
  const { me } = useSession();
  const biz = useBusiness();
  const scopeLabel = useScopeLabel();
  const now = useNow();
  const [editing, setEditing] = useState<Membership | null>(null);
  const [inviting, setInviting] = useState(false);
  const [cancelling, setCancelling] = useState<Invitation | null>(null);
  const [cancelBusy, setCancelBusy] = useState(false);
  const [cancelError, setCancelError] = useState<unknown>(null);
  const [restoring, setRestoring] = useState<string | null>(null);
  const [rowError, setRowError] = useState<{ id: string; error: unknown } | null>(null);
  const [showFormer, setShowFormer] = useState(false);

  const members = useBusinessQuery(['memberships'], (signal) =>
    api.get<{ data: Membership[] }>(`/businesses/${biz.businessId}/memberships`, { signal, query: { limit: 100 } }).then((r) => r.data),
  );
  const invitations = useBusinessQuery(['invitations'], (signal) =>
    api.get<{ data: Invitation[] }>(`/businesses/${biz.businessId}/invitations`, { signal, query: { limit: 100 } }).then((r) => r.data),
  );

  const canInvite = biz.can('memberships.invite') && biz.status !== 'ARCHIVED';
  const canManage = biz.can('memberships.manage');
  const listSep = locale === 'ar' ? '، ' : ', ';

  if (members.error && isForbidden(members.error)) return <NoAccess kind="section" section="team" />;

  const nameOf = (m: Membership) =>
    m.userId === me?.id ? me?.displayName?.trim() || t('you') : m.member?.displayName?.trim() || t('member', { code: m.userId.slice(-4).toUpperCase() });
  const replace = (m: Membership) => members.setData((list) => (list ? list.map((x) => (x.id === m.id ? m : x)) : list));

  const all = members.data ?? [];
  const active = all
    .filter((m) => m.status === 'ACTIVE')
    .sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role] || Number(b.userId === me?.id) - Number(a.userId === me?.id));
  const former = all.filter((m) => m.status === 'REVOKED');
  const pending = invitations.data ?? [];

  async function restore(m: Membership) {
    setRestoring(m.id);
    setRowError(null);
    try {
      const res = await api.patch<{ data: Membership }>(`/businesses/${biz.businessId}/memberships/${m.id}`, { status: 'ACTIVE' });
      replace(res.data);
      toast.success(t('restored'));
    } catch (err) {
      setRowError({ id: m.id, error: err });
    } finally {
      setRestoring(null);
    }
  }

  async function cancelInvite(inv: Invitation) {
    setCancelBusy(true);
    setCancelError(null);
    try {
      await api.del(`/businesses/${biz.businessId}/invitations/${inv.id}`);
      invitations.setData((list) => list?.filter((x) => x.id !== inv.id));
      toast.success(t('inviteCancelled'));
      setCancelling(null);
    } catch (err) {
      setCancelError(err);
    } finally {
      setCancelBusy(false);
    }
  }

  const memberRow = (m: Membership, isFormer: boolean) => {
    const mine = m.userId === me?.id;
    const name = nameOf(m);
    const summary = summaryPermissions(m.permissions);
    const canText =
      summary.shown.map((x) => permLabel(x)).join(listSep) + (summary.more ? `${listSep}${t('more', { count: summary.more })}` : '');
    const lockText = m.role === 'OWNER' ? t('ownerLocked') : mine ? t('selfLocked') : null;
    return (
      <li key={m.id} className={s.member}>
        <Avatar name={name} size={44} />
        <div className={s.memberText}>
          <div className={s.memberName}>
            <span dir="auto">{name}</span>
            {mine && m.userId === me?.id && me?.displayName?.trim() && <Badge tone="neutral">{t('you')}</Badge>}
          </div>
          <span className={`${p.small} ${p.muted}`}>
            {t('roleScope', { role: tc(`role.${m.role}`), scope: scopeLabel(m, biz.branches) })}
          </span>
          {!isFormer && m.role !== 'OWNER' && <span className={`${p.small} ${s.can}`}>{t('can', { list: canText })}</span>}
          {!isFormer && canManage && lockText && (
            <span className={`${p.small} ${p.muted} ${s.lock}`}>
              <IconShield size={14} aria-hidden="true" /> {lockText}
            </span>
          )}
          {rowError?.id === m.id && <ErrorState error={rowError.error} />}
        </div>
        <div className={s.memberEnd}>
          {isFormer ? (
            canManage && (
              <Button variant="secondary" size="s" loading={restoring === m.id} onClick={() => void restore(m)}>
                {t('restore')}
              </Button>
            )
          ) : (
            canManage &&
            !lockText && (
              <Button variant="secondary" size="s" onClick={() => setEditing(m)} aria-label={t('manageNamed', { name })}>
                {t('manage')}
              </Button>
            )
          )}
        </div>
      </li>
    );
  };

  return (
    <div className={p.list}>
      <PageHeader
        title={t('title')}
        subtitle={t('subtitle')}
        actions={
          canInvite ? (
            <Button variant="primary" iconStart={<IconUsers size={18} />} onClick={() => setInviting(true)}>
              {t('invite')}
            </Button>
          ) : undefined
        }
      />

      {members.loading ? (
        <div className={p.stack} aria-busy="true">
          <Skeleton height={72} />
          <Skeleton height={72} />
        </div>
      ) : members.error ? (
        <ErrorState error={members.error} title={t('loadFailed')} onRetry={members.reload} />
      ) : (
        <>
          <section className={p.stackTight} aria-labelledby="team-people">
            <h2 id="team-people" className={p.sectionTitle}>
              {t('people', { count: active.length })}
            </h2>
            <ul className={s.members}>{active.map((m) => memberRow(m, false))}</ul>
          </section>

          {active.length <= 1 && pending.length === 0 && (
            <EmptyState
              icon={<IconUsers size={26} />}
              title={t('emptyTitle')}
              body={t('emptyBody')}
              action={
                canInvite ? (
                  <Button variant="primary" onClick={() => setInviting(true)}>
                    {t('invite')}
                  </Button>
                ) : undefined
              }
            />
          )}
        </>
      )}

      {invitations.error && !isForbidden(invitations.error) ? (
        <ErrorState error={invitations.error} onRetry={invitations.reload} />
      ) : (
        pending.length > 0 && (
          <section className={p.stackTight} aria-labelledby="team-invites">
            <h2 id="team-invites" className={p.sectionTitle}>
              {t('waiting', { count: pending.length })}
            </h2>
            <ul className={s.members}>
              {pending.map((inv) => {
                const expired = now !== null && Date.parse(inv.expiresAt) < now;
                const delivery = inv.deliveryStatus === 'SIMULATED' || inv.deliveryStatus === 'QUEUED' || inv.deliveryStatus === 'SENT' ? inv.deliveryStatus : null;
                return (
                  <li key={inv.id} className={s.member}>
                    <span className={s.inviteIcon} aria-hidden="true">
                      <IconUsers size={20} />
                    </span>
                    <div className={s.memberText}>
                      <span className={s.memberName}>{t('invitation')}</span>
                      <span className={`${p.small} ${expired ? p.danger : p.muted}`}>
                        {expired ? t('expired') : t('expires', { date: fmt.date(inv.expiresAt) })}
                      </span>
                      {delivery && (
                        <span>
                          <StatusChip tone={delivery === 'SENT' ? 'success' : delivery === 'QUEUED' ? 'pending' : 'simulated'} label={t(`delivery.${delivery}`)} size="s" />
                        </span>
                      )}
                    </div>
                    <div className={s.memberEnd}>
                      {canInvite && (
                        <Button variant="ghost" size="s" onClick={() => setCancelling(inv)}>
                          {t('cancelInvite')}
                        </Button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        )
      )}

      {former.length > 0 && (
        <section className={p.stackTight}>
          <button type="button" className={s.disclosure} aria-expanded={showFormer} onClick={() => setShowFormer((v) => !v)}>
            {t('former', { count: former.length })}
          </button>
          {showFormer && <ul className={s.members}>{former.map((m) => memberRow(m, true))}</ul>}
        </section>
      )}

      {editing && <MemberSheet key={editing.id} member={editing} name={nameOf(editing)} onClose={() => setEditing(null)} onSaved={replace} />}
      {inviting && <InviteSheet onClose={() => setInviting(false)} onSent={() => invitations.reload()} />}
      <ConfirmSheet
        open={cancelling !== null}
        onClose={() => {
          setCancelling(null);
          setCancelError(null);
        }}
        title={t('cancelInviteTitle')}
        body={t('cancelInviteBody')}
        confirmLabel={t('cancelInviteConfirm')}
        tone="danger"
        busy={cancelBusy}
        error={
          cancelError !== null ? (
            <ErrorState error={cancelError} title={errorCode(cancelError) === 'INVITATION_ALREADY_ACCEPTED' ? t('errors.acceptedAlready') : undefined} />
          ) : undefined
        }
        onConfirm={() => (cancelling ? cancelInvite(cancelling) : undefined)}
      />
    </div>
  );
}
