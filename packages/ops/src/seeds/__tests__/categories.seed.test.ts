import Logger from '@repo/logging/utils/console';

type CategoryRow = {
  id: number;
  name: string;
  slug: string;
  tags: string;
  thumbnail: string | null;
  is_featured: boolean;
  is_active: boolean;
  type: string;
  ai_selectable: boolean;
  is_internal_only: boolean;
  parent_id?: number;
};

type TranslationRow = {
  id: number;
  name: string;
  language_code: string;
  category_id: number;
};

const state = vi.hoisted(() => ({
  nextCategoryId: 1,
  nextTranslationId: 1,
  categories: [] as CategoryRow[],
  translations: [] as TranslationRow[],
}));

vi.mock('@repo/common-lib/config/utils', () => ({
  getConfigValue: () => ({}),
}));

vi.mock('@repo/database/facades', () => {
  const makeBuilder = (table: string) => {
    const filters: Array<[string, string, unknown]> = [];
    const matches = (row: Record<string, unknown>) =>
      filters.every(([col, _op, val]) => row[col] === val);

    const builder = {
      where(col: string, op: string, val: unknown) {
        filters.push([col, op, val]);
        return builder;
      },
      async first<T>() {
        const list =
          table === 'categories'
            ? (state.categories as unknown as Record<string, unknown>[])
            : (state.translations as unknown as Record<string, unknown>[]);
        return (list.find(matches) as T | undefined) ?? null;
      },
      async insertAndGet(columns: string[], values: unknown[]) {
        const record: Record<string, unknown> = {};
        columns.forEach((col, i) => {
          record[col] = values[i];
        });
        if (table === 'categories') {
          const row = { id: state.nextCategoryId++, ...record } as unknown as CategoryRow;
          state.categories.push(row);
          return { id: row.id };
        }
        const row = { id: state.nextTranslationId++, ...record } as unknown as TranslationRow;
        state.translations.push(row);
        return { id: row.id };
      },
      async update(columns: string[], values: unknown[]) {
        const list =
          table === 'categories'
            ? (state.categories as unknown as Record<string, unknown>[])
            : (state.translations as unknown as Record<string, unknown>[]);
        for (const row of list) {
          if (matches(row)) {
            columns.forEach((col, i) => {
              row[col] = values[i];
            });
          }
        }
      },
    };
    return builder;
  };

  return {
    Query: {
      table: (table: string) => makeBuilder(table),
    },
  };
});

import { main as seedCategories } from '../categories';

const EXPECTED_PUBLIC_JOURNAL_CATEGORIES = [
  'Tutorial',
  'POV',
  'Opinion',
  'Behind the Scenes',
  'Case Study',
  'Essay',
  'Interview',
  'Process',
  'Gear & Tools',
  'Exhibition & Review',
  'Field Notes',
  'News & Updates',
  'Travel & Location',
  'Business & Practice',
];

describe('categories seed — JOURNAL & A11STUDIO categories (AC-8)', () => {
  beforeEach(() => {
    state.nextCategoryId = 1;
    state.nextTranslationId = 1;
    state.categories = [];
    state.translations = [];
    vi.spyOn(Logger, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('AC-8: seeds all 14 curated active JOURNAL categories (ai_selectable: false, is_internal_only: false) plus A11STUDIO (is_internal_only: true) with EN/ES/PT translations and tags', async () => {
    await seedCategories();

    const journalRows = state.categories.filter((c) => c.type === 'JOURNAL');
    expect(journalRows).toHaveLength(EXPECTED_PUBLIC_JOURNAL_CATEGORIES.length + 1);

    for (const name of EXPECTED_PUBLIC_JOURNAL_CATEGORIES) {
      const row = journalRows.find((c) => c.name === name);
      expect(row, `missing JOURNAL category "${name}"`).toBeDefined();
      expect(row).toMatchObject({
        type: 'JOURNAL',
        is_active: true,
        ai_selectable: false,
        is_internal_only: false,
      });
      expect(row!.tags.split(',').length).toBeGreaterThanOrEqual(3);

      const trs = state.translations.filter((t) => t.category_id === row!.id);
      expect(trs.map((t) => t.language_code).sort()).toEqual(['EN', 'ES', 'PT']);
      for (const tr of trs) {
        expect(tr.name.trim().length).toBeGreaterThan(0);
      }
    }

    const a11studio = journalRows.find((c) => c.name === 'A11STUDIO');
    expect(a11studio).toBeDefined();
    expect(a11studio).toMatchObject({
      name: 'A11STUDIO',
      slug: 'a11studio',
      type: 'JOURNAL',
      is_active: true,
      ai_selectable: false,
      is_internal_only: true,
    });
    expect(a11studio!.tags.split(',')).toContain('a11studio');

    const a11Trs = state.translations.filter((t) => t.category_id === a11studio!.id);
    expect(a11Trs.map((t) => t.language_code).sort()).toEqual(['EN', 'ES', 'PT']);

    // No non-A11STUDIO category should accidentally be marked is_internal_only
    const internalOnly = state.categories.filter((c) => c.is_internal_only);
    expect(internalOnly.map((c) => c.slug)).toEqual(['a11studio']);
  });

  it('AC-8: re-running the seed is idempotent (no duplicate categories or translations, stable slugs and IDs)', async () => {
    await seedCategories();
    const firstCategoryCount = state.categories.length;
    const firstTranslationCount = state.translations.length;
    const firstA11Id = state.categories.find((c) => c.slug === 'a11studio')?.id;
    const firstSlugs = state.categories.map((c) => c.slug);

    await seedCategories();

    expect(state.categories).toHaveLength(firstCategoryCount);
    expect(state.translations).toHaveLength(firstTranslationCount);
    expect(state.categories.find((c) => c.slug === 'a11studio')?.id).toBe(firstA11Id);
    expect(state.categories.map((c) => c.slug)).toEqual(firstSlugs);
  });
});
