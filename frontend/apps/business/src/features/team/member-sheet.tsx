'use client';

// "Manage access" for one member (memberships.manage, owner only): role, locations, powers, remove.
// PATCH …/memberships/{id} (no If-Match); the response carries the effective permissions and replaces the row.
import { useState } from 'react';
import type { Membership } from '@liwa/api-client';
import { useT } from '@liwa/i18n';
import { Button, ConfirmSheet, ErrorState, Sheet, toast } from '@liwa/ui';
import { api, errorCode } from '@/core/api';
import { useBusiness } from '@/core/business';
import { explicitGrants, type BusinessRole } from '@/core/permissions';
import p from '@/core/page.module.css';
import { LocationsField, RoleField } from './access-fields';
import { teamCopy } from './copy';
import { PermissionEditor } from './permission-editor';

export function MemberSheet({ member, name, onClose, onSaved }: { member: Membership; name: string; onClose: () => void; onSaved: (m: Membership) => void }) {
  const t = useT(teamCopy);
  const biz = useBusiness();
  const actor = { role: biz.role, permissions: biz.permissions };
  const [role, setRole] = useState<BusinessRole>(member.role === 'MANAGER' ? 'MANAGER' : 'STAFF');
  const [selected, setSelected] = useState<Set<string>>(() => new Set(member.permissions));
  const [scope, setScope] = useState({ allBranches: member.allBranches, branchIds: member.branchIds });
  const [busy, setBusy] = useState<'save' | 'remove' | null>(null);
  const [failure, setFailure] = useState<unknown>(null);
  const [scopeError, setScopeError] = useState<string | undefined>();
  const [confirmRemove, setConfirmRemove] = useState(false);

  async function patch(body: Record<string, unknown>, kind: 'save' | 'remove'): Promise<boolean> {
    setBusy(kind);
    setFailure(null);
    try {
      const res = await api.patch<{ data: Membership }>(`/businesses/${biz.businessId}/memberships/${member.id}`, body);
      onSaved(res.data);
      toast.success(kind === 'remove' ? t('sheet.removed', { name }) : t('sheet.saved'));
      onClose();
      return true;
    } catch (err) {
      setFailure(err);
      return false;
    } finally {
      setBusy(null);
    }
  }

  function save() {
    if (!scope.allBranches && scope.branchIds.length === 0) {
      setScopeError(t('sheet.pickLocations'));
      return;
    }
    setScopeError(undefined);
    void patch(
      { role, permissions: explicitGrants(role, selected), allBranches: scope.allBranches, branchIds: scope.allBranches ? [] : scope.branchIds },
      'save',
    );
  }

  const code = errorCode(failure);
  const failureTitle =
    code === 'BRANCH_NOT_IN_BUSINESS'
      ? t('errors.branchForeign')
      : code === 'LAST_OWNER_PROTECTED' || code === 'OWNER_PERMISSIONS_FIXED'
        ? t('errors.ownerFixed')
        : undefined;

  return (
    <>
      <Sheet
        open
        onClose={() => busy === null && onClose()}
        title={t('sheet.title')}
        description={name}
        size="l"
        footer={
          <div className={p.stackTight} style={{ inlineSize: '100%' }}>
            <Button variant="primary" size="l" block onClick={save} loading={busy === 'save'} loadingLabel={t('sheet.saving')} disabled={busy !== null}>
              {t('sheet.save')}
            </Button>
            <Button variant="ghost" block onClick={() => setConfirmRemove(true)} disabled={busy !== null} className={p.danger}>
              {t('sheet.remove')}
            </Button>
          </div>
        }
      >
        <div className={p.stack}>
          <RoleField value={role} onChange={setRole} actor={actor} name={`role-${member.id}`} disabled={busy !== null} />
          <LocationsField
            allBranches={scope.allBranches}
            branchIds={scope.branchIds}
            onChange={setScope}
            branches={biz.branches}
            actorAllBranches={biz.allBranches}
            error={scopeError}
            disabled={busy !== null}
          />
          <div className={p.stackTight}>
            <span className={p.legend}>{t('sheet.powers')}</span>
            <PermissionEditor role={role} selected={selected} onChange={setSelected} actor={actor} disabled={busy !== null} />
          </div>
          {failure !== null && !confirmRemove && <ErrorState error={failure} title={failureTitle} />}
        </div>
      </Sheet>
      <ConfirmSheet
        open={confirmRemove}
        onClose={() => {
          setConfirmRemove(false);
          setFailure(null);
        }}
        title={t('sheet.removeTitle', { name })}
        body={t('sheet.removeBody')}
        confirmLabel={t('sheet.removeConfirm')}
        tone="danger"
        busy={busy === 'remove'}
        error={confirmRemove && failure !== null ? <ErrorState error={failure} title={failureTitle} /> : undefined}
        onConfirm={() => patch({ status: 'REVOKED' }, 'remove')}
      />
    </>
  );
}
