'use client';

// The commitment form (biz-money §2.2.1, FE-035): the merchant picks items from its own catalog, a location, the
// units it commits, what it receives per item and the max per box, sees what it could receive, then accepts the
// exact version (number + fingerprint) in a confirm sheet. The admin can never do this for the merchant.
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { pickText, useFormat, useLocale, useT } from '@liwa/i18n';
import { Button, Checkbox, ConfirmSheet, ErrorState, Field, Input, Notice, Select, cx } from '@liwa/ui';
import { IconPlus, IconTrash } from '@liwa/ui/icons';
import { filsToInput } from '@liwa/utils';
import { errorCode, isApiError, useIntentKey } from '@/core/api';
import { useBusiness } from '@/core/business';
import p from '@/core/page.module.css';
import { SimBadge, type Participation, type ParticipationDetail } from '@/features/money';
import { REFETCH_CODES, acceptTerms, useAnswerErrorText } from './answers';
import {
  draftExposure,
  parsePayout,
  parseWhole,
  rowErrorsFromServer,
  validateCommitment,
  type CommitRow,
  type RowError,
  type RowErrors,
} from './commitment';
import { campCopy } from './copy';
import { NumberField } from './number-field';
import { BlockHead } from './terms-blocks';
import type { Catalog } from './use-participation';
import s from './campaigns.module.css';

const ROW_ERROR_CODES = new Set(['VALIDATION_ERROR', 'INVALID_CAMPAIGN_PRODUCT', 'ALLOCATION_BELOW_OBLIGATIONS']);

export interface CommitmentFormProps {
  detail: ParticipationDetail;
  catalog: Catalog;
  /** accept (INVITED), acceptNew (PROPOSED), update (ACCEPTED, not live yet). */
  mode: 'accept' | 'acceptNew' | 'update';
  /** Decline / Cancel changes, next to the primary action. */
  secondary?: ReactNode;
  /** Blocks shown after the summary and before the sticky action bar (the rules and funding blocks). */
  after?: ReactNode;
  /** Why the primary action can't run now (offline, not verified). */
  blockedReason?: string | null;
  onAccepted: (participation: Participation) => void;
  /** Terms changed / newer version / already answered: the page re-reads or moves on. */
  onStateError: (err: unknown) => void;
}

let rowSeq = 0;
const newKey = (variantId: string) => `${variantId}#${++rowSeq}`;

