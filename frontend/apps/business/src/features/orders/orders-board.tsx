'use client';

// /business/[businessId]/orders, Board view: New · Preparing · Ready · Done · Cancelled, like a task board. Drag a card
// to another column (mouse, or press and hold on a phone), tap its next step, or use Move. Tapping a card opens the
// order. Moves use the same fulfillment API as the order page (If-Match, one key per intent); a refused move puts the
// card back and says why.
import Link from 'next/link';
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import type { Order } from '@liwa/api-client';
import { useFormat, useLocale, useT } from '@liwa/i18n';
import { ConfirmSheet, ErrorState, Field, MoneyText, Sheet, SkeletonRows, Textarea, toast } from '@liwa/ui';
import { IconMenu } from '@liwa/ui/icons';
import { api, errorCode, errorStatus } from '@/core/api';
import { useBusiness, useBusinessQuery } from '@/core/business';
import { BOARD_COLUMNS, columnOf, moveFor, targetsFor, type BoardColumn } from './board';
import { boardCopy } from './board-copy';
import { ordersCopy } from './copy';
import { useActionErrorText } from './errors';
import { ItemLines, shortLineName } from './format';
import { useOrderLabels } from './labels';
import { primaryAction } from './transitions';
import { evidenceText, useAdvanceOrder } from './use-advance-order';
import b from './board.module.css';
import s from './orders.module.css';

const REFRESH_MS = 15_000;
/** Press and hold this long on a phone to pick a card up (a shorter touch scrolls or opens it). */
const HOLD_MS = 280;

type CancelChip = 'outOfStock' | 'customerAsked' | 'notCollected' | 'other';
const CANCEL_CHIPS: readonly CancelChip[] = ['outOfStock', 'customerAsked', 'notCollected', 'other'];

interface Drag {
  order: Order;
  x: number;
  y: number;
  w: number;
  offX: number;
  offY: number;
  over: BoardColumn | null;
}

function overAt(x: number, y: number): BoardColumn | null {
  const el = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-column]');
  return (el?.dataset.column as BoardColumn | undefined) ?? null;
}

function newestFirst(a: Order, b: Order): number {
  return (b.completedAt ?? b.createdAt ?? '').localeCompare(a.completedAt ?? a.createdAt ?? '');
}

