'use client';

// The photo part of "Add product": one big camera button (the phone opens its back camera), a gallery fallback, and
// once a photo is picked, its thumbnail with what is happening (uploading, reading, filled) and a retake button.
import { useRef, type ChangeEvent } from 'react';
import { cx } from '@liwa/ui';
import { IconCamera, IconCheckCircle, IconImage, IconInfo, IconRefresh, IconSparkle } from '@liwa/ui/icons';
import { useCatalogT } from './labels';
import type { Snap } from './use-snap';
import c from './catalog.module.css';

const LABEL = {
  uploading: 'snap.uploading',
  reading: 'snap.reading',
  filled: 'snap.filled',
  unread: 'snap.unread',
  attached: 'snap.attached',
  failed: 'snap.failed',
} as const;

export function SnapCard({ snap, aiOn, disabled }: { snap: Snap; aiOn: boolean; disabled?: boolean }) {
  const t = useCatalogT();
  const camera = useRef<HTMLInputElement>(null);
  const gallery = useRef<HTMLInputElement>(null);

  const onFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) snap.pick(file);
  };

  const inputs = (
    <>
      <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={onFile} />
      <input ref={gallery} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={onFile} />
    </>
  );

  if (snap.stage === 'idle' || !snap.previewUrl) {
    return (
      <div className={c.snap}>
        {inputs}
        <button type="button" className={c.snapHero} disabled={disabled} onClick={() => camera.current?.click()}>
          <span className={c.snapIcon}>
            <IconCamera size={26} />
          </span>
          <span className={c.snapText}>
            <span className={c.snapTitle}>{aiOn ? t('snap.take') : t('snap.addPhoto')}</span>
            {aiOn && (
              <span className={c.snapSub}>
                <IconSparkle size={14} /> {t('snap.takeSub')}
              </span>
            )}
          </span>
        </button>
        <button type="button" className={c.snapGallery} disabled={disabled} onClick={() => gallery.current?.click()}>
          <IconImage size={18} /> {t('snap.gallery')}
        </button>
        <div className={c.snapOr} aria-hidden="true">
          <span>{t('snap.or')}</span>
        </div>
      </div>
    );
  }

  const busy = snap.stage === 'uploading' || snap.stage === 'reading';
  const tone = snap.stage === 'filled' || snap.stage === 'attached' ? 'good' : snap.stage === 'unread' || snap.stage === 'failed' ? 'warn' : 'busy';
  const label = t(LABEL[snap.stage as keyof typeof LABEL]);
  const hint = snap.stage === 'filled' ? t('snap.check') : snap.stage === 'unread' ? t('snap.fillBelow') : null;

  return (
    <div className={c.snapDone} data-tone={tone}>
      {inputs}
      <div className={c.snapThumb} data-busy={busy || undefined}>
        {/* eslint-disable-next-line @next/next/no-img-element -- a local object URL preview */}
        <img src={snap.previewUrl} alt="" />
        {busy && <span className={c.snapScan} aria-hidden="true" />}
        {snap.stage === 'uploading' && (
          <span className={c.snapBar} aria-hidden="true">
            <span style={{ transform: `scaleX(${Math.max(0.06, snap.progress)})` }} />
          </span>
        )}
      </div>
      <div className={c.snapStatus} role="status" aria-live="polite">
        <span className={c.snapLabel}>
          {tone === 'good' ? <IconCheckCircle size={18} /> : tone === 'warn' ? <IconInfo size={18} /> : <IconSparkle size={18} className={c.snapPulse} />}
          {label}
        </span>
        {hint && <span className={c.snapHint}>{hint}</span>}
        {snap.stage === 'unread' && aiOn && (
          <button type="button" className={c.snapLink} disabled={disabled} onClick={snap.retry}>
            {t('snap.retry')}
          </button>
        )}
      </div>
      <button
        type="button"
        className={cx(c.snapRetake)}
        aria-label={t('snap.retake')}
        title={t('snap.retake')}
        disabled={disabled}
        onClick={() => camera.current?.click()}
      >
        <IconRefresh size={20} />
      </button>
    </div>
  );
}
