'use client';

// The family's voice: one tap to play, bars that fill as it speaks. A recording that is not the family's own is
// labelled as a sample, always.
import { useEffect, useRef, useState } from 'react';
import { useT } from '@liwa/i18n';
import { makerCopy } from './copy';
import type { MakerVoice } from './types';
import s from './maker.module.css';

const BARS = 34;
/** The same calm shape every time: these bars show progress, they are not a measurement of the sound. */
const HEIGHTS = Array.from({ length: BARS }, (_, i) => 0.22 + 0.78 * Math.abs(Math.sin(i * 1.7) * Math.cos(i * 0.45)));

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

export function VoiceNote({ voice }: { voice: MakerVoice }) {
  const t = useT(makerCopy);
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [at, setAt] = useState(0);
  const [failed, setFailed] = useState(false);

  // The sound's own clock ticks four times a second; frames keep the bars smooth.
  useEffect(() => {
    if (!playing) return;
    let frame = requestAnimationFrame(function tick() {
      if (audio.current) setAt(audio.current.currentTime);
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  const total = voice.seconds;
  const done = Math.min(1, at / total);

  function toggle() {
    const a = audio.current;
    if (!a) return;
    if (playing) a.pause();
    else a.play().catch(() => setFailed(true));
  }

  return (
    <div className={s.voice}>
      <audio
        ref={audio}
        src={voice.url}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setAt(0);
        }}
        onError={() => setFailed(true)}
      />
      <button type="button" className={s.voiceButton} onClick={toggle} aria-label={playing ? t('pause') : t('play')} disabled={failed}>
        <svg width="22" height="22" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
          {playing ? <path d="M5 3h3.4v14H5zM11.6 3H15v14h-3.4z" /> : <path d="M5.5 2.8v14.4L17 10z" />}
        </svg>
      </button>
      <span className={s.voiceBody}>
        <span className={s.bars} aria-hidden="true" dir="ltr">
          {HEIGHTS.map((h, i) => (
            <span key={i} data-on={i / BARS < done || undefined} style={{ blockSize: `${Math.round(h * 100)}%` }} />
          ))}
        </span>
        <span className={s.voiceLine} role={failed ? 'alert' : undefined}>
          {failed ? t('voiceFailed') : t('voice', { time: clock(playing || at > 0 ? Math.max(0, total - at) : total) })}
          {voice.sample && <span className={s.sample}>{t('sample')}</span>}
        </span>
      </span>
    </div>
  );
}
