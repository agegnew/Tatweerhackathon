'use client';

// One overlay for the whole product, on a native <dialog> opened with showModal(): the browser makes the page behind it
// inert (focus stays inside), Esc closes it, and it lives in the top layer without a portal, so it inherits dir, lang
// and fonts from the app. Below 1024px it is a bottom sheet; from 1024px `variant="side"` docks to the inline end and
// `variant="center"` is a centred dialog (Dialog = Sheet variant "center").
//
// Focus on open: `initialFocus`, else the first `data-autofocus` element inside, else the close button. React's
// `autoFocus` prop does NOT work for content that mounts with the sheet: React never writes the attribute and calls
// .focus() while the <dialog> is still closed. Mark the field with `data-autofocus` instead (keep `autoFocus` only on
// fields that mount later, while the sheet is already open, e.g. the second step of a form).
import { useEffect, useId, useRef, type ReactNode, type RefObject } from 'react';
import { useT } from '@liwa/i18n';
import { brief } from '../brief';
import { cx } from '../cx';
import { IconClose } from '../icons';
import s from './overlays.module.css';

export type SheetVariant = 'side' | 'center' | 'bottom';
export type SheetSize = 's' | 'm' | 'l';

export interface SheetProps {
  open: boolean;
  /** Called on Esc, backdrop click and the close button (unless `dismissible={false}`). */
  onClose: () => void;
  title: ReactNode;
  /** One sentence under the title (announced with it). */
  description?: ReactNode;
  children?: ReactNode;
  /** Pinned under the scrolling body: the primary action (full width on phones, end-aligned on desktop). */
  footer?: ReactNode;
  /** side (default): side panel from 1024px; center: centred dialog from 1024px; bottom: bottom sheet everywhere. */
  variant?: SheetVariant;
  /** Width from 1024px: s 400, m 480 (default), l 640. */
  size?: SheetSize;
  /** False while something must not be interrupted (a payment, a save in flight): no Esc, no backdrop, no close button. */
  dismissible?: boolean;
  /** Element to focus on open (default: the first `[data-autofocus]` inside, else the close button). */
  initialFocus?: RefObject<HTMLElement | null>;
  /** Keep the title for screen readers only. */
  hideTitle?: boolean;
  className?: string;
}

let openSheets = 0;
let savedOverflow = '';

/** `data-autofocus` (React renders data-* attributes; `data-autofocus={false}` opts out). */
const AUTOFOCUS_SELECTOR = "[data-autofocus]:not([data-autofocus='false'])";

function lockScroll() {
  if (openSheets++ === 0) {
    savedOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
  }
}

function unlockScroll() {
  if (openSheets > 0 && --openSheets === 0) document.documentElement.style.overflow = savedOverflow;
}

export function Sheet({
  open,
  onClose,
  title,
  description: fullDescription,
  children,
  footer,
  variant = 'side',
  size = 'm',
  dismissible = true,
  initialFocus,
  hideTitle,
  className,
}: SheetProps) {
  const description = brief(fullDescription, 80);
  const t = useT();
  const ref = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const returnTo = useRef<HTMLElement | null>(null);
  const pressStartedOnBackdrop = useRef(false);
  const dismissRef = useRef({ dismissible, onClose });
  const id = useId().replace(/:/g, '');
  const titleId = `${id}-title`;
  const descId = description ? `${id}-desc` : undefined;

  useEffect(() => {
    dismissRef.current = { dismissible, onClose };
  });

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog || !open) return;
    returnTo.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!dialog.open) dialog.showModal();
    lockScroll();
    // After showModal(): only now is the content focusable.
    const target = initialFocus?.current ?? dialog.querySelector<HTMLElement>(AUTOFOCUS_SELECTOR) ?? closeRef.current ?? dialog;
    target.focus({ preventScroll: true });
    return () => {
      if (dialog.open) dialog.close();
      unlockScroll();
      const back = returnTo.current;
      returnTo.current = null;
      if (back?.isConnected) back.focus({ preventScroll: true });
    };
    // Runs per opening only: initialFocus is read once when the sheet opens.
  }, [open]);

  return (
    <dialog
      ref={ref}
      className={cx(s.sheet, s[variant], s[`size_${size}`], className)}
      aria-labelledby={titleId}
      aria-describedby={descId}
      onCancel={(e) => {
        // Esc: React state stays the source of truth.
        e.preventDefault();
        if (dismissRef.current.dismissible) dismissRef.current.onClose();
      }}
      onClose={() => {
        // Closed by the browser itself (e.g. a second Esc it would not let us cancel): sync the state. The event comes
        // late, so a sheet that is open again (React's development double run of effects) is not a close.
        if (open && !ref.current?.open) dismissRef.current.onClose();
      }}
      onPointerDown={(e) => {
        pressStartedOnBackdrop.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        // The dialog box is filled by .panel, so a click whose target is the <dialog> itself is on the backdrop.
        if (e.target === e.currentTarget && pressStartedOnBackdrop.current && dismissRef.current.dismissible) dismissRef.current.onClose();
        pressStartedOnBackdrop.current = false;
      }}
    >
      {open && (
        <div className={s.panel}>
          <span className={s.grip} aria-hidden="true" />
          <header className={cx(s.header, hideTitle && s.headerNoTitle)}>
            <div className={s.headings}>
              <h2 id={titleId} className={cx(s.title, hideTitle && s.srOnly)}>
                {title}
              </h2>
              {description && (
                <p id={descId} className={s.description}>
                  {description}
                </p>
              )}
            </div>
            {dismissible && (
              <button ref={closeRef} type="button" className={s.close} aria-label={t('ui.close')} onClick={onClose}>
                <IconClose size={20} />
              </button>
            )}
          </header>
          <div className={s.body}>{children}</div>
          {footer && <footer className={s.footer}>{footer}</footer>}
        </div>
      )}
    </dialog>
  );
}

/** Centred dialog from 1024px, bottom sheet below. */
export function Dialog(props: Omit<SheetProps, 'variant'>) {
  return <Sheet {...props} variant="center" />;
}
