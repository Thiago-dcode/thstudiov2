/**
 * Test harness (specs only) for the editor-asset / journal-asset flows.
 *
 * Only the real boundaries are faked: the DB (in-memory `editor_assets` / `journal_assets` /
 * `journals` tables behind the repository methods), the private and public S3 buckets, the image
 * encoder (sharp) and the AI moderation provider. `EditorAssetsService`, `JournalAssetsService`,
 * `TempUploadService` and `Helpers` are the real classes.
 */
import { ENUMS, type EnumType } from '@repo/common-lib/constants/enums';
import { DEFAULT_LANGUAGE } from '@repo/common-lib/constants/language';
import { JobDispatcher } from '@repo/messaging/job-dispatcher';
import { readFile, writeFile } from 'node:fs/promises';
import { consoleRequestService } from 'src/common/testing/console-logger';
import { Helpers } from 'src/common/services/helpers.service';
import { TempUploadService } from 'src/common/services/temp-upload.service';
import { EditorAssetsService } from '../editor-assets.service';

export const USER = { id: 7, public_id: '11111111-1111-4111-8111-111111111111' };
export const OTHER_USER = { id: 8, public_id: '22222222-2222-4222-8222-222222222222' };

/** First bytes of what the fake encoder accepts as a decodable image. */
export const IMAGE_BYTES = Buffer.from('IMG-fake-jpeg-bytes');
export const NOT_IMAGE_BYTES = Buffer.from('%PDF-1.7 not an image');

export type EditorAssetDbRow = {
  id: number;
  public_id: string;
  user_id: number;
  type: string;
  mime_type: string;
  path: string;
  size_bytes: number;
  width: number | null;
  height: number | null;
};
export type EditorAssetSeoTranslationDbRow = {
  editor_asset_id: number;
  lang: EnumType<'LANGUAGE_CODE'>;
  alt_text: string;
};
export type JournalAssetDbRow = { id: number; journal_id: number; editor_asset_id: number };
export type JournalDbRow = { id: number; user_id: number; slug: string; content: unknown };

export type Db = {
  editorAssets: EditorAssetDbRow[];
  editorAssetSeoTranslations: EditorAssetSeoTranslationDbRow[];
  journalAssets: JournalAssetDbRow[];
  journals: JournalDbRow[];
  seq: number;
};

export const newDb = (): Db => ({
  editorAssets: [],
  editorAssetSeoTranslations: [],
  journalAssets: [],
  journals: [],
  seq: 100,
});

let uuidSeq = 0;
export const uuid = (): string => {
  uuidSeq += 1;
  const hex = uuidSeq.toString(16).padStart(12, '0');
  return `aaaaaaaa-bbbb-4ccc-8ddd-${hex}`;
};

/** In-memory `editor_assets` with the FK cascade to `journal_assets` and `editor_asset_seo_translations`. */
export const fakeEditorAssetsRepository = (db: Db) => ({
  create: vi.fn(async (data: Omit<EditorAssetDbRow, 'id' | 'public_id'>) => {
    const row: EditorAssetDbRow = { id: ++db.seq, public_id: uuid(), ...data };
    db.editorAssets.push(row);
    return { ...row };
  }),
  findById: vi.fn(async (id: number) => {
    const row = db.editorAssets.find((r) => r.id === id);
    return row ? { ...row } : null;
  }),
  findByPublicIds: vi.fn(async (ids: string[]) =>
    db.editorAssets.filter((r) => ids.includes(r.public_id)).map((r) => ({ ...r })),
  ),
  findOwnedByPublicId: vi.fn(async (userId: number, publicId: string) => {
    const row = db.editorAssets.find((r) => r.public_id === publicId && r.user_id === userId);
    return row ? { id: row.id, public_id: row.public_id, path: row.path } : null;
  }),
  deleteByIds: vi.fn(async (ids: number[]) => {
    const before = db.editorAssets.length;
    db.editorAssets = db.editorAssets.filter((r) => !ids.includes(r.id));
    // ON DELETE CASCADE from editor_assets to journal_assets and editor_asset_seo_translations.
    db.journalAssets = db.journalAssets.filter((p) => !ids.includes(p.editor_asset_id));
    db.editorAssetSeoTranslations = db.editorAssetSeoTranslations.filter(
      (t) => !ids.includes(t.editor_asset_id),
    );
    return before - db.editorAssets.length;
  }),
  upsertSeoTranslations: vi.fn(
    async (
      editorAssetId: number,
      translations: { lang: EnumType<'LANGUAGE_CODE'>; alt_text: string }[],
    ) => {
      for (const item of translations) {
        const existing = db.editorAssetSeoTranslations.find(
          (t) => t.editor_asset_id === editorAssetId && t.lang === item.lang,
        );
        if (existing) {
          existing.alt_text = item.alt_text;
        } else {
          db.editorAssetSeoTranslations.push({
            editor_asset_id: editorAssetId,
            lang: item.lang,
            alt_text: item.alt_text,
          });
        }
      }
    },
  ),
});

