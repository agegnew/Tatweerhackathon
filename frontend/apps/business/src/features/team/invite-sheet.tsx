'use client';

// "Invite someone" (memberships.invite): contact, role, locations, powers → POST …/invitations (Idempotency-Key).
// The API never returns the token. In the local demo the dev invitation inbox stands in for the helper's phone: the
// "Demo inbox" card shows a QR and a copy button for the link, never the token as text. If the inbox is not there
// (staging, production), the card is not shown.
import { useState } from 'react';
import { getDevInvitation, type Branch } from '@liwa/api-client';
import { useLocale, useT } from '@liwa/i18n';
import { Button, ErrorState, Field, Input, Notice, QrCode, Sheet, toast } from '@liwa/ui';
import { IconCopy } from '@liwa/ui/icons';
import { api, errorCode, fieldErrorsOf, isApiError, useIntentKey } from '@/core/api';
import { useBusiness } from '@/core/business';
import { useCoreT, usePermissionLabel } from '@/core/labels';
import { explicitGrants, type BusinessRole } from '@/core/permissions';
import p from '@/core/page.module.css';
import { LocationsField, RoleField } from './access-fields';
import { teamCopy } from './copy';
import { PermissionEditor, canGrant, effectiveFor } from './permission-editor';
import { looksLikeContact, summaryPermissions } from './summary';
import s from './team.module.css';

/** Powers a stall helper usually needs, preselected when the actor may give them. */
const HELPER_PICKS = ['payments.confirm_manual', 'receipts.issue_claim', 'orders.read', 'orders.fulfill'];

interface Sent {
  identifier: string;
  /** Full link for the demo inbox card (null when there is no dev inbox). */
  link: string | null;
}