export function OrdersBoard({ branchId }: { branchId: string | null }) {
  const t = useT(boardCopy);
  const to = useT(ordersCopy);
  const biz = useBusiness();
  const advance = useAdvanceOrder();
  const errorText = useActionErrorText();
  const canMove = biz.can('orders.fulfill');

  const q = useBusinessQuery<Order[]>(
    ['orders-board', branchId],
    async (signal) => {
      const get = async (status: string, limit: number) =>
        (
          await api.get<{ data: Order[] }>(`/businesses/${biz.businessId}/orders`, {
            signal,
            query: { status, branchId: branchId ?? undefined, limit },
          })
        ).data;
      const [open, done, cancelled] = await Promise.all([get('CONFIRMED,PREPARING,READY,SHIPPED', 100), get('COMPLETED', 12), get('CANCELLED', 8)]);
      return [...open, ...done, ...cancelled];
    },
    { refetchOnFocus: true },
  );

  // Orders the server returned after a move (newer than the list), and cards placed ahead of the server's answer.
  const [fresh, setFresh] = useState<Record<string, Order>>({});
  const [pending, setPending] = useState<Record<string, BoardColumn>>({});
  const [drag, setDrag] = useState<Drag | null>(null);
  const [menuFor, setMenuFor] = useState<Order | null>(null);
  const [cancelFor, setCancelFor] = useState<Order | null>(null);
  const [cancelChip, setCancelChip] = useState<CancelChip | null>(null);
  const [cancelText, setCancelText] = useState('');
  const boardRef = useRef<HTMLDivElement>(null);
  const suppressClick = useRef(false);

  const busy = drag !== null || Object.keys(pending).length > 0;
  const reload = q.reload;
  useEffect(() => {
    if (busy) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') reload();
    }, REFRESH_MS);
    return () => window.clearInterval(id);
  }, [busy, reload]);

  const orders = (q.data ?? []).map((o) => {
    const f = fresh[o.id];
    // On a tie the reloaded list wins: fields read live (the stamp status) change without a new version.
    return f && f.version > o.version ? f : o;
  });
  for (const f of Object.values(fresh)) if (!orders.some((o) => o.id === f.id)) orders.push(f);
  const byColumn = new Map<BoardColumn, Order[]>(BOARD_COLUMNS.map((c) => [c, []]));
  for (const o of orders) byColumn.get(pending[o.id] ?? columnOf(o))?.push(o);
  for (const list of byColumn.values()) list.sort(newestFirst);

  const branchName = (o: Order) => biz.branches.find((x) => x.id === o.branchId)?.name;

  async function commit(o: Order, column: BoardColumn, extra: { evidence?: string; reason?: string }): Promise<boolean> {
    const m = moveFor(o, column);
    if (!m) return false;
    setPending((p) => ({ ...p, [o.id]: column }));
    try {
      const next = await advance(o, m.toStatus, extra);
      setFresh((f) => ({ ...f, [o.id]: next }));
      toast.success(t('moved', { column: t(`columns.${column}`) }));
      return true;
    } catch (err) {
      const code = errorCode(err);
      if (code === 'VERSION_CONFLICT' || code === 'INVALID_TRANSITION' || errorStatus(err) === 412) reload();
      toast.info(errorText(err) ?? t('cantMove'));
      return false;
    } finally {
      setPending((p) => {
        const n = { ...p };
        delete n[o.id];
        return n;
      });
    }
  }

  function requestMove(o: Order, column: BoardColumn) {
    const m = moveFor(o, column);
    if (!m) {
      if (columnOf(o) !== column) toast.info(t('cantMove'));
      return;
    }
    if (m.needsReason) {
      setCancelChip(null);
      setCancelText('');
      setCancelFor(o);
      return;
    }
    void commit(o, column, m.evidence ? { evidence: evidenceText(m.evidence, branchName(o)) } : {});
  }

  function autoScroll(x: number) {
    const el = boardRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (x < r.left + 48) el.scrollBy({ left: -16 });
    else if (x > r.right - 48) el.scrollBy({ left: 16 });
  }

  function onCardPointerDown(e: ReactPointerEvent<HTMLElement>, order: Order) {
    if (!canMove || e.button !== 0 || pending[order.id] || targetsFor(order).length === 0) return;
    const el = e.currentTarget;
    const touch = e.pointerType !== 'mouse';
    const start = { x: e.clientX, y: e.clientY, id: e.pointerId };
    let active = false;
    let timer: number | null = null;

    const activate = (x: number, y: number) => {
      active = true;
      const r = el.getBoundingClientRect();
      setDrag({ order, x, y, w: r.width, offX: start.x - r.left, offY: start.y - r.top, over: columnOf(order) });
      document.documentElement.classList.add(b.dragging);
      if (touch) navigator.vibrate?.(8);
    };
    const end = (drop: boolean, x = start.x, y = start.y) => {
      if (timer !== null) window.clearTimeout(timer);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      window.removeEventListener('touchmove', onTouchMove);
      if (!active) return;
      document.documentElement.classList.remove(b.dragging);
      // The click that follows pointerup must not open the order.
      suppressClick.current = true;
      window.setTimeout(() => {
        suppressClick.current = false;
      }, 0);
      setDrag(null);
      const over = drop ? overAt(x, y) : null;
      if (over && over !== columnOf(order)) requestMove(order, over);
    };
    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== start.id) return;
      const moved = Math.hypot(ev.clientX - start.x, ev.clientY - start.y);
      if (!active) {
        // On a phone, moving before the hold is a scroll; with a mouse, a short move starts the drag.
        if (touch) {
          if (moved > 8) end(false);
          return;
        }
        if (moved < 6) return;
        activate(ev.clientX, ev.clientY);
      }
      const over = overAt(ev.clientX, ev.clientY);
      setDrag((d) => (d ? { ...d, x: ev.clientX, y: ev.clientY, over } : d));
      autoScroll(ev.clientX);
    };
    const onUp = (ev: PointerEvent) => {
      if (ev.pointerId === start.id) end(ev.type === 'pointerup', ev.clientX, ev.clientY);
    };
    // While a card is held, the page must not scroll under the finger.
    const onTouchMove = (ev: TouchEvent) => {
      if (active && ev.cancelable) ev.preventDefault();
    };
    if (touch) timer = window.setTimeout(() => activate(start.x, start.y), HOLD_MS);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    window.addEventListener('touchmove', onTouchMove, { passive: false });
  }

  const cancelReason = (() => {
    const chip = cancelChip && cancelChip !== 'other' ? to(`cancel.chips.${cancelChip}`) : '';
    const text = cancelText.trim();
    return chip && text ? `${chip}: ${text}` : chip || text;
  })();

  if (q.error && !q.data) return <ErrorState error={q.error} title={to('loadFailed')} onRetry={reload} />;
  if (!q.data) return <SkeletonRows count={4} height={120} />;

  return (
    <>
      <div ref={boardRef} className={b.board} aria-label={t('boardLabel')}>
        {BOARD_COLUMNS.map((c) => {
          const list = byColumn.get(c) ?? [];
          const home = drag ? columnOf(drag.order) === c : false;
          const allowed = drag ? moveFor(drag.order, c) !== null : false;
          const classes = [b.column, b[`col_${c}`]];
          if (drag && !allowed && !home) classes.push(b.columnBlocked);
          if (drag && allowed) classes.push(b.columnTarget);
          if (drag?.over === c && allowed) classes.push(b.columnOver);
          return (
            <section key={c} data-column={c} className={classes.join(' ')} aria-labelledby={`board-${c}`}>
              <header className={b.columnHead}>
                <span className={b.dot} aria-hidden="true" />
                <h2 id={`board-${c}`} className={b.columnTitle}>
                  {t(`columns.${c}`)}
                </h2>
                <span className={b.count}>{list.length}</span>
              </header>
              <ul className={b.cards}>
                {list.map((o) => (
                  <li key={o.id} className={drag?.order.id === o.id ? b.placeholder : undefined}>
                    <BoardCard
                      order={o}
                      href={`/${biz.businessId}/orders/${o.id}`}
                      moving={pending[o.id] !== undefined}
                      canMove={canMove}
                      suppressClick={suppressClick}
                      onPointerDown={(e) => onCardPointerDown(e, o)}
                      onMenu={() => setMenuFor(o)}
                      onNext={(column) => requestMove(o, column)}
                    />
                  </li>
                ))}
                {list.length === 0 && <li className={b.empty}>{drag && allowed ? t('dropHere') : t('empty')}</li>}
              </ul>
            </section>
          );
        })}
      </div>

      {drag && (
        <div
          className={b.ghost}
          style={{ width: drag.w, transform: `translate(${drag.x - drag.offX}px, ${drag.y - drag.offY}px) rotate(2deg)` }}
          aria-hidden="true"
        >
          <CardBody order={drag.order} />
        </div>
      )}

      <Sheet open={menuFor !== null} onClose={() => setMenuFor(null)} title={menuFor ? t('moveTitle', { reference: menuFor.reference }) : ''} variant="bottom" size="s">
        {menuFor && (
          <div className={b.menu}>
            {targetsFor(menuFor).map((c) => (
              <button
                key={c}
                type="button"
                className={`${b.menuItem} ${b[`col_${c}`]}`}
                onClick={() => {
                  const o = menuFor;
                  setMenuFor(null);
                  requestMove(o, c);
                }}
              >
                <span className={b.dot} aria-hidden="true" />
                {t(`columns.${c}`)}
              </button>
            ))}
          </div>
        )}
      </Sheet>

      <ConfirmSheet
        open={cancelFor !== null}
        onClose={() => setCancelFor(null)}
        title={to('cancel.title')}
        body={to('cancel.body')}
        tone="danger"
        confirmLabel={to('cancel.confirm')}
        cancelLabel={to('cancel.keep')}
        confirmDisabled={cancelReason.length < 3}
        onConfirm={async () => {
          if (!cancelFor) return;
          const o = cancelFor;
          setCancelFor(null);
          await commit(o, 'cancelled', { reason: cancelReason.slice(0, 500) });
        }}
      >
        <div className={s.reasonChips}>
          {CANCEL_CHIPS.map((c) => (
            <button key={c} type="button" className={s.chip} aria-pressed={cancelChip === c} onClick={() => setCancelChip(cancelChip === c ? null : c)}>
              {to(`cancel.chips.${c}`)}
            </button>
          ))}
        </div>
        <Field label={to('cancel.reason')} optional={cancelChip !== null && cancelChip !== 'other'}>
          <Textarea rows={2} maxLength={400} value={cancelText} onChange={(e) => setCancelText(e.target.value)} />
        </Field>
      </ConfirmSheet>
    </>
  );
}

