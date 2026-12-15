'use client';

// Writing help (biz-catalog §2.7, FE-044): shows the saved facts the assistant will use, a style and an optional
// note, then POST content-drafts → an editable draft. "Use this text" only fills the description field; saving stays
// the merchant's own Save tap (never auto-saved or published). 503 AI_DRAFTS_UNAVAILABLE hides writing help for the
// session; a busy answer or a 45 s timeout keeps the same Idempotency-Key for "Try again".
import { useId, useRef, useState } from 'react';
import { Button, Field, Notice, Sheet, Textarea, toast } from '@liwa/ui';
import { IconSparkle } from '@liwa/ui/icons';
import { errorCode, isAbortError, isApiError, useIntentKey } from '@/core/api';
import { useBusiness } from '@/core/business';
import { markAiDraftsOff } from './ai-availability';
import { createAiDraft } from './catalog-api';
import { useCatalogError, useCatalogT, useCategoryText, useUnitText } from './labels';
import { activeVariants, type CatalogProduct } from './model';
import c from './catalog.module.css';

type Style = 'short' | 'friendly' | 'formal';
const STYLES: readonly Style[] = ['short', 'friendly', 'formal'];
const STYLE_INSTRUCTIONS: Record<Style, string> = {
  short: 'Keep it to one or two short sentences.',
  friendly: 'Use a warm, friendly tone.',
  formal: 'Use a clear, formal tone.',
};
const NOTE_MAX = 300;

export interface AiDraftSheetProps {
  /** The SAVED product (what the server sends to the assistant). */
  product: CatalogProduct;
  locale: 'en' | 'ar';
  onClose: () => void;
  onUse: (text: string) => void;
}

export function AiDraftSheet({ product, locale, onClose, onUse }: AiDraftSheetProps) {
  const t = useCatalogT();
  const categoryText = useCategoryText();
  const unitText = useUnitText();
  const describe = useCatalogError();
  const noteId = useId().replace(/:/g, '');
  const { businessId } = useBusiness();
  const intent = useIntentKey();
  const controller = useRef<AbortController | null>(null);

  const [style, setStyle] = useState<Style | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  async function write() {
    if (busy) return;
    const parts = [style ? STYLE_INSTRUCTIONS[style] : '', note.trim()].filter(Boolean);
    const body = { productId: product.id, targetLocale: locale, ...(parts.length ? { instructions: parts.join(' ') } : {}) };
    setBusy(true);
    setProblem(null);
    const ctl = new AbortController();
    controller.current = ctl;
    try {
      const result = await createAiDraft(businessId, body, intent.keyFor(body), ctl.signal);
      // A new tap of "Try again" after a good answer asks for a new draft (new key).
      intent.reset();
      const text = result.text.trim();
      if (!text) setProblem(t('ai.emptyDraft'));
      else setDraft(text);
    } catch (err) {
      if (isAbortError(err)) return;
      const code = errorCode(err);
      if (code === 'AI_DRAFTS_UNAVAILABLE') {
        markAiDraftsOff();
        toast.info(t('ai.off'));
        onClose();
        return;
      }
      if (code === 'AI_DRAFT_UNAVAILABLE' || code === 'TIMEOUT') {
        setProblem(t('ai.busy')); // same key on retry
        return;
      }
      if (code === 'AI_DRAFT_DECLINED') setProblem(t('ai.declined'));
      else setProblem(isApiError(err) && err.status === 0 ? t('errors.offline') : describe(err));
      if (code !== 'RATE_LIMITED' && !(isApiError(err) && err.status === 0)) intent.reset();
    } finally {
      if (controller.current === ctl) controller.current = null;
      setBusy(false);
    }
  }

  function close() {
    controller.current?.abort();
    onClose();
  }

  const options = activeVariants(product)
    .map((v) => `${v.label.trim() || product.name.en} · ${unitText(v.unit)}`)
    .join('; ');
  const none = <span className={c.factNone}>{t('ai.factNone')}</span>;

  return (
    <Sheet
      open
      onClose={close}
      title={locale === 'ar' ? t('ai.titleAr') : t('ai.titleEn')}
      size="m"
      dismissible={!busy}
      footer={
        draft === null ? (
          <Button variant="primary" size="l" block loading={busy} loadingLabel={t('ai.writing')} iconStart={<IconSparkle size={18} />} onClick={() => void write()}>
            {t('ai.write')}
          </Button>
        ) : (
          <div className={c.sheetActions}>
            <Button variant="primary" size="l" block disabled={!draft.trim() || busy} onClick={() => onUse(draft.trim())}>
              {t('ai.use')}
            </Button>
            <div className={c.sheetActionsRow}>
              <Button variant="secondary" loading={busy} loadingLabel={t('ai.writing')} onClick={() => void write()}>
                {t('ai.retry')}
              </Button>
              <Button variant="ghost" onClick={close} disabled={busy}>
                {t('ai.discard')}
              </Button>
            </div>
          </div>
        )
      }
    >
      <div className={c.sheetForm}>
        <section className={c.facts} aria-label={t('ai.uses')}>
          <p className={c.factsTitle}>{t('ai.uses')}</p>
          <dl className={c.factList}>
            <div>
              <dt>{t('ai.factName')}</dt>
              <dd>
                <bdi lang="en">{product.name.en}</bdi>
                {product.name.ar ? (
                  <>
                    {' / '}
                    <bdi lang="ar">{product.name.ar}</bdi>
                  </>
                ) : null}
              </dd>
            </div>
            <div>
              <dt>{t('ai.factCategory')}</dt>
              <dd>{categoryText(product.category)}</dd>
            </div>
            <div>
              <dt>{t('ai.factOptions')}</dt>
              <dd dir="auto">{options || none}</dd>
            </div>
            <div>
              <dt>{t('ai.factDescEn')}</dt>
              <dd lang="en" dir="ltr" className={c.factText}>
                {product.description?.en?.trim() || none}
              </dd>
            </div>
            {locale === 'en' && product.description?.ar?.trim() && (
              <div>
                <dt>{t('ai.factDescAr')}</dt>
                <dd lang="ar" dir="rtl" className={c.factText}>
                  {product.description.ar}
                </dd>
              </div>
            )}
          </dl>
        </section>

        {draft === null ? (
          <>
            <div className={c.chipField}>
              <span id={`${noteId}-style`} className={c.chipLegend}>
                {t('ai.style')}
              </span>
              <div role="group" aria-labelledby={`${noteId}-style`} className={c.chips}>
                {STYLES.map((s) => (
                  <button key={s} type="button" className={c.chip} aria-pressed={style === s} disabled={busy} onClick={() => setStyle(style === s ? null : s)}>
                    {t(`ai.styles.${s}`)}
                  </button>
                ))}
              </div>
            </div>
            <Field label={t('ai.note')} hint={t('ai.noteHint')} optional>
              <Textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={NOTE_MAX} showCount rows={2} disabled={busy} dir="auto" />
            </Field>
          </>
        ) : (
          <>
            <Field label={t('ai.result')}>
              <Textarea
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                rows={6}
                maxLength={5000}
                lang={locale}
                dir={locale === 'ar' ? 'rtl' : 'ltr'}
                disabled={busy}
                data-autofocus
              />
            </Field>
            <Notice tone="pending">{t('ai.check')}</Notice>
          </>
        )}

        {problem && (
          <Notice tone="danger" live>
            {problem}
          </Notice>
        )}
      </div>
    </Sheet>
  );
}
