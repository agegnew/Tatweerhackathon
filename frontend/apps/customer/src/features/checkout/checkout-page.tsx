'use client';

// /checkout: the online order-ahead for one business (FE-028). Nati's three steps (Order, Pay, Collect) and look,
// plus: a freshness check against today's products (changed prices, lower stock and items no longer sold are
// highlighted, never dropped silently), "How you get it" (pickup; delivery only where the branch offers it), an optional
// offer, the structured API errors with line-level fixes, "Change order" (cancel the hold), the expired-hold path,
// and resume after a reload (sessionStorage). Placing an order only prepares and holds it (OrderIntent): the order exists
// once AirPay confirms the payment, and the passport stamp follows when the merchant hands it over.
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { pickText, useDescribeError, useFormat, useLocale, useT, type Locale } from '@liwa/i18n';
import { api, ApiError, type Page } from '@/core/api';
import { cart, useCart, type CartLine } from '@/core/cart';
import { cleanName } from '@/core/format';
import { useOnline } from '@/core/online';
import { photoUrl, productPhoto } from '@/core/photos';
import { useSession } from '@/core/session';
import { ICON_FLIP_RTL, IconAlert, IconBag, IconCheck, IconChevronLeft, IconClose } from '@/core/ui/icons';
import { demoText } from '@/core/demo-text';
import u from '@/core/ui/ui.module.css';
import { useApi } from '@/core/use-api';
// eslint-disable-next-line no-restricted-imports -- the feature index loads its pages, which import back here: a runtime cycle (it once left Ask Liwa showing raw text keys)
import { businessName, type Branch, type Business, type Product } from '@/features/discovery/data';
import { AirPayPanel, type AirPayPhase } from './airpay-panel';
import { checkoutCopy } from './copy';
import {
  checkLine,
  estimateMinor,
  indexProducts,
  issuesFromError,
  missingNotes,
  REORDER_NOTES_KEY,
  type LineCheck,
  type LineIssue,
  type ReorderNote,
  type ReorderNotes,
} from './freshness';
import { FulfillmentChoice, canDeliver, type FulfillmentMode } from './fulfillment-choice';
import { OfferChoice } from './offer-choice';
import { offerSavingMinor } from './offer-estimate';
import { createIntentKey, useStored, writeStored } from './stored';
import { useToast } from './toast';
import type { BranchFulfillment, Checkout, OrderIntent, PublicOffer } from './types';
import c from './checkout.module.css';

/** The held checkout of this tab, so a reload resumes it instead of placing a second order. */
export const CHECKOUT_SESSION_KEY = 'liwa.checkout.v1';
interface SavedCheckout {
  checkoutId: string;
  quoteId: string;
  businessId: string;
}

/** Set when the order starts at home (a sticker on a product): delivery is then the first choice, where the shop offers it. */
const HOME_ORDER_KEY = 'liwa.checkout.home.v1';
export function rememberHomeOrder(): void {
  writeStored('session', HOME_ORDER_KEY, true);
}

type Step = 'review' | 'pay' | 'confirming';

const PHONE = /^\+?[0-9][0-9 ()-]{5,28}$/;

interface Problem {
  text: string;
  action?: 'clear' | 'acceptTotal' | 'withoutOffer' | 'signIn';
}

function Progress({ step, delivering }: { step: Step; delivering: boolean }) {
  const t = useT(checkoutCopy);
  const at = step === 'review' ? 0 : step === 'confirming' ? 2 : 1;
  const steps = [t('steps.order'), t('steps.pay'), delivering ? t('delivery') : t('steps.collect')];
  return (
    <ol className={c.progress} aria-label={t('steps.label')}>
      {steps.map((label, i) => (
        <li key={label} className={i < at ? c.done : i === at ? c.current : undefined} aria-current={i === at ? 'step' : undefined}>
          <span className={c.dot}>{i < at ? <IconCheck size={14} /> : i + 1}</span>
          {label}
        </li>
      ))}
    </ol>
  );
}

