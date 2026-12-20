/**
 * Test harness (specs only): the real `JournalAssetsService` over the real `EditorAssetsService`,
 * with the DB, buckets, encoder and moderation faked (see the editor-assets harness).
 */
import { JournalAssetsService } from '../journal-assets.service';
import {
  IMAGE_BYTES,
  OTHER_USER,
  USER,
  buildEditorAssets,
  fakeJournalAssetsRepository,
  newDb,
  type Db,
} from '../../editor-assets/__tests__/editor-assets.harness';

export const JOURNAL_ID = 12;
export const OTHER_JOURNAL_ID = 13;
export const FOREIGN_JOURNAL_ID = 20;

export const buildJournalAssets = (opts: { db?: Db; banned?: boolean } = {}) => {
  const db = opts.db ?? newDb();
  if (!db.journals.length) {
    db.journals.push(
      { id: JOURNAL_ID, user_id: USER.id, slug: 'my-slug', content: { type: 'doc', content: [] } },
      { id: OTHER_JOURNAL_ID, user_id: USER.id, slug: 'second', content: { type: 'doc', content: [] } },
      { id: FOREIGN_JOURNAL_ID, user_id: OTHER_USER.id, slug: 'theirs', content: { type: 'doc', content: [] } },
    );
  }
  const editor = buildEditorAssets({ db });
  const journalAssetsRepository = fakeJournalAssetsRepository(db);
  const journalsRepository = {
    findOwnedBasics: vi.fn(async (journalId: number, userId: number) => {
      const j = db.journals.find((x) => x.id === journalId && x.user_id === userId);
      return j ? { id: j.id, slug: j.slug, content: j.content } : null;
    }),
  };
  const users = [USER, OTHER_USER];
  const userRepository = {
    // Excludes banned accounts, like the real query.
    getPublicId: vi.fn(async (userId: number) => {
      if (opts.banned) return null;
      const u = users.find((x) => x.id === userId);
      return u ? { public_id: u.public_id } : null;
    }),
  };
  const service = new JournalAssetsService(
    journalAssetsRepository as never,
    editor.service,
    journalsRepository as never,
    userRepository as never,
    editor.requestService,
  );

  /** Full upload: presign is skipped, the bytes are put in the private bucket, then confirmed. */
  const upload = async (journalId = JOURNAL_ID, bytes?: Buffer) => {
    return await service.create(journalId, { upload_id: editor.putUpload(bytes ?? IMAGE_BYTES) });
  };

  return { ...editor, db, service, journalAssetsRepository, journalsRepository, userRepository, upload };
};
