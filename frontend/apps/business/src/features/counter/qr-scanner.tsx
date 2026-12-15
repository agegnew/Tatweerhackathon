'use client';

// Camera QR scanner (biz-sell §2 "QrScanner"): the rear camera with BarcodeDetector where the browser has it, else
// jsQR on canvas frames (~8 fps, loaded on demand). It stops every track when paused, hidden or unmounted, and after
// the first decode, so one code is never submitted twice. Denied or missing camera → `onUnavailable` (manual entry).
import { useEffect, useRef, useState } from 'react';
import { useT } from '@liwa/i18n';
import { Spinner } from '@liwa/ui';
import { counterCopy } from './copy';
import s from './counter.module.css';

interface Detector {
  detect: (source: CanvasImageSource) => Promise<Array<{ rawValue: string }>>;
}

type DetectorCtor = new (opts: { formats: string[] }) => Detector;

export interface QrScannerProps {
  /** Scan only while true (false while a result or a confirmation is on screen). */
  active: boolean;
  onCode: (text: string) => void;
  onUnavailable: () => void;
}

export function QrScanner({ active, onCode, onUnavailable }: QrScannerProps) {
  const t = useT(counterCopy);
  const video = useRef<HTMLVideoElement>(null);
  const [ready, setReady] = useState(false);
  // Bumped when the page becomes visible again: the camera restarts (it is always stopped while hidden).
  const [wake, setWake] = useState(0);
  const onCodeRef = useRef(onCode);
  const onUnavailableRef = useRef(onUnavailable);
  useEffect(() => {
    onCodeRef.current = onCode;
    onUnavailableRef.current = onUnavailable;
  });

  useEffect(() => {
    if (!active) return;
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });

    const stop = () => {
      stopped = true;
      if (timer !== undefined) clearTimeout(timer);
      stream?.getTracks().forEach((track) => track.stop());
      stream = null;
      if (video.current) video.current.srcObject = null;
    };

    const found = (text: string) => {
      if (stopped) return;
      stop();
      setReady(false);
      navigator.vibrate?.(50);
      onCodeRef.current(text);
    };

    async function start() {
      if (!navigator.mediaDevices?.getUserMedia) {
        onUnavailableRef.current();
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      } catch {
        if (!stopped) onUnavailableRef.current();
        return;
      }
      if (stopped || !video.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      const el = video.current;
      el.srcObject = stream;
      el.setAttribute('playsinline', '');
      el.muted = true;
      await el.play().catch(() => undefined);
      if (stopped) return;
      setReady(true);

      const Ctor = (globalThis as unknown as { BarcodeDetector?: DetectorCtor }).BarcodeDetector;
      let detector: Detector | null = null;
      if (Ctor) {
        try {
          detector = new Ctor({ formats: ['qr_code'] });
        } catch {
          detector = null;
        }
      }
      const jsqr = detector ? null : (await import('jsqr')).default;

      const tick = async () => {
        if (stopped || !video.current) return;
        const v = video.current;
        if (v.readyState >= 2 && v.videoWidth > 0) {
          try {
            if (detector) {
              const codes = await detector.detect(v);
              const text = codes.find((c) => c.rawValue)?.rawValue;
              if (text) return found(text);
            } else if (jsqr && ctx) {
              const scale = Math.min(1, 640 / v.videoWidth);
              canvas.width = Math.round(v.videoWidth * scale);
              canvas.height = Math.round(v.videoHeight * scale);
              ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
              const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
              const hit = jsqr(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' });
              if (hit?.data) return found(hit.data);
            }
          } catch {
            // A frame that can't be read: try the next one.
          }
        }
        timer = setTimeout(() => void tick(), 125);
      };
      void tick();
    }

    const onHidden = () => {
      if (document.visibilityState === 'hidden') {
        stop();
        setReady(false);
      } else if (stopped) {
        setWake((n) => n + 1);
      }
    };
    document.addEventListener('visibilitychange', onHidden);
    void start();
    return () => {
      document.removeEventListener('visibilitychange', onHidden);
      stop();
      setReady(false);
    };
  }, [active, wake]);

  return (
    <div className={s.scanner} data-active={active ? '' : undefined}>
      <video ref={video} className={s.video} aria-label={t('cameraLabel')} muted playsInline />
      {active && !ready && (
        <span className={s.scannerOverlay}>
          <Spinner size={22} tone="onInk" /> {t('starting')}
        </span>
      )}
      <span className={s.frame} aria-hidden="true" />
    </div>
  );
}
