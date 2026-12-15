'use client';

// A post's photo or video. Videos never autoplay (slow connections, data costs) and are muted with controls, so they
// "start muted" when played. The poster is the shop's photo (the API sends no thumbnail yet). If the video fails, it is
// replaced by a plain notice: the title, price, product and directions below stay usable without it.
import { useState } from 'react';
import { pickText, useFormat, useLocale, useT } from '@liwa/i18n';
import { IconInfo } from '@/core/ui/icons';
import u from '@/core/ui/ui.module.css';
import type { PublicMedia } from '@/features/discovery';
import { liveCopy } from './copy';
import l from './live.module.css';

function IconPlay({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false">
      <path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5Z" />
    </svg>
  );
}

export function PostMedia({ media, poster, compact }: { media: PublicMedia; poster: string; compact?: boolean }) {
  const t = useT(liveCopy);
  const f = useFormat();
  const { locale } = useLocale();
  const [failed, setFailed] = useState(false);
  const alt = pickText(media.altText ?? undefined, locale).text;

  if (failed) {
    return (
      <p className={u.notice} role="status">
        <IconInfo size={18} />
        {t('videoFailed')}
      </p>
    );
  }

  if (media.kind === 'IMAGE') {
    // eslint-disable-next-line @next/next/no-img-element -- merchant media is served by the API at an absolute URL
    return <img className={compact ? l.thumb : l.media} src={media.url} alt={alt} loading="lazy" decoding="async" />;
  }

  if (compact) {
    return (
      <span className={l.thumbVideo}>
        {/* eslint-disable-next-line @next/next/no-img-element -- placeholder poster for a video thumbnail */}
        <img className={l.thumb} src={poster} alt="" loading="lazy" />
        <span className={l.thumbPlay} aria-hidden="true">
          <IconPlay size={14} />
        </span>
      </span>
    );
  }

  const length = media.durationSeconds ? f.clock(media.durationSeconds) : '';
  return (
    <div className={l.videoWrap}>
      <video
        className={l.media}
        src={media.url}
        poster={poster}
        muted
        playsInline
        controls
        preload="metadata"
        aria-label={alt || undefined}
        onError={() => setFailed(true)}
      />
      {length && (
        <span className={l.duration} aria-label={t('videoLength', { length })}>
          <IconPlay size={12} />
          <span aria-hidden="true">{length}</span>
        </span>
      )}
    </div>
  );
}
