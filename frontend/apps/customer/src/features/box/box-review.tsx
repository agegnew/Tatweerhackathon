'use client';

// The "review" step of the Liwa Box: the server's priced box (quote), grouped by shop, the money as the server
// computed it, how the box reaches the visitor, contact fields for delivery modes, and "Reserve and pay".
// Any change since an earlier price check is spelled out and must be accepted before reserving (nothing silent).
import { useId } from 'react';
import { useFormat, useLocale, useT } from '@liwa/i18n';
import u from '@/core/ui/ui.module.css';
import { boxCopy, type BoxT } from './copy';
import { pickupText, type BoxNames } from './data';
import type { BoxQuote, Campaign } from './types';
import b from './box.module.css';

/** What a re-quote found, compared with the earlier price check. */
export interface QuoteNote {
  /** Why the price was checked again. */
  reason?: 'expired' | 'stale' | 'released';
  /** Codes of the re-quote `issues` (PRICE_CHANGED, SELECTION_CHANGED, TERMS_CHANGED). */
  codes: string[];
  from?: number;
  to: number;
  accepted: boolean;
}

export function needsAcceptance(note: QuoteNote | null): boolean {
  return !!note && !note.accepted && (note.codes.length > 0 || note.reason === 'stale');
}

function NoteText({ note, t, money }: { note: QuoteNote; t: BoxT; money: (minor: number) => string }) {
  const lines: string[] = [];
  if (note.reason === 'stale') lines.push(t('quoteErrors.boxChanged'));
  if (note.reason === 'released') lines.push(t('review.holdEnded'));
  if (note.codes.length === 0) lines.push(t('review.stillSame', { total: money(note.to) }));
  for (const code of note.codes) {
    if (code === 'PRICE_CHANGED') {
      lines.push(note.from !== undefined && note.from !== note.to ? t('review.priceChanged', { from: money(note.from), to: money(note.to) }) : t('review.priceChangedPlain'));
    } else if (code === 'SELECTION_CHANGED') lines.push(t('review.selectionChanged'));
    else if (code === 'TERMS_CHANGED') lines.push(t('review.termsChanged'));
  }
  if (note.accepted) lines.push(t('review.accepted'));
  return (
    <>
      {lines.map((line) => (
        <span key={line}>{line}</span>
      ))}
    </>
  );
}

export interface BoxReviewProps {
  campaign: Campaign;
  quote: BoxQuote;
  names: BoxNames;
  note: QuoteNote | null;
  onAccept: () => void;
  onChangeItems: () => void;
  phone: string;
  onPhone: (value: string) => void;
  address: string;
  onAddress: (value: string) => void;
  errors: { phone?: string; address?: string };
  busy: boolean;
  online: boolean;
  onReserve: () => void;
}

