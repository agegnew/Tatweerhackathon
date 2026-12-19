// A small round mark per kind of season offer (the same colours as the visitor app's cards).
import type { SeasonKind } from './api';

const BG: Record<SeasonKind, string> = { BISHARA: '#f6dea6', TANBEET: '#d4e8db', CHAMPION: '#1f6b4f', MADE_TO_ORDER: '#7d1d1d' };

export function KindMark({ kind, size = 44 }: { kind: SeasonKind; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 44 44" aria-hidden="true" focusable="false">
      <circle cx="22" cy="22" r="22" fill={BG[kind]} />
      {kind === 'BISHARA' && (
        <g transform="translate(22 24)">
          <ellipse rx="7" ry="11" fill="#f2c14e" />
          <path d="M-6.6 4 C-4 12 4 12 6.6 4 C6 10 3 11 0 11 C-3 11 -6 10 -6.6 4Z" fill="#9a5418" />
          <path d="M0 -11 C1 -15 3 -17 6 -18" stroke="#7a4a14" strokeWidth="2" fill="none" strokeLinecap="round" />
        </g>
      )}
      {kind === 'TANBEET' && (
        <g stroke="#2f5d44" strokeWidth="2.4" strokeLinecap="round" fill="none">
          <path d="M22 36 C21 28 22 20 22 15" stroke="#8a5a2b" strokeWidth="3" />
          <path d="M22 15 C17 10 12 11 9 14" />
          <path d="M22 15 C27 10 32 11 35 14" />
          <path d="M22 15 C19 8 15 7 12 8" />
          <path d="M22 15 C25 8 29 7 32 8" />
        </g>
      )}
      {kind === 'CHAMPION' && (
        <g>
          <path d="M16 8 L20 20 L24 20 L28 8Z" fill="#c0392b" />
          <circle cx="22" cy="26" r="9" fill="#f2c14e" stroke="#b8860b" strokeWidth="2" />
          <path d="M22 21.5 L23.4 24.6 L26.7 24.9 L24.2 27.1 L25 30.4 L22 28.7 L19 30.4 L19.8 27.1 L17.3 24.9 L20.6 24.6Z" fill="#b8860b" />
        </g>
      )}
      {kind === 'MADE_TO_ORDER' && (
        <g>
          <path d="M22 10 L32 22 L22 34 L12 22Z" fill="#f2c14e" />
          <path d="M22 15 L28 22 L22 29 L16 22Z" fill="#7d1d1d" />
          <path d="M22 19 L25 22 L22 25 L19 22Z" fill="#f7e8c8" />
        </g>
      )}
    </svg>
  );
}
