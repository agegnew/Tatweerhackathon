'use client';

// Conflict review (biz-catalog §4.5): the product was saved on another device while this form was being edited and
// both sides changed the same field(s). For each such field: "Theirs: … / Yours: …" as a radio choice (default:
// yours), then "Save my choices" re-PATCHes with the latest version. Never resolved without a choice.
import { useId, useState } from 'react';
import { Button, Sheet } from '@liwa/ui';
import { useCatalogT, useCategoryText, type CatalogKey } from './labels';
import type { DetailField, DetailsForm } from './model';
import c from './catalog.module.css';

const FIELD_LABEL: Record<DetailField, CatalogKey> = {
  nameEn: 'form.nameEn',
  nameAr: 'form.nameAr',
  category: 'form.category',
  descEn: 'form.descEn',
  descAr: 'form.descAr',
};
const LANG: Partial<Record<DetailField, 'en' | 'ar'>> = { nameEn: 'en', descEn: 'en', nameAr: 'ar', descAr: 'ar' };

export type ConflictChoice = Partial<Record<DetailField, 'theirs' | 'mine'>>;

export interface ConflictReviewProps {
  fields: readonly DetailField[];
  theirs: DetailsForm;
  mine: DetailsForm;
  busy: boolean;
  error?: string | null;
  onClose: () => void;
  onResolve: (choice: ConflictChoice) => void;
}

export function ConflictReview({ fields, theirs, mine, busy, error, onClose, onResolve }: ConflictReviewProps) {
  const t = useCatalogT();
  const categoryText = useCategoryText();
  const id = useId().replace(/:/g, '');
  const [choice, setChoice] = useState<ConflictChoice>(() => Object.fromEntries(fields.map((f) => [f, 'mine'])) as ConflictChoice);

  const show = (f: DetailField, form: DetailsForm) => {
    const v = form[f].trim();
    if (!v) return <span className={c.factNone}>{t('conflict.empty')}</span>;
    return f === 'category' ? categoryText(v) : v;
  };

  return (
    <Sheet
      open
      onClose={onClose}
      title={t('conflict.title')}
      description={t('conflict.body')}
      dismissible={!busy}
      footer={
        <Button variant="primary" size="l" block loading={busy} onClick={() => onResolve(choice)}>
          {t('conflict.save')}
        </Button>
      }
    >
      <div className={c.sheetForm}>
        {fields.map((f) => (
          <fieldset key={f} className={c.conflictField}>
            <legend className={c.chipLegend}>{t(FIELD_LABEL[f])}</legend>
            {(['theirs', 'mine'] as const).map((side) => (
              <label key={side} className={c.conflictOption} htmlFor={`${id}-${f}-${side}`}>
                <input
                  id={`${id}-${f}-${side}`}
                  type="radio"
                  name={`${id}-${f}`}
                  checked={choice[f] === side}
                  onChange={() => setChoice((cur) => ({ ...cur, [f]: side }))}
                  disabled={busy}
                />
                <span className={c.conflictText}>
                  <span className={c.conflictSide}>{side === 'theirs' ? t('conflict.theirs') : t('conflict.yours')}</span>
                  <span className={c.conflictValue} lang={LANG[f]} dir={LANG[f] === 'ar' ? 'rtl' : LANG[f] === 'en' ? 'ltr' : 'auto'}>
                    {show(f, side === 'theirs' ? theirs : mine)}
                  </span>
                </span>
              </label>
            ))}
          </fieldset>
        ))}
        {error && (
          <p className={c.fieldError} role="alert">
            {error}
          </p>
        )}
      </div>
    </Sheet>
  );
}
