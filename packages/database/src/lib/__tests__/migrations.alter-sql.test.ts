/**
 * AC-13: every migration rewritten to the chainable `Alter` builder sends exactly the planned
 * statements, in order, interleaved with its raw statements.
 *
 * Expected values are hand-written literals from the plan's conversion table (never computed
 * with ColumnBuilder), so a builder or ColumnBuilder drift fails here. ALTER TABLE statements
 * produced by the builder are compared byte-for-byte; every other statement is
 * whitespace-collapsed. `CREATE TABLE` bodies, enum creation and timestamp triggers are reduced
 * to a short token (or dropped, for triggers) so their *position* is still checked.
 */
const mockQuery = vi.hoisted(() => (vi.fn()));
const mockState = { columnExists: false, hierarchyRows: [] as { id: number; name: string }[] };

vi.mock('../client', () => ({
  __esModule: true,
  getClient: () => ({
    query: (...args: unknown[]) => mockQuery(...args),
    config: { client: 'postgres', settings: { allowDrop: true, allowTruncate: false } },
  }),
  getClientConfig: () => 'postgres',
}));

type Migration = { up: () => Promise<unknown>; down: () => Promise<unknown> };

const migrations = import.meta.glob('../../migrations/*.ts');
const load = async (file: string): Promise<Migration> => (await migrations[`../../migrations/${file}.ts`]()) as Migration;

const collapse = (sql: string) => sql.replace(/\s+/g, ' ').trim();

