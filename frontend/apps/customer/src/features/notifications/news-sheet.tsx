'use client';

// "News from Al Hamra Dates": a bottom sheet with that sender's switches. It only ever opens from a tap ("Get their
// news", "Get news from …"), never by itself, and every switch in it starts off.
import Link from 'next/link';
import { useT } from '@liwa/i18n';
import { Sheet } from '@/core/ui/sheet';
import u from '@/core/ui/ui.module.css';
import { newsCopy } from './copy';
import n from './notifications.module.css';
import { NewsSwitches } from './news-switches';
import type { Sender } from './types';

export interface NewsSheetProps {
  open: boolean;
  onClose: () => void;
  sender: Sender;
  /** Where the choice is made, recorded with it: e.g. 'customer-web/store'. */
  source: string;
}

export function NewsSheet({ open, onClose, sender, source }: NewsSheetProps) {
  const t = useT(newsCopy);
  const settingsHref =
    sender.kind === 'BUSINESS'
      ? `/notifications/settings?business=${encodeURIComponent(sender.businessId)}&from=store`
      : '/notifications/settings';
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={t('sheet.title', { name: sender.name })}
      description={sender.kind === 'BUSINESS' ? t('sheet.bodyBusiness') : t('sheet.bodyRegion', { name: sender.name })}
      size="s"
      footer={
        <div className={n.sheetActions}>
          <button type="button" className={`${u.btn} ${u.btnBlock}`} onClick={onClose}>
            {t('sheet.done')}
          </button>
          <Link href={settingsHref} className={`${u.textButton} ${n.sheetLink}`} onClick={onClose}>
            {t('sheet.allSettings')}
          </Link>
        </div>
      }
    >
      {open && (
        <>
          <NewsSwitches sender={sender} source={source} />
          <p className={`${u.caption} ${u.muted}`}>{t('sheet.offNote')}</p>
        </>
      )}
    </Sheet>
  );
}
