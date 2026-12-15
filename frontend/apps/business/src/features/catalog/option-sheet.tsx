'use client';

// Add or edit one option (biz-catalog §2.4): name, unit, price, on sale, and the product code under "More".
//   Add  → POST …/products/{id}/variants (Idempotency-Key per body; a taken auto code is replaced once, silently).
//   Edit → PATCH …/variants/{id} with If-Match and ALL required fields (sku, label, priceMinor, currency, unit).
// Permission split: price + on/off need products.price.write; name, unit and code need products.write too.
// A 412 reloads the product: if the price moved, "Keep AED 40.00 / Set AED 45.00"; never retried on its own.
import { useId, useState, type FormEvent } from 'react';
import type { Variant } from '@liwa/api-client';
import { useFormat } from '@liwa/i18n';
import { Button, ErrorState, Field, Input, Notice, Sheet, Toggle, toast } from '@liwa/ui';
import { errorCode, fieldErrorsOf, isConflict, useIntentKey } from '@/core/api';
import { useBusiness } from '@/core/business';
import { createVariant, updateVariant } from './catalog-api';
import { UNITS } from './copy';
import { ChipChoice, MoneyInput } from './fields';
import { useCatalogError, useCatalogT } from './labels';
import { autoSku, descriptiveChange, minorToInput, parseAedToMinor, variantBody, type CatalogProduct } from './model';
import c from './catalog.module.css';

interface Form {
  label: string;
  unit: string;
  price: string;
  active: boolean;
  sku: string;
}

type ErrKey = 'label' | 'unit' | 'price' | 'sku';

function formOf(v: Variant | null, product: CatalogProduct): Form {
  if (v) return { label: v.label, unit: v.unit, price: minorToInput(v.priceMinor), active: v.active !== false, sku: v.sku };
  return {
    label: product.variants.length === 0 ? product.name.en.slice(0, 200) : '',
    unit: product.variants[0]?.unit ?? 'item',
    price: '',
    active: true,
    sku: '',
  };
}

export interface OptionSheetProps {
  product: CatalogProduct;
  /** null = add a new option. */
  variant: Variant | null;
  onClose: () => void;
  onSaved: (variant: Variant) => void;
  /** Re-read the product after a 412; resolves with the fresh copy (or null when it failed). */
  reloadProduct: () => Promise<CatalogProduct | null>;
}

