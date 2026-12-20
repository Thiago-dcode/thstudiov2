import { IsUUID } from 'class-validator';
import type { CreateEditorAssetInput } from '@repo/common-lib/types/editor-asset';

/**
 * Body of an editor-asset confirm call (`POST /journals/:journalId/assets`). Only the bare upload
 * id: the service rebuilds the private key from it and the authenticated user, so a client can
 * never name a storage path.
 */
export class CreateEditorAssetRequest implements CreateEditorAssetInput {
  @IsUUID('4')
  upload_id!: string;
}