/** In-memory `journal_assets` pivot with `UNIQUE(editor_asset_id)` and the joined lookups. */
export const fakeJournalAssetsRepository = (db: Db) => {
  const joined = (journalId: number) =>
    db.journalAssets
      .filter((p) => p.journal_id === journalId)
      .map((p) => ({ p, ea: db.editorAssets.find((e) => e.id === p.editor_asset_id) }))
      .filter((x): x is { p: JournalAssetDbRow; ea: EditorAssetDbRow } => Boolean(x.ea));
  return {
    link: vi.fn(async (journalId: number, editorAssetId: number) => {
      if (db.journalAssets.some((p) => p.editor_asset_id === editorAssetId)) {
        const error = new Error('duplicate key value violates unique constraint');
        error.name = 'DbUniqueViolationException';
        throw error;
      }
      const row = { id: ++db.seq, journal_id: journalId, editor_asset_id: editorAssetId };
      db.journalAssets.push(row);
      return row;
    }),
    countByJournal: vi.fn(async (journalId: number) => joined(journalId).length),
    findByJournal: vi.fn(async (journalId: number) =>
      joined(journalId).map(({ ea }) => ({ id: ea.id, public_id: ea.public_id, path: ea.path })),
    ),
    findByJournalAndPublicIds: vi.fn(async (journalId: number, ids: string[]) =>
      joined(journalId)
        .filter(({ ea }) => ids.includes(ea.public_id))
        .map(({ ea, p }) => ({
          id: ea.id,
          public_id: ea.public_id,
          user_id: ea.user_id,
          type: ea.type,
          path: ea.path,
          width: ea.width,
          height: ea.height,
          journal_id: p.journal_id,
        })),
    ),
    findByJournalAndPublicIdsWithAlt: vi.fn(
      async (journalId: number, ids: string[], lang: string = DEFAULT_LANGUAGE) => {
        const upper = (lang || DEFAULT_LANGUAGE).toUpperCase();
        const normalizedLang: EnumType<'LANGUAGE_CODE'> = (
          ENUMS.LANGUAGE_CODE as readonly string[]
        ).includes(upper)
          ? (upper as EnumType<'LANGUAGE_CODE'>)
          : DEFAULT_LANGUAGE;
        return joined(journalId)
          .filter(({ ea }) => ids.includes(ea.public_id))
          .map(({ ea, p }) => {
            const reqRow = db.editorAssetSeoTranslations.find(
              (t) => t.editor_asset_id === ea.id && t.lang === normalizedLang,
            );
            const enRow = db.editorAssetSeoTranslations.find(
              (t) => t.editor_asset_id === ea.id && t.lang === DEFAULT_LANGUAGE,
            );
            return {
              id: ea.id,
              public_id: ea.public_id,
              user_id: ea.user_id,
              type: ea.type,
              path: ea.path,
              width: ea.width,
              height: ea.height,
              journal_id: p.journal_id,
              alt_text: reqRow?.alt_text ?? enRow?.alt_text ?? null,
            };
          });
      },
    ),
    findPathsByJournal: vi.fn(async (journalId: number) => joined(journalId).map(({ ea }) => ea.path)),
  };
};

/** Private bucket behind the real `TempUploadService`. */
export const fakePrivateStorage = () => {
  const objects = new Map<string, Buffer>();
  return {
    objects,
    getUploadUrl: vi.fn(async (key: string) => `https://private.example/${key}?X-Amz-Signature=SECRETSIG`),
    head: vi.fn(async (key: string) => (objects.has(key) ? { size: objects.get(key)!.length } : null)),
    downloadToFile: vi.fn(async (key: string, path: string) => {
      await writeFile(path, objects.get(key)!);
    }),
    delete: vi.fn(async (key: string) => objects.delete(key)),
    deleteDirectory: vi.fn(async () => true),
  };
};

/** Public media bucket behind the real `Helpers`. */
export const fakePublicStorage = () => {
  const objects = new Map<string, Buffer>();
  return {
    objects,
    uploadFile: vi.fn(async (filePath: string, path: string) => {
      objects.set(path, await readFile(filePath));
      return true;
    }),
    delete: vi.fn(async (path: string) => {
      objects.delete(path);
      return true;
    }),
    getUrl: vi.fn(async (path: string) => `https://cdn.example.com/${path}`),
  };
};

