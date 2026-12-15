'use client';

// /notifications (FE-031, cust-social §2.3): order updates and the news the visitor chose, kept visibly apart.
// - A tap marks a notice read (at once on screen, the POST in the background) and opens where it leads.
// - News cards (MARKETING) carry "Turn off news from this shop": one tap withdraws that sender's in-app consent.
// - "Mark all read" uses POST /me/notifications/read-all when the API has it, else marks the loaded ones one by one.
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createContext, useContext, useMemo, useState, type ComponentType, type ReactNode } from 'react';
import { useFormat, useLocale, useT } from '@liwa/i18n';
import { api, ApiError, type Page } from '@/core/api';
import { useSession } from '@/core/session';
import {
  ICON_FLIP_RTL,
  IconBell,
  IconChevronRight,
  IconMegaphone,
  IconPassport,
  IconReceipt,
  IconSparkle,
  IconStar,
} from '@/core/ui/icons';
import u from '@/core/ui/ui.module.css';
import { useApi } from '@/core/use-api';
import type { Location, Region } from '@/features/discovery';
import { BackLink, ErrorNote, Skeletons, displayName } from '@/features/pay';
import { resolveActionPath, sameLiwaDay, senderNameFromTitle, senderOf, topicOf, type NoticeTopic } from './action-path';
import { useConsents } from './consents-store';
import { inboxCopy } from './copy';
import { EmptyState, SignInPrompt, usePaged } from './kit';
import n from './notifications.module.css';
import type { InboxNotification, Sender } from './types';
import { notifyNotificationsChanged } from './unread-store';

type Filter = 'all' | 'updates' | 'news';

/** The region and the shops on the map, read once for all news cards (sender names, the region sender). */
interface Places {
  region?: Region;
  locations?: Location[];
}
const PlacesContext = createContext<Places>({});

