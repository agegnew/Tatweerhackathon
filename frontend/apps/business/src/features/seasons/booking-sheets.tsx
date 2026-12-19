'use client';

// The made-to-order steps that need a word or a photo: accept (who makes it, a note, the ready date), decline (the
// deposit goes back in full) and the halfway photo. Each sheet stays mounted and opens for one booking at a time.
import { useRef, useState } from 'react';
import { useT } from '@liwa/i18n';
import { Button, ConfirmSheet, Field, Input, Sheet, TextField, Textarea, toast } from '@liwa/ui';
import { IconCamera } from '@liwa/ui/icons';
import { useBusiness } from '@/core/business';
import { uploadMedia } from '@/core/media';
import { type Problem, ProblemText, useProblem } from '@/features/engage';
import { bookingAction, photoPath, todayDubai, type SeasonBooking } from './api';
import { seasonsCopy } from './copy';
import { useErrorWords } from './errors';
import s from './seasons.module.css';

interface SheetArgs {
  booking: SeasonBooking | null;
  onClose: () => void;
  onDone: (b: SeasonBooking) => void;
}

/** Fresh fields for each booking the sheet opens for (state reset during render, not in an effect). */
function useForBooking(booking: SeasonBooking | null, reset: () => void) {
  const [forId, setForId] = useState<string | null>(null);
  if (booking && booking.id !== forId) {
    setForId(booking.id);
    reset();
  }
}

export function AcceptSheet({ booking, onClose, onDone }: SheetArgs) {
  const t = useT(seasonsCopy);
  const biz = useBusiness();
  const problemOf = useProblem();
  const errorWords = useErrorWords();
  const [madeBy, setMadeBy] = useState('');
  const [note, setNote] = useState('');
  const [due, setDue] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  useForBooking(booking, () => {
    setMadeBy('');
    setNote('');
    setDue(booking?.dueDate ?? '');
    setProblem(null);
  });

  async function accept() {
    if (!booking) return;
    setBusy(true);
    setProblem(null);
    try {
      const body = {
        ...(madeBy.trim().length >= 2 ? { madeBy: madeBy.trim() } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
        ...(due && due !== booking.dueDate ? { dueDate: due } : {}),
      };
      onDone(await bookingAction(biz.businessId, booking.id, 'accept', body));
      toast.success(t('toast.accepted'));
      onClose();
    } catch (err) {
      setProblem(problemOf(err, errorWords));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      open={booking !== null}
      onClose={onClose}
      title={t('booking.acceptTitle')}
      dismissible={!busy}
      footer={
        <Button variant="primary" block loading={busy} onClick={() => void accept()}>
          {t('booking.accept')}
        </Button>
      }
    >
      <div className={s.photoPick}>
        <TextField label={t('booking.madeBy')} hint={t('booking.madeByHint')} value={madeBy} maxLength={80} onChange={(e) => setMadeBy(e.target.value)} optional data-autofocus />
        <Field label={t('booking.due')}>
          <Input type="date" value={due} min={todayDubai()} onChange={(e) => setDue(e.target.value)} />
        </Field>
        <Field label={t('booking.note')} optional>
          <Textarea value={note} maxLength={280} rows={3} onChange={(e) => setNote(e.target.value)} />
        </Field>
        {problem && <ProblemText problem={problem} />}
      </div>
    </Sheet>
  );
}

export function DeclineSheet({ booking, onClose, onDone }: SheetArgs) {
  const t = useT(seasonsCopy);
  const biz = useBusiness();
  const problemOf = useProblem();
  const errorWords = useErrorWords();
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState<Problem | null>(null);
  useForBooking(booking, () => {
    setNote('');
    setProblem(null);
  });

  return (
    <ConfirmSheet
      open={booking !== null}
      onClose={onClose}
      title={t('booking.declineTitle')}
      body={t('booking.declineBody')}
      confirmLabel={t('booking.decline')}
      tone="danger"
      onConfirm={async () => {
        if (!booking) return;
        setProblem(null);
        try {
          onDone(await bookingAction(biz.businessId, booking.id, 'decline', note.trim() ? { note: note.trim() } : {}));
          toast.success(t('toast.declined'));
          onClose();
        } catch (err) {
          setProblem(problemOf(err, errorWords));
        }
      }}
    >
      <Field label={t('booking.reason')} optional>
        <Textarea value={note} maxLength={280} rows={2} onChange={(e) => setNote(e.target.value)} />
      </Field>
      {problem && <ProblemText problem={problem} />}
    </ConfirmSheet>
  );
}

export function PhotoSheet({ booking, onClose, onDone }: SheetArgs) {
  const t = useT(seasonsCopy);
  const biz = useBusiness();
  const problemOf = useProblem();
  const errorWords = useErrorWords();
  const fileRef = useRef<HTMLInputElement>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [phase, setPhase] = useState<'idle' | 'uploading' | 'sending'>('idle');
  const [problem, setProblem] = useState<Problem | null>(null);
  useForBooking(booking, () => {
    setUrl(null);
    setNote('');
    setPhase('idle');
    setProblem(null);
  });

  async function pick(file: File | undefined) {
    if (!file) return;
    setPhase('uploading');
    setProblem(null);
    try {
      const asset = await uploadMedia({ file, kind: 'IMAGE', businessId: biz.businessId, regionId: biz.regionId });
      if (asset.status !== 'APPROVED' || !asset.publicUrl) setProblem({ text: t('err.photo') });
      else setUrl(photoPath(asset.publicUrl));
    } catch (err) {
      setProblem(problemOf(err, errorWords));
    } finally {
      setPhase('idle');
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  async function send() {
    if (!booking || !url) return;
    setPhase('sending');
    setProblem(null);
    try {
      onDone(await bookingAction(biz.businessId, booking.id, 'progress', { photoUrl: url, ...(note.trim() ? { note: note.trim() } : {}) }));
      toast.success(t('toast.photo'));
      onClose();
    } catch (err) {
      setProblem(problemOf(err, errorWords));
    } finally {
      setPhase('idle');
    }
  }

  return (
    <Sheet
      open={booking !== null}
      onClose={onClose}
      title={t('booking.halfway')}
      dismissible={phase === 'idle'}
      footer={
        <Button variant="primary" block loading={phase === 'sending'} disabled={!url || phase !== 'idle'} onClick={() => void send()}>
          {t('booking.send')}
        </Button>
      }
    >
      <div className={s.photoPick}>
        {url && (
          // eslint-disable-next-line @next/next/no-img-element -- preview of the photo just uploaded
          <img className={s.photo} src={url} alt="" />
        )}
        <input ref={fileRef} className={s.fileInput} type="file" accept="image/*" tabIndex={-1} aria-hidden="true" onChange={(e) => void pick(e.target.files?.[0])} />
        <Button variant="secondary" iconStart={<IconCamera size={18} />} loading={phase === 'uploading'} loadingLabel={t('booking.uploading')} onClick={() => fileRef.current?.click()} data-autofocus>
          {url ? t('booking.changePhoto') : t('booking.choosePhoto')}
        </Button>
        <Field label={t('booking.note')} optional>
          <Textarea value={note} maxLength={280} rows={2} onChange={(e) => setNote(e.target.value)} />
        </Field>
        {problem && <ProblemText problem={problem} />}
      </div>
    </Sheet>
  );
}
