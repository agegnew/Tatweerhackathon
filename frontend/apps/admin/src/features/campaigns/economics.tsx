'use client';

// Economics & funding tab (admin-programs §2.4, BE-030): the last proof from "Check economics" in this session, and
// (with region.campaigns.finance) the simulated sponsor funding form. Funding attaches to the latest version and makes
// the previous proof stale, so the page checks again right after recording it.
import { useRef, useState } from 'react';
import type { Campaign, EconomicsProof } from '@liwa/api-client';
import { useFormat, useT } from '@liwa/i18n';
import { localDateOf } from '@liwa/utils';
import { Button, Card, Field, Input, Notice, Toggle } from '@liwa/ui';
import { adminPath, api, newIdempotencyKey, seg } from '@/core/api';
import { useRegion } from '@/core/region';
import { useReferenceToast } from '@/core/ui/bits';
import u from '@/core/ui/admin.module.css';
import { SimulatedBadge, programsStyles as ps, type NameOf } from '@/features/programs';
import { campaignsCopy } from './copy';
import { CampaignError, useCampaignErrors } from './errors';
import { parseMoney } from './terms';
import s from './campaigns.module.css';

/** Proof issue string ("CODE: server sentence") → plain words; WORST_CASE_UNFUNDED keeps the server's sentence. */
export function useIssueText() {
  const t = useT(campaignsCopy);
  return (issue: string): string => {
    const code = issue.split(':', 1)[0]?.trim();
    if (code === 'UNSUPPORTED_KIND' || code === 'TERMS_INCOMPLETE' || code === 'NO_ALLOWED_BOX') return t(`economics.issues.${code}`);
    return issue.includes(':') ? issue.slice(issue.indexOf(':') + 1).trim() : issue;
  };
}

export function EconomicsTab({
  campaign,
  proof,
  checking,
  onCheck,
  onFunded,
  nameOf,
}: {
  campaign: Campaign;
  proof: EconomicsProof | null;
  checking: boolean;
  onCheck: () => void;
  onFunded: () => void;
  nameOf: NameOf;
}) {
  const t = useT(campaignsCopy);
  const f = useFormat();
  const { can } = useRegion();
  const issueText = useIssueText();
  const current = proof && proof.campaignVersion === campaign.version ? proof : null;
  const closed = campaign.status === 'ENDED' || campaign.status === 'CANCELLED';
  return (
    <div className={u.stackLoose}>
      <Card as="section" pad aria-labelledby="ec-proof">
        <div className={u.spread}>
          <h3 id="ec-proof" className={u.h3}>
            {current ? (current.valid ? t('economics.validTitle') : t('economics.invalidTitle')) : t('detail.economics')}
          </h3>
          {!closed && (
            <Button variant="secondary" loading={checking} loadingLabel={t('detail.checking')} onClick={onCheck}>
              {current ? t('economics.checkAgain') : t('detail.check')}
            </Button>
          )}
        </div>
        {!current ? (
          <p className={`${u.small} ${u.muted}`}>{t('economics.notChecked')}</p>
        ) : (
          <>
            <p className={`${u.caption} ${u.muted}`}>{t('economics.forVersion', { version: current.campaignVersion })}</p>
            <dl className={u.facts}>
              <div className={u.fact}>
                <dt>{t('economics.worst')}</dt>
                <dd className={u.tabular}>
                  <bdi>
                    {t('economics.worstValue', {
                      payouts: f.money(current.maximumMerchantPayoutMinor),
                      costs: f.money(current.otherCostsUpperBoundMinor),
                      total: f.money(current.maximumMerchantPayoutMinor + current.otherCostsUpperBoundMinor),
                    })}
                  </bdi>
                </dd>
              </div>
              <div className={u.fact}>
                <dt>{t('economics.pays')}</dt>
                <dd className={u.tabular}>
                  <bdi>{f.money(current.guaranteedRevenueMinor)}</bdi>
                </dd>
              </div>
              <div className={u.fact}>
                <dt>{t('economics.funding')}</dt>
                <dd className={`${u.tabular} ${u.inline}`}>
                  <bdi>{f.money(current.committedFundingMinor)}</bdi> <SimulatedBadge />
                </dd>
              </div>
              <div className={u.fact}>
                <dt>{t('economics.covered')}</dt>
                <dd className={u.tabular}>{t('economics.coveredValue', { cap: f.number(current.safeBoxCap), max: f.number(campaign.rules?.maxBoxes ?? 0) })}</dd>
              </div>
            </dl>
            {current.issues.length > 0 && (
              <Notice tone="danger" title={t('economics.invalidTitle')}>
                <ul className={s.issueList}>
                  {current.issues.map((i) => (
                    <li key={i}>{issueText(i)}</li>
                  ))}
                </ul>
              </Notice>
            )}
          </>
        )}
      </Card>
      {!closed &&
        (can('region.campaigns.finance') ? (
          <FundingForm campaign={campaign} onFunded={onFunded} nameOf={nameOf} />
        ) : (
          <Notice tone="neutral">{t('economics.needsFinance')}</Notice>
        ))}
    </div>
  );
}

