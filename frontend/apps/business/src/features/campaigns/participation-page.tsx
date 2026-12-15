'use client';

// /business/[businessId]/campaigns/[participationId] (biz-money §2.2, FE-035): the exact terms of one campaign version
// and the merchant's answer. One primary action per state (accept, accept new terms, update, reduce), the secondary
// one (decline, leave) as a text-style button. Nothing is updated optimistically: after every answer the terms are
// read again. The invitation notification deep-links here (§6 G6).
import { useRouter } from 'next/navigation';
import { use, useState } from 'react';
import { LocalizedText, pickText, useLocale, useT } from '@liwa/i18n';
import { BackLink, Button, EmptyState, ErrorState, Notice, PageHeader, Skeleton, StatusChip, toast } from '@liwa/ui';
import { IconGift } from '@liwa/ui/icons';
import { errorCode, errorStatus, isForbidden } from '@/core/api';
import { useBusiness } from '@/core/business';
import p from '@/core/page.module.css';
import { NoAccess } from '@/core/shell/no-access';
import { SimBadge, moneyCopy, useOnline } from '@/features/money';
import { detailOf } from './answers';
import { CommitmentForm } from './commitment-form';
import { campCopy } from './copy';
import { DecisionSheet } from './decision-sheet';
import { ReduceSheet } from './reduce-sheet';
import { CHIP_TONE, actionsFor, chipState, servedVersionOf } from './state';
import { BoxBlock, ChangesBlock, DutiesBlock, FundingBlock, ProductsBlock, ReceiveBlock, RulesBlock } from './terms-blocks';
import { newestParticipationId, useParticipation } from './use-participation';
import s from './campaigns.module.css';

type Sheet = 'none' | 'reduce' | 'decline' | 'leave';

export function ParticipationRoute({ params }: { params: Promise<{ businessId: string; participationId: string }> }) {
  const { participationId } = use(params);
  return <ParticipationPage key={participationId} participationId={participationId} />;
}

