'use client';

// How one upload looks: a tile with its phase and progress while it moves, a full-width row with the reason and the
// next step when it failed. Shared by the product strip and the single picker.
import { useT } from '@liwa/i18n';
import { cx } from '@liwa/ui';
import { IconAlert, IconVideo } from '@liwa/ui/icons';
import { mediaCopy } from './copy';
import type { UploadJob } from './use-media-uploads';
import s from './media.module.css';

export function useProblemText(): (job: UploadJob, kinds: readonly string[]) => string {
  const t = useT(mediaCopy);
  return (job, kinds) => {
    const p = job.problem ?? 'generic';
    if (p === 'type') return t(kinds.includes('VIDEO') ? 'problem.type' : 'problem.typePhoto');
    if (p === 'rateLimited') {
      return job.retryAfterSeconds ? t('problem.rateLimited', { seconds: job.retryAfterSeconds }) : t('problem.rateLimitedSoon');
    }
    return t(`problem.${p}`);
  };
}

/** A file on its way up (inside the tile grid). */
export function JobTile({ job, className }: { job: UploadJob; className?: string }) {
  const t = useT(mediaCopy);
  const video = job.kind === 'VIDEO';
  const percent = Math.round(job.progress * 100);
  const label =
    job.phase === 'uploading'
      ? t('phase.uploading', { percent })
      : job.phase === 'checking'
        ? t(video ? 'phase.checkingVideo' : 'phase.checking')
        : job.phase === 'processing'
          ? t('phase.processing')
          : job.phase === 'attaching'
            ? t('phase.attaching')
            : job.phase === 'preparing'
              ? t('phase.preparing')
              : t('phase.queued');
  const determinate = job.phase === 'uploading';
  return (
    <div className={cx(s.tile, className)} aria-busy="true">
      {job.previewUrl ? (
        // A local object URL: next/image cannot (and must not) optimise it.
        // eslint-disable-next-line @next/next/no-img-element
        <img className={s.media} src={job.previewUrl} alt="" />
      ) : null}
      <span className={cx(s.tag, s.tagLight)}>{t('notSaved')}</span>
      <div className={cx(s.overlay, !job.previewUrl && s.overlayPlain)}>
        {video && !job.previewUrl && <IconVideo size={22} aria-hidden="true" />}
        <span role="status">{label}</span>
        <span className={s.bar} aria-hidden="true">
          <span className={cx(s.barFill, !determinate && s.barIndeterminate)} style={determinate ? { inlineSize: `${Math.max(4, percent)}%` } : undefined} />
        </span>
      </div>
    </div>
  );
}

/** A file that could not be uploaded or attached, with what to do next. */
export function JobProblem({
  job,
  kinds,
  onRetry,
  onChooseAnother,
  onDismiss,
}: {
  job: UploadJob;
  kinds: readonly string[];
  onRetry: () => void;
  onChooseAnother?: () => void;
  onDismiss: () => void;
}) {
  const t = useT(mediaCopy);
  const problemText = useProblemText();
  return (
    <li className={s.problem} role="alert">
      <span className={s.problemThumb} aria-hidden="true">
        {job.previewUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={job.previewUrl} alt="" />
        ) : job.kind === 'VIDEO' ? (
          <IconVideo size={22} />
        ) : (
          <IconAlert size={22} />
        )}
      </span>
      <div className={s.problemText}>
        <span>{problemText(job, kinds)}</span>
        <div className={s.problemActions}>
          {job.canRetry && (
            <button type="button" className={s.linkButton} onClick={onRetry}>
              {t('tryAgain')}
            </button>
          )}
          {!job.canRetry && onChooseAnother && (
            <button
              type="button"
              className={s.linkButton}
              onClick={() => {
                onDismiss();
                onChooseAnother();
              }}
            >
              {t('chooseAnother')}
            </button>
          )}
          <button type="button" className={s.linkButton} onClick={onDismiss}>
            {t('dismiss')}
          </button>
        </div>
      </div>
    </li>
  );
}
