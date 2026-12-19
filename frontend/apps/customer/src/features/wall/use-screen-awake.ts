'use client';

import { useEffect } from 'react';

/** Asks the laptop not to sleep while the wall is open (where the browser supports it), again after a tab switch. */
export function useScreenAwake() {
  useEffect(() => {
    let lock: WakeLockSentinel | undefined;
    let closed = false;
    const ask = async () => {
      if (closed || document.visibilityState !== 'visible') return;
      try {
        lock = await navigator.wakeLock?.request('screen');
        if (closed) void lock?.release();
      } catch {
        // Low battery or not allowed: the wall works, the screen may dim.
      }
    };
    void ask();
    document.addEventListener('visibilitychange', ask);
    return () => {
      closed = true;
      document.removeEventListener('visibilitychange', ask);
      void lock?.release();
    };
  }, []);
}