export function CommitmentForm({ detail, catalog, mode, secondary, after, blockedReason, onAccepted, onStateError }: CommitmentFormProps) {
  const t = useT(campCopy);
  const fmt = useFormat();
  const { locale } = useLocale();
  const biz = useBusiness();
  const answerText = useAnswerErrorText();
  const intent = useIntentKey();
  const listRef = useRef<HTMLUListElement>(null);

  const { participation, campaignTerms: terms } = detail;
  const rules = terms.rules;
  const maximumPerSku = rules?.maximumPerSku ?? 1;
  const activeBranches = useMemo(() => biz.branches.filter((b) => b.status === 'ACTIVE'), [biz.branches]);
  const defaultBranch = activeBranches.find((b) => b.id === biz.activeBranchId)?.id ?? activeBranches[0]?.id ?? '';
  const businessName = pickText(biz.business.name, locale).text;

  // Rows: every item on sale; pre-filled from the current commitment (PROPOSED / ACCEPTED), matched by variant + location.
  const [rows, setRows] = useState<CommitRow[]>(() => {
    const out: CommitRow[] = [];
    const prefilled = participation.products;
    const known = new Set(catalog.items.map((i) => i.variantId));
    for (const item of catalog.items) {
      const mine = prefilled.filter((x) => x.variantId === item.variantId);
      if (mine.length === 0) {
        out.push({ key: newKey(item.variantId), variantId: item.variantId, included: false, branchId: defaultBranch, units: '', payout: '', maxPerBox: 1 });
      } else {
        for (const x of mine) {
          out.push({
            key: newKey(x.variantId),
            variantId: x.variantId,
            included: true,
            branchId: x.branchId,
            units: String(x.allocatedQuantity),
            payout: filsToInput(x.payoutPerUnitMinor),
            maxPerBox: Math.min(x.maxPerBox, Math.max(1, maximumPerSku)),
          });
        }
      }
    }
    // A committed item that is no longer on sale stays visible (the server would refuse it; the merchant unticks it).
    for (const x of prefilled) {
      if (known.has(x.variantId)) continue;
      out.push({
        key: newKey(x.variantId),
        variantId: x.variantId,
        included: true,
        branchId: x.branchId,
        units: String(x.allocatedQuantity),
        payout: filsToInput(x.payoutPerUnitMinor),
        maxPerBox: x.maxPerBox,
      });
    }
    return out;
  });
  const [errors, setErrors] = useState<Record<string, RowErrors>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [allowed, setAllowed] = useState(false);
  const [sheetError, setSheetError] = useState<unknown>(null);

  // The terms the merchant started from; if a refetch brings different ones, say so (consent is to what is on screen).
  const [startedHash] = useState(participation.termsHash);
  const termsChanged = participation.termsHash !== startedHash;

  const boxCap = (maxPerBox: number) => (rules ? rules.maxBoxes * maxPerBox : null);
  const stockOf = (variantId: string, branchId: string) => (catalog.stockKnown ? (catalog.stock.get(`${variantId}:${branchId}`) ?? 0) : null);
  const branchName = (id: string) => activeBranches.find((b) => b.id === id)?.name ?? biz.branches.find((b) => b.id === id)?.name ?? '';
  const itemText = (variantId: string) => {
    const item = catalog.byVariant.get(variantId);
    if (item) return t('form.itemLabel', { name: pickText(item.productName, locale).text, label: item.label });
    return terms.eligibleProducts?.find((e) => e.variant.id === variantId)?.variant.label ?? t('detail.unknownItem');
  };

  const update = (key: string, patch: Partial<CommitRow>) => {
    setRows((list) => list.map((r) => (r.key === key ? { ...r, ...patch } : r)));
    setErrors((e) => {
      if (!e[key]) return e;
      const next = { ...e };
      delete next[key];
      return next;
    });
    setFormError(null);
  };

  const toggle = (row: CommitRow, on: boolean) => {
    if (!on) return update(row.key, { included: false });
    const cap = boxCap(row.maxPerBox) ?? 10;
    const stock = stockOf(row.variantId, row.branchId || defaultBranch);
    const units = row.units || String(Math.max(1, Math.min(cap, stock ?? cap)));
    update(row.key, { included: true, units, branchId: row.branchId || defaultBranch });
  };

  const addLocation = (row: CommitRow) => {
    const used = new Set(rows.filter((r) => r.variantId === row.variantId).map((r) => r.branchId));
    const branch = activeBranches.find((b) => !used.has(b.id))?.id ?? '';
    setRows((list) => {
      const i = list.findIndex((r) => r.key === row.key);
      const next = list.slice();
      next.splice(i + 1, 0, { ...row, key: newKey(row.variantId), branchId: branch, included: true });
      return next;
    });
  };

  const removeRow = (row: CommitRow) => setRows((list) => list.filter((r) => r.key !== row.key));

  const exposure = draftExposure(rows, rules);

  const focusFirstError = () => {
    requestAnimationFrame(() => {
      const el = listRef.current?.querySelector<HTMLElement>('[aria-invalid="true"], [data-row-error="true"] input');
      el?.focus({ preventScroll: false });
      el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    });
  };

  const validation = () => validateCommitment(rows, maximumPerSku);

  function review() {
    const v = validation();
    if (v.formError) {
      setErrors({});
      setFormError(t('form.errors.none'));
      return;
    }
    if (!v.products) {
      setErrors(v.errors);
      setFormError(t('form.errors.fix'));
      focusFirstError();
      return;
    }
    setErrors({});
    setFormError(null);
    setSheetError(null);
    setAllowed(false);
    setConfirmOpen(true);
  }

  async function submit() {
    const v = validation();
    if (!v.products) return;
    const body = { campaignVersion: participation.campaignVersion, termsHash: participation.termsHash ?? '', products: v.products };
    setSheetError(null);
    try {
      const saved = await acceptTerms(biz.businessId, participation.id, body, intent.keyFor(body));
      intent.reset();
      setConfirmOpen(false);
      onAccepted(saved);
    } catch (err) {
      const code = errorCode(err) ?? '';
      if (ROW_ERROR_CODES.has(code) && isApiError(err)) {
        const rowErrors = rowErrorsFromServer(code, err.details, rows, v.rowKeys);
        if (Object.keys(rowErrors).length > 0) {
          setErrors(rowErrors);
          setFormError(t('form.errors.fix'));
          setConfirmOpen(false);
          focusFirstError();
          return;
        }
      }
      if (REFETCH_CODES.has(code) || code === 'CAMPAIGN_VERSION_STALE') {
        setConfirmOpen(false);
        setFormError(answerText(err));
        onStateError(err);
        return;
      }
      setSheetError(err);
    }
  }

  const rowErrorText = (e: RowError | undefined): string | undefined => {
    if (!e) return undefined;
    switch (e.code) {
      case 'branch':
        return activeBranches.length === 0 ? t('form.noBranch') : t('form.errors.branch');
      case 'units':
        return t('form.errors.units');
      case 'payout':
        return t('form.errors.payout');
      case 'maxPerBox':
        return t('form.errors.maxPerBox', { max: e.vars?.max ?? maximumPerSku });
      case 'duplicate':
        return t('form.errors.duplicate');
      case 'below':
        return t('form.errors.below', { n: e.vars?.n ?? 0 });
      case 'belowUnknown':
        return t('form.errors.belowUnknown');
      case 'MAX_PER_BOX_ABOVE_RULE':
        return t('form.errors.MAX_PER_BOX_ABOVE_RULE', { max: e.vars?.max ?? maximumPerSku });
      case 'UNKNOWN_VARIANT':
      case 'VARIANT_NOT_SELLABLE':
      case 'NO_REFERENCE_PRICE':
      case 'UNKNOWN_BRANCH':
      case 'BRANCH_NOT_ACTIVE':
        return t(`form.errors.${e.code}`);
      default:
        return t('form.errors.fix');
    }
  };

  const primaryLabel =
    mode === 'accept'
      ? t('action.accept', { n: participation.campaignVersion })
      : mode === 'acceptNew'
        ? t('action.acceptNew', { n: participation.campaignVersion })
        : t('action.save', { n: participation.campaignVersion });

  const confirmLines = (validation().products ?? []).map((x) =>
    t('confirm.line', {
      name: itemText(x.variantId),
      units: fmt.number(x.allocatedQuantity),
      payout: fmt.money(x.payoutPerUnitMinor),
      max: x.maxPerBox,
    }),
  );
  const sheetErrorText = sheetError ? answerText(sheetError) : null;

  return (
    // display: contents, so the sticky bar's containing block is the whole page (visible from the top), not this form.
    <div className={s.contents} data-action-bar="">
      <section className={s.block} aria-describedby="commit-intro">
        <BlockHead n={3}>{t('detail.s3')}</BlockHead>
        <p id="commit-intro" className={s.productMeta}>
          {t('form.intro')}
        </p>
        {termsChanged && <Notice tone="pending">{t('form.termsChanged')}</Notice>}
        {formError && (
          <Notice tone="danger" live>
            {formError}
          </Notice>
        )}
        {catalog.items.length === 0 && rows.length === 0 ? (
          <Notice tone="info">{t('form.noCatalog')}</Notice>
        ) : (
          <ul className={s.formRows} ref={listRef}>
            {rows.map((row) => {
              const item = catalog.byVariant.get(row.variantId);
              const e = errors[row.key] ?? {};
              const hasError = Object.keys(e).length > 0;
              const name = itemText(row.variantId);
              const price = item?.priceMinor ?? 0;
              const payoutFils = parsePayout(row.payout);
              const cap = boxCap(row.maxPerBox);
              const stock = row.branchId ? stockOf(row.variantId, row.branchId) : null;
              const siblings = rows.filter((r) => r.variantId === row.variantId);
              const canAddLocation = row.included && activeBranches.length > siblings.length;
              const isExtra = siblings.length > 1 && siblings[0].key !== row.key;
              return (
                <li key={row.key} className={cx(s.formRow, row.included && s.formRowOn, hasError && s.formRowError)} data-row-error={hasError || undefined}>
                  <Checkbox
                    checked={row.included}
                    onChange={(ev) => toggle(row, ev.currentTarget.checked)}
                    label={<span dir="auto">{name}</span>}
                    description={
                      <>
                        {item ? (
                          <>
                            {t('form.sku', { sku: '' })}
                            <bdi dir="ltr">{item.sku}</bdi> · {t('detail.shopPrice', { price: fmt.money(item.priceMinor) })}
                          </>
                        ) : (
                          t('form.errors.VARIANT_NOT_SELLABLE')
                        )}
                        {isExtra && row.branchId ? ` · ${branchName(row.branchId)}` : ''}
                      </>
                    }
                  />
                  {e.row && <p className={s.rowError}>{rowErrorText(e.row)}</p>}
                  {row.included && (
                    <div className={s.formFields}>
                      {activeBranches.length > 1 ? (
                        <Field label={t('form.location')} error={rowErrorText(e.branch)} required>
                          <Select
                            value={row.branchId}
                            onChange={(ev) => update(row.key, { branchId: ev.target.value })}
                            placeholder=""
                            options={activeBranches.map((b) => ({ value: b.id, label: b.name }))}
                          />
                        </Field>
                      ) : (
                        <div>
                          <p className={s.productMeta}>{t('form.location')}</p>
                          <p className={s.fixed}>{activeBranches[0]?.name ?? '—'}</p>
                          {e.branch && <p className={s.rowError}>{rowErrorText(e.branch)}</p>}
                        </div>
                      )}

                      <Field
                        label={t('form.units')}
                        error={rowErrorText(e.units)}
                        hint={
                          <>
                            {stock !== null && row.branchId ? `${t('form.inStock', { branch: branchName(row.branchId), n: fmt.number(stock) })} ` : ''}
                            {cap !== null ? t('form.boxCap', { n: fmt.number(cap) }) : ''}
                          </>
                        }
                        required
                      >
                        <NumberField value={row.units} onChange={(v) => update(row.key, { units: v })} min={1} max={1_000_000} name={name} />
                      </Field>

                      <Field
                        label={t('form.payout')}
                        error={rowErrorText(e.payout)}
                        hint={
                          price > 0
                            ? payoutFils !== null
                              ? t('form.payoutHint', { price: fmt.money(price), pct: fmt.percent(payoutFils / price) })
                              : t('form.payoutHintNoPct', { price: fmt.money(price) })
                            : undefined
                        }
                        required
                      >
                        <Input
                          inputMode="decimal"
                          autoComplete="off"
                          enterKeyHint="next"
                          startAdornment="AED"
                          dir="ltr"
                          placeholder="0.00"
                          value={row.payout}
                          onChange={(ev) => update(row.key, { payout: ev.target.value.slice(0, 16) })}
                        />
                      </Field>
                      {payoutFils === 0 && <p className={`${s.warn} ${s.formWide}`}>{t('form.payoutZero')}</p>}
                      {payoutFils !== null && price > 0 && payoutFils > price && <p className={`${s.info} ${s.formWide}`}>{t('form.payoutAbove')}</p>}

                      {maximumPerSku <= 1 ? (
                        <div>
                          <p className={s.productMeta}>{t('form.maxPerBox')}</p>
                          <p className={s.fixed}>{t('form.onePerBox')}</p>
                          {e.maxPerBox && <p className={s.rowError}>{rowErrorText(e.maxPerBox)}</p>}
                        </div>
                      ) : (
                        <Field label={t('form.maxPerBox')} error={rowErrorText(e.maxPerBox)} required>
                          <NumberField
                            value={String(row.maxPerBox)}
                            onChange={(v) => update(row.key, { maxPerBox: Math.min(maximumPerSku, Math.max(1, parseWhole(v) ?? 1)) })}
                            min={1}
                            max={Math.min(50, maximumPerSku)}
                            name={name}
                          />
                        </Field>
                      )}

                      <p className={`${s.productMeta} ${s.formWide}`}>{t('form.capNote')}</p>

                      {(canAddLocation || isExtra) && (
                        <div className={`${p.actions} ${s.formWide}`}>
                          {canAddLocation && (
                            <Button variant="ghost" size="s" iconStart={<IconPlus size={16} />} onClick={() => addLocation(row)}>
                              {t('form.addLocation')}
                            </Button>
                          )}
                          {isExtra && (
                            <Button variant="ghost" size="s" iconStart={<IconTrash size={16} />} onClick={() => removeRow(row)}>
                              {t('form.removeRow')}
                            </Button>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className={s.summary} aria-live="polite">
        <p className={s.summaryHead}>
          <span>{t('form.summaryTitle')}</span>
          <SimBadge size="s" />
        </p>
        <p>{t('form.summaryLine', { products: fmt.number(exposure.products), units: fmt.number(exposure.units) })}</p>
        <p className={s.big}>{t('form.summaryAll', { amount: fmt.money(exposure.allMinor) })}</p>
        {rules && <p>{t('form.summaryRealistic', { count: rules.maxBoxes, amount: fmt.money(exposure.realisticMinor) })}</p>}
        <p className={s.productMeta}>{t('form.beforeRefunds')}</p>
      </section>

      {after}

      <div className={p.actionBar}>
        <div className={s.bar}>
          {blockedReason && <p className={s.barNote}>{blockedReason}</p>}
          <div className={s.barButtons}>
            {secondary}
            <Button variant="primary" size="l" className={s.barPrimary} disabled={!!blockedReason} onClick={review}>
              {primaryLabel}
            </Button>
          </div>
        </div>
      </div>

      <ConfirmSheet
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title={t('confirm.title')}
        body={t('confirm.body', {
          n: participation.campaignVersion,
          hash: (participation.termsHash ?? '').slice(0, 8),
          name: pickText(terms.name, locale).text,
          business: businessName,
        })}
        effects={confirmLines}
        confirmLabel={t('confirm.confirm')}
        confirmDisabled={!allowed}
        onConfirm={submit}
        error={sheetError ? <ErrorState error={sheetError} title={sheetErrorText ?? undefined} /> : undefined}
      >
        <Checkbox checked={allowed} onChange={(ev) => setAllowed(ev.currentTarget.checked)} label={t('confirm.check', { business: businessName })} />
      </ConfirmSheet>
    </div>
  );
}
