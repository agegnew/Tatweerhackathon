'use client';

// Suspend and reinstate (admin-ops §3.7, §4.4): a ReasonDialog with the consequence for visitors and the owner. Used
// by the business list, the business detail and the moderation case of a reported business.
import type { Business, LocalizedText } from '@liwa/api-client';
import { pickText, useLocale, useT } from '@liwa/i18n';
import { adminPath, api, isApiError, isReplay } from '@/core/api';
import { useRegion, useRegionName } from '@/core/region';
import { useReferenceToast } from '@/core/ui/bits';
import { ReasonDialog } from '@/core/ui/reason-dialog';
import { businessesCopy } from './copy';

export type StatusAction = 'suspend' | 'reinstate';

export function useBusinessErrorText() {
  const t = useT(businessesCopy);
  const regionName = useRegionName();
  return (err: unknown): string | null => {
    if (!isApiError(err)) return null;
    if (err.code === 'INVALID_STATE_TRANSITION') return t('errors.stateChanged');
    if (err.code === 'INELIGIBLE') return t('errors.neverApproved');
    if (err.code === 'CONFLICT_OF_INTEREST') return t('errors.conflict');
    if (err.status === 404 && err.code === 'NOT_FOUND') return t('errors.notInRegion', { region: regionName });
    return null;
  };
}

/** The status dialog for one business. `onDone` gets the updated business (or null after a state conflict). */
export function BusinessStatusDialog({
  action,
  business,
  onClose,
  onDone,
}: {
  action: StatusAction | null;
  business: { id: string; name: LocalizedText | string };
  onClose: () => void;
  onDone: (updated: Business | null, reason: string) => void;
}) {
  const t = useT(businessesCopy);
  const { locale } = useLocale();
  const { regionId } = useRegion();
  const toastRef = useReferenceToast();
  const describe = useBusinessErrorText();
  const name = typeof business.name === 'string' ? business.name : pickText(business.name, locale).text;
  const suspend = action === 'suspend';

  return (
    <ReasonDialog
      open={action !== null}
      onClose={onClose}
      title={suspend ? t('suspendTitle', { name }) : t('reinstateTitle', { name })}
      consequence={suspend ? t('suspendBody', { name }) : t('reinstateBody', { name })}
      confirmLabel={suspend ? t('suspend') : t('reinstate')}
      tone={suspend ? 'danger' : 'green'}
      templates={suspend ? [t('templates.suspend1'), t('templates.suspend2')] : [t('templates.reinstate1')]}
      describeError={describe}
      onSubmit={async (reason, key) => {
        try {
          const res = await api.requestMeta<{ data: Business }>('POST', adminPath(regionId, `businesses/${encodeURIComponent(business.id)}/${action}`), {
            body: { reason },
            idempotencyKey: key,
          });
          toastRef(suspend ? t('suspended', { name }) : t('reinstated', { name }), res.requestId, isReplay(res));
          onDone(res.body.data, reason);
          onClose();
        } catch (err) {
          if (isApiError(err) && err.code === 'INVALID_STATE_TRANSITION') onDone(null, reason);
          throw err;
        }
      }}
    />
  );
}
