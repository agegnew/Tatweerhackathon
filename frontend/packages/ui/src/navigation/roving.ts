import type { KeyboardEvent } from 'react';

/**
 * Arrow-key movement for a row of options (radio group, tab list): Left/Right follow the reading direction (so in Arabic
 * Right goes back), Up/Down and Home/End work too. Returns the next index, or null for other keys.
 */
export function nextIndex(e: KeyboardEvent<HTMLElement>, current: number, count: number): number | null {
  const rtl = getComputedStyle(e.currentTarget).direction === 'rtl';
  switch (e.key) {
    case 'ArrowRight':
      return (current + (rtl ? -1 : 1) + count) % count;
    case 'ArrowLeft':
      return (current + (rtl ? 1 : -1) + count) % count;
    case 'ArrowDown':
      return (current + 1) % count;
    case 'ArrowUp':
      return (current - 1 + count) % count;
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return null;
  }
}
