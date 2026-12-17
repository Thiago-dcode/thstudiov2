/**
 * AC-1: Exact SQL and idempotency tests for the three journal-official-categories migrations:
 * 1. rename-is-internal-to-is-official-on-journals
 * 2. add-journal-to-category-type-enum
 * 3. add-is-internal-only-to-categories
 */
const mockQuery = vi.hoisted(() => vi.fn());
const existingColumns = vi.hoisted(() => new Set<string>());

vi.mock('../client', () => ({
  __esModule: true,
  getClient: () => ({
    query: (...args: unknown[]) => mockQuery(...args),
    config: { client: 'postgres', settings: { allowDrop: true, allowTruncate: false } },
  }),
  getClientConfig: () => 'postgres',
}));

const collapse = (sql: string) => sql.replace(/\s+/g, ' ').trim();

const emittedSql = () =>
  mockQuery.mock.calls.map(([sql]) => collapse(String(sql)));

describe('journal-official-categories migrations (AC-1)', () => {
  beforeEach(() => {
    existingColumns.clear();
    mockQuery.mockReset().mockImplementation(async (sql: string) => {
      const m = String(sql).match(
        /information_schema\.columns WHERE table_name = '(\w+)' AND column_name = '(\w+)'/,
      );
      if (m) {
        return { rows: [{ exists: existingColumns.has(`${m[1]}.${m[2]}`) }] };
      }
      return { rows: [] };
    });
  });

  describe('2026-12-16-21-26-06-564-rename-is-internal-to-is-official-on-journals', () => {
    const loadMigration = () =>
      import(
        '../../migrations/2026-12-16-21-26-06-564-rename-is-internal-to-is-official-on-journals'
      );

    it('AC-1: up() renames journals.is_internal to is_official and replaces uq_journals_internal_slug with uq_journals_official_slug', async () => {
      existingColumns.add('journals.is_internal');
      const { up } = await loadMigration();

      await up();

      const nonProbe = emittedSql().filter((s) => !s.includes('information_schema.columns'));
      expect(nonProbe).toEqual([
        'ALTER TABLE journals RENAME COLUMN is_internal TO is_official;',
        'DROP INDEX IF EXISTS uq_journals_internal_slug',
        'CREATE UNIQUE INDEX IF NOT EXISTS uq_journals_official_slug ON journals (slug) WHERE is_official = true',
      ]);
    });

    it('AC-1: up() is idempotent on re-run when is_official already exists', async () => {
      existingColumns.add('journals.is_official');
      const { up } = await loadMigration();

      await up();

      const nonProbe = emittedSql().filter((s) => !s.includes('information_schema.columns'));
      expect(nonProbe).toEqual([
        'DROP INDEX IF EXISTS uq_journals_internal_slug',
        'CREATE UNIQUE INDEX IF NOT EXISTS uq_journals_official_slug ON journals (slug) WHERE is_official = true',
      ]);
    });

    it('AC-1: down() rolls back cleanly to is_internal and uq_journals_internal_slug', async () => {
      existingColumns.add('journals.is_official');
      const { down } = await loadMigration();

      await down();

      const nonProbe = emittedSql().filter((s) => !s.includes('information_schema.columns'));
      expect(nonProbe).toEqual([
        'DROP INDEX IF EXISTS uq_journals_official_slug',
        'ALTER TABLE journals RENAME COLUMN is_official TO is_internal;',
        'CREATE UNIQUE INDEX IF NOT EXISTS uq_journals_internal_slug ON journals (slug) WHERE is_internal = true',
      ]);
    });
  });

  describe('2026-12-16-21-26-10-257-add-journal-to-category-type-enum', () => {
    const loadMigration = () =>
      import('../../migrations/2026-12-16-21-26-10-257-add-journal-to-category-type-enum');

    it('AC-1: up() idempotently adds JOURNAL to the Postgres CATEGORY_TYPE enum', async () => {
      const { up } = await loadMigration();

      await up();

      expect(emittedSql()).toEqual([
        "ALTER TYPE CATEGORY_TYPE ADD VALUE IF NOT EXISTS 'JOURNAL';",
      ]);
    });

    it('AC-1: down() is a clean no-op (Postgres cannot drop a single enum value)', async () => {
      const { down } = await loadMigration();

      await down();

      expect(mockQuery).not.toHaveBeenCalled();
    });
  });

  describe('2026-12-16-21-26-13-826-add-is-internal-only-to-categories', () => {
    const loadMigration = () =>
      import('../../migrations/2026-12-16-21-26-13-826-add-is-internal-only-to-categories');

    it('AC-1: up() adds categories.is_internal_only BOOLEAN NOT NULL DEFAULT false idempotently', async () => {
      const { up } = await loadMigration();

      await up();

      expect(emittedSql()).toEqual([
        'ALTER TABLE categories ADD COLUMN IF NOT EXISTS is_internal_only BOOLEAN NOT NULL DEFAULT false;',
      ]);
    });

    it('AC-1: down() drops categories.is_internal_only cleanly', async () => {
      const { down } = await loadMigration();

      await down();

      expect(emittedSql()).toEqual([
        'ALTER TABLE categories DROP COLUMN IF EXISTS is_internal_only;',
      ]);
    });
  });
});
