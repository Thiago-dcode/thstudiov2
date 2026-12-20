"use client";

import type {
  CreateEditorAssetInput,
  CreateEditorAssetUploadUrlInput,
  EditorAsset,
} from "@repo/common-lib/types/editor-asset";
import type { CreateMediaUploadUrl } from "@repo/common-lib/types/media";
import { clientFetchApi } from "@/lib/facade/clientFetchApi";
import { ClientBaseService } from "@/lib/services/client-base.service";

/**
 * Moderation runs inside the confirm request (a vision-model call after download and
 * compression), so it needs far more room than a normal API call.
 */
export const CONFIRM_TIMEOUT_MS = 90_000;

export type JournalAssetResult<T> =
  | { ok: true; data: T }
  | { ok: false; status: number; message: string; timedOut?: boolean };

export type RemoveJournalAssetResult =
  | { status: "deleted" }
  | { status: "in_use" }
  | { status: "error"; message: string };

const isTimeout = (error: unknown) =>
  error instanceof Error &&
  (error.name === "TimeoutError" || error.name === "AbortError");

/**
 * Browser-side calls for images in a journal body: presign, confirm (claim + compress +
 * moderate + store) and delete. The browser PUTs the file itself with `uploadFileToStorage`.
 */
class JournalAssetsClientService extends ClientBaseService {
  constructor() {
    super(clientFetchApi(), "journals");
  }

  async createUploadUrl(
    journalId: number,
    body: CreateEditorAssetUploadUrlInput,
  ): Promise<JournalAssetResult<CreateMediaUploadUrl>> {
    const response = await this.send<CreateMediaUploadUrl>(() =>
      this.fetchApi.post({ resource: `/${journalId}/assets/upload-url`, body }),
    );
    return response.error
      ? {
          ok: false,
          status: response.error.status_code,
          message: response.error.message,
        }
      : { ok: true, data: response.data };
  }

  async confirm(
    journalId: number,
    body: CreateEditorAssetInput,
  ): Promise<JournalAssetResult<EditorAsset>> {
    try {
      const response = await this.send<EditorAsset>(() =>
        this.fetchApi.post({
          resource: `/${journalId}/assets`,
          body,
          signal: AbortSignal.timeout(CONFIRM_TIMEOUT_MS),
        }),
      );
      return response.error
        ? {
            ok: false,
            status: response.error.status_code,
            message: response.error.message,
          }
        : { ok: true, data: response.data };
    } catch (error) {
      if (isTimeout(error)) {
        return { ok: false, status: 0, message: "", timedOut: true };
      }
      throw error;
    }
  }

  /** 409 means the saved journal still references the image: only the editor node goes. */
  async remove(
    journalId: number,
    assetId: string,
  ): Promise<RemoveJournalAssetResult> {
    const response = await this.send<{ deleted: boolean }>(() =>
      this.fetchApi.delete({ resource: `/${journalId}/assets/${assetId}` }),
    );
    if (!response.error) return { status: "deleted" };
    if (response.error.status_code === 409) return { status: "in_use" };
    return { status: "error", message: response.error.message };
  }
}

export default new JournalAssetsClientService();
