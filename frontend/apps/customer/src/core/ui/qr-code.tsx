'use client';

// The customer copy of @liwa/ui's QrCode (same rendering, so a code shown in either app scans the same way):
// uqr, error correction M, a 4-module white quiet zone, pure black on pure white, one <path> of horizontal runs
// (no innerHTML). SVG coordinates are absolute, so an Arabic (RTL) page never mirrors it.
import { useMemo } from 'react';
import { encode } from 'uqr';

const QUIET_ZONE = 4;

function qrPath(value: string): { path: string; modules: number } {
  const { data, size } = encode(value, { ecc: 'M', border: 0 });
  let path = '';
  for (let y = 0; y < size; y++) {
    const row = data[y];
    let x = 0;
    while (x < size) {
      if (!row[x]) {
        x++;
        continue;
      }
      let run = 1;
      while (x + run < size && row[x + run]) run++;
      path += `M${x + QUIET_ZONE} ${y + QUIET_ZONE}h${run}v1h-${run}z`;
      x += run;
    }
  }
  return { path, modules: size + QUIET_ZONE * 2 };
}

interface Props {
  value: string;
  /** Rendered size in px (default 240; 280 on the screens a seller scans). */
  size?: number;
  /** What the code is for, read to screen readers ("Your visit code for Al Hamra Dates"). */
  label: string;
  className?: string;
}

export function QrCode({ value, size = 240, label, className }: Props) {
  const { path, modules } = useMemo(() => qrPath(value), [value]);
  return (
    <svg
      role="img"
      aria-label={label}
      width={size}
      height={size}
      viewBox={`0 0 ${modules} ${modules}`}
      shapeRendering="crispEdges"
      className={className}
      style={{ display: 'block', maxWidth: '100%', height: 'auto', background: '#fff' }}
    >
      <rect width={modules} height={modules} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  );
}
