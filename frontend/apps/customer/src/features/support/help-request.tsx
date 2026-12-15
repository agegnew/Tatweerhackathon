'use client';

// "Get help with this order" (admin-ops §6): the one customer touch point that opens a support case. A bottom sheet
// with the kind, a description (3–4000; card numbers are stripped by the server) and Send. One Idempotency-Key per
// sheet opening, so a double tap or a retry never opens two cases. The case lands in the admin's Help requests tab.
import { useId, useRef, useState } from 'react';
import { useDescribeError, useT } from '@liwa/i18n';
import { api, ApiError, newIdempotencyKey } from '@/core/api';
import { IconCheckCircle } from '@/core/ui/icons';
import { Sheet } from '@/core/ui/sheet';
import u from '@/core/ui/ui.module.css';
import { helpCopy } from './copy';
import s from './help-request.module.css';

type Kind = 'ORDER_ITEMS' | 'PAYMENT_OR_REFUND' | 'OTHER';
const KINDS: Kind[] = ['ORDER_ITEMS', 'PAYMENT_OR_REFUND', 'OTHER'];

export function HelpRequest({ orderId, regionName }: { orderId: string; regionName?: string }) {
  const t = useT(helpCopy);
  const [open, setOpen] = useState(false);
  const [sentRef, setSentRef] = useState<string | null>(null);
  return (
    <>
      {sentRef ? (
        <p className={`${u.notice} ${s.sent}`} role="status">
          <IconCheckCircle size={18} />
          <span>{regionName ? t('sent', { region: regionName, id: sentRef }) : t('sentGeneric', { id: sentRef })}</span>
        </p>
      ) : (
        <button type="button" className={`${u.textButton} ${s.trigger}`} onClick={() => setOpen(true)}>
          {t('trigger')}
        </button>
      )}
      {open && <HelpSheet orderId={orderId} onClose={() => setOpen(false)} onSent={(id) => {
            setOpen(false);
            setSentRef(id);
          }} />}
    </>
  );
}

function HelpSheet({ orderId, onClose, onSent }: { orderId: string; onClose: () => void; onSent: (reference: string) => void }) {
  const t = useT(helpCopy);
  const describe = useDescribeError();
  const id = useId().replace(/:/g, '');
  const [kind, setKind] = useState<Kind>('ORDER_ITEMS');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = useRef(newIdempotencyKey());

  async function send() {
    if (text.trim().length < 3) {
      setError(t('tooShort'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await api.post<{ data: { id: string } }>('/support-cases', { orderId, kind, description: text.trim() }, { idempotencyKey: key.current });
      onSent(res.data.id.slice(0, 8));
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) setError(t('notFound'));
      else if (err instanceof ApiError && err.status === 429) setError(t('rateLimited'));
      else if (err instanceof ApiError && err.status === 400) setError(t('tooShort'));
      else {
        const d = describe(err);
        setError(d ? d.title : null);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      open
      onClose={onClose}
      title={t('title')}
      description={t('description')}
      dismissible={!busy}
      footer={
        <button type="button" className={`${u.btn} ${u.btnBlock}`} disabled={busy} aria-busy={busy} onClick={() => void send()}>
          {busy ? t('sending') : t('send')}
        </button>
      }
    >
      <div className={u.stack}>
        <fieldset className={s.kinds}>
          <legend className={s.legend}>{t('kind')}</legend>
          {KINDS.map((k) => (
            <label key={k} className={s.kind}>
              <input type="radio" name={`${id}-kind`} value={k} checked={kind === k} onChange={() => setKind(k)} />
              <span>{t(`kinds.${k}`)}</span>
            </label>
          ))}
        </fieldset>
        <div className={u.field}>
          <label htmlFor={`${id}-text`} className={u.label}>
            {t('details')}
          </label>
          <textarea
            id={`${id}-text`}
            className={s.textarea}
            value={text}
            maxLength={4000}
            dir="auto"
            aria-describedby={`${id}-hint`}
            data-autofocus
            onChange={(e) => setText(e.target.value)}
          />
          <span id={`${id}-hint`} className={u.hint}>
            {t('hint')}
          </span>
          <span className={`${u.caption} ${u.muted} ${s.count}`} aria-live="polite">
            {t('count', { count: text.length })}
          </span>
        </div>
        {error && (
          <p className={u.error} role="alert">
            {error}
          </p>
        )}
      </div>
    </Sheet>
  );
}