/** Reference, total, the first items, when, and how it reaches the customer. */
function CardBody({ order }: { order: Order }) {
  const t = useT(ordersCopy);
  const f = useFormat();
  const labels = useOrderLabels();
  const { locale } = useLocale();
  const names = order.lines.map((l) => `${shortLineName(l.name)} ×${l.quantity}`);
  const rest = names.length - 2;
  const when = order.completedAt ?? order.createdAt;
  return (
    <span className={b.body}>
      <span className={b.top}>
        <bdi dir="ltr" className={b.ref}>
          {order.reference}
        </bdi>
        <span className={b.amount}>
          <MoneyText minor={order.money.totalMinor} />
        </span>
      </span>
      <span className={b.items} dir="auto">
        <ItemLines names={names.slice(0, 2)} locale={locale} />
        {rest > 0 ? ` ${t('moreItems', { count: rest })}` : ''}
      </span>
      <span className={b.meta}>
        <span>{order.channel === 'ONLINE' ? labels.mode(order) : labels.channel(order)}</span>
        {when && <span className={b.time}>{f.time(when)}</span>}
      </span>
    </span>
  );
}

function BoardCard({
  order,
  href,
  moving,
  canMove,
  suppressClick,
  onPointerDown,
  onMenu,
  onNext,
}: {
  order: Order;
  href: string;
  moving: boolean;
  canMove: boolean;
  suppressClick: RefObject<boolean>;
  onPointerDown: (e: ReactPointerEvent<HTMLElement>) => void;
  onMenu: () => void;
  onNext: (column: BoardColumn) => void;
}) {
  const t = useT(boardCopy);
  const to = useT(ordersCopy);
  const next = primaryAction(order);
  // Sending needs a courier reference: that step stays on the order page.
  const nextColumn = next && !next.needsCarrierRef ? columnOf({ status: next.toStatus }) : null;
  const movable = canMove && targetsFor(order).length > 0;
  return (
    <div className={`${b.card} ${movable ? b.movable : ''} ${moving ? b.moving : ''}`}>
      <Link
        href={href}
        className={b.cardLink}
        draggable={false}
        onPointerDown={onPointerDown}
        onContextMenu={(e) => {
          if (movable) e.preventDefault();
        }}
        onClickCapture={(e) => {
          if (suppressClick.current) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
      >
        <CardBody order={order} />
      </Link>
      {movable && (
        <span className={b.foot}>
          {nextColumn && next && (
            <button type="button" className={b.next} disabled={moving} onClick={() => onNext(nextColumn)}>
              {to(`action.${next.key}`)}
            </button>
          )}
          <button type="button" className={b.moveButton} disabled={moving} onClick={onMenu} aria-label={t('move')}>
            <IconMenu size={18} />
          </button>
        </span>
      )}
    </div>
  );
}
