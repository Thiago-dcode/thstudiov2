"use client";

import type {
  CheckMediaDuplicatesInput,
  CreateMediaInputWithFile,
  Media,
  MediaDuplicateCheck,
  UpdateMediaInput,
  UpdateMediaThumbnailTimeInput,
} from "@repo/common-lib/types/media";
import type { ActionReturn } from "@repo/common-lib/types/response";
import { cleanObj, trimValues } from "@repo/common-lib/utils/cleanObj";
import { clientTranslator } from "@/lib/i18n/client-translator";
import { toActionReturn } from "@/lib/services/to-action-return";
import {
  getObjErrorFromZod,
  type Translator,
} from "@/lib/validation/zod-helpers";
import mediaClientService, {
  type CreateMediaBody,
} from "../media.client.service";
import {
  type CreateMediaSchemaType,
  createMediaSchema,
  updateMediaSchema,
  updateMediaThumbnailTimeSchema,
} from "../schemas/media-shemas";
import { revalidateUserMediaAction } from "../server-actions/revalidate-user-media.action";
import { validateMediaFile } from "../validation/media-file.validation";
import { uploadFileToStorage } from "./storage-upload.client";

/**
 * These calls go from the browser straight to the API. They used to hop through a Next route
 * handler, which had to hold the whole upload in memory twice — once to parse the incoming
 * multipart body, once to re-encode it for the API — for no benefit: the API does not require
 * the app token, and it authenticates the same bearer token either way.
 *
 * Create and update are what `media.provider.tsx` calls from the browser. What the route handler
 * did beyond proxying — zod validation, the per-type file caps, and the cache-tag revalidation —
 * moved here rather than being dropped.
 *
 * Every one of those extras needs translated copy, and `clientTranslator()` is null until a
 * client component has registered one (`MediaProvider` does). When it is, each check is skipped
 * rather than emitting an untranslated string: the API validates the same rules and answers in
 * the caller's language, so the user still gets a real message.
 */

const REVALIDATE_DEBOUNCE_MS = 1500;

let revalidateTimer: ReturnType<typeof setTimeout> | null = null;
let revalidateUserId: number | null = null;

/**
 * Coalesces the revalidation across a batch.
 *
 * A server action is not a route handler: Next attaches the re-rendered RSC tree to its
 * response and the router applies it, so firing one per file would refresh the atelier page
 * once per upload while the rest are still in flight. The route handler this replaces had no
 * such effect, so the debounce is what keeps the behaviour equivalent.
 */
const scheduleUserMediaRevalidation = (userId: number | null | undefined) => {
  if (!userId) return;
  revalidateUserId = userId;
  if (revalidateTimer) clearTimeout(revalidateTimer);
  revalidateTimer = setTimeout(() => {
    revalidateTimer = null;
    const id = revalidateUserId;
    revalidateUserId = null;
    if (id) void revalidateUserMediaAction(id);
  }, REVALIDATE_DEBOUNCE_MS);
};

const inputErrorsReturn = <T, K>(
  inputErrors: Record<string, string>,
  inputs: K,
): ActionReturn<T, K> => ({
  data: null,
  errors: [],
  inputErrors,
  inputs,
});

/**
 * Runs the schema only when there is a translator to build its messages with. Returns the
 * validated payload, an `inputErrors` map, or `undefined` for "not checked here".
 */
const validateWith = <S extends { safeParse: (v: unknown) => any }>(
  schema: (t: Translator) => S,
  t: Translator | null,
  candidate: unknown,
): { data?: unknown; inputErrors?: Record<string, string> } => {
  if (!t) return {};
  const result = schema(t).safeParse(candidate);
  return result.success
    ? { data: result.data }
    : { inputErrors: getObjErrorFromZod(result.error) };
};