function shopName(b: Business | undefined, locale: Locale, fallback: string): string {
  if (!b) return fallback;
  if (locale === 'ar' && typeof b.name === 'object' && b.name.ar) return b.name.ar;
  return businessName(b) || fallback;
}

function productLabel(p: Product | undefined, locale: Locale): string | undefined {
  if (!p) return undefined;
  const picked = pickText(p.name, locale);
  return picked.lang === 'en' ? cleanName(picked.text) : picked.text;
}

export function CheckoutPage() {
  const t = useT(checkoutCopy);
  const f = useFormat();
  const { locale } = useLocale();
  const describe = useDescribeError();
  const router = useRouter();
  const online = useOnline();
  const basket = useCart();
  const { me, checking } = useSession();
  const saved = useStored<SavedCheckout>('session', CHECKOUT_SESSION_KEY);
  const storedNotes = useStored<ReorderNotes>('session', REORDER_NOTES_KEY);
  const { toast, show } = useToast();
  const [placeKey] = useState(createIntentKey);
  const [cancelKey] = useState(createIntentKey);

  const [intent, setIntent] = useState<OrderIntent | null>(null);
  const [ended, setEnded] = useState<'EXPIRED' | 'CANCELLED' | null>(null);
  const [lastQuoteId, setLastQuoteId] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [airPhase, setAirPhase] = useState<AirPayPhase>('ready');
  const [busy, setBusy] = useState<'placing' | 'cancelling' | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [serverIssues, setServerIssues] = useState<Record<string, LineIssue>>({});
  const [fieldErrors, setFieldErrors] = useState<{ phone?: string; address?: string }>({});
  const fromHome = useStored<boolean>('session', HOME_ORDER_KEY) === true;
  const [chosenMode, setMode] = useState<FulfillmentMode | null>(null);
  const mode: FulfillmentMode = chosenMode ?? (fromHome ? 'MERCHANT_DELIVERY' : 'PICKUP');
  const [deliveryRefused, setDeliveryRefused] = useState(false);
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [offerId, setOfferId] = useState<string | null>(null);
  const [offer, setOffer] = useState<PublicOffer | null>(null);

  // Resume a held checkout after a reload (only for the signed-in payer who placed it).
  const resumePath = me && saved && !intent && !ended ? `/checkouts/${encodeURIComponent(saved.checkoutId)}` : null;
  const resume = useApi<{ data: Checkout }>(resumePath);
  const resumed = saved && resume.data?.data.id === saved.checkoutId ? resume.data.data : undefined;
  const resumedLive = resumed && (resumed.status === 'OPEN' || resumed.status === 'PAYMENT_PENDING') ? resumed : undefined;
  const live: Checkout | null = intent?.checkout ?? resumedLive ?? null;
  const quoteId = intent?.quoteId ?? (resumedLive ? saved?.quoteId : undefined) ?? lastQuoteId;
  const paidOnResume = resumed?.status === 'PAID' && !!resumed.orderIds?.length;

  useEffect(() => {
    if (!resumed) return;
    if (resumed.status === 'PAID' && resumed.orderIds?.length) {
      writeStored('session', CHECKOUT_SESSION_KEY, null);
      writeStored('session', REORDER_NOTES_KEY, null);
      router.replace(`/orders/${resumed.orderIds[0]}?placed=1`);
      cart.clear();
    } else if (resumed.status === 'CANCELLED' || resumed.status === 'EXPIRED') {
      writeStored('session', CHECKOUT_SESSION_KEY, null);
    }
  }, [resumed, router]);

  useEffect(() => {
    const err = resume.error;
    if (err instanceof ApiError && (err.status === 404 || err.status === 403 || err.status === 400)) {
      writeStored('session', CHECKOUT_SESSION_KEY, null);
    }
  }, [resume.error]);

  const businessId = basket?.businessId ?? live?.businessId ?? null;
  const bizPath = businessId ? `/businesses/${encodeURIComponent(businessId)}` : null;
  const biz = useApi<{ data: Business }>(bizPath);
  const products = useApi<Page<Product>>(bizPath ? `${bizPath}/products?limit=50` : null);
  const branches = useApi<Page<Branch>>(bizPath ? `${bizPath}/branches` : null);

  const productData = products.data?.data;
  const index = useMemo(() => indexProducts(productData), [productData]);
  const productByVariant = useMemo(() => {
    const map = new Map<string, Product>();
    for (const p of productData ?? []) for (const v of p.variants) map.set(v.id, p);
    return map;
  }, [productData]);

  const notes = useMemo<ReorderNote[]>(
    () => (storedNotes && basket && storedNotes.businessId === basket.businessId ? storedNotes.notes : []),
    [storedNotes, basket],
  );

  const checks = useMemo(() => {
    const map = new Map<string, LineCheck>();
    for (const l of basket?.lines ?? []) map.set(l.variantId, checkLine(l, index, serverIssues[l.variantId], notes));
    return map;
  }, [basket, index, serverIssues, notes]);

  const notInBasket = missingNotes(notes, new Set(basket?.lines.map((l) => l.variantId) ?? []));
  const blocked = [...checks.values()].some((ch) => ch.issue);
  const freshnessPending = !!basket && !products.data && !products.error;

  const business = biz.data?.data;
  const branch = branches.data?.data.find((b) => b.id === (basket?.branchId ?? live?.branchId)) ?? branches.data?.data[0];
  const displayName = shopName(business, locale, basket?.businessName ?? '');
  const branchName = demoText(basket?.branchName ?? branch?.name ?? '', locale);
  // What this branch offers, from its own route. Until it answers (or if it fails) the page offers pickup only.
  const options = useApi<{ data: BranchFulfillment }>(bizPath && branch ? `${bizPath}/branches/${encodeURIComponent(branch.id)}/fulfillment` : null);
  const fulfillment = options.data?.data ?? null;
  const effectiveMode: FulfillmentMode = mode === 'MERCHANT_DELIVERY' && canDeliver(fulfillment) && !deliveryRefused ? mode : 'PICKUP';

  // After a reload the held checkout, not the form, knows it was a delivery.
  const delivering = effectiveMode === 'MERCHANT_DELIVERY' || (live?.money.deliveryMinor ?? 0) > 0;

  const leavingNow = leaving || paidOnResume;
  const step: Step = leavingNow || airPhase === 'confirming' ? 'confirming' : live ? 'pay' : 'review';

  function nameOf(variantId: string | undefined, fallback: string): string {
    return (variantId && productLabel(productByVariant.get(variantId), locale)) || fallback;
  }

  function setLineQuantity(line: CartLine, quantity: number) {
    if (basket) cart.setQuantity(basket, line, quantity);
  }

  function clearHeld() {
    writeStored('session', CHECKOUT_SESSION_KEY, null);
  }

  function finish(paid: Checkout) {
    setLeaving(true);
    clearHeld();
    writeStored('session', HOME_ORDER_KEY, null);
    writeStored('session', REORDER_NOTES_KEY, null);
    router.replace(`/orders/${paid.orderIds?.[0]}?placed=1`);
    cart.clear();
  }

  function backToReview() {
    setIntent(null);
    setEnded(null);
    setAirPhase('ready');
    clearHeld();
    placeKey.reset();
  }

  function onCheckoutChange(next: Checkout) {
    if (next.status === 'EXPIRED' || next.status === 'CANCELLED') {
      setLastQuoteId(quoteId ?? null);
      setIntent(null);
      setEnded(next.status);
      setAirPhase('ready');
      clearHeld();
      placeKey.reset();
      return;
    }
    setIntent({ checkout: next, quoteId: quoteId ?? '', paymentRequired: true });
  }

  function validate(): boolean {
    const errs: { phone?: string; address?: string } = {};
    const p = phone.trim();
    if (effectiveMode === 'MERCHANT_DELIVERY') {
      if (address.trim().length < 5) errs.address = t('errors.address');
      if (!PHONE.test(p)) errs.phone = t('errors.phone');
    } else if (p && !PHONE.test(p)) {
      errs.phone = t('errors.phone');
    }
    setFieldErrors(errs);
    return !errs.phone && !errs.address;
  }

  async function placeOrder(opts: { acceptQuote?: boolean; withoutOffer?: boolean } = {}) {
    if (!basket || busy) return;
    if (!validate()) return;
    const p = phone.trim();
    const offer = opts.withoutOffer ? null : offerId;
    const body = {
      businessId: basket.businessId,
      branchId: basket.branchId,
      lines: basket.lines.map((l) => ({ variantId: l.variantId, quantity: l.quantity })),
      fulfillment:
        effectiveMode === 'MERCHANT_DELIVERY'
          ? { mode: effectiveMode, address: address.trim(), contactPhone: p }
          : p
            ? { mode: effectiveMode, contactPhone: p }
            : { mode: effectiveMode },
      ...(offer ? { offerId: offer } : {}),
      ...(opts.acceptQuote && lastQuoteId ? { acceptedQuoteId: lastQuoteId } : {}),
    };
    setBusy('placing');
    setProblem(null);
    try {
      const res = await api.post<{ data: OrderIntent }>('/orders', body, { idempotencyKey: placeKey.keyFor(body) });
      setIntent(res.data);
      setEnded(null);
      setServerIssues({});
      setLastQuoteId(res.data.quoteId);
      if (opts.withoutOffer) {
        setOfferId(null);
        setOffer(null);
      }
      writeStored<SavedCheckout>('session', CHECKOUT_SESSION_KEY, {
        checkoutId: res.data.checkout.id,
        quoteId: res.data.quoteId,
        businessId: basket.businessId,
      });
    } catch (err) {
      placeFailed(err);
    } finally {
      setBusy(null);
    }
  }

  function placeFailed(err: unknown) {
    if (!(err instanceof ApiError) || err.status === 0 || err.status >= 500) {
      // No definite answer: keep the same key, so trying again can never place two orders.
      setProblem({ text: describe(err)?.title ?? '' });
      return;
    }
    placeKey.reset();
    const detail = err.details[0] ?? {};
    switch (err.code) {
      case 'STOCK_CHANGED':
      case 'VARIANT_UNAVAILABLE':
        setServerIssues((prev) => ({ ...prev, ...issuesFromError(err.code, err.details) }));
        setProblem({ text: err.code === 'STOCK_CHANGED' ? t('errors.stockChanged') : t('errors.variantUnavailable') });
        products.reload();
        return;
      case 'FULFILLMENT_UNAVAILABLE':
        setDeliveryRefused(true);
        setMode('PICKUP');
        setProblem({ text: t('errors.fulfillmentUnavailable', { business: displayName }) });
        return;
      case 'BRANCH_UNAVAILABLE':
        setProblem({ text: t('errors.branchUnavailable') });
        return;
      case 'BUSINESS_NOT_OPERATIONAL':
        setProblem({ text: t('errors.businessNotOperational') });
        return;
      case 'NOT_FOUND':
        setProblem({ text: t('errors.notFound'), action: 'clear' });
        return;
      case 'QUOTE_CHANGED': {
        const from = (detail.accepted as { totalMinor?: number } | undefined)?.totalMinor;
        const to = (detail.current as { totalMinor?: number } | undefined)?.totalMinor;
        setProblem({
          text:
            from !== undefined && to !== undefined
              ? t('errors.quoteChanged', { from: f.money(from), to: f.money(to) })
              : (describe(err)?.title ?? ''),
          action: 'acceptTotal',
        });
        return;
      }
      case 'INELIGIBLE':
        setProblem({ text: locale === 'en' ? err.message : (describe(err)?.title ?? ''), action: 'withoutOffer' });
        return;
      case 'PAYMENT_UNAVAILABLE':
        setProblem({ text: t('errors.paymentUnavailable') });
        return;
      case 'ZERO_TOTAL_USE_REDEMPTION':
        setProblem({ text: t('errors.zeroTotal') });
        return;
      case 'IDEMPOTENCY_CONFLICT':
        setProblem({ text: t('errors.tryAgain') });
        return;
      case 'RATE_LIMITED':
        setProblem({ text: t('errors.rateLimited') });
        return;
      case 'VALIDATION_ERROR': {
        const fields = err.fieldErrors;
        const next: { phone?: string; address?: string } = {};
        if (fields['fulfillment.contactPhone']) next.phone = t('errors.phone');
        if (fields['fulfillment.address']) next.address = t('errors.address');
        if (next.phone || next.address) setFieldErrors(next);
        else setProblem({ text: describe(err)?.title ?? '' });
        return;
      }
    }
    if (err.status === 401) setProblem({ text: t('errors.signInAgain'), action: 'signIn' });
    else setProblem({ text: describe(err)?.title ?? '' });
  }

  async function changeOrder() {
    if (!live || busy) return;
    setBusy('cancelling');
    setProblem(null);
    try {
      await api.post(`/checkouts/${live.id}/cancel`, { reason: 'Customer changed the order' }, { idempotencyKey: cancelKey.keyFor({ id: live.id }) });
      backToReview();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'PAYMENT_UNRESOLVED') setProblem({ text: t('errors.paymentUnresolved') });
      else if (err instanceof ApiError && err.code === 'CHECKOUT_STATE_CONFLICT') backToReview();
      else if (err instanceof ApiError && err.code === 'CHECKOUT_ALREADY_PAID') {
        try {
          const latest = (await api.get<{ data: Checkout }>(`/checkouts/${live.id}`)).data;
          if (latest.orderIds?.length) finish(latest);
        } catch (e) {
          setProblem({ text: describe(e)?.title ?? '' });
        }
      } else setProblem({ text: describe(err)?.title ?? '' });
    } finally {
      setBusy(null);
    }
  }

  function runAction(action: Problem['action']) {
    if (action === 'clear') {
      cart.clear();
      setProblem(null);
    } else if (action === 'acceptTotal') {
      setLastQuoteId(null);
      setEnded(null);
      void placeOrder({ acceptQuote: false });
    } else if (action === 'withoutOffer') {
      void placeOrder({ withoutOffer: true });
    }
  }

  // ---------- Paid: on the way to the order page ----------
  if (leavingNow) {
    return (
      <div className={u.narrow}>
        <Progress step="confirming" delivering={delivering} />
        <p className={u.notice} role="status">
          <span className={c.spinner} aria-hidden="true" />
          {t('confirming')}
        </p>
      </div>
    );
  }

  // ---------- Resuming a held checkout ----------
  if (saved && !intent && !ended && (checking || (resumePath && !resume.data && !resume.error))) {
    return (
      <div className={u.narrow} aria-busy="true">
        <div className={u.skeleton} style={{ height: 36, width: 140 }} />
        <div className={u.skeleton} style={{ height: 220 }} />
        <p className={u.srOnly} role="status">
          {t('ui.loading')}
        </p>
      </div>
    );
  }

  // ---------- Nothing to order ----------
  if ((!basket || basket.lines.length === 0) && !live) {
    return (
      <div className={u.narrow}>
        <div className={c.empty}>
          <span className={c.emptyIcon}>
            <IconBag size={28} />
          </span>
          <h1 className={u.title}>{t('empty.title')}</h1>
          <p className={u.muted}>{t('empty.body')}</p>
          <Link className={u.btn} href="/">
            {t('empty.cta')}
          </Link>
        </div>
      </div>
    );
  }

  const reviewLines = basket?.lines ?? [];
  const listTotal = estimateMinor(reviewLines, checks);
  // The chosen offer counts before "Pay" too (the server confirms it when the order is placed).
  const saving =
    offerId && offer?.id === offerId
      ? offerSavingMinor(offer, reviewLines.map((l) => ({ ...l, unitPriceMinor: checks.get(l.variantId)?.priceMinor ?? l.unitPriceMinor })))
      : 0;
  const deliveryFee = effectiveMode === 'MERCHANT_DELIVERY' ? (fulfillment?.deliveryFeeMinor ?? 0) : 0;
  const estimate = listTotal - saving + deliveryFee;
  const backHref = businessId ? `/businesses/${businessId}` : '/';

  return (
    <div className={u.narrow}>
      <Link href={backHref} className={c.back} aria-label={t('backTo', { business: displayName })}>
        <IconChevronLeft size={18} className={ICON_FLIP_RTL} />
        <span dir="auto">{displayName}</span>
      </Link>
      <div className={u.stack} style={{ gap: '0.25rem' }}>
        <h1 className={u.title}>{live ? t('title.pay') : t('title.review')}</h1>
        <p className={u.muted}>
          {delivering
            ? t('deliveryTo', { business: displayName })
            : t('pickupAt', { business: displayName, branch: branchName })}
        </p>
      </div>

      <Progress step={step} delivering={delivering} />

      {!live && notes.length > 0 && (
        <p className={u.notice} role="status">
          {t('reorderNote')}
        </p>
      )}
      {!live && ended && (
        <p className={u.notice} role="status">
          <IconAlert size={18} />
          {ended === 'EXPIRED' ? t('expired.note') : t('cancelled.note')}
        </p>
      )}
      {problem && (
        <div className={u.error} role="alert">
          <p>{problem.text}</p>
          {problem.action === 'signIn' && (
            <Link className={u.textButton} style={{ color: 'inherit' }} href="/sign-in?next=/checkout">
              {t('ui.signIn')}
            </Link>
          )}
          {problem.action && problem.action !== 'signIn' && (
            <button type="button" className={u.textButton} style={{ color: 'inherit' }} disabled={!!busy} onClick={() => runAction(problem.action)}>
              {problem.action === 'clear' ? t('errors.clearOrder') : problem.action === 'acceptTotal' ? t('errors.acceptNewTotal') : t('errors.withoutOffer')}
            </button>
          )}
        </div>
      )}

      {/* ---------- Items ---------- */}
      <section className={`${u.card} ${u.cardPad}`} aria-labelledby="summary-title" aria-busy={freshnessPending || undefined}>
        <h2 id="summary-title" className={u.srOnly}>
          {live ? t('summary.priced') : t('summary.review')}
        </h2>
        {live ? (
          <ul className={u.lines}>
            {live.lines.map((l) => {
              const name = nameOf(l.variantId, cleanName(l.name));
              return (
                <li key={l.id} className={u.lineItem}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- placeholder photo until merchants upload their own */}
                  <img className={u.thumb} src={photoUrl(productPhoto(cleanName(l.name)), 'sm')} alt="" />
                  <span className={u.stack} style={{ gap: 0 }}>
                    <span style={{ fontWeight: 500 }} dir="auto">
                      {name}
                    </span>
                    <span className={`${u.caption} ${u.muted}`}>{t('quantity', { count: l.quantity })}</span>
                  </span>
                  <span className={u.tabular}>{f.money(l.unitPriceMinor * l.quantity)}</span>
                </li>
              );
            })}
          </ul>
        ) : (
          <ul className={u.lines}>
            {reviewLines.map((l) => {
              const check = checks.get(l.variantId) ?? { priceMinor: l.unitPriceMinor };
              const name = nameOf(l.variantId, l.productName);
              const issue = check.issue;
              return (
                <li key={l.variantId} className={`${c.line} ${issue ? c.lineIssue : ''}`}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- placeholder photo until merchants upload their own */}
                  <img className={u.thumb} src={photoUrl(productPhoto(l.productName), 'sm')} alt="" />
                  <span className={c.lineMain}>
                    <span className={c.lineName} dir="auto">
                      {name}
                    </span>
                    <span className={`${u.caption} ${u.muted}`}>{t('quantity', { count: l.quantity })}</span>
                    {(issue || check.oldPriceMinor !== undefined || check.requested) && (
                      <span className={c.flags}>
                        {check.oldPriceMinor !== undefined && !issue && (
                          <span className={c.flag}>{t('flags.price', { price: f.money(check.oldPriceMinor) })}</span>
                        )}
                        {issue?.kind === 'GONE' && <span className={`${c.flag} ${c.flagWarn}`}>{t('flags.gone')}</span>}
                        {issue?.kind === 'STOCK' && (
                          <span className={`${c.flag} ${c.flagWarn}`}>
                            {issue.available === 0 ? t('flags.soldOut') : t('flags.onlyLeft', { count: issue.available })}
                          </span>
                        )}
                        {issue?.kind === 'STOCK' && issue.available > 0 && (
                          <button
                            type="button"
                            className={c.flagAction}
                            onClick={() => {
                              setLineQuantity(l, issue.available);
                              show(t('toast.updated', { count: issue.available }));
                            }}
                          >
                            {t('flags.use', { count: issue.available })}
                          </button>
                        )}
                        {issue && (issue.kind === 'GONE' || issue.available === 0) && (
                          <button
                            type="button"
                            className={c.flagAction}
                            onClick={() => {
                              setLineQuantity(l, 0);
                              show(t('toast.removed', { name }));
                            }}
                          >
                            {t('flags.remove')}
                          </button>
                        )}
                        {!issue && check.requested ? (
                          <span className={`${u.caption} ${u.muted}`}>{t('flags.fewer', { count: check.requested })}</span>
                        ) : null}
                      </span>
                    )}
                  </span>
                  <span className={c.lineEnd}>
                    <span className={c.lineAmount}>
                      {freshnessPending ? (
                        <span className={u.skeleton} style={{ width: 64, height: 18 }} />
                      ) : (
                        <span className={u.tabular}>{f.money(check.priceMinor * l.quantity)}</span>
                      )}
                      {check.oldPriceMinor !== undefined && !freshnessPending && (
                        <span className={`${c.was} ${u.tabular}`}>{f.money(check.oldPriceMinor * l.quantity)}</span>
                      )}
                    </span>
                    <button
                      type="button"
                      className={c.remove}
                      onClick={() => {
                        setLineQuantity(l, 0);
                        show(t('toast.removed', { name }));
                      }}
                      aria-label={t('removeItem', { name })}
                    >
                      <IconClose size={16} />
                    </button>
                  </span>
                </li>
              );
            })}
            {notInBasket.map((n) => (
              <li key={`note-${n.variantId}`} className={c.goneRow}>
                <IconAlert size={16} />
                <span dir="auto">{n.kind === 'GONE' ? t('flags.goneRow', { name: nameOf(n.variantId, n.name) }) : t('flags.soldOutRow', { name: nameOf(n.variantId, n.name) })}</span>
              </li>
            ))}
          </ul>
        )}

        {live ? (
          <>
            {(live.money.discountMinor > 0 || live.money.deliveryMinor > 0 || live.money.feeMinor > 0) && (
              <div className={c.moneyRows}>
                <span className={c.moneyRow}>
                  <span>{t('items')}</span>
                  <span>{f.money(live.money.subtotalMinor)}</span>
                </span>
                {live.money.discountMinor > 0 && (
                  <span className={c.moneyRow}>
                    <span>{t('offer')}</span>
                    <span>−{f.money(live.money.discountMinor)}</span>
                  </span>
                )}
                {live.money.deliveryMinor > 0 && (
                  <span className={c.moneyRow}>
                    <span>{t('delivery')}</span>
                    <span>{f.money(live.money.deliveryMinor)}</span>
                  </span>
                )}
              </div>
            )}
            <div className={u.total}>
              <span>{t('totalToPay')}</span>
              <span className={u.totalAmount}>{f.money(live.money.totalMinor)}</span>
            </div>
            {live.reservationExpiresAt && step === 'pay' && (
              <span className={u.hint}>{t('holding', { time: f.time(live.reservationExpiresAt) })}</span>
            )}
          </>
        ) : (
          <>
            {(saving > 0 || deliveryFee > 0) && !freshnessPending && (
              <div className={c.moneyRows}>
                <span className={c.moneyRow}>
                  <span>{t('items')}</span>
                  <span>{f.money(listTotal)}</span>
                </span>
                {saving > 0 && (
                  <span className={c.moneyRow}>
                    <span>{t('offer')}</span>
                    <span>−{f.money(saving)}</span>
                  </span>
                )}
                {deliveryFee > 0 && (
                  <span className={c.moneyRow}>
                    <span>{t('delivery')}</span>
                    <span>{f.money(deliveryFee)}</span>
                  </span>
                )}
              </div>
            )}
            <div className={u.total}>
              <span>{t('estimatedTotal')}</span>
              {freshnessPending ? (
                <span className={u.skeleton} style={{ width: 96, height: 24 }} />
              ) : (
                <span className={u.totalAmount}>{f.money(estimate)}</span>
              )}
            </div>
            <span className={u.hint}>
              {freshnessPending ? t('checkingStock') : products.error ? t('checkFailed') : t('confirmsPrice')}
            </span>
          </>
        )}
      </section>

      {/* ---------- Review: sign in, how you get it, offer, place ---------- */}
      {!live &&
        (checking ? (
          <div className={u.skeleton} style={{ height: 200 }} aria-hidden="true" />
        ) : !me ? (
          <section className={`${u.card} ${u.cardPad}`}>
            <p>{t('signIn.body')}</p>
            <Link className={`${u.btn} ${u.btnBlock}`} href="/sign-in?next=/checkout">
              {t('signIn.button')}
            </Link>
          </section>
        ) : (
          <form
            className={u.stack}
            style={{ gap: '1.25rem' }}
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              void placeOrder({ acceptQuote: ended === 'EXPIRED' });
            }}
          >
            <FulfillmentChoice
              branchName={branchName}
              fulfillment={fulfillment}
              deliveryRefused={deliveryRefused}
              mode={effectiveMode}
              onMode={(m) => {
                setMode(m);
                setFieldErrors({});
              }}
              phone={phone}
              onPhone={(v) => {
                setPhone(v);
                if (fieldErrors.phone) setFieldErrors((e) => ({ ...e, phone: undefined }));
              }}
              address={address}
              onAddress={(v) => {
                setAddress(v);
                if (fieldErrors.address) setFieldErrors((e) => ({ ...e, address: undefined }));
              }}
              errors={fieldErrors}
              disabled={busy !== null}
            />
            {basket && <OfferChoice
                businessId={basket.businessId}
                value={offerId}
                onChange={(id, chosen) => {
                  setOfferId(id);
                  setOffer(chosen);
                }}
                disabled={busy !== null}
              />}
            {blocked && !freshnessPending && <p className={u.hint}>{t('resolveFirst')}</p>}
            {!online && (
              <p className={u.notice} role="status">
                {t('ui.reconnectToPay')}
              </p>
            )}
            <div className={c.actionBar}>
              <span className={c.actionBarText}>
                <span className={`${u.caption} ${u.muted}`}>{t('estimatedTotal')}</span>
                <strong className={u.tabular}>{freshnessPending ? '…' : f.money(estimate)}</strong>
              </span>
              <button
                className={u.btn}
                type="submit"
                disabled={busy !== null || blocked || freshnessPending || !online || reviewLines.length === 0}
                aria-busy={busy === 'placing' || undefined}
              >
                {busy === 'placing' ? t('placing') : ended === 'EXPIRED' ? t('expired.again') : t('placeOrder')}
              </button>
            </div>
          </form>
        ))}

      {/* ---------- Pay ---------- */}
      {live && (
        <AirPayPanel
          key={live.id}
          checkout={live}
          payee={displayName}
          onPaid={finish}
          onChange={onCheckoutChange}
          onPhaseChange={setAirPhase}
          secondary={
            <div className={c.secondaryRow}>
              <button type="button" className={u.textButton} disabled={busy !== null} onClick={() => void changeOrder()}>
                {busy === 'cancelling' ? t('changing') : t('changeOrder')}
              </button>
            </div>
          }
        />
      )}
      {toast}
    </div>
  );
}
