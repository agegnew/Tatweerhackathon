'use client';

// A short confirmation that floats above the tab bar ("Removed Honey jar") and fades on its own. The live region is
// always mounted, so screen readers announce each new message. Used by the checkout and the Liwa Box builder.
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { IconCheckCircle } from '@/core/ui/icons';
import c from './checkout.module.css';

export function useToast(): { toast: ReactNode; show: (message: string) => void } {
  const [message, setMessage] = useState<{ id: number; text: string } | null>(null);

  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(null), 2600);
    return () => clearTimeout(timer);
  }, [message]);

  const show = useCallback((text: string) => setMessage((m) => ({ id: (m?.id ?? 0) + 1, text })), []);

  const toast = (
    <div className={c.toastRegion} role="status" aria-live="polite">
      {message && (
        <span key={message.id} className={c.toast}>
          <IconCheckCircle size={18} />
          {message.text}
        </span>
      )}
    </div>
  );
  return { toast, show };
}
