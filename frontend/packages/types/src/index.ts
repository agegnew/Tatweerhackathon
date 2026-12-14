// @liwa/types: the contract types (generated from openapi.yaml through @liwa/api-client) plus a few view-only types.
// Import types only: `import type { Business, Order, Tone } from '@liwa/types'`.
export type * from '@liwa/api-client';
/** Same as @liwa/i18n's Locale. */
export type Locale = 'en' | 'ar';

/** Visual tone of a status badge (design §2.5). Pending can never look like success. */
export type Tone = 'neutral' | 'success' | 'pending' | 'info' | 'danger' | 'ended' | 'simulated';

/** Money in fils (minor units). Never a float. */
export type Fils = number;

/** API content with an optional Arabic translation. */
export interface Bilingual {
  en: string;
  ar?: string;
}

/** A navigation entry in an app shell. `match` decides the active item for nested routes. */
export interface NavItem<Icon = unknown> {
  href: string;
  label: string;
  icon?: Icon;
  match?: (pathname: string) => boolean;
  /** Badge count (e.g. orders waiting). */
  badge?: number;
}

/** Loading / empty / error / forbidden / ready: every screen renders one of these. */
export type ScreenState<T> =
  | { kind: 'loading' }
  | { kind: 'error'; error: unknown }
  | { kind: 'forbidden' }
  | { kind: 'not-found' }
  | { kind: 'empty' }
  | { kind: 'ready'; data: T };