export function InviteSheet({ onClose, onSent }: { onClose: () => void; onSent: () => void }) {
  const t = useT(teamCopy);
  const tc = useCoreT();
  const permLabel = usePermissionLabel();
  const { locale } = useLocale();
  const biz = useBusiness();
  const actor = { role: biz.role, permissions: biz.permissions };
  const intent = useIntentKey();
  const [identifier, setIdentifier] = useState('');
  const [role, setRole] = useState<BusinessRole>('STAFF');
  const [selected, setSelected] = useState<Set<string>>(() => new Set(HELPER_PICKS.filter((x) => canGrant(actor, 'STAFF', x))));
  const [scope, setScope] = useState<{ allBranches: boolean; branchIds: string[] }>(() =>
    biz.allBranches ? { allBranches: true, branchIds: [] } : { allBranches: false, branchIds: biz.activeBranchId ? [biz.activeBranchId] : [] },
  );
  const [errors, setErrors] = useState<{ identifier?: string; scope?: string }>({});
  const [failure, setFailure] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<Sent | null>(null);

  const listSep = locale === 'ar' ? '، ' : ', ';
  const summary = summaryPermissions(effectiveFor(role, selected));
  const summaryText =
    summary.shown.map((x) => permLabel(x)).join(listSep) + (summary.more ? `${listSep}${t('more', { count: summary.more })}` : '');

  async function send() {
    const e: typeof errors = {};
    if (!looksLikeContact(identifier)) e.identifier = t('errors.identifier');
    if (!scope.allBranches && scope.branchIds.length === 0) e.scope = t('sheet.pickLocations');
    setErrors(e);
    if (Object.keys(e).length) return;
    const body = {
      identifier: identifier.trim(),
      role,
      permissions: explicitGrants(role, selected),
      allBranches: scope.allBranches,
      branchIds: scope.allBranches ? [] : scope.branchIds,
    };
    setBusy(true);
    setFailure(null);
    try {
      await api.post(`/businesses/${biz.businessId}/invitations`, body, { idempotencyKey: intent.keyFor(body) });
      intent.reset();
      onSent();
      let link: string | null = null;
      try {
        const inbox = await getDevInvitation(body.identifier, { quiet: true });
        const path = inbox.data.acceptPath;
        if (inbox.data.status === 'PENDING' && path) link = new URL(path, window.location.origin).toString();
      } catch {
        link = null; // no dev inbox here: the real message is on its way
      }
      setSent({ identifier: body.identifier, link });
    } catch (err) {
      const code = errorCode(err);
      const fields = fieldErrorsOf(err);
      if (code === 'ALREADY_MEMBER') setErrors({ identifier: t('errors.alreadyMember', { identifier: body.identifier }) });
      else if (fields.identifier) setErrors({ identifier: t('errors.identifier') });
      else if (code === 'BRANCH_NOT_IN_BUSINESS') setErrors({ scope: t('errors.branchForeign') });
      else setFailure(err);
    } finally {
      setBusy(false);
    }
  }

  function again() {
    setSent(null);
    setIdentifier('');
    setFailure(null);
  }

  const code = errorCode(failure);
  const notGrantable =
    code === 'PERMISSION_NOT_GRANTABLE' && isApiError(failure)
      ? (failure.details ?? [])
          .map((d) => (d as { permission?: string }).permission)
          .filter((x): x is string => !!x)
          .map((x) => permLabel(x))
          .join(listSep)
      : '';
  const failureTitle =
    code === 'PERMISSION_NOT_GRANTABLE'
      ? t('errors.notGrantable', { role: tc(`role.${role}`), list: notGrantable })
      : code === 'BUSINESS_NOT_EDITABLE'
        ? t('errors.archived')
        : code === 'PROVIDER_UNAVAILABLE'
          ? t('errors.unavailable')
          : code === 'RATE_LIMITED'
            ? t('errors.rateLimited')
            : code === 'PERMISSION_DENIED' && isApiError(failure)
              ? failure.message
              : undefined;

  if (sent) {
    return (
      <Sheet
        open
        onClose={onClose}
        title={t('inviteSheet.title')}
        footer={
          <div className={p.stackTight} style={{ inlineSize: '100%' }}>
            <Button variant="primary" size="l" block onClick={onClose}>
              {t('inviteSheet.done')}
            </Button>
            <Button variant="ghost" block onClick={again}>
              {t('inviteSheet.another')}
            </Button>
          </div>
        }
      >
        <div className={p.stack}>
          <Notice tone="success">{t('inviteSheet.sent', { identifier: sent.identifier })}</Notice>
          {sent.link && <DemoInbox link={sent.link} identifier={sent.identifier} />}
          <p className={`${p.small} ${p.muted}`}>{t('inviteSheet.expiry')}</p>
        </div>
      </Sheet>
    );
  }

  return (
    <Sheet
      open
      onClose={() => !busy && onClose()}
      title={t('inviteSheet.title')}
      size="l"
      footer={
        <Button variant="primary" size="l" block onClick={() => void send()} loading={busy} loadingLabel={t('inviteSheet.sending')}>
          {t('inviteSheet.send')}
        </Button>
      }
    >
      <div className={p.stack}>
        <Field label={t('inviteSheet.identifier')} hint={t('inviteSheet.identifierHint')} error={errors.identifier} required>
          <Input
            value={identifier}
            onChange={(e) => setIdentifier(e.target.value)}
            maxLength={320}
            autoComplete="off"
            inputMode="email"
            dir="ltr"
            data-autofocus
            disabled={busy}
          />
        </Field>
        <RoleField value={role} onChange={setRole} actor={actor} name="invite-role" disabled={busy} />
        <LocationsField
          allBranches={scope.allBranches}
          branchIds={scope.branchIds}
          onChange={setScope}
          branches={biz.branches as Branch[]}
          actorAllBranches={biz.allBranches}
          error={errors.scope}
          disabled={busy}
        />
        <div className={p.stackTight}>
          <span className={p.legend}>{t('sheet.powers')}</span>
          <PermissionEditor role={role} selected={selected} onChange={setSelected} actor={actor} disabled={busy} />
        </div>
        <Notice tone="info">{t('inviteSheet.summary', { list: summaryText })}</Notice>
        <p className={`${p.small} ${p.muted}`}>{t('inviteSheet.expiry')}</p>
        {failure !== null && <ErrorState error={failure} title={failureTitle} fieldErrorsShown />}
      </div>
    </Sheet>
  );
}

function DemoInbox({ link, identifier }: { link: string; identifier: string }) {
  const t = useT(teamCopy);
  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      toast.success(t('inviteSheet.copied'));
    } catch {
      // Clipboard blocked: the QR still works.
    }
  }
  return (
    <section className={s.inbox} aria-label={t('inviteSheet.demoTitle')}>
      <h3 className={s.inboxTitle}>{t('inviteSheet.demoTitle')}</h3>
      <p className={`${p.small} ${p.muted}`}>{t('inviteSheet.demoBody')}</p>
      <div className={s.qr}>
        <QrCode value={link} size={200} label={t('inviteSheet.demoQr', { identifier })} />
      </div>
      <Button variant="secondary" block iconStart={<IconCopy size={18} />} onClick={() => void copy()}>
        {t('inviteSheet.copy')}
      </Button>
    </section>
  );
}
