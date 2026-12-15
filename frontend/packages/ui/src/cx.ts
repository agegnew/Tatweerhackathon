/** Join class names, skipping falsy parts: `cx(s.button, block && s.block, className)`. */
export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}