export function OptionSheet({ product, variant, onClose, onSaved, reloadProduct }: OptionSheetProps) {
  const t = useCatalogT();
  const fmt = useFormat();
  const describe = useCatalogError();
  const formId = useId().replace(/:/g, '');
  const { businessId, can } = useBusiness();
  const createKey = useIntentKey();

  const [base, setBase] = useState<Variant | null>(variant);
  const [form, setForm] = useState<Form>(() => formOf(variant, product));
  /** The code was made by the app (not typed): a taken one may be replaced silently. */
  const [skuAuto, setSkuAuto] = useState(variant === null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<ErrKey, string>>>({});
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ text: string; error?: unknown } | null>(null);
  const [priceConflict, setPriceConflict] = useState<Variant | null>(null);
  const [changedNote, setChangedNote] = useState(false);

  const adding = base === null;
  const canWrite = can('products.write');
  const canPrice = can('products.price.write');
  // Editing an existing option always needs products.price.write (PATCH); adding needs products.write.
  const descriptiveEditable = canWrite && (adding || canPrice);
  const priceEditable = adding ? canWrite : canPrice;
  const readOnly = adding ? !canWrite : !canPrice;
  const set = (patch: Partial<Form>) => setForm((f) => ({ ...f, ...patch }));

  const priceMinor = parseAedToMinor(form.price);
  const priceChanged = !adding && priceMinor !== null && base !== null && priceMinor !== base.priceMinor;

  function validate(): number | null {
    const e: Partial<Record<ErrKey, string>> = {};
    if (form.label.trim().length > 200) e.label = t('errors.label');
    const unit = form.unit.trim();
    if (!unit || unit.length > 50) e.unit = t('errors.unit');
    if (priceMinor === null) e.price = t('errors.price');
    const sku = form.sku.trim();
    if ((!adding || !skuAuto) && (!sku || sku.length > 100)) {
      e.sku = t('errors.code');
      setMoreOpen(true);
    }
    setErrors(e);
    return Object.keys(e).length === 0 ? priceMinor : null;
  }

  async function save(version: number | null, price: number) {
    setBusy(true);
    setFailure(null);
    setPriceConflict(null);
    try {
      if (version === null) {
        // Add. An auto code that is already taken is replaced once without asking.
        let sku = form.sku.trim() || autoSku(form.label.trim() || product.name.en);
        for (let attempt = 0; ; attempt++) {
          const body = variantBody({ sku, label: form.label, unit: form.unit, priceMinor: price, active: form.active });
          try {
            const created = await createVariant(businessId, product.id, body, createKey.keyFor(body));
            createKey.reset();
            toast.success(t('option.added'));
            onSaved(created);
            onClose();
            return;
          } catch (err) {
            if (errorCode(err) === 'SKU_ALREADY_EXISTS' && skuAuto && attempt === 0) {
              sku = autoSku(form.label.trim() || product.name.en);
              continue;
            }
            throw err;
          }
        }
      }
      const body = variantBody({ sku: form.sku, label: form.label, unit: form.unit, priceMinor: price, active: form.active });
      const saved = await updateVariant(businessId, base!.id, body, version);
      toast.success(t('option.saved'));
      onSaved(saved);
      onClose();
    } catch (err) {
      if (isConflict(err) && base) {
        const fresh = await reloadProduct();
        const theirs = fresh?.variants.find((v) => v.id === base.id) ?? null;
        if (theirs) {
          // Fields this person did not touch follow the latest version (so a price-only member never sends a stale name).
          setForm((f) => ({
            ...f,
            label: f.label === base.label ? theirs.label : f.label,
            unit: f.unit === base.unit ? theirs.unit : f.unit,
            sku: f.sku === base.sku ? theirs.sku : f.sku,
            active: f.active === (base.active !== false) ? theirs.active !== false : f.active,
            // A price this person did not change follows theirs too (no accidental revert).
            price: parseAedToMinor(f.price) === base.priceMinor ? minorToInput(theirs.priceMinor) : f.price,
          }));
        }
        if (!theirs) {
          setFailure({ text: t('errors.optionChanged') });
        } else if (price !== base.priceMinor && theirs.priceMinor !== base.priceMinor && theirs.priceMinor !== price) {
          setBase(theirs);
          setPriceConflict(theirs);
        } else {
          // Something else changed: keep what was typed on top of the latest version; saving again is the choice.
          setBase(theirs);
          setChangedNote(true);
        }
      } else if (errorCode(err) === 'SKU_ALREADY_EXISTS') {
        setErrors((e) => ({ ...e, sku: t('errors.codeTaken') }));
        setMoreOpen(true);
      } else {
        const fields = fieldErrorsOf(err);
        if (Object.keys(fields).length > 0) {
          setErrors({
            label: fields.label ? t('errors.label') : undefined,
            unit: fields.unit ? t('errors.unit') : undefined,
            price: fields.priceMinor ? t('errors.price') : undefined,
            sku: fields.sku ? t('errors.code') : undefined,
          });
          if (fields.sku) setMoreOpen(true);
        }
        setFailure({ text: describe(err), error: err });
      }
    } finally {
      setBusy(false);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || readOnly) return;
    const price = validate();
    if (price === null) return;
    void save(adding ? null : base!.version, price);
  }

  const unitOptions = UNITS.map((u) => ({ value: u, label: t(`unit.${u}`) }));
  const title = adding ? t('option.addTitle') : readOnly ? t('option.viewTitle') : t('option.editTitle');
  const blockedDescriptive = !adding && base !== null && !canWrite && descriptiveChange(base, form);

  return (
    <Sheet
      open
      onClose={onClose}
      title={title}
      dismissible={!busy}
      footer={
        readOnly ? undefined : (
          <Button type="submit" form={formId} variant="primary" size="l" block loading={busy} disabled={blockedDescriptive}>
            {adding ? t('option.create') : t('option.save')}
          </Button>
        )
      }
    >
      <form id={formId} className={c.sheetForm} onSubmit={submit} noValidate>
        {!adding && readOnly && <Notice tone="info">{t('option.readOnly')}</Notice>}
        {!adding && !readOnly && !canWrite && <Notice tone="info">{t('option.priceOnly')}</Notice>}
        {changedNote && <Notice tone="pending">{t('errors.optionChanged')}</Notice>}

        <Field label={t('option.label')} hint={t('option.labelHint')} error={errors.label} optional>
          <Input
            value={form.label}
            onChange={(e) => set({ label: e.target.value })}
            maxLength={200}
            disabled={!descriptiveEditable}
            autoComplete="off"
            enterKeyHint="next"
            dir="auto"
            data-autofocus={descriptiveEditable && adding ? true : undefined}
          />
        </Field>
        <ChipChoice
          label={t('form.soldBy')}
          options={unitOptions}
          value={form.unit}
          onChange={(unit) => set({ unit })}
          otherChip={t('unit.OTHER')}
          otherLabel={t('form.unitOther')}
          otherMaxLength={50}
          error={errors.unit}
          disabled={!descriptiveEditable}
        />
        <Field label={t('form.price')} error={errors.price} hint={priceChanged && product.status === 'ACTIVE' ? t('option.priceHint') : undefined} required>
          <MoneyInput value={form.price} onChange={(price) => set({ price })} disabled={!priceEditable} data-autofocus={!adding && priceEditable ? true : undefined} />
        </Field>

        {priceConflict && (
          <Notice tone="pending" title={t('option.priceConflict', { price: fmt.money(priceConflict.priceMinor) })}>
            <div className={c.inlineActions}>
              <Button
                variant="secondary"
                size="s"
                onClick={() => {
                  onSaved(priceConflict);
                  onClose();
                }}
              >
                {t('option.keepPrice', { price: fmt.money(priceConflict.priceMinor) })}
              </Button>
              {priceMinor !== null && (
                <Button variant="primary" size="s" loading={busy} onClick={() => void save(priceConflict.version, priceMinor)}>
                  {t('option.setPrice', { price: fmt.money(priceMinor) })}
                </Button>
              )}
            </div>
          </Notice>
        )}

        <Toggle checked={form.active} onChange={(active) => set({ active })} label={t('option.onSale')} description={t('option.onSaleHint')} disabled={!priceEditable} />

        <div className={c.more}>
          <button
            type="button"
            className={c.disclosure}
            aria-expanded={moreOpen}
            onClick={() => {
              if (!moreOpen && adding && !form.sku.trim()) set({ sku: autoSku(form.label.trim() || product.name.en) });
              setMoreOpen((o) => !o);
            }}
          >
            {t('option.more')}
          </button>
          {moreOpen && (
            <Field label={t('option.code')} hint={t('option.codeHint')} error={errors.sku}>
              <Input
                value={form.sku}
                onChange={(e) => {
                  setSkuAuto(false);
                  set({ sku: e.target.value.toUpperCase() });
                }}
                maxLength={100}
                disabled={!descriptiveEditable}
                dir="ltr"
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
              />
            </Field>
          )}
        </div>

        {failure && <ErrorState error={failure.error ?? new Error(failure.text)} title={failure.text} />}
      </form>
    </Sheet>
  );
}
