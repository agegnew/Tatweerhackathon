'use client';

// /box/[campaignId]: build a Liwa Box, check its price, reserve it and pay (FE-036).
//   choose  → the rule card, the eligible items per shop with instant rule feedback, and "Check price" (sign-in needed)
//   review  → the server's quote (POST /campaigns/{id}/quote): money, pickup or delivery, "Reserve and pay"
//   pay     → the whole box is held (POST /campaigns/{id}/orders, one key per quote) and paid with the AirPay panel
//   paid    → the first part's order gives the box id; the visitor lands on /box/orders/{id}?placed=1
// The server decides everything: its errors are mapped to plain words on the items they concern, and nothing is ever
// replaced or re-priced silently. A held box survives a reload (sessionStorage) and resumes at the payment.
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { use, useEffect, useEffectEvent, useMemo, useState } from 'react';
import { useDescribeError, useFormat, useLocale, useT } from '@liwa/i18n';
import { api, ApiError } from '@/core/api';
import { useOnline } from '@/core/online';
import { useSession } from '@/core/session';
import { ICON_FLIP_RTL, IconChevronLeft } from '@/core/ui/icons';
import u from '@/core/ui/ui.module.css';
import { useApi } from '@/core/use-api';
// eslint-disable-next-line no-restricted-imports -- the feature index loads its pages, which import back here: a runtime cycle (it once left Ask Liwa showing raw text keys)
import { AirPayPanel } from '@/features/checkout/airpay-panel';
// eslint-disable-next-line no-restricted-imports -- the feature index loads its pages, which import back here: a runtime cycle (it once left Ask Liwa showing raw text keys)
import { createIntentKey } from '@/features/checkout/stored';
// eslint-disable-next-line no-restricted-imports -- the feature index loads its pages, which import back here: a runtime cycle (it once left Ask Liwa showing raw text keys)
import type { Checkout, OrderIntent } from '@/features/checkout/types';
import { BoxChoose, RuleCard, type ItemProblem } from './box-choose';
import { BoxReview, needsAcceptance, type QuoteNote } from './box-review';
import { boxCopy } from './copy';
import { campaignShops, useBoxNames } from './data';
import { boxStatus, issueCode, reconcileSelection, selectionItems } from './rules';
import { clearBoxSelection, holdBox, setBoxQuantity, setBoxSelection, useHeldBox, useStoredSelection } from './selection';
import type { BoxQuote, Campaign, EligibleProduct, Selection } from './types';
import b from './box.module.css';

const PHONE = /^\+?[0-9][0-9 ()-]{5,28}$/;
const SELECTION_ITEM_CODES = new Set(['NOT_IN_CAMPAIGN', 'DUPLICATE_ITEM', 'QUANTITY', 'NOT_SELLABLE', 'UNAVAILABLE']);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const str = (v: unknown) => (typeof v === 'string' ? v : undefined);
const num = (v: unknown) => (typeof v === 'number' ? v : undefined);

type Banner = { text: string; tone: 'error' | 'notice'; signIn?: boolean; lines?: string[] };

interface QuoteOptions {
  /** Re-quote against an earlier quote, so the server lists what changed. */
  acceptedQuoteId?: string;
  previousTotal?: number;
  reason?: QuoteNote['reason'];
  /** FULFILLMENT_UNAVAILABLE is retried once with a fresh campaign. */
  retried?: boolean;
  source?: Campaign;
}