function PlacesProvider({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  const regions = useApi<Page<Region>>(enabled ? '/regions' : null);
  const region = regions.data?.data[0];
  const map = useApi<Page<Location>>(enabled && region ? `/map/locations?regionId=${region.id}&limit=100` : null);
  const locations = map.data?.data;
  const value = useMemo(() => ({ region, locations }), [region, locations]);
  return <PlacesContext.Provider value={value}>{children}</PlacesContext.Provider>;
}
const FILTERS: readonly Filter[] = ['all', 'updates', 'news'];

const TOPIC_ICON: Record<NoticeTopic, ComponentType<{ size?: number }>> = {
  order: IconReceipt,
  passport: IconPassport,
  reward: IconSparkle,
  review: IconStar,
  news: IconMegaphone,
  update: IconBell,
};

export function InboxPage() {
  const t = useT(inboxCopy);
  const { me, checking } = useSession();
  return (
    <div className={`${u.narrow} ${n.page}`}>
      <BackLink href="/account" label={t('back')} />
      {checking ? (
        <Skeletons heights={[40, 64, 64, 64, 64]} label={t('loading')} />
      ) : me ? (
        <Inbox key={me.id} />
      ) : (
        <SignInPrompt title={t('signInTitle')} body={t('signInBody')} next="/notifications" />
      )}
    </div>
  );
}

function Inbox() {
  const t = useT(inboxCopy);
  const router = useRouter();
  const list = usePaged<InboxNotification>('/me/notifications', 20);
  const [filter, setFilter] = useState<Filter>('all');
  const [readIds, setReadIds] = useState<ReadonlySet<string>>(() => new Set());
  const [allRead, setAllRead] = useState(false);
  const [marking, setMarking] = useState(false);
  const [markError, setMarkError] = useState<unknown>(null);

  const isRead = (item: InboxNotification) => allRead || item.read || readIds.has(item.id);
  const unread = list.items.filter((item) => !isRead(item));

  const shown = list.items.filter((item) =>
    filter === 'all' ? true : filter === 'news' ? item.kind === 'MARKETING' : item.kind !== 'MARKETING',
  );
  const hasNews = list.items.some((item) => item.kind === 'MARKETING');
  const today = shown.filter((item) => list.fetchedAt > 0 && sameLiwaDay(item.createdAt, list.fetchedAt));
  const earlier = shown.filter((item) => !today.includes(item));

  function markRead(item: InboxNotification) {
    if (isRead(item)) return;
    setReadIds((s) => new Set(s).add(item.id));
    api.post(`/me/notifications/${encodeURIComponent(item.id)}/read`).then(
      () => notifyNotificationsChanged(),
      (err: unknown) => {
        // Gone on the server: drop it here too. Anything else stays read on screen; the next visit shows the truth.
        if (err instanceof ApiError && err.status === 404) list.update((items) => items.filter((x) => x.id !== item.id));
        notifyNotificationsChanged();
      },
    );
  }

  function open(item: InboxNotification) {
    markRead(item);
    const to = resolveActionPath(item.actionPath);
    if (!to) return;
    if (to.kind === 'external') window.location.assign(to.href);
    else router.push(to.href);
  }

  async function markAll() {
    if (marking) return;
    setMarking(true);
    setMarkError(null);
    try {
      try {
        await api.post('/me/notifications/read-all');
        setAllRead(true);
      } catch (err) {
        if (!(err instanceof ApiError && (err.status === 404 || err.status === 405))) throw err;
        // Older API without read-all: the loaded unread ones, five at a time.
        const ids = unread.map((item) => item.id);
        for (let i = 0; i < ids.length; i += 5) {
          const batch = ids.slice(i, i + 5);
          const results = await Promise.allSettled(batch.map((id) => api.post(`/me/notifications/${encodeURIComponent(id)}/read`)));
          const failed = results.find((r) => r.status === 'rejected' && !(r.reason instanceof ApiError && r.reason.status === 404));
          setReadIds((s) => {
            const next = new Set(s);
            batch.forEach((id) => next.add(id));
            return next;
          });
          if (failed && failed.status === 'rejected') throw failed.reason;
        }
      }
    } catch (err) {
      setMarkError(err);
    } finally {
      setMarking(false);
      notifyNotificationsChanged();
    }
  }

  return (
    <PlacesProvider enabled={hasNews}>
      <header className={n.head}>
        <h1 className={u.title}>{t('title')}</h1>
        {list.status === 'ready' && unread.length > 0 && (
          <button type="button" className={`${u.textButton} ${n.headAction}`} onClick={() => void markAll()} disabled={marking} aria-busy={marking || undefined}>
            {marking ? t('markingAll') : t('markAll')}
          </button>
        )}
      </header>

      {list.status === 'ready' && list.items.length > 0 && (
        <div className={u.chips} role="group" aria-label={t('filters.label')}>
          {FILTERS.map((f) => (
            <button key={f} type="button" className={`${u.chip} ${n.chip}`} aria-pressed={filter === f} onClick={() => setFilter(f)}>
              {t(`filters.${f}`)}
            </button>
          ))}
        </div>
      )}

      {markError !== null && <ErrorNote error={markError} onRetry={() => void markAll()} />}

      {list.status === 'loading' ? (
        <Skeletons heights={[72, 72, 72, 72]} label={t('loading')} />
      ) : list.status === 'error' ? (
        <ErrorNote error={list.error} message={t('error')} onRetry={list.reload} />
      ) : list.items.length === 0 ? (
        <EmptyState
          Icon={IconBell}
          action={
            <Link href="/" className={`${u.btn} ${u.btnBlock}`}>
              {t('explore')}
            </Link>
          }
        >
          {t('empty')}
        </EmptyState>
      ) : shown.length === 0 ? (
        <p className={u.notice}>{filter === 'news' ? t('emptyNews') : t('emptyUpdates')}</p>
      ) : (
        <>
          {today.length > 0 && <Group title={t('today')} items={today} isRead={isRead} onOpen={open} today />}
          {earlier.length > 0 && <Group title={t('earlier')} items={earlier} isRead={isRead} onOpen={open} />}
          {list.more === 'error' && <ErrorNote message={t('error')} onRetry={list.loadMore} />}
          {list.hasMore && (
            <button type="button" className={`${u.btn} ${u.btnSecondary} ${u.btnBlock}`} onClick={list.loadMore} disabled={list.more === 'loading'}>
              {list.more === 'loading' ? t('loadingMore') : t('loadMore')}
            </button>
          )}
        </>
      )}

      {list.status !== 'loading' && (
        <Link href="/notifications/settings?from=inbox" className={n.linkRow}>
          <IconMegaphone size={22} />
          <span className={n.linkRowText}>
            <span>{t('settings')}</span>
            <span className={`${u.caption} ${u.muted}`}>{t('settingsHint')}</span>
          </span>
          <IconChevronRight size={18} className={ICON_FLIP_RTL} />
        </Link>
      )}
    </PlacesProvider>
  );
}

interface GroupProps {
  title: string;
  items: InboxNotification[];
  isRead: (item: InboxNotification) => boolean;
  onOpen: (item: InboxNotification) => void;
  today?: boolean;
}

function Group({ title, items, isRead, onOpen, today }: GroupProps) {
  return (
    <section className={n.group} aria-label={title}>
      <h2 className={n.groupTitle}>{title}</h2>
      <ul className={n.list}>
        {items.map((item) => (
          <li key={item.id}>
            <Notice item={item} read={isRead(item)} onOpen={() => onOpen(item)} today={Boolean(today)} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function Notice({ item, read, onOpen, today }: { item: InboxNotification; read: boolean; onOpen: () => void; today: boolean }) {
  const t = useT(inboxCopy);
  const f = useFormat();
  const topic = topicOf(item);
  const Icon = TOPIC_ICON[topic];
  const news = topic === 'news';
  const when = today ? f.time(item.createdAt) : f.dateTime(item.createdAt);
  const caption = topic === 'news' ? '' : t(`caption.${topic}`);
  return (
    <div className={`${n.notice} ${news ? n.noticeNews : ''} ${read ? '' : n.unread}`}>
      <button type="button" className={n.noticeMain} onClick={onOpen}>
        <span className={n.noticeIcon} aria-hidden="true">
          <Icon size={20} />
        </span>
        <span className={n.noticeText}>
          <span className={n.noticeTop}>
            <span className={n.noticeTitle} dir="auto">
              {!read && <span className={u.srOnly}>{t('unread')} </span>}
              {item.title}
            </span>
            <time className={n.noticeTime} dateTime={item.createdAt}>
              {when}
            </time>
          </span>
          {item.body && (
            <span className={n.noticeBody} dir="auto">
              {item.body}
            </span>
          )}
          {!news && <span className={`${u.caption} ${u.muted}`}>{caption}</span>}
        </span>
        {!read && <span className={n.unreadDot} aria-hidden="true" />}
      </button>
      {news && <NewsFoot item={item} />}
    </div>
  );
}

/** The foot of a news card: whose news it is, and one tap to stop it. */
function NewsFoot({ item }: { item: InboxNotification }) {
  const t = useT(inboxCopy);
  const { locale } = useLocale();
  const consents = useConsents();
  const { region, locations } = useContext(PlacesContext);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const sender = useMemo<Sender | null>(() => {
    const from = senderOf(item, region?.id ?? null);
    if (!from) return null;
    if (from.type === 'BUSINESS') {
      const fromApi = item.sender?.type === 'BUSINESS' ? displayName(item.sender.name, locale) : '';
      const fromMap = locations?.find((l) => l.business.id === from.id)?.business.name;
      const name = fromApi || (fromMap ? displayName(fromMap, locale) : '') || displayName(senderNameFromTitle(item.title) ?? '', locale) || t('thisShop');
      return { kind: 'BUSINESS', businessId: from.id, name };
    }
    const regionId = from.id ?? region?.id;
    if (!regionId) return null;
    const regionName = item.sender?.type === 'REGION' ? displayName(item.sender.name, locale) : region ? displayName(region.name, locale) : '';
    return { kind: 'REGION', regionId, name: regionName ? t('community', { name: regionName }) : t('thisShop') };
  }, [item, region, locations, locale, t]);

  const off = sender !== null && consents.status === 'ready' && !consents.isGranted(sender, 'IN_APP');

  async function turnOff() {
    if (!sender || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      await consents.set(sender, 'IN_APP', false, 'customer-web/inbox');
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={n.newsFoot}>
      <span className={`${u.pill} ${n.newsPill}`}>{t('newsPill')}</span>
      {off && sender ? (
        <p className={`${u.small} ${n.newsOff}`} role="status">
          {t('turnedOff', { name: sender.name })}
        </p>
      ) : (
        <>
          <span className={`${u.caption} ${u.muted}`}>{t('youTurnedOn')}</span>
          {sender ? (
            <button type="button" className={`${u.textButton} ${n.newsAction}`} onClick={() => void turnOff()} disabled={busy} aria-busy={busy || undefined}>
              {busy ? t('turningOff') : sender.kind === 'BUSINESS' ? t('turnOffShop') : t('turnOffRegion', { name: sender.name })}
            </button>
          ) : (
            <Link href="/notifications/settings?from=inbox" className={`${u.textButton} ${n.newsAction}`}>
              {t('settings')}
            </Link>
          )}
        </>
      )}
      {failed && (
        <p className={`${u.small} ${n.switchError}`} role="alert">
          {t('turnOffFailed')}
        </p>
      )}
    </div>
  );
}
