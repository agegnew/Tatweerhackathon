'use client';

// "Add product" (biz-catalog §2.2): the fastest path to a sellable item from a phone at the stall. Name, category,
// price and unit (plus starting stock with inventory.adjust), then "Save as draft" runs:
//   1. POST products {name, category, status: DRAFT}          (Idempotency-Key per body: a retry replays)
//   2. POST variants {sku, label = English name, price, unit}  (409 SKU taken → one new code, silently)
//   3. POST inventory/adjustments +n "Opening stock"           (only when n > 0)
// and opens the editor. If step 2 or 3 fails, the product already exists as a private draft: the editor opens with
// a note saying what to add, so nothing typed is lost.
import { useRouter } from 'next/navigation';
import { useId, useState, type FormEvent } from 'react';
import { Button, ErrorState, Field, Input, Sheet, toast } from '@liwa/ui';
import { errorCode, fieldErrorsOf, isApiError, newIdempotencyKey, useIntentKey } from '@/core/api';
import { useBusiness } from '@/core/business';
import { adjustStock, createProduct, createVariant } from './catalog-api';
import { OPENING_STOCK_REASON, PRODUCT_CATEGORIES, UNITS } from './copy';
import { ChipChoice, CountInput, MoneyInput, QuickPicker } from './fields';
import { useCatalogT } from './labels';
import { autoSku, parseAedToMinor, parseCount, variantBody } from './model';
import c from './catalog.module.css';

type ErrKey = 'nameEn' | 'nameAr' | 'category' | 'price' | 'unit' | 'stock';

interface Form {
  nameEn: string;
  nameAr: string;
  category: string;
  price: string;
  unit: string;
  stock: string;
  branchId: string;
}

