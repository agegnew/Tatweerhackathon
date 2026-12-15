'use client';

// "Stock at {stall}" (biz-catalog §2.3): per option, the big number is what can still be sold (available), with
// on hand and held under it. Refreshes every 20 s while the page is visible and at once on focus (usePoll), shows
// "Updated hh:mm", and lets members with inventory.adjust at this stall change it (stock sheet). Numbers are only
// ever the server's: the poll answer, or a newer balance returned by a change (picked by row version).
import { useMemo, useState } from 'react';
import { useFormat } from '@liwa/i18n';
import { Button, ButtonLink, ErrorState, IconButton, SkeletonRows } from '@liwa/ui';
import { IconRefresh } from '@liwa/ui/icons';
import { usePoll } from '@liwa/utils';
import { useBusiness } from '@/core/business';
import { fetchStock } from './catalog-api';
import { QuickPicker } from './fields';
import { useCatalogT } from './labels';
import { indexStock, stockAt, stockLevel, type CatalogProduct, type StockRow } from './model';
import { StockSheet } from './stock-sheet';
import c from './catalog.module.css';

const REFRESH_MS = 20_000;
const newer = (a: StockRow, b: StockRow | undefined) => (b && b.version > a.version ? b : a);

export function StockCard({ product, archived }: { product: CatalogProduct; archived: boolean }) {
  const t = useCatalogT();
  const fmt = useFormat();
  const { businessId, can, branches, activeBranchId, status } = useBusiness();
  const open = branches.filter((b) => b.status !== 'CLOSED');
  const stalls = open.length > 0 ? open : branches;
  const [chosen, setChosen] = useState<string | null>(null);
  const branchId = (chosen && stalls.some((b) => b.id === chosen) ? chosen : (stalls.find((b) => b.id === activeBranchId) ?? stalls[0])?.id) ?? null;
  const stall = stalls.find((b) => b.id === branchId) ?? null;

  const poll = usePoll((signal) => fetchStock(businessId, branchId, signal), {
    intervalMs: REFRESH_MS,
    enabled: branchId !== null,
    key: `${businessId}|${branchId}`,
  });
  // Balances returned by our own changes (or a manual re-read) can be newer than the last poll answer.
  const [extra, setExtra] = useState<readonly StockRow[]>([]);
  const [changing, setChanging] = useState<string | null>(null);

  const index = useMemo(() => {
    const base = indexStock(poll.data ?? []);
    const mine = indexStock(extra);
    return { base, mine };
  }, [poll.data, extra]);

  const rowFor = (variantId: string): StockRow | null => {
    if (!branchId) return null;
    const fromPoll = stockAt(index.base, variantId, branchId);
    return newer(fromPoll, index.mine.get(`${variantId}|${branchId}`));
  };

  const remember = (row: StockRow) => setExtra((rows) => [...rows.filter((r) => !(r.variantId === row.variantId && r.branchId === row.branchId)), row]);

  async function reread(variantId: string): Promise<StockRow | null> {
    if (!branchId) return null;
    try {
      const rows = await fetchStock(businessId, branchId, new AbortController().signal);
      setExtra(rows);
      poll.refresh();
      return stockAt(indexStock(rows), variantId, branchId);
    } catch {
      return null;
    }
  }

  const canChange = can('inventory.adjust') && !archived && status !== 'ARCHIVED' && stall !== null && stall.status !== 'CLOSED';

  if (branches.length === 0) {
    return (
      <div className={c.cardEmpty}>
        <p className={c.cardNote}>{t('stockCard.noBranch')}</p>
        {can('branches.write') && (
          <ButtonLink href={`/${businessId}/branches`} variant="secondary" size="s">
            {t('stockCard.toLocations')}
          </ButtonLink>
        )}
      </div>
    );
  }
  if (product.variants.length === 0) return <p className={c.cardNote}>{t('stockCard.noOptions')}</p>;

  const changingVariant = changing ? product.variants.find((v) => v.id === changing) : undefined;
  const changingRow = changingVariant ? rowFor(changingVariant.id) : null;
  const anyHeld = product.variants.some((v) => (rowFor(v.id)?.reserved ?? 0) > 0);

  return (
    <>
      {stalls.length > 1 && (
        <QuickPicker label={t('stockAt')} value={branchId ?? ''} onChange={setChosen} options={stalls.map((b) => ({ value: b.id, label: b.name }))} />
      )}
      <div className={c.stockMeta}>
        <span className={c.cardNote} aria-live="polite">
          {poll.updatedAt ? t('stockCard.updated', { time: fmt.time(poll.updatedAt) }) : ' '}
        </span>
        <IconButton label={t('stockCard.refresh')} onClick={poll.refresh} size="s">
          <IconRefresh size={18} />
        </IconButton>
      </div>

      {poll.loading ? (
        <SkeletonRows count={Math.min(3, product.variants.length)} height={64} />
      ) : poll.error !== undefined && !poll.data ? (
        <ErrorState error={poll.error} title={t('stockCard.loadFailed')} onRetry={poll.refresh} />
      ) : (
        <ul className={c.stockList}>
          {product.variants.map((v) => {
            const row = rowFor(v.id);
            if (!row) return null;
            const level = stockLevel(row.available);
            const name = v.label.trim() || product.name.en;
            return (
              <li key={v.id} className={v.active === false ? `${c.stockRow} ${c.optOff}` : c.stockRow}>
                <span className={c.stockName} dir="auto">
                  {name}
                </span>
                <span className={c.stockNumbers}>
                  <span className={level === 'out' ? `${c.stockBig} ${c.stockOut}` : level === 'low' ? `${c.stockBig} ${c.stockLow}` : c.stockBig}>
                    {level === 'out' ? t('stock.soldOut') : t('stock.available', { n: row.available })}
                  </span>
                  <span className={c.stockSmall}>
                    {row.reserved > 0 ? t('stock.detail', { onHand: row.onHand, reserved: row.reserved }) : t('stock.onHand', { onHand: row.onHand })}
                  </span>
                </span>
                {canChange && (
                  <Button variant="secondary" size="s" onClick={() => setChanging(v.id)} aria-label={t('stockCard.changeNamed', { name })}>
                    {t('stockCard.change')}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {anyHeld && <p className={c.cardNote}>{t('stockCard.heldHint')}</p>}

      {changingVariant && changingRow && stall && (
        <StockSheet
          key={`${changingVariant.id}|${stall.id}`}
          variantId={changingVariant.id}
          optionName={changingVariant.label.trim() || product.name.en}
          branchId={stall.id}
          stallName={stall.name}
          row={changingRow}
          onClose={() => setChanging(null)}
          onBalance={remember}
          refresh={() => reread(changingVariant.id)}
        />
      )}
    </>
  );
}

/** Title of the stock card: the stall's name when there is exactly one in view. */
export function useStockTitle(): string {
  const t = useCatalogT();
  const { branches } = useBusiness();
  const open = branches.filter((b) => b.status !== 'CLOSED');
  if (open.length === 1) return t('editor.stockAt', { stall: open[0].name });
  if (open.length === 0 && branches.length === 1) return t('editor.stockAt', { stall: branches[0].name });
  return t('editor.stock');
}
