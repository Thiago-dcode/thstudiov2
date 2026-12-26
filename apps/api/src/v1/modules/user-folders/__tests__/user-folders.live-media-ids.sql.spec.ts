import { UserFoldersRepository } from '../user-folders.repository';

const mockRaw = vi.fn();
vi.mock('@repo/database/facades', () => ({ Query: { raw: (...args: unknown[]) => mockRaw(...args) } }));

const USER_ID = 7;
const FOLDER_ID = 42;

/** Removes every balanced `( ... )` group, leaving only the top-level text of a clause. */
const topLevel = (text: string) => {
  let out = '';
  let depth = 0;
  for (const char of text) {
    if (char === '(') depth += 1;
    else if (char === ')') depth -= 1;
    else if (depth === 0) out += char;
  }
  return out;
};

/**
 * The statement `getLiveMediaIds` sends (the database facade is the only mock). Proves the owner
 * and tombstone clauses always apply, the subtree CTE is only used for `includeChildren`, and the
 * unfiled branch of the root stays grouped inside the folder clause.
 */
describe('UserFoldersRepository.getLiveMediaIds: SQL', () => {
  beforeEach(() => {
    mockRaw.mockReset().mockResolvedValue({ rows: [] });
  });

  const run = async (options: { includeChildren: boolean; withUnfiled: boolean }) => {
    const result = await new UserFoldersRepository().getLiveMediaIds(USER_ID, FOLDER_ID, options);
    expect(mockRaw).toHaveBeenCalledTimes(1);
    const [statement, params] = mockRaw.mock.calls[0] as [string, unknown[]];
    const sql = statement.replace(/\s+/g, ' ').trim();
    const select = sql.slice(sql.search(/SELECT m\.id\b/));
    const where = select.slice(select.search(/\bWHERE\b/) + 'WHERE'.length, select.search(/\bORDER BY\b/)).trim();
    return { result, sql, select, where, params };
  };

  const MATRIX = [
    { includeChildren: false, withUnfiled: false },
    { includeChildren: true, withUnfiled: false },
    { includeChildren: false, withUnfiled: true },
    { includeChildren: true, withUnfiled: true },
  ];

  it.each(MATRIX)('AC-4/AC-5: always scopes the media by owner and live rows (%o)', async (options) => {
    const { where, params, select } = await run(options);

    expect(params).toEqual([FOLDER_ID, USER_ID]);
    expect(where).toMatch(/\bm\.user_id = \$2\b/);
    expect(where).toMatch(/\bm\.requested_to_delete_at IS NULL\b/);
    // Owner and tombstone clauses sit at the top level, AND-ed, never inside an OR group.
    const top = topLevel(where);
    expect(top).toMatch(/m\.user_id = \$2/);
    expect(top).toMatch(/m\.requested_to_delete_at IS NULL/);
    expect(top).not.toMatch(/\bOR\b/i);
    expect(select).toMatch(/ORDER BY m\.id\b/);
  });

  it('AC-1: without children matches only the folder itself, with no subtree CTE', async () => {
    const { sql, where } = await run({ includeChildren: false, withUnfiled: false });

    expect(sql).not.toMatch(/WITH RECURSIVE/i);
    expect(sql).not.toMatch(/subtree/i);
    expect(where).toMatch(/\(m\.folder_id = \$1\)/);
    expect(where).not.toMatch(/folder_id IS NULL/i);
  });

  it('AC-2: with children matches every folder in the owner-scoped recursive subtree', async () => {
    const { sql, where } = await run({ includeChildren: true, withUnfiled: false });

    expect(sql).toMatch(/^WITH RECURSIVE subtree AS \(/);
    // The walk starts at the folder only if it is the owner's, and descends only through owned folders.
    expect(sql).toMatch(/WHERE id = \$1 AND user_id = \$2/);
    expect(sql).toMatch(/WHERE f\.user_id = \$2/);
    expect(where).toMatch(/\(m\.folder_id IN \(SELECT id FROM subtree\)\)/);
    expect(where).not.toMatch(/m\.folder_id = \$1/);
    expect(where).not.toMatch(/folder_id IS NULL/i);
  });

  it('AC-3: root without children takes the root folder and unfiled media, grouped in one clause', async () => {
    const { sql, where } = await run({ includeChildren: false, withUnfiled: true });

    expect(sql).not.toMatch(/WITH RECURSIVE/i);
    expect(where).toMatch(/AND \(m\.folder_id = \$1 OR m\.folder_id IS NULL\)/);
  });

  it('AC-3: root with children takes the whole tree and unfiled media, grouped in one clause', async () => {
    const { sql, where } = await run({ includeChildren: true, withUnfiled: true });

    expect(sql).toMatch(/WITH RECURSIVE subtree/);
    expect(where).toMatch(/AND \(m\.folder_id IN \(SELECT id FROM subtree\) OR m\.folder_id IS NULL\)/);
  });

  it('AC-1: returns numeric ids in the order the database sends them', async () => {
    mockRaw.mockResolvedValue({ rows: [{ id: '3' }, { id: 5 }, { id: '12' }] });

    const { result } = await run({ includeChildren: false, withUnfiled: false });

    expect(result).toEqual([3, 5, 12]);
  });

  it('AC-9: no rows is an empty list', async () => {
    const { result } = await run({ includeChildren: true, withUnfiled: true });

    expect(result).toEqual([]);
  });
});
