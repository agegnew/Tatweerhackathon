'use client';

// The customer app's one modal overlay (the same behaviour as @liwa/ui's Sheet, in Nati's classes and the customer
// 900px breakpoint). A native <dialog> opened with showModal(): the page behind it is inert (focus stays inside), Esc
// closes it, and it sits in the top layer without a portal, so it keeps the app's dir, lang and fonts.
//   - Phones (< 900px): bottom sheet with a grip.
//   - From 900px: `variant="side"` docks to the inline end; `variant="center"` is a centred dialog.
// Focus moves to `initialFocus`, else the first `data-autofocus` element, else the close button on open, and returns to
// the trigger on close. React's `autoFocus` prop does NOT work for content that mounts with the sheet (React never
// writes the attribute and calls .focus() while the <dialog> is still closed): use `data-autofocus` for that, and keep
// `autoFocus` only for fields that mount later while the sheet is already open.
// ConfirmSheet replaces window.confirm. The map's MapSheet (map-sheet.tsx) is a different, non-modal panel.
import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react';
import { defineMessages, useT } from '@liwa/i18n';
import { IconClose } from './icons';
import d from './sheet-dialog.module.css';
import u from './ui.module.css';

const copy = defineMessages({
  en: { keepIt: 'Keep it' },
  ar: { keepIt: 'إبقاء' },
});

export interface SheetProps {
  open: boolean;
  /** Esc, a tap on the backdrop and the close button call this (unless `dismissible={false}`). */
  onClose: () => void;
  title: ReactNode;
  /** One sentence under the title, read with it. */
  description?: ReactNode;
  children?: ReactNode;
  /** Pinned under the scrolling body (the main action). */
  footer?: ReactNode;
  /** center (default): centred dialog from 900px. side: panel at the inline end from 900px. Bottom sheet below 900px. */
  variant?: 'center' | 'side';
  /** Width from 900px: s 400, m 480 (default), l 640. */
  size?: 's' | 'm' | 'l';
  /** False while something must not be interrupted (a payment, a request in flight). */
  dismissible?: boolean;
  /** Element to focus on open (default: the first `[data-autofocus]` inside, else the close button). */
  initialFocus?: RefObject<HTMLElement | null>;
  className?: string;
}

let openSheets = 0;
let savedOverflow = '';

/** `data-autofocus` (React renders data-* attributes; `data-autofocus={false}` opts out). */
const AUTOFOCUS_SELECTOR = "[data-autofocus]:not([data-autofocus='false'])";