export function BoxBuilderPage({ params }: { params: Promise<{ campaignId: string }> }) {
  const { campaignId } = use(params);
  const t = useT(boxCopy);
  const f = useFormat();
  const { locale } = useLocale();
  const describe = useDescribeError();
  const router = useRouter();
  const online = useOnline();
  const { me, checking } = useSession();
  const names = useBoxNames(true);

  const campaignQ = useApi<{ data: Campaign }>(`/campaigns/${encodeURIComponent(campaignId)}`);
  const campaign = campaignQ.data?.data.id === campaignId ? campaignQ.data.data : undefined;

  const stored = useStoredSelection(campaignId);
  const selection: Selection = useMemo(
    () => (campaign && stored ? reconcileSelection(campaign, stored.items).items : (stored?.items ?? {})),
    [campaign, stored],
  );
  const versionChanged = !!campaign && !!stored && stored.version !== campaign.version;

  const [view, setView] = useState<'choose' | 'review'>('choose');
  const [quote, setQuote] = useState<BoxQuote | null>(null);
  const [note, setNote] = useState<QuoteNote | null>(null);
  const [busy, setBusy] = useState<null | 'quote' | 'reserve' | 'release'>(null);
  const [banner, setBanner] = useState<Banner | null>(null);
  const [serverProblems, setServerProblems] = useState<Record<string, ItemProblem>>({});
  const [intent, setIntent] = useState<OrderIntent | null>(null);
  const [finishing, setFinishing] = useState(false);
  const [finishFailed, setFinishFailed] = useState(false);
  const [boxesGone, setBoxesGone] = useState(false);
  const [closedText, setClosedText] = useState<string | null>(null);
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [fieldErrors, setFieldErrors] = useState<{ phone?: string; address?: string }>({});
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [reserveKey] = useState(createIntentKey);
  const [cancelKey] = useState(createIntentKey);

  // A box held earlier in this tab (reload, or back from another page) resumes at the payment.
  const held = useHeldBox(campaignId);
  const resumePath = me && held && !intent && dismissed !== held.checkoutId ? `/checkouts/${held.checkoutId}` : null;
  const resume = useApi<{ data: Checkout }>(resumePath);
  const resumed = resumePath && held && resume.data?.data.id === held.checkoutId ? resume.data.data : undefined;
  const resumedLive = resumed && (resumed.status === 'OPEN' || resumed.status === 'PAYMENT_PENDING') ? resumed : undefined;
  const live = intent?.checkout ?? resumedLive;
  const liveQuoteId = intent?.quoteId ?? held?.quoteId;
  const resuming = (checking && !!held) || (!!resumePath && !resume.data && !resume.error);

  const status = campaign ? boxStatus(campaign, selection) : null;
  const problems: Record<string, ItemProblem> = Object.fromEntries(
    Object.entries({ ...(status?.problems ?? {}), ...serverProblems }).filter(([id]) => (selection[id] ?? 0) > 0),
  );
  const ready = !!status?.ready && Object.keys(problems).length === 0;
  const allTaken = !!campaign && campaign.eligibleProducts.length > 0 && campaign.eligibleProducts.every((p) => p.availableQuantity <= 0);
  const closed = !!campaign && campaign.status !== 'PUBLISHED';
  const locked = !campaign || closed || !!closedText || boxesGone || busy !== null;

  const productName = (p: EligibleProduct | undefined) => (p ? names.product(p.variant.id, p.variant.label) : '');

  // ---------- after payment ----------

  /** Show "Confirming your payment…" and find the box the payment created. */
  function finish(paid: Checkout) {
    setFinishing(true);
    setFinishFailed(false);
    void openPaidBox(paid);
  }

  /** The paid checkout's first part names its box (orderGroupId). Clears the held box and the choices on the way. */
  async function openPaidBox(paid: Checkout) {
    try {
      let orderIds = paid.orderIds;
      for (let i = 0; !orderIds?.length && i < 5; i++) {
        await wait(800);
        orderIds = (await api.get<{ data: Checkout }>(`/checkouts/${paid.id}`)).data.orderIds;
      }
      const first = orderIds?.[0];
      if (!first) throw new Error('No orders on the paid box yet');
      const order = (await api.get<{ data: { orderGroupId?: string | null } }>(`/orders/${first}`)).data;
      setFinishing(true); // keeps "Confirming…" on screen while the held box and the choices are cleared below
      holdBox(campaignId, null);
      clearBoxSelection(campaignId);
      router.replace(order.orderGroupId ? `/box/orders/${order.orderGroupId}?placed=1` : `/orders/${first}?placed=1`);
    } catch {
      setFinishFailed(true);
    }
  }

  const onResumed = useEffectEvent(() => {
    if (!resumed) return;
    if (resumed.status === 'PAID') void openPaidBox(resumed);
    else if (resumed.status === 'CANCELLED' || resumed.status === 'EXPIRED') holdBox(campaignId, null);
  });
  const resumedKey = resumed ? `${resumed.id}:${resumed.status}` : null;
  useEffect(() => {
    if (resumedKey) onResumed();
  }, [resumedKey]);

  const resumeGone = resume.error instanceof ApiError && [400, 403, 404].includes(resume.error.status);
  useEffect(() => {
    if (resumeGone) holdBox(campaignId, null);
  }, [resumeGone, campaignId]);

  // ---------- choose ----------

  function onQuantity(p: EligibleProduct, quantity: number) {
    if (!campaign) return;
    setBoxQuantity(campaignId, campaign.version, selection, p.campaignProductId, Math.max(0, quantity));
    if (serverProblems[p.campaignProductId]) {
      setServerProblems((prev) => {
        const next = { ...prev };
        delete next[p.campaignProductId];
        return next;
      });
    }
    setBanner(null);
  }

  function onSelection(next: Selection) {
    if (!campaign) return;
    setBoxSelection(campaignId, campaign.version, next);
    setServerProblems({});
    setBanner(null);
  }

  // ---------- errors (quote and reserve share most of them) ----------

  /** Maps a quote or reserve error. A follow-up request (re-quote, resume) is returned so the caller stays busy. */
  function failed(err: unknown, phase: 'quote' | 'reserve', opts: QuoteOptions, source: Campaign): Promise<void> | undefined {
    if (!(err instanceof ApiError)) {
      setBanner({ tone: 'error', text: describe(err)?.title ?? '' });
      return;
    }
    const details = err.details;
    const byId = new Map(source.eligibleProducts.map((p) => [p.campaignProductId, p]));
    switch (err.code) {
      case 'BOX_SELECTION_INVALID': {
        const lines: string[] = [];
        const marks: Record<string, ItemProblem> = {};
        for (const d of details) {
          const id = str(d.campaignProductId);
          if (d.code === 'ITEM_COUNT') lines.push(t('quoteErrors.itemCount', { required: num(d.required) ?? source.rules.itemCount, selected: num(d.selected) ?? 0 }));
          else if (d.code === 'DISTINCT_BUSINESSES') {
            lines.push(
              t('quoteErrors.distinct', {
                min: num(d.minimum) ?? source.rules.minimumDistinctBusinesses,
                max: num(d.maximum) ?? source.rules.maximumDistinctBusinesses,
                selected: num(d.selected) ?? 0,
              }),
            );
          } else if (d.code === 'MAX_PER_BOX' && id) {
            const max = num(d.maximum) ?? 1;
            marks[id] = max <= 1 ? { kind: 'ONE_PER_BOX' } : { kind: 'MAX_PER_BOX', max };
          } else if (d.code === 'MAXIMUM_PER_SKU') {
            const p = source.eligibleProducts.find((e) => e.variant.id === str(d.variantId));
            lines.push(t('quoteErrors.maxPerSku', { name: productName(p), max: num(d.maximum) ?? source.rules.maximumPerSku }));
          } else if (typeof d.code === 'string' && SELECTION_ITEM_CODES.has(d.code) && id) marks[id] = { kind: 'GONE' };
        }
        if (Object.values(marks).some((m) => m.kind === 'GONE')) {
          lines.push(t('quoteErrors.notInBox'));
          campaignQ.reload();
        }
        setServerProblems(marks);
        setBanner({ tone: 'error', text: lines[0] ?? t('bar.fixMarked'), lines: lines.slice(1) });
        setView('choose');
        return;
      }
      case 'STOCK_CHANGED': {
        const marks: Record<string, ItemProblem> = {};
        let first: string | undefined;
        for (const d of details) {
          const available = num(d.available) ?? 0;
          const id = str(d.campaignProductId);
          const variantId = str(d.variantId);
          const affected = id ? [byId.get(id)] : source.eligibleProducts.filter((p) => p.variant.id === variantId);
          for (const p of affected) {
            if (!p || (selection[p.campaignProductId] ?? 0) === 0) continue;
            marks[p.campaignProductId] = available <= 0 ? { kind: 'SOLD_OUT' } : { kind: 'STOCK_LIMIT', available };
            first ??=
              available <= 0
                ? t('quoteErrors.soldOutNamed', { name: productName(p) })
                : t('quoteErrors.onlyLeftNamed', { name: productName(p), count: available });
          }
        }
        setServerProblems(marks);
        setBanner({ tone: 'error', text: first ?? t('quoteErrors.stock') });
        campaignQ.reload();
        setView('choose');
        return;
      }
      case 'CAMPAIGN_SOLD_OUT':
        setBoxesGone(true);
        setView('choose');
        return;
      case 'FUNDING_EXHAUSTED':
        setBanner({ tone: 'error', text: t('quoteErrors.funding') });
        setView('choose');
        return;
      case 'VERSION_CONFLICT':
        campaignQ.reload();
        setQuote(null);
        setNote(null);
        setBanner({ tone: 'notice', text: t('quoteErrors.termsUpdated') });
        setView('choose');
        return;
      case 'CAMPAIGN_UNAVAILABLE': {
        const reason = str(details[0]?.reason) ?? str(details[0]?.status);
        setClosedText(
          reason === 'PAUSED'
            ? t('quoteErrors.paused')
            : reason === 'NOT_STARTED' && source.startsAt
              ? t('quoteErrors.notStarted', { date: f.dateTime(source.startsAt) })
              : t('quoteErrors.closed'),
        );
        campaignQ.reload();
        setView('choose');
        return;
      }
      case 'FULFILLMENT_UNAVAILABLE':
        // Always sent from the campaign, so the plan changed under us: re-read it (also for the screen) and retry once.
        if (!opts.retried && phase === 'quote') {
          campaignQ.reload();
          return api
            .get<{ data: Campaign }>(`/campaigns/${source.id}`)
            .then((fresh) => checkPrice({ ...opts, retried: true, source: fresh.data }))
            .catch((e: unknown) => setBanner({ tone: 'error', text: describe(e)?.title ?? '' }));
        }
        break;
      case 'NOT_FOUND':
        // "Quote not found" (an old or someone else's quote): price the box afresh. A 404 on a fresh quote means the
        // box itself is gone.
        if (phase === 'reserve' || opts.acceptedQuoteId) return checkPrice({ ...opts, acceptedQuoteId: undefined });
        campaignQ.reload();
        setBanner({ tone: 'error', text: t('state.notFound') });
        return;
      case 'VALIDATION_ERROR': {
        const fields = err.fieldErrors;
        const next: { phone?: string; address?: string } = {};
        if (fields.contactPhone) next.phone = t('quoteErrors.phone');
        if (fields.address) next.address = t('quoteErrors.address');
        if (next.phone || next.address) {
          setFieldErrors(next);
          return;
        }
        break;
      }
      case 'QUOTE_EXPIRED':
        return checkPrice({ acceptedQuoteId: quote?.quoteId, previousTotal: quote?.money.totalMinor, reason: 'expired' });
      case 'QUOTE_ALREADY_USED':
        return resumeUsed(str(details[0]?.checkoutId));
      case 'QUOTE_STALE':
      case 'QUOTE_MISMATCH':
      case 'QUOTE_INVALID':
        return checkPrice({ acceptedQuoteId: quote?.quoteId, previousTotal: quote?.money.totalMinor, reason: 'stale' });
      case 'RESERVATION_RELEASED':
        return checkPrice({ acceptedQuoteId: quote?.quoteId, previousTotal: quote?.money.totalMinor, reason: 'released' });
      case 'PAYMENT_UNAVAILABLE':
        setBanner({ tone: 'error', text: t('quoteErrors.paymentUnavailable') });
        return;
    }
    if (err.status === 401) setBanner({ tone: 'error', text: t('quoteErrors.signInAgain'), signIn: true });
    else if (err.status === 429) setBanner({ tone: 'error', text: t('quoteErrors.rateLimited') });
    else setBanner({ tone: 'error', text: describe(err)?.title ?? err.message });
  }

  // ---------- check price (quote) ----------

  async function checkPrice(opts: QuoteOptions = {}) {
    const source = opts.source ?? campaign;
    if (!source) return;
    setBusy('quote');
    setBanner(null);
    const body = {
      campaignVersion: source.version,
      items: selectionItems(selection),
      fulfillmentMode: source.fulfillmentPlan.mode,
      ...(opts.acceptedQuoteId ? { acceptedQuoteId: opts.acceptedQuoteId } : {}),
    };
    try {
      const q = (await api.post<{ data: BoxQuote }>(`/campaigns/${source.id}/quote`, body)).data;
      setQuote(q);
      setServerProblems({});
      setFieldErrors({});
      setNote(
        opts.acceptedQuoteId || opts.reason
          ? { reason: opts.reason, codes: q.issues.map(issueCode).filter(Boolean), from: opts.previousTotal, to: q.money.totalMinor, accepted: false }
          : null,
      );
      setView('review');
    } catch (err) {
      await failed(err, 'quote', opts, source);
    } finally {
      setBusy(null);
    }
  }

  // ---------- reserve (hold the whole box) ----------

  async function resumeUsed(checkoutId: string | undefined) {
    if (!checkoutId) {
      void checkPrice({ acceptedQuoteId: quote?.quoteId, previousTotal: quote?.money.totalMinor, reason: 'stale' });
      return;
    }
    try {
      const latest = (await api.get<{ data: Checkout }>(`/checkouts/${checkoutId}`)).data;
      if (latest.status === 'PAID') {
        finish(latest);
      } else if (latest.status === 'OPEN' || latest.status === 'PAYMENT_PENDING') {
        holdBox(campaignId, { checkoutId: latest.id, quoteId: quote?.quoteId ?? '' });
        setIntent({ checkout: latest, quoteId: quote?.quoteId ?? '', paymentRequired: true });
      } else {
        void checkPrice({ acceptedQuoteId: quote?.quoteId, previousTotal: quote?.money.totalMinor, reason: 'released' });
      }
    } catch (err) {
      setBanner({ tone: 'error', text: describe(err)?.title ?? '' });
    }
  }

  async function reserve() {
    if (!campaign || !quote) return;
    const mode = campaign.fulfillmentPlan.mode;
    const delivery = mode !== 'HUB_PICKUP';
    const contactPhone = phone.trim();
    const errs: { phone?: string; address?: string } = {};
    if ((delivery || contactPhone) && !PHONE.test(contactPhone)) errs.phone = t('quoteErrors.phone');
    if (delivery && address.trim().length < 5) errs.address = t('quoteErrors.address');
    setFieldErrors(errs);
    if (errs.phone || errs.address) return;
    const body = {
      campaignVersion: quote.campaignVersion,
      items: selectionItems(Object.fromEntries(quote.lines.map((l) => [l.id, l.quantity]))),
      fulfillmentMode: mode,
      acceptedQuoteId: quote.quoteId,
      ...(contactPhone ? { contactPhone } : {}),
      ...(delivery ? { address: address.trim() } : {}),
    };
    setBusy('reserve');
    setBanner(null);
    try {
      const res = (await api.post<{ data: OrderIntent }>(`/campaigns/${campaign.id}/orders`, body, { idempotencyKey: reserveKey.keyFor(body) })).data;
      holdBox(campaignId, { checkoutId: res.checkout.id, quoteId: res.quoteId });
      setIntent(res);
    } catch (err) {
      // A definite "no" frees the key; a lost answer keeps it, so the retry replays instead of holding twice.
      if (err instanceof ApiError && err.status >= 400 && err.status < 500) reserveKey.reset();
      await failed(err, 'reserve', {}, campaign);
    } finally {
      setBusy(null);
    }
  }

  // ---------- pay ----------

  function released(checkoutId: string) {
    holdBox(campaignId, null);
    setIntent(null);
    setDismissed(checkoutId);
    setQuote(null);
    setNote(null);
    setView('choose');
    campaignQ.reload();
  }

  function onPaymentChange(next: Checkout) {
    if (next.status === 'EXPIRED' || next.status === 'CANCELLED') {
      holdBox(campaignId, null);
      setIntent(null);
      setDismissed(next.id);
      campaignQ.reload();
      void checkPrice({ acceptedQuoteId: liveQuoteId, previousTotal: next.money.totalMinor, reason: 'released' });
      return;
    }
    setIntent({ checkout: next, quoteId: liveQuoteId ?? '', paymentRequired: true });
  }

  async function changeItems() {
    if (!live) return;
    setBusy('release');
    setBanner(null);
    try {
      await api.post(`/checkouts/${live.id}/cancel`, { reason: 'Customer changed the box' }, { idempotencyKey: cancelKey.keyFor({ id: live.id }) });
      cancelKey.reset();
      released(live.id);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'PAYMENT_UNRESOLVED') {
        setBanner({ tone: 'error', text: t('pay.unresolved') });
        return;
      }
      if (err instanceof ApiError && (err.code === 'CHECKOUT_STATE_CONFLICT' || err.code === 'CHECKOUT_ALREADY_PAID')) {
        try {
          const latest = (await api.get<{ data: Checkout }>(`/checkouts/${live.id}`)).data;
          if (latest.status === 'PAID') {
            finish(latest);
            return;
          }
          if (latest.status === 'CANCELLED' || latest.status === 'EXPIRED') {
            released(live.id);
            return;
          }
          setIntent({ checkout: latest, quoteId: liveQuoteId ?? '', paymentRequired: true });
        } catch {
          // fall through to the message below
        }
      }
      setBanner({ tone: 'error', text: describe(err)?.title ?? '' });
    } finally {
      setBusy(null);
    }
  }

  // ---------- render ----------

  const back = (
    <Link href="/box" className={b.back}>
      <IconChevronLeft size={18} className={ICON_FLIP_RTL} />
      {t('back.boxes')}
    </Link>
  );

  if (finishing || resumed?.status === 'PAID') {
    return (
      <div className={b.page}>
        {finishFailed ? (
          <div className={`${u.card} ${u.cardPad} ${u.stack}`} role="alert">
            <p>{t('pay.paidButLost')}</p>
            <Link className={`${u.btn} ${u.btnBlock}`} href="/orders">
              {t('pay.openOrders')}
            </Link>
          </div>
        ) : (
          <p className={b.waiting} role="status">
            <span className={b.spinner} aria-hidden="true" />
            {t('pay.confirming')}
          </p>
        )}
      </div>
    );
  }

  if (campaignQ.error) {
    const gone = campaignQ.error instanceof ApiError && (campaignQ.error.status === 404 || campaignQ.error.status === 400);
    return (
      <div className={b.page}>
        {back}
        <div className={`${u.card} ${u.cardPad} ${u.stack}`} role={gone ? undefined : 'alert'}>
          <p>{gone ? t('state.notFound') : t('state.loadFailed')}</p>
          {gone ? (
            <Link className={`${u.btn} ${u.btnSecondary}`} href="/box" style={{ justifySelf: 'start' }}>
              {t('state.seeBoxes')}
            </Link>
          ) : (
            <button type="button" className={`${u.btn} ${u.btnSecondary}`} style={{ justifySelf: 'start' }} onClick={campaignQ.reload}>
              {t('ui.retry')}
            </button>
          )}
        </div>
      </div>
    );
  }

  if (!campaign || !status || resuming) {
    return (
      <div className={b.page} aria-busy="true">
        {back}
        <div className={u.skeleton} style={{ height: 40, width: '70%', borderRadius: 12 }} />
        <div className={u.skeleton} style={{ height: 220, borderRadius: 24 }} />
        <div className={b.grid}>
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className={u.skeleton} style={{ aspectRatio: '1', borderRadius: 20 }} />
          ))}
        </div>
        <p className={u.srOnly} role="status">
          {t('ui.loading')}
        </p>
      </div>
    );
  }

  const nameEn = campaign.name.en ?? '';
  const nameAr = campaign.name.ar ?? '';
  const title = locale === 'ar' && nameAr ? nameAr : nameEn || nameAr;
  const step = live ? 'pay' : view === 'review' && quote ? 'review' : 'choose';
  const checkPriceHint = `box-guidance-${campaign.id}`;

  const statusBanners = (
    <>
      {closed && (
        <p className={u.error} role="status">
          {campaign.status === 'PAUSED' ? t('state.paused') : t('state.closed')}
        </p>
      )}
      {!closed && closedText && (
        <p className={u.error} role="status">
          {closedText}
        </p>
      )}
      {boxesGone && (
        <p className={u.error} role="status">
          {t('state.boxesGone')}
        </p>
      )}
      {!closed && !boxesGone && allTaken && step === 'choose' && (
        <p className={u.notice} role="status">
          {t('state.allTaken')}
        </p>
      )}
      {versionChanged && step === 'choose' && (
        <p className={u.notice} role="status">
          {t('state.versionNotice')}
        </p>
      )}
      {banner && (
        <div className={banner.tone === 'error' ? u.error : u.notice} role="alert" style={{ display: 'grid', gap: '0.35rem' }}>
          <span>{banner.text}</span>
          {banner.lines?.map((line) => (
            <span key={line}>{line}</span>
          ))}
          {banner.signIn && (
            <Link className={u.textButton} style={{ color: 'inherit', justifySelf: 'start' }} href={`/sign-in?next=${encodeURIComponent(`/box/${campaignId}`)}`}>
              {t('ui.signIn')}
            </Link>
          )}
        </div>
      )}
    </>
  );

  return (
    <div className={b.page}>
      {back}
      <div className={b.heading}>
        <h1 className={u.display} dir="auto">
          {title}
        </h1>
        {locale === 'en' && nameAr && (
          <span className={`${u.arabic} ${b.arabicName}`} lang="ar">
            {nameAr}
          </span>
        )}
      </div>

      {step === 'choose' && (
        <>
          <BoxChoose
            intro={
              <>
                <RuleCard campaign={campaign} />
                {statusBanners}
              </>
            }
            campaign={campaign}
            selection={selection}
            status={status}
            names={names}
            problems={problems}
            locked={locked}
            onQuantity={onQuantity}
            onSelection={onSelection}
            ready={ready}
            guidanceId={checkPriceHint}
            action={
              !checking && !me ? (
                <Link className={`${u.btn} ${b.barButton}`} href={`/sign-in?next=${encodeURIComponent(`/box/${campaignId}`)}`}>
                  {t('bar.signIn')}
                </Link>
              ) : (
                <button
                  type="button"
                  className={`${u.btn} ${b.barButton}`}
                  disabled={!ready || locked || checking}
                  aria-describedby={checkPriceHint}
                  aria-busy={busy === 'quote' || undefined}
                  onClick={() => void checkPrice()}
                >
                  {busy === 'quote' ? t('bar.checking') : t('bar.check')}
                </button>
              )
            }
          />
        </>
      )}

      {step === 'review' && quote && (
        <>
          {statusBanners}
          <BoxReview
            campaign={campaign}
            quote={quote}
            names={names}
            note={note}
            onAccept={() => setNote((n) => (n ? { ...n, accepted: true } : n))}
            onChangeItems={() => {
              setView('choose');
              setNote(null);
              setBanner(null);
            }}
            phone={phone}
            onPhone={(v) => {
              setPhone(v);
              setFieldErrors((e) => ({ ...e, phone: undefined }));
            }}
            address={address}
            onAddress={(v) => {
              setAddress(v);
              setFieldErrors((e) => ({ ...e, address: undefined }));
            }}
            errors={fieldErrors}
            busy={busy !== null}
            online={online}
            onReserve={() => {
              if (!needsAcceptance(note)) void reserve();
            }}
          />
        </>
      )}

      {step === 'pay' && live && (
        <>
          <section className={`${u.card} ${u.cardPad} ${u.stack}`} aria-labelledby="box-pay-title">
            <h2 id="box-pay-title" className={u.h2}>
              {t('pay.title')}
            </h2>
            <p className={`${u.small} ${u.muted}`}>
              {t('review.summary', {
                count: live.lines.reduce((n, l) => n + l.quantity, 0),
                shops: new Set(live.lines.map((l) => l.businessId).filter(Boolean)).size || campaignShops(campaign).length,
              })}
            </p>
            <div className={b.total}>
              <span>{t('review.total')}</span>
              <span className={b.totalAmount}>{f.money(live.money.totalMinor)}</span>
            </div>
          </section>
          {statusBanners}
          <AirPayPanel
            key={live.id}
            checkout={live}
            payee={t('pay.payee')}
            onPaid={finish}
            onChange={onPaymentChange}
            secondary={
              <button type="button" className={u.textButton} style={{ minHeight: 44 }} disabled={busy !== null} onClick={() => void changeItems()}>
                {busy === 'release' ? t('pay.releasing') : t('pay.changeItems')}
              </button>
            }
          />
        </>
      )}
    </div>
  );
}
