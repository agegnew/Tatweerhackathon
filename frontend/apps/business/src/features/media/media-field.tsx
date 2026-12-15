'use client';

// One photo or short video for a form (a Live Liwa post, an offer…): "Add photo or video" → the same upload states as
// the product strip → `onChange(asset)` once the server has APPROVED it. "Replace" uploads another one, "Remove"
// clears the field (the caller decides when to save). Video length is checked before upload (≤ 60 s).
//   <MediaField businessId={…} regionId={…} kinds={['IMAGE','VIDEO']} value={draft.media}
//               onChange={(a) => set({ media: a })} />
import { useRef } from 'react';
import { useT } from '@liwa/i18n';
import { Button } from '@liwa/ui';
import { IconCamera, IconImage } from '@liwa/ui/icons';
import { mediaCopy } from './copy';
import { JobProblem, JobTile } from './job-views';
import type { MediaItem } from './media-strip';
import { acceptFor, type UploadKind } from './policy';
import { useMediaUploads, type UploadedAsset } from './use-media-uploads';
import s from './media.module.css';

export interface MediaFieldProps {
  businessId: string;
  regionId: string;
  kinds?: readonly UploadKind[];
  /** The current asset (or null). */
  value: MediaItem | null;
  /** Called with the approved asset, or null when removed. */
  onChange: (asset: UploadedAsset | null) => void;
  disabled?: boolean;
  /** Neutral upload file-name prefix (default "post"). */
  purpose?: string;
}

const DEFAULT_KINDS: readonly UploadKind[] = ['IMAGE', 'VIDEO'];

export function MediaField({ businessId, regionId, kinds = DEFAULT_KINDS, value, onChange, disabled, purpose = 'post' }: MediaFieldProps) {
  const t = useT(mediaCopy);
  const input = useRef<HTMLInputElement>(null);
  const uploads = useMediaUploads({ businessId, regionId, kinds, purpose, onReady: (asset) => onChange(asset), maxParallel: 1 });
  const moving = uploads.jobs.find((j) => j.phase !== 'failed') ?? null;
  const failed = uploads.jobs.filter((j) => j.phase === 'failed');

  function pick(list: FileList | null) {
    const file = list?.[0];
    if (input.current) input.current.value = '';
    if (!file) return;
    // One file at a time: a new choice replaces anything still waiting.
    uploads.jobs.forEach((j) => uploads.dismiss(j.id));
    uploads.add([file]);
  }

  const open = () => input.current?.click();

  return (
    <div className={s.root}>
      <div className={s.single}>
        <div className={s.singleTile}>
          {moving ? (
            <JobTile job={moving} className={s.singleTile} />
          ) : value?.url ? (
            value.kind === 'VIDEO' ? (
              <video className={s.media} src={value.url} controls muted playsInline preload="metadata" />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img className={s.media} src={value.url} alt={value.alt ?? ''} />
            )
          ) : (
            <span className={s.unavailable}>
              <IconImage size={24} aria-hidden="true" />
              {value ? t('unavailable') : null}
            </span>
          )}
        </div>
        <div className={s.root}>
          <div className={s.singleActions}>
            <Button variant="secondary" size="s" iconStart={<IconCamera size={18} />} onClick={open} disabled={disabled || !!moving}>
              {value ? t('replace') : kinds.includes('VIDEO') ? t('addMedia') : t('add')}
            </Button>
            {value && !moving && (
              <Button variant="ghost" size="s" onClick={() => onChange(null)} disabled={disabled}>
                {t('remove')}
              </Button>
            )}
          </div>
          <p className={s.guide}>{kinds.includes('VIDEO') ? t('guideSingle') : t('guidePhotos')}</p>
        </div>
      </div>

      {failed.length > 0 && (
        <ul className={s.problems}>
          {failed.map((job) => (
            <JobProblem key={job.id} job={job} kinds={kinds} onRetry={() => uploads.retry(job.id)} onChooseAnother={open} onDismiss={() => uploads.dismiss(job.id)} />
          ))}
        </ul>
      )}

      <input
        ref={input}
        className={s.hiddenInput}
        type="file"
        accept={acceptFor(kinds)}
        tabIndex={-1}
        aria-hidden="true"
        disabled={disabled}
        onChange={(e) => pick(e.target.files)}
      />
    </div>
  );
}
