'use client';

// Merchants tab and the invite sheet (admin-programs §2.4). Read-only commitments: each merchant sets its own items,
// quantities and payouts in the business app. Invitations go to the latest unpublished version (and seal it).
import { useMemo, useRef, useState } from 'react';
import type { Business, Campaign, Participation } from '@liwa/api-client';
import { pickText, useFormat, useLocale, useT } from '@liwa/i18n';
import { Button, Checkbox, Notice, Sheet, StatusChip } from '@liwa/ui';
import { adminPath, api, newIdempotencyKey, seg } from '@/core/api';
import { useRegion, useRegionName } from '@/core/region';
import { useReferenceToast } from '@/core/ui/bits';
import u from '@/core/ui/admin.module.css';
import { NameText, type NameOf } from '@/features/programs';
import { campaignsCopy } from './copy';
import { CampaignError, useCampaignErrors } from './errors';
import s from './campaigns.module.css';

export function MerchantsTab({
  campaign,
  participations,
  nameOf,
  canInvite,
  onInvite,
}: {
  campaign: Campaign;
  participations: Participation[];
  nameOf: NameOf;
  canInvite: boolean;
  onInvite: () => void;
}) {
  const t = useT(campaignsCopy);
  const f = useFormat();
  const { locale } = useLocale();
  const labels = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of campaign.eligibleProducts ?? []) m.set(p.variant.id, p.variant.label);
    return m;
  }, [campaign.eligibleProducts]);
  const rows = [...participations].sort((a, b) => b.campaignVersion - a.campaignVersion || nameOf(a.businessId).text.localeCompare(nameOf(b.businessId).text, locale));
  return (
    <div className={u.stack}>
      <div className={u.spread}>
        <p className={`${u.small} ${u.muted}`}>{t('merchants.helper')}</p>
        {canInvite && (
          <Button variant="secondary" onClick={onInvite}>
            {t('merchants.invite')}
          </Button>
        )}
      </div>
      {rows.length === 0 ? (
        <p className={s.none}>{t('merchants.empty')}</p>
      ) : (
        <ul className={u.list}>
          {rows.map((p) => (
            <li key={p.id} className={s.merchant}>
              <div className={u.spread}>
                <span className={s.partName}>
                  <NameText value={nameOf(p.businessId)} />
                </span>
                <StatusChip family="Participation" value={p.status} size="s" />
              </div>
              <p className={`${u.small}`}>
                {p.status === 'PROPOSED' || p.status === 'ACCEPTED' ? t(`merchants.${p.status}`, { version: p.campaignVersion }) : t(`merchants.${p.status}`)}
                {p.termsHash && (
                  <span className={`${u.caption} ${u.muted}`}>
                    {' · '}
                    <bdi dir="ltr">{t('merchants.fingerprint', { hash: p.termsHash.slice(0, 8) })}</bdi>
                  </span>
                )}
              </p>
              {p.products.length > 0 ? (
                <ul className={s.lines}>
                  {p.products.map((x) => (
                    <li key={`${x.variantId}:${x.branchId}`}>
                      <span>{labels.get(x.variantId) ?? t('merchants.itemFallback')}</span>
                      <span className={`${u.tabular} ${u.muted}`}>
                        {t('merchants.payout', { amount: f.money(x.payoutPerUnitMinor) })} · {t('merchants.available', { count: f.number(x.allocatedQuantity) })} ·{' '}
                        {t('merchants.perBox', { count: x.maxPerBox })}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                p.status !== 'INVITED' && p.status !== 'DECLINED' && <p className={`${u.caption} ${u.muted}`}>{t('merchants.noItems')}</p>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function InviteSheet({
  open,
  onClose,
  campaign,
  participations,
  businesses,
  nameOf,
  onInvited,
}: {
  open: boolean;
  onClose: () => void;
  campaign: Campaign;
  participations: Participation[];
  businesses: Business[];
  nameOf: NameOf;
  onInvited: () => void;
}) {
  const t = useT(campaignsCopy);
  const regionName = useRegionName();
  return (
    <Sheet open={open} onClose={onClose} title={t('merchants.sheetTitle')} description={t('merchants.sheetBody', { region: regionName })} size="m">
      {open && <InviteForm campaign={campaign} participations={participations} businesses={businesses} nameOf={nameOf} onDone={onInvited} />}
    </Sheet>
  );
}

function InviteForm({ campaign, participations, businesses, nameOf, onDone }: { campaign: Campaign; participations: Participation[]; businesses: Business[]; nameOf: NameOf; onDone: () => void }) {
  const t = useT(campaignsCopy);
  const { locale } = useLocale();
  const { regionId } = useRegion();
  const toastRef = useReferenceToast();
  const describe = useCampaignErrors(nameOf);
  const already = useMemo(() => new Set(participations.filter((p) => p.campaignVersion === campaign.version).map((p) => p.businessId)), [participations, campaign.version]);
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [tried, setTried] = useState(false);
  const key = useRef<{ ids: string; key: string } | null>(null);
  const options = [...businesses].filter((b) => b.status === 'VERIFIED').sort((a, b) => pickText(a.name, locale).text.localeCompare(pickText(b.name, locale).text, locale));

  async function submit() {
    setTried(true);
    if (picked.size === 0) return;
    const ids = [...picked].sort();
    const text = ids.join(',');
    if (!key.current || key.current.ids !== text) key.current = { ids: text, key: newIdempotencyKey() };
    setBusy(true);
    setError(null);
    try {
      const res = await api.requestMeta('POST', adminPath(regionId, `campaigns/${seg(campaign.id)}/invitations`), { body: { businessIds: ids }, idempotencyKey: key.current.key });
      toastRef(t('merchants.invitedToast', { count: ids.length }), res.requestId);
      onDone();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  if (options.length === 0) return <p className={s.none}>{t('merchants.noBusinesses')}</p>;
  return (
    <div className={u.stack}>
      <ul className={s.pickList}>
        {options.map((b) => {
          const done = already.has(b.id);
          return (
            <li key={b.id}>
              <Checkbox
                label={<NameText value={nameOf(b.id)} />}
                description={done ? t('merchants.alreadyInvited') : undefined}
                checked={done || picked.has(b.id)}
                disabled={done || busy}
                onChange={(e) =>
                  setPicked((cur) => {
                    const next = new Set(cur);
                    if (e.target.checked) next.add(b.id);
                    else next.delete(b.id);
                    return next;
                  })
                }
              />
            </li>
          );
        })}
      </ul>
      {tried && picked.size === 0 && (
        <Notice tone="danger" live>
          {t('merchants.chooseOne')}
        </Notice>
      )}
      {error !== null && <CampaignError error={error} describe={describe} />}
      <div className={s.sheetFooter}>
        <Button variant="primary" size="l" block loading={busy} onClick={() => void submit()}>
          {t('merchants.inviteN', { count: picked.size })}
        </Button>
      </div>
    </div>
  );
}
