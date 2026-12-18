/**
 * MediaRepository's per-media lock and video cover helpers against a fake pg client (plan AC-4,
 * AC-5, AC-6): the SQL sent, its bound values and how results are read.
 */
const mockClient = vi.hoisted(() => {
  const client = {
    config: { client: 'postgres' },
    calls: [] as { sql: string; values: unknown[] }[],
    /** Results returned in order, one per query; falls back to an empty result. */
    results: [] as { rows: Record<string, unknown>[]; rowCount?: number }[],
    query: vi.fn(async (sql: string, values: unknown[]) => {
      client.calls.push({ sql, values });
      const next = client.results.shift() ?? { rows: [] };
      return { rows: next.rows, rowCount: next.rowCount ?? next.rows.length };
    }),
    transaction: vi.fn(async (fn: () => Promise<unknown>) => {
      client.calls.push({ sql: 'BEGIN', values: [] });
      try {
        return await fn();
      } finally {
        client.calls.push({ sql: 'COMMIT', values: [] });
      }
    }),
    withAdvisoryLock: vi.fn(async (_namespace: number, _key: number, fn: () => Promise<unknown>) => await fn()),
  };
  return client;
});
vi.mock('../client', () => ({
  __esModule: true,
  getClient: () => mockClient,
  initClient: vi.fn(),
  killClient: vi.fn(),
}));

import { ENUMS } from '@repo/common-lib/constants/enums';
import { MediaHelper } from '@repo/common-lib/utils/media';
import { MediaRepository } from '../repositories/media.repository';
import { ADVISORY_LOCK_NAMESPACE } from '../client/advisory-lock-namespaces';
import * as databaseIndex from '../../index';

const squash = (sql: string) => sql.replace(/\s+/g, ' ').trim();

/** Splits `UPDATE media SET ... WHERE ...` into its SET and WHERE parts. */
const parts = (sql: string) => {
  const s = squash(sql);
  const match = /^UPDATE media SET (.+) WHERE (.+)$/i.exec(s);
  if (!match) throw new Error(`not an UPDATE media: ${s}`);
  return { set: match[1], where: match[2] };
};

/** Resolves `$n` placeholders in a fragment to their bound values. */
const valueOf = (fragment: string, column: string, values: unknown[]) => {
  const match = new RegExp(`${column}\\s*=\\s*\\$(\\d+)`).exec(fragment);
  return match ? values[Number(match[1]) - 1] : undefined;
};

const busyStatuses = ENUMS.MEDIA_STATUS.filter((status) => MediaHelper.isLoading({ status }));

const coverData = {
  thumbnail: 'u/1/new.webp',
  previews: ['u/1/new.webp', 'u/1/p2.webp'],
  thumbnail_bytes: 100,
  previews_bytes: 300,
  thumbnail_time_seconds: 2.5,
  shape: 'LANDSCAPE',
  aspect_ratio: 1.7778,
} as const;

