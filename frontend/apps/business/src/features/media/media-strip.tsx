'use client';

// Photos and short videos of one product (biz-catalog §2.6): tiles in the saved order (the first photo is the cover),
// a menu per tile (make cover, move, remove; no drag and drop, it is unreliable on phones), "+ Add photo", the files
// on their way up, and the size/type guidance that matches the backend policy. The parent saves every change at once
// (attach on APPROVED, reorder, detach); this component never shows a file as saved before the server has it.
import { useRef, useState, type ReactNode } from 'react';
import { useT } from '@liwa/i18n';
import { Button, ConfirmSheet, Sheet } from '@liwa/ui';
import { IconCamera, IconImage, IconTrash, IconVideo } from '@liwa/ui/icons';
import { mediaCopy } from './copy';
import { JobProblem, JobTile } from './job-views';
import { acceptFor, type UploadKind } from './policy';
import { useMediaUploads, type UploadedAsset } from './use-media-uploads';
import s from './media.module.css';

/** One linked asset; `url: null` = linked but no longer approved/public ("Not available"). */
export interface MediaItem {
  id: string;
  kind: UploadKind | null;
  url: string | null;
  alt?: string;
  durationSeconds?: number;
}

export interface MediaStripProps {
  businessId: string;
  regionId: string;
  items: readonly MediaItem[];
  /** Most linked items (the API allows 12 per product). */
  max?: number;
  kinds?: readonly UploadKind[];
  /** media.upload (to upload) and the right to attach (products.write). */
  canUpload: boolean;
  /** Reorder and remove (products.write). */
  canEdit: boolean;
  /** Neutral upload file-name prefix. */
  purpose?: string;
  /** Link an approved asset (append). Called one at a time; throw to offer "Try again". */
  onAttach: (asset: UploadedAsset) => Promise<void>;
  /** Save a new order (first = cover). Report failures yourself: a rejection only ends the busy state. */
  onReorder: (ids: string[]) => Promise<void>;
  /** Detach one asset (the file is kept; there is no delete). Report failures yourself. */
  onRemove: (id: string) => Promise<void>;
  /** Shown when there is nothing yet and the person can't upload. */
  emptyNote?: ReactNode;
}

const ALL_KINDS: readonly UploadKind[] = ['IMAGE', 'VIDEO'];

