// Shared photo/video uploader of the business app (owned by biz-catalog; biz-engage posts reuse it).
//   Many, ordered (products):  <MediaStrip items={…} canUpload canEdit onAttach onReorder onRemove … />
//   One (a post):              <MediaField value={…} onChange={…} kinds={['IMAGE','VIDEO']} … />
//   Your own UI:               const uploads = useMediaUploads({ businessId, regionId, kinds, purpose, onReady });
// Upload flow: intent → PUT (progress) → complete → poll while PROCESSING → onReady(APPROVED asset). Only APPROVED
// assets ever reach the caller; the signed upload URL never leaves memory.
export { MediaStrip } from './media-strip';
export type { MediaItem, MediaStripProps } from './media-strip';
export { MediaField } from './media-field';
export type { MediaFieldProps } from './media-field';
export { useMediaUploads } from './use-media-uploads';
export type { MediaUploads, MediaUploadsOptions, UploadJob, UploadPhase, UploadedAsset } from './use-media-uploads';
export { MEDIA_LIMITS, VIDEO_MAX_SECONDS, acceptFor, classifyFile, problemForError, problemForReason } from './policy';
export type { MediaProblem, UploadKind } from './policy';
export { mediaCopy } from './copy';
