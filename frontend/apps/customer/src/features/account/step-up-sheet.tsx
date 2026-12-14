'use client';

// "Confirm it's you": the API asks for a fresh one-time code (401 RECENT_AUTH_REQUIRED) before privacy actions.
// POST /auth/otp/request { purpose: 'STEP_UP' } then /auth/otp/verify on the same session (no CSRF reset needed).
// The identifier must already be on this account (422 IDENTITY_NOT_LINKED otherwise). On demo servers the code is
// fetched from the dev inbox and offered as "Use this code", the same demo pattern as the sign-in page.
import { useState } from 'react';
import { useDescribeError, useT } from '@liwa/i18n';
import { api, ApiError } from '@/core/api';
import { ICON_FLIP_RTL, IconChevronLeft } from '@/core/ui/icons';
import { Sheet } from '@/core/ui/sheet';
import u from '@/core/ui/ui.module.css';
import s from './account.module.css';
import { dataCopy } from './copy';

/**
 * Written by the sign-in page when it sends a code (requested from nati-customer); read here to save typing. It lives in
 * sessionStorage (this tab only, gone when the tab closes), so an email never outlives the visit on a shared device.
 */
const LAST_IDENTIFIER_KEY = 'liwa.lastIdentifier';

function savedIdentifier(): string {
  try {
    return window.sessionStorage.getItem(LAST_IDENTIFIER_KEY) ?? '';
  } catch {
    return '';
  }
}

/** Forget the remembered email or number: on sign-out and after an account deletion. Also clears an older localStorage copy. */
export function forgetLastIdentifier(): void {
  try {
    window.sessionStorage.removeItem(LAST_IDENTIFIER_KEY);
    window.localStorage.removeItem(LAST_IDENTIFIER_KEY);
  } catch {
    // Storage blocked (private mode, settings): nothing was saved there either.
  }
}

export function isRecentAuthError(err: unknown): boolean {
  return err instanceof ApiError && err.code === 'RECENT_AUTH_REQUIRED';
}

interface StepUpSheetProps {
  open: boolean;
  onClose: () => void;
  /** The session is freshly verified: retry the action that asked for it. */
  onConfirmed: () => void;
}

export function StepUpSheet({ open, onClose, onConfirmed }: StepUpSheetProps) {
  const t = useT(dataCopy);
  return (
    <Sheet open={open} onClose={onClose} title={t('stepUp.title')} description={t('stepUp.body')} size="s">
      {open && <StepUpForm onConfirmed={onConfirmed} />}
    </Sheet>
  );
}

/** Mounted per opening, so every opening starts clean. */
function StepUpForm({ onConfirmed }: { onConfirmed: () => void }) {
  const t = useT(dataCopy);
  const describe = useDescribeError();
  const [identifier, setIdentifier] = useState(savedIdentifier);
  const [challenge, setChallenge] = useState<{ id: string; destination: string } | null>(null);
  const [code, setCode] = useState('');
  const [demoCode, setDemoCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ title: string; reference?: string } | null>(null);

  function showError(err: unknown) {
    if (err instanceof ApiError && err.code === 'IDENTITY_NOT_LINKED') {
      setError({ title: t('stepUp.notLinked') });
      return;
    }
    const d = describe(err);
    setError(d ? { title: d.title, reference: d.reference } : null);
  }

  async function requestCode() {
    setBusy(true);
    setError(null);
    setDemoCode(null);
    try {
      const destination = identifier.trim();
      const channel = destination.includes('@') ? 'EMAIL' : 'PHONE';
      const res = await api.post<{ data: { challengeId: string } }>('/auth/otp/request', { identifier: destination, channel, purpose: 'STEP_UP' });
      setChallenge({ id: res.data.challengeId, destination });
      setCode('');
      // Demo servers expose the code they would have sent; real ones answer 404 and the person checks their inbox.
      try {
        const inbox = await api.get<{ data: { code: string } }>(`/dev/otp-inbox/latest?destination=${encodeURIComponent(destination)}`);
        setDemoCode(inbox.data.code);
      } catch {
        setDemoCode(null);
      }
    } catch (err) {
      showError(err);
    } finally {
      setBusy(false);
    }
  }

  async function verify(value = code) {
    if (!challenge) return;
    setBusy(true);
    setError(null);
    try {
      await api.post('/auth/otp/verify', { challengeId: challenge.id, code: value.trim() });
      onConfirmed();
    } catch (err) {
      showError(err);
      setBusy(false);
    }
  }

  const errorBox = error && (
    <p className={u.error} role="alert">
      {error.title}
      {error.reference && (
        <>
          {' '}
          <span className={s.reference}>
            {t('reference')}: <bdi dir="ltr">{error.reference}</bdi>
          </span>
        </>
      )}
    </p>
  );

  if (!challenge) {
    return (
      <form
        className={u.stack}
        onSubmit={(e) => {
          e.preventDefault();
          void requestCode();
        }}
      >
        <label className={u.field}>
          <span className={u.label}>{t('stepUp.identifier')}</span>
          <input
            className={u.input}
            type="text"
            inputMode="email"
            autoComplete="username"
            dir="ltr"
            required
            minLength={3}
            // data-autofocus: the Sheet focuses it once the dialog is open (React's autoFocus fires too early on the
            // first opening). autoFocus still covers "Use a different email or number", which remounts it inside the open sheet.
            data-autofocus
            autoFocus
            value={identifier}
            onChange={(e) => setIdentifier(e.target.value)}
          />
        </label>
        {errorBox}
        <button className={`${u.btn} ${u.btnBlock}`} type="submit" disabled={busy} aria-busy={busy || undefined}>
          {busy ? t('stepUp.sending') : t('stepUp.send')}
        </button>
      </form>
    );
  }

  return (
    <form
      className={u.stack}
      onSubmit={(e) => {
        e.preventDefault();
        void verify();
      }}
    >
      <p className={`${u.small} ${u.muted}`}>{t('stepUp.sentTo', { destination: `⁨${challenge.destination}⁩` })}</p>
      {demoCode && (
        <div className={s.demoCode} role="status">
          <span>
            <span className={`${u.caption} ${s.demoLabel}`}>{t('stepUp.demoCode')}</span>
            <strong className={s.demoValue} dir="ltr">
              {demoCode}
            </strong>
          </span>
          <button
            type="button"
            className={`${u.btn} ${u.btnGreen} ${u.btnSmall}`}
            disabled={busy}
            onClick={() => {
              setCode(demoCode);
              void verify(demoCode);
            }}
          >
            {t('stepUp.useCode')}
          </button>
        </div>
      )}
      <label className={u.field}>
        <span className={u.label}>{t('stepUp.code')}</span>
        <input
          className={`${u.input} ${s.code}`}
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          dir="ltr"
          pattern="[0-9]{4,8}"
          maxLength={8}
          required
          // Mounts while the sheet is already open, so React's autoFocus works here.
          autoFocus
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
        />
      </label>
      {errorBox}
      <button className={`${u.btn} ${u.btnBlock}`} type="submit" disabled={busy} aria-busy={busy || undefined}>
        {busy ? t('stepUp.confirming') : t('stepUp.confirm')}
      </button>
      <button
        type="button"
        className={u.textButton}
        style={{ justifySelf: 'start' }}
        onClick={() => {
          setChallenge(null);
          setDemoCode(null);
          setError(null);
        }}
      >
        <IconChevronLeft size={14} className={ICON_FLIP_RTL} /> {t('stepUp.other')}
      </button>
    </form>
  );
}