export function Sheet({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  variant = 'center',
  size = 'm',
  dismissible = true,
  initialFocus,
  className,
}: SheetProps) {
  const t = useT();
  const ref = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const pressOnBackdrop = useRef(false);
  const latest = useRef({ dismissible, onClose, initialFocus });
  const id = useId().replace(/:/g, '');
  const titleId = `${id}-title`;
  const descId = description ? `${id}-desc` : undefined;

  useEffect(() => {
    latest.current = { dismissible, onClose, initialFocus };
  });

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog || !open) return;
    const returnTo = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!dialog.open) dialog.showModal();
    if (openSheets++ === 0) {
      savedOverflow = document.documentElement.style.overflow;
      document.documentElement.style.overflow = 'hidden';
    }
    // After showModal(): only now is the content focusable.
    const target = latest.current.initialFocus?.current ?? dialog.querySelector<HTMLElement>(AUTOFOCUS_SELECTOR) ?? closeRef.current ?? dialog;
    target.focus({ preventScroll: true });
    return () => {
      if (dialog.open) dialog.close();
      if (openSheets > 0 && --openSheets === 0) document.documentElement.style.overflow = savedOverflow;
      if (returnTo?.isConnected) returnTo.focus({ preventScroll: true });
    };
  }, [open]);

  return (
    <dialog
      ref={ref}
      className={`${d.sheet} ${variant === 'side' ? d.side : d.center} ${d[size]} ${className ?? ''}`}
      aria-labelledby={titleId}
      aria-describedby={descId}
      onCancel={(e) => {
        e.preventDefault();
        if (latest.current.dismissible) latest.current.onClose();
      }}
      onClose={() => {
        if (open) latest.current.onClose();
      }}
      onPointerDown={(e) => {
        pressOnBackdrop.current = e.target === e.currentTarget;
      }}
      onScroll={(e) => {
        // Same for the dialog box itself (see .panel below).
        if (e.target === e.currentTarget && e.currentTarget.scrollTop !== 0) e.currentTarget.scrollTop = 0;
      }}
      onClick={(e) => {
        // .panel fills the dialog box, so a click on the <dialog> itself is on the backdrop.
        if (e.target === e.currentTarget && pressOnBackdrop.current && latest.current.dismissible) latest.current.onClose();
        pressOnBackdrop.current = false;
      }}
    >
      {open && (
        <div
          className={d.panel}
          // Only the body scrolls. iOS still scrolls this frame to show a focused field above the keyboard, which
          // pushed the header (title and ✕) out of sight with no way back: put it straight back.
          onScroll={(e) => {
            if (e.currentTarget.scrollTop !== 0) e.currentTarget.scrollTop = 0;
          }}
        >
          <span className={d.grip} aria-hidden="true" />
          <header className={d.header}>
            <div className={d.headings}>
              <h2 id={titleId} className={u.h3}>
                {title}
              </h2>
              {description && (
                <p id={descId} className={`${u.small} ${u.muted}`}>
                  {description}
                </p>
              )}
            </div>
            {dismissible && (
              <button ref={closeRef} type="button" className={d.close} aria-label={t('ui.close')} onClick={onClose}>
                <IconClose size={20} />
              </button>
            )}
          </header>
          {children !== undefined && children !== null && children !== false && <div className={d.body}>{children}</div>}
          {footer && <footer className={d.footer}>{footer}</footer>}
        </div>
      )}
    </dialog>
  );
}

export interface ConfirmSheetProps {
  open: boolean;
  onClose: () => void;
  /** A question: "Start a new order?" */
  title: ReactNode;
  /** One sentence: what will happen. */
  body?: ReactNode;
  /** Extra content above the buttons (a list of effects, an inline error). */
  children?: ReactNode;
  confirmLabel: ReactNode;
  /** Default "Keep it". */
  cancelLabel?: ReactNode;
  /** danger for destructive actions; green for a positive money step; ink otherwise. */
  tone?: 'danger' | 'green' | 'ink';
  /** May return a promise: the buttons wait and the sheet cannot be dismissed until it settles. The caller closes it. */
  onConfirm: () => void | Promise<unknown>;
  busy?: boolean;
  busyLabel?: ReactNode;
}

/** Replaces window.confirm: a question, one consequence, Confirm and Keep it. */
export function ConfirmSheet({ open, onClose, title, body, children, confirmLabel, cancelLabel, tone = 'ink', onConfirm, busy, busyLabel }: ConfirmSheetProps) {
  const t = useT(copy);
  const [pending, setPending] = useState(false);
  const running = Boolean(busy) || pending;

  async function confirm() {
    const result = onConfirm();
    if (!(result instanceof Promise)) return;
    setPending(true);
    try {
      await result;
    } catch {
      // The caller shows the error (children).
    } finally {
      setPending(false);
    }
  }

  const toneClass = tone === 'danger' ? d.btnDanger : tone === 'green' ? u.btnGreen : '';
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={title}
      description={body}
      size="s"
      dismissible={!running}
      footer={
        <div className={d.actions}>
          <button type="button" className={`${u.btn} ${u.btnBlock} ${toneClass}`} disabled={running} aria-busy={running || undefined} onClick={() => void confirm()}>
            {running && <span className={d.spinner} aria-hidden="true" />}
            {running && busyLabel ? busyLabel : confirmLabel}
          </button>
          <button type="button" className={`${u.btn} ${u.btnSecondary} ${u.btnBlock}`} disabled={running} onClick={onClose}>
            {cancelLabel ?? t('keepIt')}
          </button>
        </div>
      }
    >
      {children}
    </Sheet>
  );
}