export function ParticipationPage({ participationId }: { participationId: string }) {
  const t = useT(campCopy);
  const tm = useT(moneyCopy);
  const { locale } = useLocale();
  const router = useRouter();
  const biz = useBusiness();
  const online = useOnline();
  const { detail, served, catalog, previous } = useParticipation(participationId);
  const [editing, setEditing] = useState(false);
  const [sheet, setSheet] = useState<Sheet>('none');
  const [formKey, setFormKey] = useState(0);

  const back = <BackLink href={`/${biz.businessId}/campaigns`}>{t('detail.back')}</BackLink>;

  if (detail.error && isForbidden(detail.error)) return <NoAccess kind="section" section="campaigns" />;

  if (detail.loading) {
    return (
      <div className={p.form} aria-busy="true">
        <p className="liwa-sr-only" role="status">
          {t('detail.loading')}
        </p>
        <PageHeader back={back} title={<Skeleton width="70%" height={30} />} />
        <Skeleton height={140} radius={24} />
        <Skeleton height={120} radius={24} />
        <Skeleton height={180} radius={24} />
      </div>
    );
  }

  // A failed refetch keeps the loaded terms on screen (the form must not unmount); only a first load failure replaces the page.
  if (!detail.data) {
    if (errorStatus(detail.error) === 404) {
      return (
        <div className={p.form}>
          <PageHeader back={back} title={t('detail.notFoundTitle')} />
          <EmptyState icon={<IconGift size={26} />} title={t('detail.notFoundTitle')} body={t('detail.notFoundBody')} as="h2" />
        </div>
      );
    }
    return (
      <div className={p.form}>
        <PageHeader back={back} title={t('title')} />
        <ErrorState error={detail.error} title={t('termsFailed')} onRetry={detail.reload} />
      </div>
    );
  }

  const d = detail.data;
  const { participation, campaignTerms: terms } = d;
  const servedVersion = servedVersionOf(served.error ? undefined : served.data, terms.status, participation);
  const chip = chipState(participation, terms.status, servedVersion);
  const { primary, secondary } = actionsFor(chip);
  const canAnswer = biz.can('campaigns.accept_terms');
  const businessName = pickText(biz.business.name, locale).text;
  const formMode = canAnswer && (primary === 'accept' || primary === 'acceptNew' || (primary === 'update' && editing));
  const offlineText = !online ? tm('offline') : null;

  const afterAnswer = (message: string) => {
    toast.success(message);
    setSheet('none');
    setEditing(false);
    setFormKey((k) => k + 1);
    detail.reload();
    served.reload();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const onAccepted = () => afterAnswer(participation.status === 'ACCEPTED' ? t('toast.updated') : t('toast.accepted'));

  /** The state changed under the merchant: newer version → go there; otherwise read the terms again. */
  const onStateError = (err: unknown) => {
    if (errorCode(err) === 'CAMPAIGN_VERSION_STALE') {
      const n = detailOf(err, 'currentVersion');
      void newestParticipationId(biz.businessId, participation.campaignId, typeof n === 'number' ? n : undefined).then(
        (id) => {
          if (id && id !== participationId) {
            toast.info(t('toast.stale', { n: typeof n === 'number' ? n : '?' }));
            router.replace(`/${biz.businessId}/campaigns/${id}`);
          } else detail.reload();
        },
        () => detail.reload(),
      );
      return;
    }
    detail.reload();
    served.reload();
  };

  const secondaryButton =
    canAnswer && secondary ? (
      <Button variant="ghost" disabled={!online} onClick={() => setSheet(secondary === 'decline' ? 'decline' : 'leave')}>
        {secondary === 'decline' ? t('action.decline') : t('action.leave')}
      </Button>
    ) : null;

  const statusNote = (() => {
    switch (chip) {
      case 'INVITED':
      case 'PROPOSED':
        return biz.isVerified ? t('detail.inviteNote') : t('notVerified');
      case 'WAITING':
        return t('detail.waitingNote');
      case 'LIVE':
      case 'PAUSED':
        return t('detail.liveNote');
      case 'DECLINED':
        return t('detail.declinedNote', { n: participation.campaignVersion });
      case 'WITHDRAWN':
        return t('detail.withdrawnNote', { n: participation.campaignVersion });
      case 'ENDED':
        return t('detail.endedNote');
      case 'CANCELLED':
        return t('detail.cancelledNote');
    }
  })();

  const showActionBar = canAnswer && !formMode && (primary === 'reduce' || primary === 'update' || secondary !== null);
  const notVerifiedBlock = (chip === 'INVITED' || chip === 'PROPOSED') && !biz.isVerified ? t('errors.notVerified') : null;

  return (
    <div className={p.form} data-action-bar={showActionBar ? '' : undefined}>
      <PageHeader
        back={back}
        title={<LocalizedText value={terms.name} />}
        badges={
          <>
            <StatusChip tone={CHIP_TONE[chip]} label={t(`chip.${chip}`, { n: participation.campaignVersion })} />
            {terms.fulfillmentPlan?.isSimulated && <SimBadge />}
          </>
        }
        subtitle={
          <>
            {t('detail.termsLine', { n: participation.campaignVersion })}{' '}
            <bdi dir="ltr" className={s.fingerprint}>
              {(participation.termsHash ?? '').slice(0, 8)}
            </bdi>
          </>
        }
      />

      <Notice tone={chip === 'INVITED' || chip === 'PROPOSED' ? 'info' : chip === 'LIVE' ? 'success' : 'neutral'}>{statusNote}</Notice>
      {!canAnswer && chip !== 'ENDED' && chip !== 'CANCELLED' && <Notice tone="neutral">{t('detail.cantAnswer', { business: businessName })}</Notice>}

      {previous.data && <ChangesBlock previous={{ version: previous.data.participation.campaignVersion, terms: previous.data.campaignTerms }} next={terms} />}

      <BoxBlock terms={terms} />
      <DutiesBlock terms={terms} />

      {formMode ? (
        catalog.loading ? (
          <Skeleton height={220} radius={24} />
        ) : catalog.error || !catalog.data ? (
          <ErrorState error={catalog.error} title={t('form.catalogFailed')} onRetry={catalog.reload} />
        ) : (
          <>
            <CommitmentForm
              key={formKey}
              detail={d}
              catalog={catalog.data}
              mode={primary === 'accept' ? 'accept' : primary === 'acceptNew' ? 'acceptNew' : 'update'}
              blockedReason={offlineText ?? notVerifiedBlock}
              secondary={
                primary === 'update' ? (
                  <Button variant="ghost" onClick={() => setEditing(false)}>
                    {t('action.cancelEdit')}
                  </Button>
                ) : (
                  secondaryButton
                )
              }
              after={
                <>
                  <RulesBlock />
                  <FundingBlock text={d.fundingAssuranceSummary} />
                </>
              }
              onAccepted={onAccepted}
              onStateError={onStateError}
            />
          </>
        )
      ) : (
        <>
          <ProductsBlock participation={participation} terms={terms} catalog={catalog.data} branches={biz.branches} />
          <ReceiveBlock participation={participation} terms={terms} />
          <RulesBlock />
          <FundingBlock text={d.fundingAssuranceSummary} />
        </>
      )}

      {showActionBar && (
        <div className={p.actionBar}>
          <div className={s.bar}>
            {offlineText && <p className={s.barNote}>{offlineText}</p>}
            <div className={s.barButtons}>
              {secondaryButton}
              {primary === 'reduce' && (
                <Button variant="primary" size="l" className={s.barPrimary} disabled={!online} onClick={() => setSheet('reduce')}>
                  {t('action.reduce')}
                </Button>
              )}
              {primary === 'update' && (
                <Button variant="primary" size="l" className={s.barPrimary} disabled={!online} onClick={() => setEditing(true)}>
                  {t('action.update')}
                </Button>
              )}
            </div>
          </div>
        </div>
      )}

      {sheet === 'reduce' && (
        <ReduceSheet
          open
          onClose={() => setSheet('none')}
          detail={d}
          catalog={catalog.data}
          onDone={() => afterAnswer(t('toast.reduced'))}
          onStateError={onStateError}
        />
      )}
      {(sheet === 'decline' || sheet === 'leave') && (
        <DecisionSheet
          open
          kind={sheet}
          participationId={participation.id}
          onClose={() => setSheet('none')}
          onDone={() => afterAnswer(sheet === 'leave' ? t('toast.left') : t('toast.declined'))}
          onStateError={onStateError}
        />
      )}
    </div>
  );
}
