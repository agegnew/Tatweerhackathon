import type { ReactNode } from 'react';

/**
 * Buttons guide, text does not (rulings): helper text longer than `max` characters is not shown. Short helper text
 * (a format, a count, a status) stays. Only plain strings are measured; rich nodes are kept as they are.
 */
export function brief(node: ReactNode, max: number): ReactNode {
  return typeof node === 'string' && node.trim().length > max ? null : node;
}
