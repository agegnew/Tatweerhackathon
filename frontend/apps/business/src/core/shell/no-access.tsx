'use client';

// What a member sees when the URL names something they can't open (design §4.3, biz-core §2.5/§2.6).
//   kind="section"    a business section they lack the permission for (no API call is made);
//   kind="not-member" a business that is not (or no longer) in their workspace;
//   kind="not-found"  a malformed business id.
// Other areas render <NoAccess kind="section" /> after a 403 PERMISSION_DENIED (the session re-checks access).
import { usePathname } from 'next/navigation';
import { useT } from '@liwa/i18n';
import { ButtonLink } from '@liwa/ui';
import { IconShield, IconStore } from '@liwa/ui/icons';
import { useOptionalBusiness } from '../business';
import { coreCopy } from '../copy';
import { usePermissionLabel } from '../labels';
import { sectionDef, sectionForPath, sectionHref, type SectionId } from '../permissions';
import s from './shell.module.css';

export interface NoAccessProps {
  kind: 'section' | 'not-member' | 'not-found';
  /** The section (defaults to the one in the URL). */
  section?: SectionId;
}

export function NoAccess({ kind, section }: NoAccessProps) {
  const t = useT(coreCopy);
  const pathname = usePathname();
  const biz = useOptionalBusiness();
  const permissionLabel = usePermissionLabel();

  if (kind === 'section' && biz) {
    const id = section ?? sectionForPath(pathname, biz.businessId)?.id ?? 'home';
    const def = sectionDef(id);
    return (
      <section className={s.noAccess} aria-labelledby="no-access-title">
        <div className={s.noAccessCard}>
          <span className={s.noAccessIcon} aria-hidden="true">
            <IconShield size={26} />
          </span>
          <h1 id="no-access-title" className={s.noAccessTitle}>
            {t('noAccess.sectionTitle', { section: t(`nav.${id}`) })}
          </h1>
          <p className={s.noAccessBody}>{t('noAccess.sectionBody')}</p>
          <ul className={s.permList}>
            {def.anyOf.map((p) => (
              <li key={p}>{permissionLabel(p)}</li>
            ))}
          </ul>
          <ButtonLink href={sectionHref(biz.businessId, 'home')} variant="primary" className={s.noAccessAction}>
            {t('noAccess.backHome')}
          </ButtonLink>
        </div>
      </section>
    );
  }

  const notFound = kind === 'not-found';
  return (
    <section className={s.noAccess} aria-labelledby="no-access-title">
      <div className={s.noAccessCard}>
        <span className={s.noAccessIcon} aria-hidden="true">
          {notFound ? <IconStore size={26} /> : <IconShield size={26} />}
        </span>
        <h1 id="no-access-title" className={s.noAccessTitle}>
          {t(notFound ? 'noAccess.notFoundTitle' : 'noAccess.notMemberTitle')}
        </h1>
        <p className={s.noAccessBody}>{t(notFound ? 'noAccess.notFoundBody' : 'noAccess.notMemberBody')}</p>
        <ButtonLink href="/?pick=1" variant="primary" className={s.noAccessAction}>
          {t('noAccess.toBusinesses')}
        </ButtonLink>
      </div>
    </section>
  );
}
