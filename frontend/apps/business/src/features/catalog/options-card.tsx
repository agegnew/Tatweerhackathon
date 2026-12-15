'use client';

// "Options and prices" (biz-catalog §2.3): one row per option, inactive ones greyed. With products.price.write the
// switch turns an option on or off at once (full-field PATCH with If-Match); turning off the last option on sale of
// a published product asks first, because the product then disappears from the shop.
import { useState } from 'react';
import type { Variant } from '@liwa/api-client';
import { Button, ConfirmSheet, MoneyText, toast } from '@liwa/ui';
import { ICON_FLIP_RTL, IconChevronRight, IconPlus } from '@liwa/ui/icons';
import { isConflict } from '@/core/api';
import { useBusiness } from '@/core/business';
import { updateVariant } from './catalog-api';
import { useCatalogError, useCatalogT, useUnitText } from './labels';
import { activeVariants, variantPatch, type CatalogProduct } from './model';
import { OptionSheet } from './option-sheet';
import c from './catalog.module.css';

export interface OptionsCardProps {
  product: CatalogProduct;
  archived: boolean;
  onVariant: (v: Variant) => void;
  reloadProduct: () => Promise<CatalogProduct | null>;
}

type SheetState = { mode: 'add' } | { mode: 'edit'; variantId: string } | null;

export function OptionsCard({ product, archived, onVariant, reloadProduct }: OptionsCardProps) {
  const t = useCatalogT();
  const unitText = useUnitText();
  const describe = useCatalogError();
  const { businessId, can, status } = useBusiness();
  const [sheet, setSheet] = useState<SheetState>(null);
  const [confirmOff, setConfirmOff] = useState<Variant | null>(null);
  const [toggling, setToggling] = useState<string | null>(null);
  const [toggleError, setToggleError] = useState<{ id: string; text: string } | null>(null);

  const locked = archived || status === 'ARCHIVED';
  const canAdd = can('products.write') && !locked;
  const canPrice = can('products.price.write') && !locked;
  const activeCount = activeVariants(product).length;
  const editing = sheet?.mode === 'edit' ? (product.variants.find((v) => v.id === sheet.variantId) ?? null) : null;

  async function setActive(v: Variant, active: boolean) {
    setToggling(v.id);
    setToggleError(null);
    try {
      const saved = await updateVariant(businessId, v.id, variantPatch(v, { active }), v.version);
      onVariant(saved);
      toast.success(active ? t('options.turnedOn') : t('options.turnedOff'));
    } catch (err) {
      if (isConflict(err)) {
        await reloadProduct();
        setToggleError({ id: v.id, text: t('errors.optionChanged') });
      } else {
        setToggleError({ id: v.id, text: describe(err) });
      }
    } finally {
      setToggling(null);
      setConfirmOff(null);
    }
  }

  function onToggle(v: Variant) {
    const next = v.active === false;
    if (!next && product.status === 'ACTIVE' && activeCount === 1) {
      setConfirmOff(v);
      return;
    }
    void setActive(v, next);
  }

  const nameOf = (v: Variant) => v.label.trim() || product.name.en;

  return (
    <>
      {product.variants.length === 0 ? (
        <p className={c.cardNote}>{t('options.empty')}</p>
      ) : (
        <ul className={c.optList}>
          {product.variants.map((v) => {
            const on = v.active !== false;
            return (
              <li key={v.id} className={on ? c.opt : `${c.opt} ${c.optOff}`}>
                <button type="button" className={c.optMain} onClick={() => setSheet({ mode: 'edit', variantId: v.id })} aria-label={t('options.editNamed', { name: nameOf(v) })}>
                  <span className={c.optText}>
                    <span className={c.optName} dir="auto">
                      {nameOf(v)}
                    </span>
                    <span className={c.optMeta}>
                      {t('options.perUnit', { unit: unitText(v.unit) })}
                      {!canPrice && ` · ${on ? t('options.onSale') : t('options.off')}`}
                    </span>
                  </span>
                  <span className={c.optPrice}>
                    <MoneyText minor={v.priceMinor} />
                  </span>
                  <IconChevronRight size={18} className={`${ICON_FLIP_RTL} ${c.rowChevron}`} aria-hidden="true" />
                </button>
                {canPrice && (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={on}
                    aria-label={t('options.toggle', { name: nameOf(v) })}
                    className={c.switch}
                    disabled={toggling !== null}
                    onClick={() => onToggle(v)}
                  >
                    <span className={c.switchText}>{on ? t('options.onSale') : t('options.off')}</span>
                    <span className={c.switchTrack} aria-hidden="true">
                      <span className={c.switchThumb} />
                    </span>
                  </button>
                )}
                {toggleError?.id === v.id && (
                  <p className={c.optError} role="alert">
                    {toggleError.text}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {canAdd && (
        <Button variant="secondary" block iconStart={<IconPlus size={18} />} onClick={() => setSheet({ mode: 'add' })}>
          {t('options.add')}
        </Button>
      )}

      {sheet && (sheet.mode === 'add' || editing) && (
        <OptionSheet
          key={sheet.mode === 'add' ? 'add' : sheet.variantId}
          product={product}
          variant={sheet.mode === 'add' ? null : editing}
          onClose={() => setSheet(null)}
          onSaved={onVariant}
          reloadProduct={reloadProduct}
        />
      )}

      <ConfirmSheet
        open={confirmOff !== null}
        onClose={() => setConfirmOff(null)}
        title={t('options.lastTitle')}
        body={t('options.lastBody')}
        confirmLabel={t('options.lastConfirm')}
        tone="danger"
        onConfirm={() => (confirmOff ? setActive(confirmOff, false) : undefined)}
      />
    </>
  );
}
