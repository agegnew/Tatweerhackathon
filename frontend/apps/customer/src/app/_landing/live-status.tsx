'use client';

import { useEffect, useState } from 'react';
import styles from './landing.module.css';

type State = 'checking' | 'ready' | 'down';

const LABEL: Record<State, string> = {
  checking: 'Checking the demo API',
  ready: 'Demo API is live',
  down: 'Demo API is not answering',
};

/** Asks the backend's readiness probe (same origin, /health/ready) whether the live demo is up. */
export function LiveStatus() {
  const [state, setState] = useState<State>('checking');

  useEffect(() => {
    let cancelled = false;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    fetch('/health/ready', { cache: 'no-store', signal: ctrl.signal })
      .then((r) => !cancelled && setState(r.ok ? 'ready' : 'down'))
      .catch(() => !cancelled && setState('down'))
      .finally(() => clearTimeout(timer));
    return () => {
      cancelled = true;
      clearTimeout(timer);
      ctrl.abort();
    };
  }, []);

  return (
    <a className={styles.status} data-state={state} href="/health/ready" aria-live="polite">
      <span className={styles.statusDot} aria-hidden="true" />
      {LABEL[state]}
    </a>
  );
}