export function AddProductSheet({ onClose }: { onClose: () => void }) {
  const t = useCatalogT();
  const router = useRouter();
  const formId = useId().replace(/:/g, '');
  const { businessId, branches, can, activeBranchId } = useBusiness();
  const productKey = useIntentKey();
  const stockBranches = can('inventory.adjust') ? branches.filter((b) => b.status !== 'CLOSED') : [];
  const canStock = stockBranches.length > 0;

  const [form, setForm] = useState<Form>({
    nameEn: '',
    nameAr: '',
    category: '',
    price: '',
    unit: 'item',
    stock: '',
    branchId: (stockBranches.find((b) => b.id === activeBranchId) ?? stockBranches[0])?.id ?? '',
  });
  const [errors, setErrors] = useState<Partial<Record<ErrKey, string>>>({});
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const set = (patch: Partial<Form>) => setForm((f) => ({ ...f, ...patch }));

  function validate(): { priceMinor: number; stock: number } | null {
    const e: Partial<Record<ErrKey, string>> = {};
    const nameEn = form.nameEn.trim();
    if (!nameEn || nameEn.length > 200) e.nameEn = t('errors.nameEn');
    const category = form.category.trim();
    if (!category) e.category = t('errors.category');
    else if (category.length > 100) e.category = t('errors.categoryOther');
    const priceMinor = parseAedToMinor(form.price);
    if (priceMinor === null) e.price = t('errors.price');
    const unit = form.unit.trim();
    if (!unit || unit.length > 50) e.unit = t('errors.unit');
    const stock = canStock && form.stock.trim() ? parseCount(form.stock, 0, 1_000_000) : 0;
    if (stock === null) e.stock = t('errors.stock');
    setErrors(e);
    return Object.keys(e).length === 0 && priceMinor !== null && stock !== null ? { priceMinor, stock } : null;
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const ok = validate();
    if (!ok) return;
    setBusy(true);
    setFailure(null);

    // 1. The product (private draft). Same body → same key, so a retry after a timeout replays.
    const nameEn = form.nameEn.trim();
    const nameAr = form.nameAr.trim();
    const productBody = { name: nameAr ? { en: nameEn, ar: nameAr } : { en: nameEn }, category: form.category.trim(), status: 'DRAFT' };
    let productId: string;
    try {
      productId = (await createProduct(businessId, productBody, productKey.keyFor(productBody))).id;
    } catch (err) {
      const fields = fieldErrorsOf(err);
      if (Object.keys(fields).length > 0) {
        setErrors({
          nameEn: fields['name.en'] ? t('errors.nameEn') : undefined,
          nameAr: fields['name.ar'] ? t('errors.label') : undefined,
          category: fields.category ? t('errors.categoryOther') : undefined,
        });
      }
      setFailure(err);
      setBusy(false);
      return;
    }
    productKey.reset();

    // 2. Its first option, named like the product (the storefront hides a label already in the name).
    let setup: 'price' | 'stock' | null = null;
    let variantId: string | null = null;
    for (let attempt = 0; attempt < 2 && !variantId; attempt++) {
      try {
        const body = variantBody({ sku: autoSku(nameEn), label: nameEn.slice(0, 200), unit: form.unit.trim(), priceMinor: ok.priceMinor, active: true });
        variantId = (await createVariant(businessId, productId, body, newIdempotencyKey())).id;
      } catch (err) {
        if (!(isApiError(err) && errorCode(err) === 'SKU_ALREADY_EXISTS')) break;
      }
    }
    if (!variantId) setup = 'price';

    // 3. Opening stock at the chosen location.
    if (variantId && ok.stock > 0 && form.branchId) {
      try {
        await adjustStock(businessId, { variantId, branchId: form.branchId, quantityDelta: ok.stock, reason: OPENING_STOCK_REASON }, newIdempotencyKey());
      } catch {
        setup = 'stock';
      }
    }

    if (!setup) toast.success(t('addSheet.saved'));
    router.push(`/${businessId}/catalog/${productId}${setup ? `?setup=${setup}` : ''}`);
  }

  const categoryOptions = PRODUCT_CATEGORIES.map((code) => ({ value: code, label: t(`category.${code}`) }));
  const unitOptions = UNITS.map((u) => ({ value: u, label: t(`unit.${u}`) }));

  return (
    <Sheet
      open
      onClose={onClose}
      title={t('addSheet.title')}
      description={t('addSheet.description')}
      dismissible={!busy}
      footer={
        <Button type="submit" form={formId} variant="primary" size="l" block loading={busy} loadingLabel={t('addSheet.saving')}>
          {t('addSheet.save')}
        </Button>
      }
    >
      <form id={formId} className={c.sheetForm} onSubmit={(e) => void submit(e)} noValidate>
        <Field label={t('form.nameEn')} hint={t('form.nameEnHint')} error={errors.nameEn} required>
          <Input
            value={form.nameEn}
            onChange={(e) => set({ nameEn: e.target.value })}
            maxLength={200}
            lang="en"
            dir="ltr"
            autoComplete="off"
            autoCapitalize="sentences"
            enterKeyHint="next"
            data-autofocus
          />
        </Field>
        <Field label={t('form.nameAr')} hint={form.nameAr.trim() ? undefined : t('form.nameArEmpty')} error={errors.nameAr} optional>
          <Input value={form.nameAr} onChange={(e) => set({ nameAr: e.target.value })} maxLength={200} lang="ar" dir="rtl" autoComplete="off" enterKeyHint="next" />
        </Field>
        <ChipChoice
          label={t('form.category')}
          options={categoryOptions}
          value={form.category}
          onChange={(category) => set({ category })}
          otherChip={t('category.OTHER')}
          otherLabel={t('form.categoryOther')}
          otherMaxLength={100}
          error={errors.category}
        />
        <Field label={t('form.price')} error={errors.price} hint={errors.price ? undefined : t('form.priceHint')} required>
          <MoneyInput value={form.price} onChange={(price) => set({ price })} />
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
        />
        {canStock && (
          <>
            <Field label={t('form.startStock')} hint={t('form.startStockHint')} error={errors.stock} optional>
              <CountInput value={form.stock} onChange={(stock) => set({ stock })} maxLength={7} enterKeyHint="done" placeholder="0" />
            </Field>
            {stockBranches.length > 1 && (
              <QuickPicker
                label={t('form.stall')}
                value={form.branchId}
                onChange={(branchId) => set({ branchId })}
                options={stockBranches.map((b) => ({ value: b.id, label: b.name }))}
              />
            )}
          </>
        )}
        {failure !== null && <ErrorState error={failure} fieldErrorsShown />}
      </form>
    </Sheet>
  );
}