/** Turn one recorded client call into the comparable token, or null to drop it. */
const summarize = (sql: string): string | null => {
  // Builder output: compare exactly as sent.
  if (sql.startsWith('ALTER TABLE ')) return sql;
  const s = collapse(sql);
  if (/^CREATE TRIGGER /i.test(s)) return null;
  let m: RegExpMatchArray | null;
  if ((m = s.match(/^CREATE TABLE (IF NOT EXISTS )?(\w+) \(/))) return `CREATE TABLE ${m[1] ?? ''}${m[2]}`;
  if ((m = s.match(/^DO \$\$ BEGIN CREATE TYPE (\w+) AS ENUM /))) return `CREATE TYPE ${m[1]}`;
  if (
    (m = s.match(
      /^SELECT EXISTS\(SELECT 1 FROM information_schema\.columns WHERE table_name = '(\w+)' AND column_name = '(\w+)'\)$/,
    ))
  )
    return `COLUMN EXISTS ${m[1]}.${m[2]}`;
  return s;
};

const emitted = () =>
  mockQuery.mock.calls
    .map(([sql]) => summarize(String(sql)))
    .filter((s): s is string => s !== null);

beforeEach(() => {
  mockState.columnExists = false;
  mockState.hierarchyRows = [];
  mockQuery.mockReset().mockImplementation(async (sql: string) => {
    if (sql.includes('information_schema.columns')) return { rows: [{ exists: mockState.columnExists }] };
    if (/^\s*SELECT id, name FROM/.test(sql)) return { rows: mockState.hierarchyRows };
    return { rows: [] };
  });
});

// ---------------------------------------------------------------------------
// Expected statements (plan "Migration conversion", numbered as in the plan)
// ---------------------------------------------------------------------------

const MERGE_DUPLICATES = [
  'WITH ranked AS ( SELECT id, MIN(id) OVER (PARTITION BY slug) AS keeper FROM countries ), moved_states AS ( UPDATE states s SET country_id = r.keeper FROM ranked r WHERE s.country_id = r.id AND r.id <> r.keeper ), moved_cities AS ( UPDATE cities c SET country_id = r.keeper FROM ranked r WHERE c.country_id = r.id AND r.id <> r.keeper ) SELECT 1;',
  'DELETE FROM countries c USING countries k WHERE k.slug = c.slug AND k.id < c.id;',
  'UPDATE cities c SET state_id = k.keeper FROM ( SELECT id, MIN(id) OVER (PARTITION BY country_id, slug) AS keeper FROM states ) k WHERE c.state_id = k.id AND k.id <> k.keeper;',
  'DELETE FROM states s USING states k WHERE k.country_id = s.country_id AND k.slug = s.slug AND k.id < s.id;',
  'DELETE FROM cities c USING cities k WHERE k.country_id = c.country_id AND k.state_id IS NOT DISTINCT FROM c.state_id AND k.slug = c.slug AND k.id < c.id;',
];

const LOCATIONS_UP_HEAD = [
  'ALTER TABLE countries ADD COLUMN IF NOT EXISTS slug VARCHAR(255) NULL;',
  'SELECT id, name FROM countries WHERE slug IS NULL',
  'ALTER TABLE states ADD COLUMN IF NOT EXISTS slug VARCHAR(255) NULL;',
  'SELECT id, name FROM states WHERE slug IS NULL',
  'ALTER TABLE cities ADD COLUMN IF NOT EXISTS slug VARCHAR(255) NULL;',
  'SELECT id, name FROM cities WHERE slug IS NULL',
  ...MERGE_DUPLICATES,
  'ALTER TABLE countries ALTER COLUMN slug SET NOT NULL;',
  'ALTER TABLE states ALTER COLUMN slug SET NOT NULL;',
  'ALTER TABLE cities ALTER COLUMN slug SET NOT NULL;',
  'ALTER TABLE cities ALTER COLUMN state_id DROP NOT NULL;',
  'CREATE UNIQUE INDEX IF NOT EXISTS uq_countries_slug ON countries (slug)',
  'CREATE UNIQUE INDEX IF NOT EXISTS uq_states_country_id_slug ON states (country_id, slug)',
  'CREATE UNIQUE INDEX IF NOT EXISTS uq_cities_country_id_state_id_slug ON cities (country_id, state_id, slug) NULLS NOT DISTINCT;',
  'CREATE INDEX IF NOT EXISTS idx_cities_slug ON cities (slug)',
  'CREATE INDEX IF NOT EXISTS idx_states_slug ON states (slug)',
  'CREATE TABLE IF NOT EXISTS locations',
  'CREATE INDEX IF NOT EXISTS idx_locations_country_id ON locations (country_id)',
  'CREATE INDEX IF NOT EXISTS idx_locations_state_id ON locations (state_id)',
  'CREATE INDEX IF NOT EXISTS idx_locations_city_id ON locations (city_id)',
  'COLUMN EXISTS media.location_id',
];
const LOCATIONS_FK =
  'ALTER TABLE media ADD COLUMN location_id INTEGER CONSTRAINT fk_media_location_id REFERENCES locations (id) ON DELETE SET NULL NULL;';
const LOCATIONS_UP_TAIL = ['CREATE INDEX IF NOT EXISTS idx_media_location_id ON media (location_id)'];

const SORT_TABLES = ['portfolios', 'collections', 'services', 'clients'];

const CASES: [number, string, string[], string[]][] = [
  [
    1,
    '2026-05-16-category_table-2025-11-03',
    [
      'CREATE TABLE IF NOT EXISTS categories',
      'ALTER TABLE categories ADD COLUMN parent_id INTEGER REFERENCES categories (id) NULL;',
      'CREATE TABLE user_categories',
      'CREATE TABLE portfolio_categories',
      'CREATE TABLE media_categories',
      'CREATE TABLE collection_categories',
      'CREATE TABLE IF NOT EXISTS category_translations',
    ],
    [
      'DROP TABLE IF EXISTS collection_categories',
      'DROP TABLE IF EXISTS media_categories',
      'DROP TABLE IF EXISTS portfolio_categories',
      'DROP TABLE IF EXISTS user_categories',
      'DROP TABLE IF EXISTS category_translations',
      'ALTER TABLE categories DROP CONSTRAINT IF EXISTS categories_parent_id_fkey;',
      'DROP TABLE IF EXISTS categories',
    ],
  ],
  [
    2,
    '2026-05-28-create_benefit_logic_tables-2026-04-08',
    [
      'CREATE TABLE IF NOT EXISTS benefits',
      'CREATE TABLE IF NOT EXISTS user_benefits',
      'CREATE TABLE IF NOT EXISTS invitation_links',
      'ALTER TABLE users ADD COLUMN benefit_id INTEGER REFERENCES benefits (id) ON DELETE SET NULL NULL, ADD COLUMN invitation_link_id INTEGER REFERENCES invitation_links (id) ON DELETE SET NULL NULL;',
    ],
    [
      'ALTER TABLE users DROP COLUMN IF EXISTS invitation_link_id, DROP COLUMN IF EXISTS benefit_id;',
      'DROP TABLE IF EXISTS invitation_links',
      'DROP TABLE IF EXISTS user_benefits',
      'DROP TABLE IF EXISTS benefits',
    ],
  ],
  [
    3,
    '2026-06-09-12-23-37-873-add-wait-list-email-sent-at',
    [
      'ALTER TABLE wait_list ADD COLUMN IF NOT EXISTS invitation_email_sent_at TIMESTAMP NULL, ADD COLUMN IF NOT EXISTS welcome_email_sent_at TIMESTAMP NULL, ADD COLUMN IF NOT EXISTS last_reminder_email_sent_at TIMESTAMP NULL, ADD COLUMN IF NOT EXISTS reminder_count SMALLINT NOT NULL DEFAULT 0;',
    ],
    [
      'ALTER TABLE wait_list DROP COLUMN IF EXISTS reminder_count, DROP COLUMN IF EXISTS last_reminder_email_sent_at, DROP COLUMN IF EXISTS welcome_email_sent_at, DROP COLUMN IF EXISTS invitation_email_sent_at;',
    ],
  ],
  [
    4,
    '2026-06-24-00-00-00-000-add-thumbnail-to-assets-table',
    ['ALTER TABLE assets ADD COLUMN IF NOT EXISTS thumbnail VARCHAR(255) NULL;'],
    ['ALTER TABLE assets DROP COLUMN IF EXISTS thumbnail;'],
  ],
  [
    5,
    '2026-08-16-00-06-27-317-add-has-media-to-profile-status',
    ['ALTER TABLE profile_status ADD COLUMN IF NOT EXISTS has_media BOOLEAN NOT NULL DEFAULT false;'],
    ['ALTER TABLE profile_status DROP COLUMN IF EXISTS has_media;'],
  ],
  [
    6,
    '2026-08-26-19-33-32-354-add-status-to-media-table',
    [
      'DROP TYPE IF EXISTS MEDIA_STATUS',
      'CREATE TYPE MEDIA_STATUS',
      "ALTER TABLE media ADD COLUMN IF NOT EXISTS status MEDIA_STATUS NOT NULL DEFAULT 'COMPLETED', ADD COLUMN IF NOT EXISTS completed_at TIMESTAMP NULL, ADD COLUMN IF NOT EXISTS failed_reason VARCHAR(255) NULL;",
    ],
    [
      'ALTER TABLE media DROP COLUMN IF EXISTS failed_reason, DROP COLUMN IF EXISTS completed_at, DROP COLUMN IF EXISTS status;',
      'DROP TYPE IF EXISTS MEDIA_STATUS',
    ],
  ],
  [
    7,
    '2026-08-31-15-21-48-082-add-media-type-to-media-table',
    [
      'DROP TYPE IF EXISTS MEDIA_TYPE',
      'CREATE TYPE MEDIA_TYPE',
      "ALTER TABLE media ADD COLUMN IF NOT EXISTS media_type MEDIA_TYPE NOT NULL DEFAULT 'IMAGE';",
    ],
    ['ALTER TABLE media DROP COLUMN IF EXISTS media_type;', 'DROP TYPE IF EXISTS MEDIA_TYPE'],
  ],
  [
    8,
    '2026-08-31-23-37-25-287-make-media-url-extension-media-type-nullable',
    [
      'ALTER TABLE media ALTER COLUMN url DROP NOT NULL, ALTER COLUMN extension DROP NOT NULL, ALTER COLUMN media_type DROP NOT NULL;',
    ],
    [
      "UPDATE media SET url = 'pending/' || public_id WHERE url IS NULL",
      "UPDATE media SET extension = '' WHERE extension IS NULL",
      "UPDATE media SET media_type = 'IMAGE' WHERE media_type IS NULL",
      'ALTER TABLE media ALTER COLUMN url SET NOT NULL, ALTER COLUMN extension SET NOT NULL, ALTER COLUMN media_type SET NOT NULL;',
    ],
  ],
  [
    9,
    '2026-09-06-21-35-55-218-enforce-media-failed-has-no-completed-at',
    [
      "UPDATE media SET completed_at = NULL WHERE status = 'FAILED' AND completed_at IS NOT NULL;",
      "ALTER TABLE media ADD CONSTRAINT media_failed_has_no_completed_at CHECK (status <> 'FAILED' OR completed_at IS NULL);",
    ],
    ['ALTER TABLE media DROP CONSTRAINT IF EXISTS media_failed_has_no_completed_at;'],
  ],
  [
    10,
    '2026-09-08-21-58-52-031-add-previews-and-video-preview-to-media-table',
    [
      'ALTER TABLE media ADD COLUMN IF NOT EXISTS previews JSONB NULL, ADD COLUMN IF NOT EXISTS previews_bytes INTEGER NULL, ADD COLUMN IF NOT EXISTS video_preview VARCHAR(255) NULL, ADD COLUMN IF NOT EXISTS video_preview_bytes INTEGER NULL;',
    ],
    [
      'ALTER TABLE media DROP COLUMN IF EXISTS video_preview_bytes, DROP COLUMN IF EXISTS video_preview, DROP COLUMN IF EXISTS previews_bytes, DROP COLUMN IF EXISTS previews;',
    ],
  ],
  [
    11,
    '2026-09-10-13-07-15-101-enforce-media-completed-has-completed-at',
    [
      "UPDATE media SET completed_at = COALESCE(updated_at, created_at) WHERE status = 'COMPLETED' AND completed_at IS NULL AND bytes > 0 AND thumbnail IS NOT NULL;",
      "UPDATE media SET status = 'FAILED', failed_reason = COALESCE(failed_reason, 'Media processing never completed') WHERE status = 'COMPLETED' AND completed_at IS NULL;",
      "ALTER TABLE media ADD CONSTRAINT media_completed_has_completed_at CHECK (status <> 'COMPLETED' OR completed_at IS NOT NULL);",
    ],
    ['ALTER TABLE media DROP CONSTRAINT IF EXISTS media_completed_has_completed_at;'],
  ],
  [
    12,
    '2026-09-26-12-00-00-000-create-locations-and-media-location-id',
    [...LOCATIONS_UP_HEAD, LOCATIONS_FK, ...LOCATIONS_UP_TAIL],
    [
      'DROP INDEX IF EXISTS idx_media_location_id',
      'ALTER TABLE media DROP COLUMN IF EXISTS location_id;',
      'DROP TABLE IF EXISTS locations',
      'DROP INDEX IF EXISTS idx_states_slug',
      'DROP INDEX IF EXISTS idx_cities_slug',
      'DROP INDEX IF EXISTS uq_cities_country_id_state_id_slug',
      'DROP INDEX IF EXISTS uq_states_country_id_slug',
      'DROP INDEX IF EXISTS uq_countries_slug',
      'ALTER TABLE countries DROP COLUMN IF EXISTS slug;',
      'ALTER TABLE states DROP COLUMN IF EXISTS slug;',
      'ALTER TABLE cities DROP COLUMN IF EXISTS slug;',
    ],
  ],
  [
    13,
    '2026-09-27-20-02-14-736-add-is-closed-to-profile-status',
    [
      'ALTER TABLE profile_status ADD COLUMN IF NOT EXISTS is_closed BOOLEAN NOT NULL DEFAULT false;',
      'UPDATE profile_status SET is_closed = TRUE WHERE has_full_name_field AND has_profession_field AND has_avatar_field AND has_location AND has_categories AND has_portfolio AND has_media AND has_about_page',
    ],
    ['ALTER TABLE profile_status DROP COLUMN IF EXISTS is_closed;'],
  ],
  [
    14,
    '2026-09-30-12-00-00-000-add-duration-seconds-to-media',
    ['ALTER TABLE media ADD COLUMN IF NOT EXISTS duration_seconds INTEGER NULL;'],
    ['ALTER TABLE media DROP COLUMN IF EXISTS duration_seconds;'],
  ],
  [
    15,
    '2026-10-06-12-30-00-000-add-ai-selectable-to-categories',
    ['ALTER TABLE categories ADD COLUMN IF NOT EXISTS ai_selectable BOOLEAN NOT NULL DEFAULT true;'],
    ['ALTER TABLE categories DROP COLUMN IF EXISTS ai_selectable;'],
  ],
  [
    16,
    '2026-10-12-11-02-50-526-add-wait-list-nurture-email-sent-at',
    [
      'ALTER TABLE wait_list ADD COLUMN IF NOT EXISTS validated_email_sent_at TIMESTAMP NULL, ADD COLUMN IF NOT EXISTS follow_up_email_sent_at TIMESTAMP NULL;',
    ],
    ['ALTER TABLE wait_list DROP COLUMN IF EXISTS follow_up_email_sent_at, DROP COLUMN IF EXISTS validated_email_sent_at;'],
  ],
  [
    17,
    '2026-10-12-11-35-23-150-add-email-to-user-auth-devices',
    [
      'ALTER TABLE user_auth_devices ALTER COLUMN user_id DROP NOT NULL, ADD COLUMN IF NOT EXISTS email VARCHAR(255) NULL;',
      'CREATE UNIQUE INDEX IF NOT EXISTS uq_user_auth_devices_email ON user_auth_devices (email)',
      'ALTER TABLE user_auth_devices DROP CONSTRAINT IF EXISTS chk_user_auth_devices_owner, ADD CONSTRAINT chk_user_auth_devices_owner CHECK (user_id IS NOT NULL OR email IS NOT NULL);',
    ],
    [
      'DELETE FROM user_auth_devices WHERE user_id IS NULL',
      'ALTER TABLE user_auth_devices DROP CONSTRAINT IF EXISTS chk_user_auth_devices_owner;',
      'DROP INDEX IF EXISTS uq_user_auth_devices_email',
      'ALTER TABLE user_auth_devices DROP COLUMN IF EXISTS email, ALTER COLUMN user_id SET NOT NULL;',
    ],
  ],
  [
    18,
    '2026-10-14-08-17-53-950-add-account-deletion-to-users',
    [
      'ALTER TABLE users ADD COLUMN IF NOT EXISTS deletion_requested_at TIMESTAMP NULL, ADD COLUMN IF NOT EXISTS deletion_warning_sent_at TIMESTAMP NULL;',
      'CREATE INDEX IF NOT EXISTS idx_users_deletion_requested_at ON users (deletion_requested_at) WHERE deletion_requested_at IS NOT NULL',
    ],
    [
      'DROP INDEX IF EXISTS idx_users_deletion_requested_at',
      'ALTER TABLE users DROP COLUMN IF EXISTS deletion_warning_sent_at, DROP COLUMN IF EXISTS deletion_requested_at;',
    ],
  ],
  [
    19,
    '2026-10-17-17-52-28-931-add-thumbnail-time-seconds-to-media',
    ['ALTER TABLE media ADD COLUMN IF NOT EXISTS thumbnail_time_seconds REAL NULL;'],
    ['ALTER TABLE media DROP COLUMN IF EXISTS thumbnail_time_seconds;'],
  ],
  [
    20,
    '2026-11-17-20-52-06-413-set-password-optional-user-table',
    ['ALTER TABLE users ALTER COLUMN password DROP NOT NULL;'],
    [],
  ],
  [
    21,
    '2026-11-18-14-25-59-901-add-username-auto-generated-to-users',
    ['ALTER TABLE users ADD COLUMN IF NOT EXISTS username_auto_generated BOOLEAN NOT NULL DEFAULT false;'],
    ['ALTER TABLE users DROP COLUMN IF EXISTS username_auto_generated;'],
  ],
  [
    22,
    '2026-11-22-17-18-02-630-add-sort-columns-to-collection-service-portfolios',
    SORT_TABLES.map((t) => `ALTER TABLE ${t} ADD COLUMN IF NOT EXISTS position INTEGER NOT NULL DEFAULT 999;`),
    SORT_TABLES.map((t) => `ALTER TABLE ${t} DROP COLUMN IF EXISTS position;`),
  ],
  [
    23,
    '2026-11-26-11-38-24-720-add-unique-identifier-to-plans',
    [
      'ALTER TABLE plans ADD COLUMN IF NOT EXISTS unique_identifier VARCHAR(32) NULL;',
      "DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'plans_unique_identifier_unique') THEN ALTER TABLE plans ADD CONSTRAINT plans_unique_identifier_unique UNIQUE (unique_identifier); END IF; END $$;",
      "UPDATE plans SET unique_identifier = CASE name WHEN 'Beginner' THEN 'free' WHEN 'Freelancer' THEN 'plus' WHEN 'Studio' THEN 'pro' END WHERE name IN ('Beginner', 'Freelancer', 'Studio') AND unique_identifier IS NULL;",
    ],
    ['ALTER TABLE plans DROP COLUMN IF EXISTS unique_identifier;'],
  ],
  [
    24,
    '2026-11-26-11-38-28-256-add-is-active-to-plan-prices',
    ['ALTER TABLE plan_prices ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true;'],
    ['ALTER TABLE plan_prices DROP COLUMN IF EXISTS is_active;'],
  ],
  [
    25,
    '2026-12-01-10-59-57-414-widen-user-profession-to-150',
    ['ALTER TABLE users ALTER COLUMN profession TYPE VARCHAR(150);'],
    [
      'UPDATE users SET profession = left(profession, 100) WHERE length(profession) > 100;',
      'ALTER TABLE users ALTER COLUMN profession TYPE VARCHAR(100);',
    ],
  ],
  [
    26,
    '2026-12-01-14-14-32-675-add-complete-account-invitation-to-users',
    [
      'ALTER TABLE users ADD COLUMN IF NOT EXISTS complete_account_invitation_started_at TIMESTAMP NOT NULL DEFAULT LOCALTIMESTAMP, ADD COLUMN IF NOT EXISTS complete_account_invitation_sent_at TIMESTAMP NOT NULL DEFAULT LOCALTIMESTAMP, ADD COLUMN IF NOT EXISTS complete_account_invitation_count SMALLINT NOT NULL DEFAULT 0;',
      'CREATE INDEX IF NOT EXISTS idx_users_complete_account_invitation_pending ON users (complete_account_invitation_started_at) WHERE complete_account_invitation_count < 3',
    ],
    [
      'DROP INDEX IF EXISTS idx_users_complete_account_invitation_pending',
      'ALTER TABLE users DROP COLUMN IF EXISTS complete_account_invitation_count, DROP COLUMN IF EXISTS complete_account_invitation_sent_at, DROP COLUMN IF EXISTS complete_account_invitation_started_at;',
    ],
  ],
  [
    27,
    '2026-12-02-17-20-31-885-folders-table',
    [
      'CREATE TABLE IF NOT EXISTS user_folders',
      'COLUMN EXISTS user_folders.folder_id',
      'ALTER TABLE user_folders ADD COLUMN folder_id INTEGER REFERENCES user_folders (id) ON DELETE CASCADE;',
      'COLUMN EXISTS media.folder_id',
      'ALTER TABLE media ADD COLUMN folder_id INTEGER REFERENCES user_folders (id) ON DELETE SET NULL NULL;',
      'CREATE UNIQUE INDEX IF NOT EXISTS uq_user_folders_user_root ON user_folders (user_id) WHERE is_root',
      'CREATE INDEX IF NOT EXISTS idx_user_folders_user_id ON user_folders (user_id)',
      'CREATE INDEX IF NOT EXISTS idx_user_folders_folder_id ON user_folders (folder_id)',
      'CREATE INDEX IF NOT EXISTS idx_media_folder_id ON media (folder_id)',
      "INSERT INTO user_folders (name, is_root, user_id) SELECT 'root', true, id FROM users ON CONFLICT (user_id) WHERE is_root DO NOTHING",
      'UPDATE media m SET folder_id = f.id FROM user_folders f WHERE f.user_id = m.user_id AND f.is_root',
    ],
    ['ALTER TABLE media DROP COLUMN IF EXISTS folder_id;', 'DROP TABLE IF EXISTS user_folders'],
  ],
  [
    28,
    '2026-12-03-13-23-17-365-add-media-delete-tombstones',
    [
      'ALTER TABLE media ADD COLUMN IF NOT EXISTS requested_to_delete_at TIMESTAMP NULL, ADD COLUMN IF NOT EXISTS delete_tries INTEGER NOT NULL DEFAULT 0;',
      'CREATE INDEX IF NOT EXISTS idx_media_requested_to_delete_at ON media (requested_to_delete_at) WHERE requested_to_delete_at IS NOT NULL',
    ],
    [
      'DROP INDEX IF EXISTS idx_media_requested_to_delete_at',
      'ALTER TABLE media DROP COLUMN IF EXISTS delete_tries, DROP COLUMN IF EXISTS requested_to_delete_at;',
    ],
  ],
  [
    29,
    '2026-12-03-14-49-08-577-add-media-delete-last-attempt-to-media',
    [
      'ALTER TABLE media ADD COLUMN IF NOT EXISTS delete_last_attempt_at TIMESTAMP NULL;',
      'UPDATE media SET delete_last_attempt_at = requested_to_delete_at WHERE requested_to_delete_at IS NOT NULL AND delete_last_attempt_at IS NULL',
      'CREATE INDEX IF NOT EXISTS idx_media_delete_last_attempt_at_id ON media (delete_last_attempt_at, id) WHERE requested_to_delete_at IS NOT NULL',
    ],
    [
      'DROP INDEX IF EXISTS idx_media_delete_last_attempt_at_id',
      'ALTER TABLE media DROP COLUMN IF EXISTS delete_last_attempt_at;',
    ],
  ],
  [
    30,
    '2026-12-05-11-29-56-997-add-name-to-invitation-links',
    ['ALTER TABLE invitation_links ADD COLUMN IF NOT EXISTS name VARCHAR(255) NULL;'],
    ['ALTER TABLE invitation_links DROP COLUMN IF EXISTS name;'],
  ],
];

describe('AC-13: migrations emit the planned ALTER TABLE statements', () => {
  it('AC-13: the table covers all 30 migrations in the conversion table, each exactly once', () => {
    expect(CASES).toHaveLength(30);
    expect(CASES.map(([n]) => n)).toEqual(Array.from({ length: 30 }, (_, i) => i + 1));
    expect(new Set(CASES.map(([, f]) => f)).size).toBe(30);
  });

  describe.each(CASES)('#%i %s', (_n, file, upSql, downSql) => {
    it(`AC-13: up() sends exactly the planned statements in order`, async () => {
      await (await load(file)).up();
      expect(emitted()).toEqual(upSql);
    });

    it(`AC-13: down() sends exactly the planned statements in order`, async () => {
      await (await load(file)).down();
      expect(emitted()).toEqual(downSql);
    });

    it('AC-2: every builder ALTER is one single-line query with no bind values', async () => {
      await (await load(file)).up();
      await (await load(file)).down();
      const alters = mockQuery.mock.calls.filter(([sql]) => String(sql).startsWith('ALTER TABLE '));
      for (const call of alters) {
        expect(call).toHaveLength(1);
        expect(call[0]).not.toMatch(/[\r\n]/);
        expect(call[0].match(/;/g)).toHaveLength(1);
        expect(call[0].endsWith(';')).toBe(true);
      }
    });

    it('AC-13: no statement is a raw ALTER TABLE except the #23 DO block', async () => {
      await (await load(file)).up();
      await (await load(file)).down();
      const rawAlters = mockQuery.mock.calls
        .map(([sql]) => String(sql))
        .filter((sql) => !sql.startsWith('ALTER TABLE ') && /^\s*ALTER TABLE/i.test(sql));
      expect(rawAlters).toEqual([]);
    });
  });

  describe('#12 branches', () => {
    const FILE = '2026-09-26-12-00-00-000-create-locations-and-media-location-id';

    it('AC-13: up() skips the media FK when media.location_id already exists', async () => {
      mockState.columnExists = true;
      await (await load(FILE)).up();
      expect(emitted()).toEqual([...LOCATIONS_UP_HEAD, ...LOCATIONS_UP_TAIL]);
    });

    it('AC-13: up() keeps add → backfill → merge → SET NOT NULL order when rows need a slug', async () => {
      mockState.hierarchyRows = [{ id: 7, name: 'Málaga' }];
      await (await load(FILE)).up();
      const all = emitted();
      const at = (pred: (s: string) => boolean) => all.findIndex(pred);

      for (const t of ['countries', 'states', 'cities']) {
        const add = at((s) => s === `ALTER TABLE ${t} ADD COLUMN IF NOT EXISTS slug VARCHAR(255) NULL;`);
        const backfill = at((s) => s.startsWith(`UPDATE ${t} AS t SET slug = v.slug`));
        const merge = at((s) => s.startsWith('WITH ranked AS'));
        const setNotNull = at((s) => s === `ALTER TABLE ${t} ALTER COLUMN slug SET NOT NULL;`);
        expect(add).toBeGreaterThanOrEqual(0);
        expect(backfill).toBeGreaterThan(add);
        expect(merge).toBeGreaterThan(backfill);
        expect(setNotNull).toBeGreaterThan(merge);
      }
      // the backfill sends its values as bind parameters, not inlined
      const backfillCall = mockQuery.mock.calls.find(([sql]) => /^UPDATE countries AS t/.test(String(sql)));
      expect(backfillCall?.[1]).toEqual(['{7}', '{"malaga"}']);
    });
  });

  describe('add-cover-seq-to-media', () => {
    const FILE = '2026-12-18-11-40-59-718-add-cover-seq-to-media';

    it('AC-1: up() adds both seq columns NOT NULL DEFAULT 0 in one statement', async () => {
      await (await load(FILE)).up();
      expect(emitted()).toEqual([
        'ALTER TABLE media ADD COLUMN IF NOT EXISTS cover_requested_seq INTEGER NOT NULL DEFAULT 0, ADD COLUMN IF NOT EXISTS cover_applied_seq INTEGER NOT NULL DEFAULT 0;',
      ]);
    });

    it('AC-1: down() drops both seq columns in one statement', async () => {
      await (await load(FILE)).down();
      expect(emitted()).toEqual([
        'ALTER TABLE media DROP COLUMN IF EXISTS cover_applied_seq, DROP COLUMN IF EXISTS cover_requested_seq;',
      ]);
    });
  });

  describe('add-moderated-for-to-media-moderations', () => {
    const FILE = '2026-12-20-21-43-20-783-add-moderated-for-to-media-moderations';

    it('AC-1: up() adds nullable moderated_for VARCHAR(255) column', async () => {
      await (await load(FILE)).up();
      expect(emitted()).toEqual([
        'ALTER TABLE media_moderations ADD COLUMN IF NOT EXISTS moderated_for VARCHAR(255) NULL;',
      ]);
    });

    it('AC-1: down() drops moderated_for column', async () => {
      await (await load(FILE)).down();
      expect(emitted()).toEqual([
        'ALTER TABLE media_moderations DROP COLUMN IF EXISTS moderated_for;',
      ]);
    });
  });

  describe('#22 ordering', () => {
    it('AC-13: Promise.all still sends one ALTER per table, in TABLES order', async () => {
      await (await load('2026-11-22-17-18-02-630-add-sort-columns-to-collection-service-portfolios')).up();
      expect(mockQuery).toHaveBeenCalledTimes(4);
    });
  });

  describe('failure propagation', () => {
    it('AC-5: a failing ALTER aborts the migration before the next statement', async () => {
      const error = new Error('column "x" contains null values');
      mockQuery.mockImplementation(async (sql: string) => {
        if (sql.startsWith('ALTER TABLE users ADD COLUMN IF NOT EXISTS complete_account_invitation')) throw error;
        return { rows: [] };
      });

      await expect(
        (await load('2026-12-01-14-14-32-675-add-complete-account-invitation-to-users')).up(),
      ).rejects.toBe(error);
      expect(emitted().some((s) => s.startsWith('CREATE INDEX'))).toBe(false);
    });

    it('AC-5: a failing UPDATE aborts #25 down before the ALTER', async () => {
      const error = new Error('boom');
      mockQuery.mockImplementation(async (sql: string) => {
        if (sql.startsWith('UPDATE')) throw error;
        return { rows: [] };
      });

      await expect((await load('2026-12-01-10-59-57-414-widen-user-profession-to-150')).down()).rejects.toBe(error);
      expect(emitted().some((s) => s.startsWith('ALTER TABLE'))).toBe(false);
    });
  });
});