export function BoxReview(props: BoxReviewProps) {
  const { campaign, quote, names, note, onAccept, onChangeItems, phone, onPhone, address, onAddress, errors, busy, online, onReserve } = props;
  const t = useT(boxCopy);
  const f = useFormat();
  const id = useId().replace(/:/g, '');
  const plan = campaign.fulfillmentPlan;
  const delivery = plan.mode !== 'HUB_PICKUP';
  const shops: string[] = [];
  for (const line of quote.lines) if (!shops.includes(line.businessId)) shops.push(line.businessId);
  const count = quote.lines.reduce((n, l) => n + l.quantity, 0);
  const mustAccept = needsAcceptance(note);
  const blocked = busy || !online || mustAccept;
  const { locale } = useLocale();
  const operator = pickupText(plan.operatorName, locale);

  return (
    <>
      <section className={`${u.card} ${u.cardPad} ${u.stack}`} aria-labelledby={`${id}-title`}>
        <div className={u.spread}>
          <div>
            <h2 id={`${id}-title`} className={u.h2}>
              {t('review.title')}
            </h2>
            <p className={`${u.small} ${u.muted}`}>{t('review.summary', { count, shops: shops.length })}</p>
          </div>
          <button type="button" className={u.textButton} onClick={onChangeItems} disabled={busy} style={{ minHeight: 44 }}>
            {t('review.changeItems')}
          </button>
        </div>

        {shops.map((shop) => (
          <div key={shop} className={b.group}>
            <span className={b.groupHead} dir="auto">
              {names.shop(shop)}
            </span>
            {quote.lines
              .filter((l) => l.businessId === shop)
              .map((l) => (
                <div key={l.id} className={b.reviewLine}>
                  <span dir="auto">{names.product(l.variantId, l.name)}</span>
                  <span className={u.tabular}>{t('review.quantity', { count: l.quantity })}</span>
                </div>
              ))}
          </div>
        ))}

        <div className={b.moneyRows}>
          <div className={b.moneyRow}>
            <span>{t('review.shopPrices')}</span>
            <span>{f.money(quote.money.subtotalMinor)}</span>
          </div>
          {quote.money.discountMinor > 0 && (
            <div className={`${b.moneyRow} ${b.saving}`}>
              <span>{t('review.saving')}</span>
              <span>−{f.money(quote.money.discountMinor)}</span>
            </div>
          )}
          <div className={b.moneyRow}>
            <span>{delivery ? t('review.delivery') : t('review.pickup')}</span>
            <span>{quote.money.deliveryMinor > 0 ? f.money(quote.money.deliveryMinor) : t('review.free')}</span>
          </div>
          {quote.money.feeMinor > 0 && (
            <div className={b.moneyRow}>
              <span>{t('review.fee')}</span>
              <span>{f.money(quote.money.feeMinor)}</span>
            </div>
          )}
        </div>
        <div className={b.total}>
          <span>{t('review.total')}</span>
          <span className={b.totalAmount}>{f.money(quote.money.totalMinor)}</span>
        </div>
        <p className={`${u.caption} ${u.muted}`}>{t('review.heldUntil', { time: f.time(quote.expiresAt) })}</p>
      </section>

      {note && (
        <div className={mustAccept ? u.error : u.notice} role="status" style={{ display: 'grid', gap: '0.5rem' }}>
          <NoteText note={note} t={t} money={f.money} />
          {mustAccept && (
            <button type="button" className={`${u.btn} ${u.btnSecondary} ${u.btnSmall}`} style={{ justifySelf: 'start', minHeight: 44 }} onClick={onAccept}>
              {t('review.acceptNew')}
            </button>
          )}
        </div>
      )}

      <section className={`${u.card} ${u.cardPad} ${u.stack}`} aria-labelledby={`${id}-how`}>
        <div className={u.spread} style={{ alignItems: 'flex-start' }}>
          <h2 id={`${id}-how`} className={u.h3}>
            {delivery ? t('review.delivery') : t('review.pickup')}
          </h2>
          {plan.isSimulated && <span className={b.simPill}>{t('rule.simulated')}</span>}
        </div>
        {operator && (
          <p dir="auto">{delivery ? t('rule.deliveredBy', { operator }) : t('rule.collectAt', { operator })}</p>
        )}
        {plan.customerInstructions && (
          <p className={`${u.small} ${u.muted}`} dir="auto">
            {pickupText(plan.customerInstructions, locale)}
          </p>
        )}
        <label className={u.field}>
          <span className={u.label}>{delivery ? t('review.phoneRequired') : t('review.phoneOptional')}</span>
          <input
            className={u.input}
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            enterKeyHint={delivery ? 'next' : 'done'}
            dir="ltr"
            placeholder="05X XXX XXXX"
            required={delivery}
            value={phone}
            maxLength={30}
            aria-invalid={errors.phone ? true : undefined}
            aria-describedby={`${id}-phone-hint`}
            onChange={(e) => onPhone(e.target.value)}
          />
          <span id={`${id}-phone-hint`} className={errors.phone ? b.fieldError : u.hint}>
            {errors.phone ?? t('review.phoneHint')}
          </span>
        </label>
        {delivery && (
          <label className={u.field}>
            <span className={u.label}>{t('review.address')}</span>
            <textarea
              className={`${u.input} ${b.textarea}`}
              autoComplete="street-address"
              enterKeyHint="done"
              required
              maxLength={2000}
              value={address}
              aria-invalid={errors.address ? true : undefined}
              aria-describedby={errors.address ? `${id}-address-error` : undefined}
              onChange={(e) => onAddress(e.target.value)}
            />
            {errors.address && (
              <span id={`${id}-address-error`} className={b.fieldError}>
                {errors.address}
              </span>
            )}
          </label>
        )}
      </section>

      <p className={`${u.small} ${u.muted}`}>{t('review.reserveNote')}</p>
      {!online && (
        <p className={u.notice} role="status">
          {t('ui.reconnectToPay')}
        </p>
      )}

      <div className={b.bar}>
        <button type="button" className={`${u.btn} ${b.barButton} ${b.barFull}`} disabled={blocked} aria-busy={busy || undefined} onClick={onReserve}>
          {busy ? t('review.reserving') : t('review.reserve', { amount: f.money(quote.money.totalMinor) })}
        </button>
      </div>
    </>
  );
}
