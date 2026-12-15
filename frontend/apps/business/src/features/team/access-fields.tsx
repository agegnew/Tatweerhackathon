'use client';

// Role and locations: the two choices above the permission list in both sheets.
import type { Branch } from '@liwa/api-client';
import { useT } from '@liwa/i18n';
import { Checkbox, Toggle } from '@liwa/ui';
import type { BusinessRole } from '@/core/permissions';
import p from '@/core/page.module.css';
import { canGiveRole, type Actor } from './permission-editor';
import { teamCopy } from './copy';
import s from './team.module.css';

export function RoleField({
  value,
  onChange,
  actor,
  disabled,
  name,
}: {
  value: BusinessRole;
  onChange: (role: BusinessRole) => void;
  actor: Actor;
  disabled?: boolean;
  name: string;
}) {
  const t = useT(teamCopy);
  const roles = [
    { role: 'MANAGER' as const, label: t('sheet.manager'), hint: t('sheet.managerHint') },
    { role: 'STAFF' as const, label: t('sheet.staff'), hint: t('sheet.staffHint') },
  ];
  const managerBlocked = !canGiveRole(actor, 'MANAGER');
  return (
    <fieldset className={s.group}>
      <legend className={p.legend}>{t('sheet.role')}</legend>
      <div className={p.radioList}>
        {roles.map((r) => {
          const blocked = r.role === 'MANAGER' && managerBlocked;
          return (
            <label key={r.role} className={p.radio} data-disabled={blocked || disabled ? '' : undefined}>
              <input
                type="radio"
                name={name}
                value={r.role}
                checked={value === r.role}
                disabled={disabled || blocked}
                onChange={() => onChange(r.role)}
              />
              <span>
                <strong>{r.label}</strong>
                <span className={`${p.small} ${p.muted}`} style={{ display: 'block' }}>
                  {blocked ? t('sheet.managerOwnerOnly') : r.hint}
                </span>
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

export function LocationsField({
  allBranches,
  branchIds,
  onChange,
  branches,
  actorAllBranches,
  error,
  disabled,
}: {
  allBranches: boolean;
  branchIds: readonly string[];
  onChange: (next: { allBranches: boolean; branchIds: string[] }) => void;
  /** The branches the actor can see (the owner sees all). */
  branches: readonly Branch[];
  actorAllBranches: boolean;
  error?: string;
  disabled?: boolean;
}) {
  const t = useT(teamCopy);
  return (
    <fieldset className={s.group}>
      <legend className={p.legend}>{t('sheet.locations')}</legend>
      {actorAllBranches && (
        <Toggle
          checked={allBranches}
          onChange={(on) => onChange({ allBranches: on, branchIds: [...branchIds] })}
          label={t('sheet.allLocations')}
          description={t('sheet.allLocationsHint')}
          disabled={disabled}
        />
      )}
      {!allBranches &&
        (branches.length === 0 ? (
          <p className={`${p.small} ${p.muted}`}>{t('sheet.noBranches')}</p>
        ) : (
          <ul className={s.perms}>
            {branches.map((b) => (
              <li key={b.id}>
                <Checkbox
                  label={<span dir="auto">{b.name}</span>}
                  checked={branchIds.includes(b.id)}
                  disabled={disabled}
                  onChange={(e) =>
                    onChange({
                      allBranches: false,
                      branchIds: e.target.checked ? [...branchIds, b.id] : branchIds.filter((x) => x !== b.id),
                    })
                  }
                />
              </li>
            ))}
          </ul>
        ))}
      {error && (
        <p className={`${p.small} ${p.danger}`} role="alert">
          {error}
        </p>
      )}
    </fieldset>
  );
}