/** Stand-in for sharp: accepts `IMAGE_BYTES`-prefixed input, rejects anything else. */
type OptimizeImageToWebpFile = (
  input: string,
  output: string,
  targetSize: number,
  quality: number,
  maxEdgePx?: number,
) => Promise<{ path: string; size: number; width: number; height: number }>;

type ModerateContent = (
  content: string,
  context: unknown,
  traceCarrier?: unknown,
) => Promise<{ moderation: { is_allowed: boolean; reason: string } }>;

export const fakeCompress = () => ({
  optimizeImageToWebpFile: vi.fn<OptimizeImageToWebpFile>(
    async (input, output) => {
      const bytes = await readFile(input);
      if (!bytes.subarray(0, 3).equals(Buffer.from('IMG'))) {
        const error = new Error('Input buffer contains unsupported image format');
        error.name = 'MediaInputError';
        throw error;
      }
      const out = Buffer.from('RIFF....WEBPVP8 encoded');
      await writeFile(output, out);
      // Like the real compressor, the result carries the local output `path`: the service must
      // never let it replace the storage key.
      return { path: output, size: out.length, width: 1600, height: 900 };
    },
  ),
});

export const fakeCache = () => {
  const map = new Map<string, unknown>();
  return {
    get: vi.fn(async (k: string) => map.get(k)),
    set: vi.fn(async (k: string, v: unknown) => void map.set(k, v)),
    del: vi.fn(async (k: string) => void map.delete(k)),
  };
};

export const fakeModeration = () => ({
  moderateContent: vi.fn<ModerateContent>(async () => ({
    moderation: { is_allowed: true, reason: '' },
  })),
});

/** Real `EditorAssetsService` wired to the fakes above; `user` is the request user. */
export const buildEditorAssets = (opts: { db?: Db; user?: { id: number; public_id: string } | null } = {}) => {
  const db = opts.db ?? newDb();
  const requestService = consoleRequestService();
  let currentUser: { id: number; public_id: string } | null = opts.user === undefined ? USER : opts.user;
  Object.defineProperty(requestService, 'user', { get: () => currentUser, configurable: true });

  const privateStorage = fakePrivateStorage();
  const publicStorage = fakePublicStorage();
  const compress = fakeCompress();
  const cache = fakeCache();
  const moderation = fakeModeration();

  const tempUploads = new TempUploadService();
  (tempUploads as unknown as { storage: unknown }).storage = privateStorage;
  const helpers = new Helpers(requestService, publicStorage as never, compress as never, cache as never);

  const editorAssetsRepository = fakeEditorAssetsRepository(db);
  const enqueueAltTextJob = vi
    .spyOn(JobDispatcher, 'createGenerateEditorAssetAltTextJob')
    .mockResolvedValue(undefined);
  const service = new EditorAssetsService(
    editorAssetsRepository as never,
    tempUploads,
    helpers,
    moderation as never,
    requestService,
  );

  /** Puts bytes where the browser's presigned PUT would have, and returns the upload id. */
  const putUpload = (bytes: Buffer, owner = currentUser?.public_id ?? USER.public_id, uploadId = uuid()) => {
    privateStorage.objects.set(`uploads/${owner}/${uploadId}`, bytes);
    return uploadId;
  };

  return {
    db,
    service,
    requestService,
    tempUploads,
    helpers,
    privateStorage,
    publicStorage,
    compress,
    cache,
    moderation,
    editorAssetsRepository,
    enqueueAltTextJob,
    putUpload,
    setUser: (u: { id: number; public_id: string } | null) => {
      currentUser = u;
    },
  };
};

// ---- console log capture (consoleLogger prints one JSON line per entry) ----

export type Line = { level: string; text: string; entry: Record<string, unknown> };

/** Looks a key up at any depth, so assertions do not depend on the entry's nesting. */
export const find = (value: unknown, key: string): unknown => {
  if (!value || typeof value !== 'object') return undefined;
  const record = value as Record<string, unknown>;
  if (key in record) return record[key];
  for (const child of Object.values(record)) {
    const hit = find(child, key);
    if (hit !== undefined) return hit;
  }
  return undefined;
};

export const captureConsole = (): Line[] => {
  const output: Line[] = [];
  for (const method of ['log', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      const text = args.map(String).join(' ');
      let entry: Record<string, unknown> = {};
      try {
        entry = JSON.parse(text);
      } catch {
        /* not a log line */
      }
      output.push({ level: String(entry.level ?? ''), text, entry });
    });
  }
  return output;
};
