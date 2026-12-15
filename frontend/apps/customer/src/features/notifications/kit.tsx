'use client';

// Small pieces shared by the cust-social screens (inbox, message settings, shops you follow): a cursor-paged list
// reader, the signed-out prompt and the empty state.
import Link from 'next/link';
import { useCallback, useEffect, useState, type ComponentType, type ReactNode } from 'react';
import { useT } from '@liwa/i18n';
import { api, ApiError } from '@/core/api';
import u from '@/core/ui/ui.module.css';
import { ActionBar } from '@/features/pay';
import n from './notifications.module.css';

interface PageMeta {
  nextCursor: string | null;
  [key: string]: unknown;
}

interface Paged<T> {
  items: T[];
  status: 'loading' | 'ready' | 'error';
  error: unknown;
  /** The first page's `page` object (e.g. `unreadCount`). */
  meta: PageMeta | undefined;
  /** When the first page arrived (ms epoch), for "today" grouping without reading the clock during render. */
  fetchedAt: number;
  hasMore: boolean;
  more: 'idle' | 'loading' | 'error';
  loadMore: () => void;
  reload: () => void;
  /** Change the loaded items locally (a notice marked read, an item gone). */
  update: (fn: (items: T[]) => T[]) => void;
}

interface PagedState<T> {
  items: T[];
  status: 'loading' | 'ready' | 'error';
  error?: unknown;
  meta?: PageMeta;
  cursor: string | null;
  fetchedAt: number;
  more: 'idle' | 'loading' | 'error';
}

const INITIAL = { items: [], status: 'loading', cursor: null, fetchedAt: 0, more: 'idle' } as const;

/** GET `path` (which may already have a query) page by page with `limit` and `cursor`. `null` skips the call. */
export function usePaged<T>(path: string | null, limit: number): Paged<T> {
  const [state, setState] = useState<PagedState<T>>({ ...INITIAL, items: [] });
  const [nonce, setNonce] = useState(0);
  const sep = path?.includes('?') ? '&' : '?';

  useEffect(() => {
    if (path === null) return;
    const controller = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- starting a fetch is the external sync this effect exists for
    setState((s) => ({ ...s, status: 'loading', error: undefined }));
    api
      .get<{ data: T[]; page?: PageMeta }>(`${path}${sep}limit=${limit}`, { signal: controller.signal })
      .then((res) =>
        setState({ items: res.data, status: 'ready', meta: res.page, cursor: res.page?.nextCursor ?? null, fetchedAt: Date.now(), more: 'idle' }),
      )
      .catch((error: Error) => {
        if (error.name !== 'AbortError') setState((s) => ({ ...s, status: 'error', error }));
      });
    return () => controller.abort();
  }, [path, sep, limit, nonce]);

  const reload = useCallback(() => setNonce((x) => x + 1), []);

  const loadMore = useCallback(() => {
    if (!path || !state.cursor || state.more === 'loading') return;
    const cursor = state.cursor;
    setState((s) => ({ ...s, more: 'loading' }));
    api
      .get<{ data: T[]; page?: PageMeta }>(`${path}${sep}limit=${limit}&cursor=${encodeURIComponent(cursor)}`)
      .then((res) => setState((s) => ({ ...s, items: [...s.items, ...res.data], cursor: res.page?.nextCursor ?? null, more: 'idle' })))
      .catch((err: unknown) => {
        // A cursor the server no longer accepts: start again from the first page.
        if (err instanceof ApiError && err.code === 'INVALID_CURSOR') reload();
        else setState((s) => ({ ...s, more: 'error' }));
      });
  }, [path, sep, limit, state.cursor, state.more, reload]);

  const update = useCallback((fn: (items: T[]) => T[]) => setState((s) => ({ ...s, items: fn(s.items) })), []);

  return {
    items: path === null ? [] : state.items,
    status: path === null ? 'loading' : state.status,
    error: state.error,
    meta: state.meta,
    fetchedAt: state.fetchedAt,
    hasMore: Boolean(state.cursor),
    more: state.more,
    loadMore,
    reload,
    update,
  };
}

/** The signed-out screen body: one sentence and a Sign in button that returns here. */
export function SignInPrompt({ title, body, next }: { title: string; body: string; next: string }) {
  const t = useT();
  return (
    <>
      <div className={u.stack} style={{ gap: '0.5rem' }}>
        <h1 className={u.title}>{title}</h1>
        <p className={u.muted}>{body}</p>
      </div>
      <ActionBar>
        <Link className={`${u.btn} ${u.btnBlock}`} href={`/sign-in?next=${encodeURIComponent(next)}`}>
          {t('ui.signIn')}
        </Link>
      </ActionBar>
    </>
  );
}

/** An icon, one or two sentences, and at most one action. */
export function EmptyState({ Icon, children, action }: { Icon: ComponentType<{ size?: number }>; children: ReactNode; action?: ReactNode }) {
  return (
    <div className={`${u.card} ${n.empty}`}>
      <span className={n.emptyIcon} aria-hidden="true">
        <Icon size={26} />
      </span>
      <p>{children}</p>
      {action}
    </div>
  );
}
