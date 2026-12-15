'use client';

// "Talk to the region team" (FE-033 appeal information, _critic §11): after a rejection, a request for changes or a
// suspension, the member can open a support case for the business (POST /v1/support-cases). The case id is kept on
// this device so Home can show its status and the team's reply (GET /v1/support-cases/{id}, opener only).
import { useState } from 'react';
import type { SupportCase } from '@liwa/api-client';
import { useT } from '@liwa/i18n';
import { Button, ErrorState, Field, Sheet, Skeleton, StatusChip, Textarea, toast } from '@liwa/ui';
import { IconSend } from '@liwa/ui/icons';
import { api, errorStatus, fieldErrorsOf, useIntentKey } from '@/core/api';
import { useBusiness, useBusinessQuery } from '@/core/business';
import { readBiz, removeBiz, writeBiz } from '@/core/storage';
import p from '@/core/page.module.css';
import { homeCopy } from './copy';
import h from './home.module.css';

const KIND: Record<'SUSPENDED' | 'REJECTED' | 'NEEDS_CHANGES', string> = {
  SUSPENDED: 'BUSINESS_SUSPENSION_APPEAL',
  REJECTED: 'BUSINESS_REVIEW_APPEAL',
  NEEDS_CHANGES: 'BUSINESS_REVIEW_QUESTION',
};

export function AppealCard({ reason }: { reason: 'SUSPENDED' | 'REJECTED' | 'NEEDS_CHANGES' }) {
  const t = useT(homeCopy);
  const { businessId } = useBusiness();
  const storageKey = `${businessId}.appeal`;
  const [caseId, setCaseId] = useState(() => readBiz(storageKey, 'local'));
  const [open, setOpen] = useState(false);

  const existing = useBusinessQuery(caseId ? ['support-case', caseId] : null, async (signal) => {
    try {
      return (await api.get<{ data: SupportCase }>(`/support-cases/${caseId}`, { signal, quiet: true })).data;
    } catch (err) {
      // Not found any more (or another account on this device): forget it.
      if (errorStatus(err) === 404) {
        removeBiz(storageKey, 'local');
        return null;
      }
      throw err;
    }
  });

  const body = reason === 'SUSPENDED' ? t('appeal.suspendedBody') : reason === 'REJECTED' ? t('appeal.rejectedBody') : t('appeal.changesBody');
  const current = existing.data ?? null;

  return (
    <section className={p.card} id="appeal" aria-labelledby="appeal-title" tabIndex={-1}>
      <div className={p.stackTight}>
        <h2 id="appeal-title" className={p.cardTitle}>
          {t('appeal.title')}
        </h2>
        <p className={`${p.muted} ${p.small}`}>{body}</p>
      </div>

      {caseId && existing.loading && <Skeleton height={60} />}
      {caseId && existing.error !== null && <ErrorState error={existing.error} title={t('appeal.loadFailed')} onRetry={existing.reload} />}
      {current && (
        <div className={p.stackTight}>
          <div className={p.rowBetween}>
            <span className={`${p.muted} ${p.small}`}>{t('appeal.yourMessage')}</span>
            <StatusChip family="SupportCase" value={current.status} size="s" />
          </div>
          <p className={h.message} dir="auto">
            {current.description}
          </p>
          <span className={`${p.muted} ${p.small}`}>{t('appeal.reply')}</span>
          <p className={current.resolution ? h.message : `${p.muted} ${p.small}`} dir="auto">
            {current.resolution ?? t('appeal.noReply')}
          </p>
        </div>
      )}

      <div className={p.actions}>
        <Button variant={current ? 'secondary' : 'primary'} iconStart={<IconSend size={18} />} onClick={() => setOpen(true)}>
          {current ? t('appeal.sendAnother') : t('appeal.open')}
        </Button>
      </div>

      <AppealSheet
        open={open}
        onClose={() => setOpen(false)}
        kind={KIND[reason]}
        onSent={(id) => {
          writeBiz(storageKey, id, 'local');
          setCaseId(id);
          existing.reload();
        }}
      />
    </section>
  );
}

function AppealSheet({ open, onClose, kind, onSent }: { open: boolean; onClose: () => void; kind: string; onSent: (id: string) => void }) {
  const t = useT(homeCopy);
  const { businessId } = useBusiness();
  const intent = useIntentKey();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const [tooShort, setTooShort] = useState(false);

  async function send() {
    const description = text.trim();
    if (description.length < 3) {
      setTooShort(true);
      return;
    }
    setTooShort(false);
    setBusy(true);
    setFailure(null);
    const body = { businessId, kind, description };
    try {
      const res = await api.post<{ data: SupportCase }>('/support-cases', body, { idempotencyKey: intent.keyFor(body) });
      intent.reset();
      setText('');
      toast.success(t('appeal.sent'));
      onSent(res.data.id);
      onClose();
    } catch (err) {
      if (fieldErrorsOf(err).description) setTooShort(true);
      else setFailure(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={t('appeal.sheetTitle')}
      description={t('appeal.sheetBody')}
      footer={
        <Button variant="primary" block size="l" loading={busy} loadingLabel={t('appeal.sending')} onClick={() => void send()}>
          {t('appeal.send')}
        </Button>
      }
    >
      <div className={p.stack}>
        <Field label={t('appeal.message')} hint={t('appeal.messageHint')} error={tooShort ? t('appeal.tooShort') : undefined} required>
          <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={6} maxLength={4000} showCount dir="auto" />
        </Field>
        {failure !== null && <ErrorState error={failure} />}
      </div>
    </Sheet>
  );
}
