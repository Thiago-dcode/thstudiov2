import type { EDITOR_ASSET_TYPES } from '../constants/limits';
import type { MimeTypes } from './general';

export type EditorAssetType = (typeof EDITOR_ASSET_TYPES)[number];

/**
 * A stored, approved rich-text editor asset (`editor_assets`), as returned by a confirm call such as
 * `POST /journals/:journalId/assets`. `id` is the row's `public_id`; content image nodes reference
 * it as `attrs.asset_id`.
 */
export type EditorAsset = {
  id: string;
  type: EditorAssetType;
  /** Public URL of the stored object (CDN URL in prod, a signed URL locally). */
  url: string;
  width: number | null;
  height: number | null;
};

/** Body of a presign call (e.g. `POST /journals/:journalId/assets/upload-url`). */
export type CreateEditorAssetUploadUrlInput = {
  content_type: Extract<MimeTypes, 'image/jpeg' | 'image/png' | 'image/webp'>;
  /** Bytes the browser will PUT; 1..EDITOR_IMAGE_MAX_BYTES. */
  size: number;
};

/** Body of a confirm call (e.g. `POST /journals/:journalId/assets`): the upload id from the presign. */
export type CreateEditorAssetInput = {
  upload_id: string;
};

/** Payload for `JOB_GENERATE_EDITOR_ASSET_ALT_TEXT` on `EDITOR_ASSETS_QUEUE`. */
export type GenerateEditorAssetAltTextJobInput = {
  editor_asset_id: number;
  user_id: number;
};