function defaultReference(day: string): string {
  const rnd = Math.random().toString(36).slice(2, 6).toUpperCase().padEnd(4, '0');
  return `SIMULATED-${day.replace(/-/g, '')}-${rnd}`;
}

function FundingForm({ campaign, onFunded, nameOf }: { campaign: Campaign; onFunded: () => void; nameOf: NameOf }) {
  const t = useT(campaignsCopy);
  const { regionId, zone } = useRegion();
  const toastRef = useReferenceToast();
  const describe = useCampaignErrors(nameOf);
  const [funder, setFunder] = useState('');
  const [reference, setReference] = useState(() => defaultReference(localDateOf(new Date(), zone)));
  const [amount, setAmount] = useState('');
  const [errors, setErrors] = useState<{ funder?: string; reference?: string; amount?: string }>({});
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const key = useRef<{ body: string; key: string } | null>(null);

  async function submit() {
    const found: typeof errors = {};
    const name = funder.trim();
    const ref = reference.trim();
    const minor = parseMoney(amount);
    if (!name || name.length > 200) found.funder = t('economics.check.funder');
    if (!ref || ref.length > 200) found.reference = t('economics.check.reference');
    if (minor === null || minor < 1) found.amount = t('economics.check.amount');
    setErrors(found);
    if (Object.keys(found).length > 0 || minor === null) return;
    const body = { funderName: name, commitmentReference: ref, committedMinor: minor, isSimulated: true };
    const text = JSON.stringify(body);
    if (!key.current || key.current.body !== text) key.current = { body: text, key: newIdempotencyKey() };
    setBusy(true);
    setFailure(null);
    try {
      const res = await api.requestMeta('POST', adminPath(regionId, `campaigns/${seg(campaign.id)}/funding`), { body, idempotencyKey: key.current.key });
      toastRef(t('economics.fundRecorded'), res.requestId);
      setAmount('');
      setReference(defaultReference(localDateOf(new Date(), zone)));
      key.current = null;
      onFunded();
    } catch (err) {
      setFailure(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card as="section" pad aria-labelledby="ec-fund">
      <div className={ps.simHead}>
        <h3 id="ec-fund" className={u.h3}>
          {t('economics.fundTitle')}
        </h3>
        <SimulatedBadge />
      </div>
      <p className={`${u.small} ${u.muted}`}>{t('economics.fundHint')}</p>
      <form
        className={u.formGrid}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className={u.twoCols}>
          <Field label={t('economics.funder')} error={errors.funder}>
            <Input value={funder} maxLength={200} autoComplete="organization" invalid={!!errors.funder} onChange={(e) => setFunder(e.target.value)} />
          </Field>
          <Field label={t('economics.amount')} error={errors.amount}>
            <Input value={amount} inputMode="decimal" dir="ltr" autoComplete="off" placeholder="400" invalid={!!errors.amount} onChange={(e) => setAmount(e.target.value)} />
          </Field>
        </div>
        <Field label={t('economics.reference')} error={errors.reference}>
          <Input value={reference} maxLength={200} dir="ltr" autoComplete="off" invalid={!!errors.reference} onChange={(e) => setReference(e.target.value)} />
        </Field>
        <Toggle checked disabled onChange={() => undefined} label={t('economics.fundSimulated')} />
        {failure !== null && <CampaignError error={failure} describe={describe} />}
        <div className={u.formActions}>
          <Button type="submit" variant="secondary" size="l" loading={busy}>
            {t('economics.fundSubmit')}
          </Button>
        </div>
      </form>
    </Card>
  );
}
