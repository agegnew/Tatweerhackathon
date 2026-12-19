// Cover art for the four ways to book ahead, drawn in SVG (no photo needed, crisp at any size, light to load):
// a bunch of first rutab, a palm with drifting pollen, a champion's medal, and an Al Sadu band with a Talli braid.
import { useId } from 'react';
import type { SeasonKind } from './types';

function Rutab({ x, y, r = 0, s = 1 }: { x: number; y: number; r?: number; s?: number }) {
  return (
    <g transform={`translate(${x} ${y}) rotate(${r}) scale(${s})`}>
      <ellipse cx="0" cy="0" rx="9" ry="14" fill="#f2c14e" />
      <path d="M-9 2 A9 14 0 0 0 9 2 L9 0 A9 14 0 0 1 -9 0Z" fill="#c97b2a" opacity="0.18" />
      <path d="M-8.6 5 C-5 15 5 15 8.6 5 C8 12 3 14 0 14 C-3 14 -8 12 -8.6 5Z" fill="#9a5418" />
      <ellipse cx="-3.5" cy="-5" rx="2.4" ry="4.5" fill="#fff6d8" opacity="0.55" />
    </g>
  );
}

function Bishara({ id }: { id: string }) {
  return (
    <>
      <defs>
        <linearGradient id={`${id}-bg`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#fbefd2" />
          <stop offset="1" stopColor="#efc982" />
        </linearGradient>
        <radialGradient id={`${id}-sun`} cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#fff7e2" stopOpacity="0.95" />
          <stop offset="1" stopColor="#fff7e2" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width="320" height="180" fill={`url(#${id}-bg)`} />
      <circle cx="238" cy="58" r="86" fill={`url(#${id}-sun)`} />
      <path d="M0 150 C70 132 130 160 200 146 C250 136 290 142 320 136 L320 180 L0 180Z" fill="#e3b46a" opacity="0.5" />
      <path d="M150 -6 C156 26 168 40 176 58" stroke="#7a4a14" strokeWidth="4" fill="none" strokeLinecap="round" />
      <g stroke="#8a5a1a" strokeWidth="2" fill="none" strokeLinecap="round">
        <path d="M176 58 C160 74 146 92 136 118" />
        <path d="M176 58 C172 82 170 104 172 128" />
        <path d="M176 58 C188 80 200 98 214 116" />
        <path d="M176 58 C152 70 128 78 112 96" />
        <path d="M176 58 C198 68 222 78 238 94" />
      </g>
      <Rutab x={112} y={108} r={18} />
      <Rutab x={128} y={124} r={10} />
      <Rutab x={140} y={104} r={-6} s={0.9} />
      <Rutab x={156} y={132} r={4} />
      <Rutab x={172} y={140} r={-2} />
      <Rutab x={170} y={112} r={6} s={0.92} />
      <Rutab x={190} y={128} r={-10} />
      <Rutab x={204} y={108} r={-14} s={0.9} />
      <Rutab x={218} y={126} r={-20} />
      <Rutab x={238} y={106} r={-24} s={0.95} />
      <g fill="#fffaf0">
        <path d="M66 46 l3 8 8 3 -8 3 -3 8 -3 -8 -8 -3 8 -3z" opacity="0.9" />
        <path d="M268 132 l2 5 5 2 -5 2 -2 5 -2 -5 -5 -2 5 -2z" opacity="0.8" />
      </g>
    </>
  );
}

function Tanbeet({ id }: { id: string }) {
  const frond = (d: string) => <path d={d} fill="none" stroke="#1f5a40" strokeWidth="7" strokeLinecap="round" />;
  return (
    <>
      <defs>
        <linearGradient id={`${id}-bg`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#e9f3ec" />
          <stop offset="1" stopColor="#b7d6c2" />
        </linearGradient>
      </defs>
      <rect width="320" height="180" fill={`url(#${id}-bg)`} />
      <ellipse cx="170" cy="176" rx="120" ry="16" fill="#9cc3a9" opacity="0.6" />
      <path d="M168 176 C166 140 170 110 172 78" stroke="#8a6a3c" strokeWidth="12" strokeLinecap="round" fill="none" />
      <g stroke="#6f532c" strokeWidth="2" opacity="0.6">
        <path d="M162 160 l12 -4 M162 146 l12 -4 M163 132 l12 -4 M164 118 l12 -4 M166 104 l11 -4 M167 92 l10 -3" />
      </g>
      {frond('M172 78 C150 62 122 58 96 70')}
      {frond('M172 78 C152 48 128 34 104 32')}
      {frond('M172 78 C176 46 192 26 214 18')}
      {frond('M172 78 C198 58 228 56 252 68')}
      {frond('M172 78 C196 76 222 92 236 112')}
      {frond('M172 78 C148 80 124 94 110 116')}
      <g fill="#ffffff" className="pollen">
        <circle cx="92" cy="40" r="3.2" opacity="0.95" />
        <circle cx="74" cy="66" r="2.2" opacity="0.8" />
        <circle cx="236" cy="38" r="2.8" opacity="0.9" />
        <circle cx="262" cy="92" r="2" opacity="0.75" />
        <circle cx="120" cy="22" r="1.8" opacity="0.7" />
        <circle cx="210" cy="120" r="2.4" opacity="0.85" />
        <circle cx="60" cy="104" r="1.6" opacity="0.6" />
      </g>
      <g transform="translate(232 126) rotate(-18)">
        <path d="M0 0 C6 -16 10 -30 8 -44 C14 -30 14 -14 6 2Z" fill="#e8d7a8" />
        <g stroke="#fff7df" strokeWidth="1.6" strokeLinecap="round">
          <path d="M6 -8 l10 -6 M7 -16 l11 -5 M8 -24 l10 -4 M8 -32 l9 -3" />
        </g>
      </g>
    </>
  );
}

function Champion({ id }: { id: string }) {
  return (
    <>
      <defs>
        <linearGradient id={`${id}-bg`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#1f6b4f" />
          <stop offset="1" stopColor="#0f3d2c" />
        </linearGradient>
        <linearGradient id={`${id}-gold`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ffe39a" />
          <stop offset="0.55" stopColor="#e2b23f" />
          <stop offset="1" stopColor="#b98418" />
        </linearGradient>
      </defs>
      <rect width="320" height="180" fill={`url(#${id}-bg)`} />
      <g opacity="0.14" fill="#ffffff">
        <circle cx="40" cy="30" r="2" />
        <circle cx="290" cy="40" r="2.5" />
        <circle cx="270" cy="150" r="2" />
        <circle cx="56" cy="140" r="1.6" />
      </g>
      <path d="M146 20 L136 76 L156 76 L166 20Z" fill="#c0392b" />
      <path d="M174 20 L164 76 L184 76 L194 20Z" fill="#f4f1e8" />
      <g transform="translate(160 106)">
        <circle r="40" fill={`url(#${id}-gold)`} />
        <circle r="31" fill="none" stroke="#fff3c4" strokeWidth="2" opacity="0.8" />
        <g fill="#8a5a12" opacity="0.9">
          <ellipse cx="-8" cy="2" rx="6" ry="10" transform="rotate(-18 -8 2)" />
          <ellipse cx="8" cy="2" rx="6" ry="10" transform="rotate(18 8 2)" />
          <ellipse cx="0" cy="-8" rx="6" ry="10" />
        </g>
      </g>
      <g stroke="#e2b23f" strokeWidth="3" fill="none" strokeLinecap="round" opacity="0.85">
        <path d="M108 126 C100 108 104 90 116 78" />
        <path d="M212 126 C220 108 216 90 204 78" />
      </g>
      <g fill="#e2b23f" opacity="0.85">
        <ellipse cx="104" cy="108" rx="4" ry="8" transform="rotate(-30 104 108)" />
        <ellipse cx="106" cy="94" rx="4" ry="8" transform="rotate(-10 106 94)" />
        <ellipse cx="216" cy="108" rx="4" ry="8" transform="rotate(30 216 108)" />
        <ellipse cx="214" cy="94" rx="4" ry="8" transform="rotate(10 214 94)" />
      </g>
    </>
  );
}

function MadeToOrder({ id }: { id: string }) {
  const band = (y: number, color: string, flip = false) => (
    <g transform={`translate(0 ${y})`}>
      {Array.from({ length: 17 }, (_, i) => (
        <path key={i} d={flip ? `M${i * 20} 0 L${i * 20 + 10} 14 L${i * 20 + 20} 0Z` : `M${i * 20} 14 L${i * 20 + 10} 0 L${i * 20 + 20} 14Z`} fill={color} />
      ))}
    </g>
  );
  return (
    <>
      <defs>
        <pattern id={`${id}-diamond`} width="24" height="24" patternUnits="userSpaceOnUse">
          <path d="M12 2 L22 12 L12 22 L2 12Z" fill="none" stroke="#f4e6cf" strokeWidth="2" />
          <circle cx="12" cy="12" r="2.4" fill="#e8a23a" />
        </pattern>
      </defs>
      <rect width="320" height="180" fill="#7d1d1d" />
      <rect y="0" width="320" height="34" fill="#1d1717" />
      {band(34, '#f4e6cf')}
      <rect y="48" width="320" height="62" fill={`url(#${id}-diamond)`} />
      {band(110, '#f4e6cf', true)}
      <rect y="124" width="320" height="56" fill="#1d1717" />
      <g transform="translate(0 6)">
        {Array.from({ length: 16 }, (_, i) => (
          <path key={i} d={`M${i * 20 + 4} 12 L${i * 20 + 10} 4 L${i * 20 + 16} 12 L${i * 20 + 10} 20Z`} fill="#c0392b" />
        ))}
      </g>
      <g transform="translate(0 140)">
        {Array.from({ length: 22 }, (_, i) => (
          <g key={i} transform={`translate(${i * 15} 0)`}>
            <path d="M0 8 C4 0 11 0 15 8" fill="none" stroke="#e2c26a" strokeWidth="3.2" strokeLinecap="round" />
            <path d="M0 8 C4 16 11 16 15 8" fill="none" stroke="#d9dde3" strokeWidth="3.2" strokeLinecap="round" />
          </g>
        ))}
      </g>
    </>
  );
}

/** Wide cover art (16:9) for an offer card or the booking sheet header. */
export function KindArt({ kind, className }: { kind: SeasonKind; className?: string }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg className={className} viewBox="0 0 320 180" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
      {kind === 'BISHARA' && <Bishara id={id} />}
      {kind === 'TANBEET' && <Tanbeet id={id} />}
      {kind === 'CHAMPION' && <Champion id={id} />}
      {kind === 'MADE_TO_ORDER' && <MadeToOrder id={id} />}
    </svg>
  );
}

/** Small round mark for list rows. */
export function KindMark({ kind, size = 44 }: { kind: SeasonKind; size?: number }) {
  const bg = { BISHARA: '#f6dea6', TANBEET: '#d4e8db', CHAMPION: '#1f6b4f', MADE_TO_ORDER: '#7d1d1d' }[kind];
  return (
    <svg width={size} height={size} viewBox="0 0 44 44" aria-hidden="true" focusable="false">
      <circle cx="22" cy="22" r="22" fill={bg} />
      {kind === 'BISHARA' && (
        <g transform="translate(22 24)">
          <ellipse rx="7" ry="11" fill="#f2c14e" />
          <path d="M-6.6 4 C-4 12 4 12 6.6 4 C6 10 3 11 0 11 C-3 11 -6 10 -6.6 4Z" fill="#9a5418" />
          <path d="M0 -11 C1 -15 3 -17 6 -18" stroke="#7a4a14" strokeWidth="2" fill="none" strokeLinecap="round" />
        </g>
      )}
      {kind === 'TANBEET' && (
        <g stroke="#1f5a40" strokeWidth="3" fill="none" strokeLinecap="round">
          <path d="M22 36 C21 30 22 24 22 19" stroke="#8a6a3c" strokeWidth="3.4" />
          <path d="M22 19 C17 15 12 15 8 18" />
          <path d="M22 19 C19 12 15 9 11 9" />
          <path d="M22 19 C24 12 28 9 33 8" />
          <path d="M22 19 C27 15 32 15 36 18" />
        </g>
      )}
      {kind === 'CHAMPION' && (
        <g>
          <path d="M18 7 L15 20 L20 20 L23 7Z" fill="#c0392b" />
          <path d="M26 7 L23 20 L28 20 L31 7Z" fill="#f4f1e8" />
          <circle cx="22" cy="27" r="9" fill="#e2b23f" />
          <circle cx="22" cy="27" r="6" fill="none" stroke="#fff3c4" strokeWidth="1.4" />
        </g>
      )}
      {kind === 'MADE_TO_ORDER' && (
        <g>
          <path d="M22 9 L33 22 L22 35 L11 22Z" fill="none" stroke="#f4e6cf" strokeWidth="2.4" />
          <path d="M22 16 L28 22 L22 28 L16 22Z" fill="#e8a23a" />
        </g>
      )}
    </svg>
  );
}