export function MediaStrip({
  businessId,
  regionId,
  items,
  max = 12,
  kinds = ALL_KINDS,
  canUpload,
  canEdit,
  purpose = 'product',
  onAttach,
  onReorder,
  onRemove,
  emptyNote,
}: MediaStripProps) {
  const t = useT(mediaCopy);
  const input = useRef<HTMLInputElement>(null);
  const uploads = useMediaUploads({ businessId, regionId, kinds, purpose, onReady: onAttach });
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [skipped, setSkipped] = useState(0);

  const moving = uploads.jobs.filter((j) => j.phase !== 'failed');
  const failed = uploads.jobs.filter((j) => j.phase === 'failed');
  const room = Math.max(0, max - items.length - moving.length);
  const coverId = items.find((m) => m.kind === 'IMAGE' && m.url)?.id ?? null;
  const total = items.length;
  const menuIndex = menuFor ? items.findIndex((m) => m.id === menuFor) : -1;
  const menuItem = menuIndex >= 0 ? items[menuIndex] : null;

  function pick(list: FileList | null) {
    if (!list || list.length === 0) return;
    const files = Array.from(list);
    const take = files.slice(0, room);
    setSkipped(files.length - take.length);
    if (take.length > 0) uploads.add(take);
    if (input.current) input.current.value = '';
  }

  async function reorder(next: string[]) {
    setBusy(true);
    try {
      await onReorder(next);
    } catch {
      // The owner of the list reports the failure (inline, next to the strip).
    } finally {
      setBusy(false);
      setMenuFor(null);
    }
  }

  function move(id: string, delta: number) {
    const ids = items.map((m) => m.id);
    const i = ids.indexOf(id);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    void reorder(ids);
  }

  const labelFor = (m: MediaItem, i: number) => {
    const base = t(m.kind === 'VIDEO' ? 'tileVideoLabel' : 'tileLabel', { position: i + 1, total });
    if (!m.url) return `${base}, ${t('unavailable')}`;
    return m.id === coverId ? `${base}, ${t('cover')}` : base;
  };

  const nothing = items.length === 0 && uploads.jobs.length === 0;

  return (
    <div className={s.root}>
      {nothing && !canUpload ? (
        emptyNote ?? null
      ) : (
        <ul className={s.grid}>
          {items.map((m, i) => (
            <li key={m.id} className={s.tile}>
              {m.url ? (
                m.kind === 'VIDEO' ? (
                  <video className={s.media} src={m.url} muted playsInline preload="metadata" aria-hidden="true" />
                ) : (
                  // Merchant media from the API (public derivative); a plain <img> like the customer app.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img className={s.media} src={m.url} alt="" loading="lazy" decoding="async" />
                )
              ) : (
                <span className={s.unavailable}>
                  <IconImage size={22} aria-hidden="true" />
                  {t('unavailable')}
                </span>
              )}
              {m.id === coverId && <span className={s.tag}>{t('cover')}</span>}
              {m.kind === 'VIDEO' && m.url && (
                <span className={s.videoMark} aria-hidden="true">
                  <IconVideo size={15} />
                </span>
              )}
              {canEdit ? (
                <button type="button" className={s.tileButton} aria-haspopup="dialog" aria-label={labelFor(m, i)} onClick={() => setMenuFor(m.id)} />
              ) : (
                <span className="liwa-sr-only">{labelFor(m, i)}</span>
              )}
            </li>
          ))}
          {moving.map((job) => (
            <li key={job.id}>
              <JobTile job={job} />
            </li>
          ))}
          {canUpload && room > 0 && (
            <li>
              <button type="button" className={s.addTile} onClick={() => input.current?.click()}>
                <IconCamera size={24} aria-hidden="true" />
                {items.length === 0 ? t('add') : t('addMore')}
              </button>
            </li>
          )}
        </ul>
      )}

      {failed.length > 0 && (
        <ul className={s.problems}>
          {failed.map((job) => (
            <JobProblem
              key={job.id}
              job={job}
              kinds={kinds}
              onRetry={() => uploads.retry(job.id)}
              onChooseAnother={canUpload ? () => input.current?.click() : undefined}
              onDismiss={() => uploads.dismiss(job.id)}
            />
          ))}
        </ul>
      )}

      {canUpload && (
        <>
          <p className={s.guide}>
            {kinds.includes('VIDEO') ? t('guide') : t('guidePhotos')}{' '}
            {room === 0 && moving.length === 0 ? t('full', { max }) : null}
          </p>
          {skipped > 0 && (
            <p className={s.guide} role="status">
              {t('skipped', { count: skipped, max })}
            </p>
          )}
          <input
            ref={input}
            className={s.hiddenInput}
            type="file"
            accept={acceptFor(kinds)}
            multiple
            tabIndex={-1}
            aria-hidden="true"
            onChange={(e) => pick(e.target.files)}
          />
        </>
      )}

      <Sheet open={menuItem !== null && removing === null} onClose={() => setMenuFor(null)} title={t('tileMenu')} variant="center" size="s" dismissible={!busy}>
        {menuItem && (
          <div className={s.root}>
            {menuItem.url ? (
              menuItem.kind === 'VIDEO' ? (
                <video className={s.menuPreview} src={menuItem.url} controls muted playsInline preload="metadata" />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img className={s.menuPreview} src={menuItem.url} alt={menuItem.alt ?? ''} />
              )
            ) : (
              <p className={s.guide}>{t('unavailableHint')}</p>
            )}
            <ul className={s.menuList}>
              {menuItem.url && menuItem.kind === 'IMAGE' && menuItem.id !== coverId && menuIndex > 0 && (
                <li>
                  <Button variant="secondary" block disabled={busy} onClick={() => void reorder([menuItem.id, ...items.filter((m) => m.id !== menuItem.id).map((m) => m.id)])}>
                    {t('makeCover')}
                  </Button>
                </li>
              )}
              {menuIndex > 0 && (
                <li>
                  <Button variant="secondary" block disabled={busy} onClick={() => move(menuItem.id, -1)}>
                    {t('moveEarlier')}
                  </Button>
                </li>
              )}
              {menuIndex >= 0 && menuIndex < items.length - 1 && (
                <li>
                  <Button variant="secondary" block disabled={busy} onClick={() => move(menuItem.id, 1)}>
                    {t('moveLater')}
                  </Button>
                </li>
              )}
              <li>
                <Button variant="ghost" block disabled={busy} iconStart={<IconTrash size={18} />} onClick={() => setRemoving(menuItem.id)}>
                  {t('removeFromProduct')}
                </Button>
              </li>
            </ul>
          </div>
        )}
      </Sheet>

      <ConfirmSheet
        open={removing !== null}
        onClose={() => setRemoving(null)}
        title={t('removeTitle')}
        body={t('removeBody')}
        confirmLabel={t('removeConfirm')}
        tone="danger"
        onConfirm={async () => {
          const id = removing;
          if (!id) return;
          try {
            await onRemove(id);
          } catch {
            // Reported by the owner of the list.
          } finally {
            setRemoving(null);
            setMenuFor(null);
          }
        }}
      />
    </div>
  );
}