export async function createMediaApi(
  input: CreateMediaInputWithFile,
  onProgress?: (percent: number) => void,
): Promise<ActionReturn<Media, CreateMediaInputWithFile>> {
  const t = clientTranslator();

  const fileError = validateMediaFile(input.file, t);
  if (fileError) {
    return inputErrorsReturn<Media, CreateMediaInputWithFile>(fileError, input);
  }

  // Cloned before trimming: `trimValues` mutates in place, and `input` is React state owned by
  // the media provider.
  // `categories` is the picker's objects; only their ids go over the wire.
  const { file, categories, ...fields } = input;

  // `validateMediaFile` only runs its own `!file` check when a translator is registered (see
  // its doc comment). This is the same guard for when one is not — practically unreachable,
  // since `MediaProvider` always registers one — but unlike that one, it narrows `file` to
  // `File` for TypeScript for the presign + upload calls below.
  if (!file) {
    return inputErrorsReturn<Media, CreateMediaInputWithFile>(
      {
        file: t
          ? t("validation.required", { field: t("fields.file") })
          : "File is required",
      },
      input,
    );
  }

  // `location` is a nested object from that same state; a shallow spread would share it.
  const candidate = trimValues(
    {
      ...fields,
      location: fields.location && { ...fields.location },
      category_ids: categories?.length
        ? categories.map((category) => category.id)
        : undefined,
    },
    { deep: true },
  );
  // A field the artist cleared (or filled with spaces) trims to "". Omitted, the API stores NULL
  // and seeds the SEO columns from its own defaults instead of from an empty string.
  for (const key of ["title", "description"] as const) {
    if (candidate[key] === "") delete candidate[key];
  }
  // A new media has no place to clear, so an unset one is simply not sent.
  if (!candidate.location) delete candidate.location;
  // No folder picked: the API files the upload in the root.
  if (!candidate.folder_public_id) delete candidate.folder_public_id;

  const { data, inputErrors } = validateWith(createMediaSchema, t, candidate);
  if (inputErrors) {
    return inputErrorsReturn<Media, CreateMediaInputWithFile>(
      inputErrors,
      input,
    );
  }

  const validated = (data ?? candidate) as CreateMediaSchemaType;
  const { generate_metadata, ...rest } = validated;

  // The file's bytes never reach this process, or even the API: a presigned PUT sends them
  // straight to S3 (bypassing Cloudflare's per-plan upload cap), and only the resulting
  // `upload_id` — never a path — travels in the `createAsync` call below. See
  // `mediaClientService.createUploadUrl` / `uploadFileToStorage`.
  // The fingerprint goes first: the API refuses a duplicate before any URL is signed, unless the
  // upload replaces it.
  const presigned = await mediaClientService.createUploadUrl({
    user_id: rest.user_id,
    filename: file.name,
    content_type: file.type,
    size: file.size,
    content_hash: rest.content_hash,
    replace_if_duplicated: rest.replace_if_duplicated,
  });
  if (presigned.error) {
    return toActionReturn<Media, CreateMediaInputWithFile>(presigned, input);
  }

  const uploaded = await uploadFileToStorage(
    presigned.data.upload_url,
    file,
    onProgress,
  );
  if (!uploaded.ok) {
    return {
      data: null,
      errors: [uploaded.error],
      inputErrors: undefined,
      inputs: input,
    };
  }

  const body = cleanObj({
    ...rest,
    upload_id: presigned.data.upload_id,
    original_name: file.name,
    content_type: file.type,
    // Only sent when explicitly requested: the API treats an absent field as "no AI
    // generation", so forwarding `false` would be equivalent but noisier.
    generate_metadata: generate_metadata || undefined,
  }) as CreateMediaBody;

  const result = toActionReturn<Media, CreateMediaInputWithFile>(
    await mediaClientService.createAsync(body),
    input,
  );
  if (result.data) scheduleUserMediaRevalidation(rest.user_id);
  return result;
}

/**
 * Which of these fingerprints the caller already holds: one `[content_hash, duplicated]` per input,
 * in the same order. Read-only; the API answers the whole batch in one query.
 */
export async function checkMediaDuplicatesApi(
  content_hashes: string[],
): Promise<ActionReturn<MediaDuplicateCheck[], CheckMediaDuplicatesInput>> {
  const input: CheckMediaDuplicatesInput = { content_hashes };
  return toActionReturn<MediaDuplicateCheck[], CheckMediaDuplicatesInput>(
    await mediaClientService.checkDuplicates(input),
    input,
  );
}

export async function updateMediaApi(
  id: number,
  input: UpdateMediaInput,
): Promise<ActionReturn<Media, UpdateMediaInput>> {
  const t = clientTranslator();

  // Nested `location` copied too: `trimValues` mutates in place and `input` is provider state.
  const candidate = trimValues(
    { ...input, location: input.location && { ...input.location } },
    { deep: true },
  );

  const { data, inputErrors } = validateWith(updateMediaSchema, t, candidate);
  if (inputErrors) {
    return inputErrorsReturn<Media, UpdateMediaInput>(inputErrors, input);
  }

  const validated = (data ?? candidate) as UpdateMediaInput;
  const cleaned: UpdateMediaInput = {};
  for (const [key, value] of Object.entries(validated)) {
    if (value !== null && value !== undefined) {
      cleaned[key as keyof UpdateMediaInput] = value as never;
    }
  }
  // The one field where `null` means something: it clears the place.
  if (validated.location === null) cleaned.location = null;
  cleanObj(cleaned);

  // The API's update fields are all optional and its validation pipe whitelists unknown keys
  // away, so an empty body would be accepted and would enqueue a no-op update job.
  if (!Object.keys(cleaned).length) {
    return t
      ? inputErrorsReturn<Media, UpdateMediaInput>(
          { _form: t("actions.noFieldsToUpdate") },
          input,
        )
      : { data: null, errors: [], inputErrors: undefined, inputs: input };
  }

  const result = toActionReturn<Media, UpdateMediaInput>(
    await mediaClientService.updateAsync(id, cleaned),
    input,
  );
  // `UpdateMediaInput` carries no `user_id`, so the owner comes off the updated row.
  if (result.data) scheduleUserMediaRevalidation(result.data.user_id);
  return result;
}

/**
 * Queues a new cover for a finished video. The API answers with the media unchanged; the new
 * thumbnail arrives with the worker's `CREATE_UPDATE_MEDIA` notification, once the frame has been
 * extracted and moderated.
 */
export async function updateMediaThumbnailTimeApi(
  id: number,
  input: UpdateMediaThumbnailTimeInput,
): Promise<ActionReturn<Media, UpdateMediaThumbnailTimeInput>> {
  const parsed = updateMediaThumbnailTimeSchema().safeParse(input);
  if (!parsed.success) {
    return inputErrorsReturn<Media, UpdateMediaThumbnailTimeInput>(
      getObjErrorFromZod(parsed.error),
      input,
    );
  }

  return toActionReturn<Media, UpdateMediaThumbnailTimeInput>(
    await mediaClientService.updateThumbnailTime(id, parsed.data),
    input,
  );
}
