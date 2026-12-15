'use client';

// Review before sending (regional newsletter): the exact number of people who can get it now (counted by the server
// for the draft), then Send now / Schedule (region.marketing.send) or Keep as draft. Sending an empty audience is
// refused by the server (EMPTY_AUDIENCE), so the button is not offered then.
import { useRef, useState } from 'react';
import { isApiError, type Newsletter } from '@liwa/api-client';
import { pickText, useT } from '@liwa/i18n';
import { Button, ErrorState, Notice, Sheet } from '@liwa/ui';
import { adminPath, api, newIdempotencyKey, seg } from '@/core/api';
import { useWhen } from '@/core/format';
import { useRegion } from '@/core/region';
import { useReferenceToast } from '@/core/ui/bits';
import u from '@/core/ui/admin.module.css';
import { newsletterCopy } from './copy';
import s from './newsletter.module.css';

export function useRegionNameEn(): string {
  const { region } = useRegion();
  return pickText(region?.name, 'en').text;
}

export function ReviewSheet({ newsletter, onClose, onDone }: { newsletter: Newsletter | null; onClose: () => void; onDone: (n: Newsletter | null, outcome: 'sent' | 'draft' | 'stale') => void }) {
  const t = useT(newsletterCopy);
  return (
    <Sheet open={newsletter !== null} onClose={onClose} title={t('reviewSheet.title')} size="m">
      {newsletter && <ReviewBody key={newsletter.id} n={newsletter} onDone={onDone} />}
    </Sheet>
  );
}

function ReviewBody({ n, onDone }: { n: Newsletter; onDone: (n: Newsletter | null, outcome: 'sent' | 'draft' | 'stale') => void }) {
  const t = useT(newsletterCopy);
  const w = useWhen();
  const { regionId, can, region } = useRegion();
  const regionName = pickText(region?.name, w.locale).text;
  const regionEn = useRegionNameEn();
  const toastRef = useReferenceToast();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [failure, setFailure] = useState<unknown>(null);
  const key = useRef<string | null>(null);
  // Decided once when the sheet opens: a send time still ahead means Schedule, otherwise it goes out now.
  const [scheduled] = useState(() => n.sendAt !== undefined && Date.parse(n.sendAt) > Date.now() + 60_000);
  const canSend = can('region.marketing.send');
  const empty = n.eligibleRecipientCount === 0;

  async function send() {
    key.current ??= newIdempotencyKey();
    setBusy(true);
    setMessage(null);
    setFailure(null);
    try {
      const res = await api.requestMeta<{ data: Newsletter }>('POST', adminPath(regionId, `newsletters/${seg(n.id)}/send`), { idempotencyKey: key.current });
      toastRef(scheduled ? t('reviewSheet.scheduled') : t('reviewSheet.sent'), res.requestId);
      onDone(res.body.data, 'sent');
    } catch (err) {
      if (!(isApiError(err) && err.isNetwork)) key.current = null;
      if (isApiError(err) && err.code === 'EMPTY_AUDIENCE') setMessage(t('reviewSheet.emptyAudience', { region: regionName }));
      else if (isApiError(err) && err.code === 'INVALID_STATE') {
        setMessage(t('reviewSheet.invalidState'));
        onDone(null, 'stale');
      } else setFailure(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={u.stack}>
      <div className={s.preview} aria-label={t('composer.preview')}>
        <p className={s.previewTitle}>
          <bdi>{t('composer.previewTitle', { region: regionEn, subject: n.subject })}</bdi>
        </p>
        <p className={s.previewBody}>{n.body}</p>
      </div>
      <dl className={u.facts}>
        <div className={u.fact}>
          <dt>{t('reviewSheet.to')}</dt>
          <dd>
            {t(`audience.${n.audience}`, { region: regionName })}
            <br />
            <strong className={u.tabular}>{t('count.can', { count: n.eligibleRecipientCount })}</strong>
          </dd>
        </div>
        <div className={u.fact}>
          <dt>{t('reviewSheet.via')}</dt>
          <dd>{t(`channel.${n.channel}`)}</dd>
        </div>
        <div className={u.fact}>
          <dt>{t('reviewSheet.sends')}</dt>
          <dd>{scheduled ? w.whenZoned(n.sendAt) : t('reviewSheet.sendsNow')}</dd>
        </div>
      </dl>
      {empty && <Notice tone="pending">{t('reviewSheet.emptyAudience', { region: regionName })}</Notice>}
      {!canSend && <Notice tone="neutral">{t('reviewSheet.needsSend')}</Notice>}
      {message && (
        <Notice tone="danger" live>
          {message}
        </Notice>
      )}
      {failure !== null && <ErrorState error={failure} />}
      <div className={s.sheetActions}>
        {canSend && !empty && (
          <Button variant="primary" size="l" block loading={busy} onClick={() => void send()}>
            {scheduled ? t('reviewSheet.schedule') : t('reviewSheet.sendNow')}
          </Button>
        )}
        <Button variant="secondary" size="l" block disabled={busy} onClick={() => onDone(n, 'draft')}>
          {t('reviewSheet.keepDraft')}
        </Button>
      </div>
    </div>
  );
}