describe('MediaRepository cover helpers', () => {
  const repository = new MediaRepository();

  beforeEach(() => {
    mockClient.calls = [];
    mockClient.results = [];
    mockClient.query.mockClear();
    mockClient.transaction.mockClear();
    mockClient.withAdvisoryLock.mockClear();
  });

  describe('lock namespaces', () => {
    it('AC-4: ADVISORY_LOCK_NAMESPACE is { STORAGE: 7001, MEDIA: 7002 } and re-exported from the package index', () => {
      expect(ADVISORY_LOCK_NAMESPACE).toEqual({ STORAGE: 7001, MEDIA: 7002 });
      expect((databaseIndex as Record<string, unknown>).ADVISORY_LOCK_NAMESPACE).toEqual({ STORAGE: 7001, MEDIA: 7002 });
    });

    it('AC-4: withMediaLock calls withAdvisoryLock(7002, mediaId, fn) and passes the result through', async () => {
      const fn = vi.fn(async () => 'done');
      await expect(repository.withMediaLock(55, fn)).resolves.toBe('done');
      expect(mockClient.withAdvisoryLock).toHaveBeenCalledTimes(1);
      expect(mockClient.withAdvisoryLock.mock.calls[0][0]).toBe(7002);
      expect(mockClient.withAdvisoryLock.mock.calls[0][1]).toBe(55);
      expect(fn).toHaveBeenCalledTimes(1);
      // Not a transaction.
      expect(mockClient.transaction).not.toHaveBeenCalled();
    });

    it('AC-4: withStorageLock still takes namespace 7001 inside a transaction', async () => {
      await repository.withStorageLock(42, async () => 'x');
      expect(mockClient.calls.map((c) => squash(c.sql))).toEqual([
        'BEGIN',
        'SELECT pg_advisory_xact_lock($1::int, $2::int)',
        'COMMIT',
      ]);
      expect(mockClient.calls[1].values).toEqual([7001, 42]);
    });
  });

  describe('findCoverSeq', () => {
    it('AC-5: returns { requested, applied } coerced to numbers', async () => {
      mockClient.results.push({ rows: [{ cover_requested_seq: '3', cover_applied_seq: 2 }] });

      await expect(repository.findCoverSeq(9)).resolves.toEqual({ requested: 3, applied: 2 });

      const sql = squash(mockClient.calls[0].sql);
      expect(sql).toContain('cover_requested_seq');
      expect(sql).toContain('cover_applied_seq');
      expect(sql).toContain('requested_to_delete_at IS NULL');
      expect(mockClient.calls[0].values).toEqual([9]);
    });

    it('AC-5: returns null for a missing or tombstoned row', async () => {
      mockClient.results.push({ rows: [] });
      await expect(repository.findCoverSeq(9)).resolves.toBeNull();
    });
  });

  describe('applyVideoCover', () => {
    const rereadRow = { id: 9, thumbnail: 'u/1/new.webp', previews: ['u/1/new.webp'], media_type: 'VIDEO' };

    it('AC-6: guarded commit sets the data columns and cover_applied_seq, and requires seq, thumbnail, live and not busy', async () => {
      mockClient.results.push({ rows: [], rowCount: 1 }, { rows: [rereadRow] });

      const result = await repository.applyVideoCover(9, { expectedThumbnail: 'u/1/old.webp', seq: 4 }, coverData);

      expect(result).not.toBeNull();
      expect(result!.id).toBe(9);
      const { sql, values } = mockClient.calls[0];
      // ONE conditional update, then the re-read.
      expect(squash(sql)).toMatch(/^UPDATE media SET /i);
      expect(mockClient.calls.filter((c) => /^\s*UPDATE/i.test(c.sql))).toHaveLength(1);
      const { set, where } = parts(sql);

      for (const column of ['thumbnail', 'thumbnail_bytes', 'previews_bytes', 'thumbnail_time_seconds', 'shape', 'aspect_ratio']) {
        expect(valueOf(set, column, values)).toEqual((coverData as Record<string, unknown>)[column]);
      }
      expect(valueOf(set, 'cover_applied_seq', values)).toBe(4);
      expect(set).not.toContain('cover_requested_seq');

      expect(valueOf(where, 'id', values)).toBe(9);
      expect(where).toContain('requested_to_delete_at IS NULL');
      expect(valueOf(where, 'thumbnail', values)).toBe('u/1/old.webp');
      expect(valueOf(where, 'cover_requested_seq', values)).toBe(4);
      const notIn = /status NOT IN \(([^)]+)\)/.exec(where);
      expect(notIn).not.toBeNull();
      const bound = notIn![1].split(',').map((p) => values[Number(p.trim().slice(1)) - 1]);
      expect([...bound].sort()).toEqual([...busyStatuses].sort());
    });

    it('AC-6: unguarded commit (seq null) has no cover_applied_seq and no cover_requested_seq condition', async () => {
      mockClient.results.push({ rows: [], rowCount: 1 }, { rows: [rereadRow] });

      await repository.applyVideoCover(9, { expectedThumbnail: 'u/1/old.webp', seq: null }, coverData);

      const { set, where } = parts(mockClient.calls[0].sql);
      expect(set).not.toContain('cover_applied_seq');
      expect(where).not.toContain('cover_requested_seq');
      expect(where).toContain('requested_to_delete_at IS NULL');
      expect(valueOf(where, 'thumbnail', mockClient.calls[0].values)).toBe('u/1/old.webp');
      expect(where).toMatch(/status NOT IN \(/);
    });

    it('AC-6: returns null and does not re-read when 0 rows matched', async () => {
      mockClient.results.push({ rows: [], rowCount: 0 });

      await expect(
        repository.applyVideoCover(9, { expectedThumbnail: 'u/1/old.webp', seq: 4 }, coverData),
      ).resolves.toBeNull();
      expect(mockClient.calls).toHaveLength(1);
    });

    it('AC-6: previews travel as JSON text, exactly like toRow sends them', async () => {
      mockClient.results.push({ rows: [], rowCount: 1 }, { rows: [rereadRow] });

      await repository.applyVideoCover(9, { expectedThumbnail: 'u/1/old.webp', seq: 4 }, coverData);

      const { set } = parts(mockClient.calls[0].sql);
      const previews = valueOf(set, 'previews', mockClient.calls[0].values);
      expect(previews).toBe(JSON.stringify(coverData.previews));
      expect(previews).toBe(MediaRepository.toRow({ previews: coverData.previews as unknown as string[] }).previews);
    });

    it('AC-6: the re-read is scoped to the live row', async () => {
      mockClient.results.push({ rows: [], rowCount: 1 }, { rows: [rereadRow] });
      await repository.applyVideoCover(9, { expectedThumbnail: 'u/1/old.webp', seq: 4 }, coverData);
      const reread = squash(mockClient.calls[1].sql);
      expect(reread).toMatch(/^SELECT /i);
      expect(reread).toContain('requested_to_delete_at IS NULL');
      expect(mockClient.calls[1].values).toContain(9);
    });
  });

  describe('server-only columns', () => {
    it('AC-2: the seq columns are not in MediaRepository.COLUMNS', () => {
      const columns = (repository as unknown as { COLUMNS: string[] }).COLUMNS;
      expect(columns.some((c) => c.includes('cover_requested_seq') || c.includes('cover_applied_seq'))).toBe(false);
    });
  });
});
