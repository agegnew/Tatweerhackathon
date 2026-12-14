'use client';

import { useMemo } from 'react';
import { encode } from 'uqr';
import { cx } from '../cx';
import s from './data.module.css';

const QUIET_ZONE = 4;

/** SVG path for the dark modules, one horizontal run per segment (no innerHTML). */
export function qrPath(value: string): { path: string; modules: number } {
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

export interface QrCodeProps {
  value: string;
  /** Rendered size in px (default 240; 280 on present-to-customer screens). */
  size?: number;
  /** What the code is for ("Payment code for AED 35.00"): it is an image to screen readers. */
  label: string;
  className?: string;
}

/** Black on white, error correction M, 4-module quiet zone. SVG coordinates are absolute, so RTL never mirrors it. */
export function QrCode({ value, size = 240, label, className }: QrCodeProps) {
  const { path, modules } = useMemo(() => qrPath(value), [value]);
  return (
    <svg
      role="img"
      aria-label={label}
      width={size}
      height={size}
      viewBox={`0 0 ${modules} ${modules}`}
      shapeRendering="crispEdges"
      className={cx(s.qr, className)}
    >
      <rect width={modules} height={modules} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  );
}
