'use client';

// Plain-words permission picker shared by "Manage access" and "Invite someone" (biz-core §3.8). It mirrors the API's
// delegation rules so the person never meets a 403: role defaults are ticked and locked, powers the role can't hold
// are hidden, money powers are owner-only, and a non-owner can't give what they don't have themselves.
import { useT } from '@liwa/i18n';
import { Badge, Checkbox } from '@liwa/ui';
import {
  FINANCIAL_PERMISSIONS,
  PERMISSION_GROUPS,
  ROLE_DEFAULTS,
  ROLE_GRANTABLE,
  sortPermissions,
  type BusinessRole,
} from '@/core/permissions';
import { useCoreT, usePermissionLabel } from '@/core/labels';
import p from '@/core/page.module.css';
import { teamCopy } from './copy';
import s from './team.module.css';

export interface Actor {
  role: BusinessRole;
  permissions: ReadonlySet<string>;
}

/** Not worth a row: everyone in the business has it. */
const ALWAYS = new Set(['business.read']);

/** Can `actor` tick `permission` for someone with `role`? (Defaults are never toggled.) */
export function canGrant(actor: Actor, role: BusinessRole, permission: string): boolean {
  if (!ROLE_GRANTABLE[role].has(permission) || ROLE_DEFAULTS[role].has(permission)) return false;
  if (actor.role === 'OWNER') return true;
  return !FINANCIAL_PERMISSIONS.has(permission) && actor.permissions.has(permission);
}

/** Can a non-owner give this role at all? (MANAGER defaults include money powers: owner only.) */
export function canGiveRole(actor: Actor, role: BusinessRole): boolean {
  if (actor.role === 'OWNER') return role !== 'OWNER';
  if (role !== 'STAFF') return false;
  return [...ROLE_DEFAULTS.STAFF].every((x) => !FINANCIAL_PERMISSIONS.has(x) && actor.permissions.has(x));
}

/** What a role would hold with this selection (defaults + grantable picks). */
export function effectiveFor(role: BusinessRole, selected: Iterable<string>): string[] {
  const out = new Set(ROLE_DEFAULTS[role]);
  for (const x of selected) if (ROLE_GRANTABLE[role].has(x)) out.add(x);
  return sortPermissions(out);
}

export function PermissionEditor({
  role,
  selected,
  onChange,
  actor,
  disabled,
}: {
  role: BusinessRole;
  selected: ReadonlySet<string>;
  onChange: (next: Set<string>) => void;
  actor: Actor;
  disabled?: boolean;
}) {
  const t = useT(teamCopy);
  const tc = useCoreT();
  const permLabel = usePermissionLabel();
  const roleName = tc(`role.${role}`);
  const hidden = PERMISSION_GROUPS.some((g) => g.permissions.some((perm) => !ALWAYS.has(perm) && !ROLE_GRANTABLE[role].has(perm)));
  const groups = PERMISSION_GROUPS.map((g) => ({
    id: g.id,
    rows: g.permissions.filter((perm) => !ALWAYS.has(perm) && ROLE_GRANTABLE[role].has(perm)),
  })).filter((g) => g.rows.length > 0);

  return (
    <div className={s.editor}>
      {groups.map((g) => (
        <fieldset key={g.id} className={s.group}>
          <legend className={p.legend}>{tc(`permGroup.${g.id}`)}</legend>
          <ul className={s.perms}>
            {g.rows.map((perm) => {
              const isDefault = ROLE_DEFAULTS[role].has(perm);
              const financial = FINANCIAL_PERMISSIONS.has(perm) && actor.role !== 'OWNER';
              const notYours = actor.role !== 'OWNER' && !actor.permissions.has(perm);
              const locked = isDefault || financial || notYours;
              const caption = isDefault
                ? t('editor.included', { role: roleName })
                : financial
                  ? undefined
                  : notYours
                    ? t('editor.notYours')
                    : undefined;
              return (
                <li key={perm} className={s.perm}>
                  <Checkbox
                    label={
                      <span className={s.permLabel}>
                        {permLabel(perm)}
                        {FINANCIAL_PERMISSIONS.has(perm) && !isDefault && actor.role !== 'OWNER' && <Badge tone="amber">{t('editor.ownerOnly')}</Badge>}
                      </span>
                    }
                    description={caption}
                    checked={isDefault || selected.has(perm)}
                    disabled={disabled || locked}
                    onChange={(e) => {
                      const next = new Set(selected);
                      if (e.target.checked) next.add(perm);
                      else next.delete(perm);
                      onChange(next);
                    }}
                  />
                </li>
              );
            })}
          </ul>
        </fieldset>
      ))}
      {hidden && <p className={`${p.small} ${p.muted}`}>{t('editor.hiddenNote')}</p>}
    </div>
  );
}
