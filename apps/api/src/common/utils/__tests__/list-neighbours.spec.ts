import { TABLES_ENUM } from '@repo/common-lib/constants/enums';
import { listNeighbourSql } from '../list-neighbours';

const flat = (sql: string) => sql.replace(/\s+/g, ' ').trim();

const source = {
  table: TABLES_ENUM.COLLECTIONS,
  alias: 'c',
  listedPredicate: 'c.blocked_at IS NULL AND c.is_active = true AND c.marker = 1',
  columns: ['id', 'slug', 'title'],
};

describe('listNeighbourSql', () => {
  const next = flat(listNeighbourSql(source, 'next'));
  const prev = flat(listNeighbourSql(source, 'prev'));

  it('AC-7: the only bind parameter is the current id; no timestamp parameter', () => {
    for (const sql of [next, prev]) {
      expect(sql).toContain('$1');
      expect(sql).not.toContain('$2');
      expect(sql.match(/\$\d+/g)).toEqual(['$1']);
    }
  });

  it('AC-7: joins the current row by id and compares against it in SQL', () => {
    for (const sql of [next, prev]) {
      expect(sql).toContain(`INNER JOIN ${TABLES_ENUM.COLLECTIONS} cur ON cur.id = $1`);
      expect(sql).toContain('c.user_id = cur.user_id');
      expect(sql).toContain('cur.position');
      expect(sql).toContain('cur.created_at');
      expect(sql).toContain('cur.id)');
    }
  });

  it('AC-5: embeds the given alias, table and listed predicate verbatim', () => {
    for (const sql of [next, prev]) {
      expect(sql).toContain(`FROM ${TABLES_ENUM.COLLECTIONS} c `);
      expect(sql).toContain(`WHERE c.user_id = cur.user_id AND ${source.listedPredicate} AND (`);
      expect(sql.startsWith('SELECT c.id, c.slug, c.title FROM')).toBe(true);
      expect(sql.endsWith('LIMIT 1')).toBe(true);
    }
  });

  it('AC-4: next keyset and ORDER BY follow position ASC, created_at DESC, id DESC', () => {
    expect(next).toContain(
      '(c.position > cur.position OR (c.position = cur.position AND (c.created_at, c.id) < (cur.created_at, cur.id)))',
    );
    expect(next).toContain('ORDER BY c.position ASC, c.created_at DESC, c.id DESC LIMIT 1');
  });

  it('AC-4: prev is the exact mirror', () => {
    expect(prev).toContain(
      '(c.position < cur.position OR (c.position = cur.position AND (c.created_at, c.id) > (cur.created_at, cur.id)))',
    );
    expect(prev).toContain('ORDER BY c.position DESC, c.created_at ASC, c.id ASC LIMIT 1');
  });

  it('AC-4: comparisons are strict, so the current row is never its own neighbour', () => {
    for (const sql of [next, prev]) {
      expect(sql).not.toMatch(/(>=|<=)/);
    }
  });

  it('works with another alias and columns (services)', () => {
    const sql = flat(
      listNeighbourSql(
        { table: TABLES_ENUM.SERVICES, alias: 's', listedPredicate: 's.is_active = true', columns: ['id', 'thumbnail'] },
        'next',
      ),
    );
    expect(sql.startsWith('SELECT s.id, s.thumbnail FROM')).toBe(true);
    expect(sql).toContain(`FROM ${TABLES_ENUM.SERVICES} s INNER JOIN ${TABLES_ENUM.SERVICES} cur ON cur.id = $1`);
    expect(sql).toContain('ORDER BY s.position ASC, s.created_at DESC, s.id DESC');
  });
});

/**
 * In-memory evaluation of the keyset documented above (same technique as portfolio-neighbours.spec
 * "ties on equal position"). The real SQL is checked against Postgres in tests.md.
 */
type Row = { id: number; position: number; created_at: number };
const cmpDesc = (a: Row, b: Row) => b.created_at - a.created_at || b.id - a.id;
const listOrder = (rows: Row[]) => [...rows].sort((a, b) => a.position - b.position || cmpDesc(a, b));

const nextOf = (rows: Row[], cur: Row): Row | null =>
  listOrder(
    rows.filter(
      (r) =>
        r.position > cur.position ||
        (r.position === cur.position && (r.created_at < cur.created_at || (r.created_at === cur.created_at && r.id < cur.id))),
    ),
  )[0] ?? null;

const prevOf = (rows: Row[], cur: Row): Row | null =>
  listOrder(
    rows.filter(
      (r) =>
        r.position < cur.position ||
        (r.position === cur.position && (r.created_at > cur.created_at || (r.created_at === cur.created_at && r.id > cur.id))),
    ),
  ).slice(-1)[0] ?? null;

describe('list keyset ordering (in-memory)', () => {
  const rows: Row[] = [
    { id: 1, position: 999, created_at: 100 },
    { id: 2, position: 999, created_at: 300 },
    { id: 3, position: 999, created_at: 300 }, // same position and created_at as id 2
    { id: 4, position: 999, created_at: 200 },
    { id: 5, position: 10, created_at: 50 },
  ];

  it('AC-4: walking next visits every row once in list order; ties on created_at resolve by id DESC', () => {
    const expected = listOrder(rows).map((r) => r.id);
    expect(expected).toEqual([5, 3, 2, 4, 1]);
    const seen = [expected[0]];
    let cur: Row | null = rows.find((r) => r.id === expected[0])!;
    for (let i = 0; i < 10; i++) {
      cur = nextOf(rows, cur!);
      if (!cur) break;
      seen.push(cur.id);
    }
    expect(seen).toEqual(expected);
  });

  it('AC-4: walking prev from the last row walks the list back', () => {
    const expected = listOrder(rows).map((r) => r.id).reverse();
    const seen = [expected[0]];
    let cur: Row | null = rows.find((r) => r.id === expected[0])!;
    for (let i = 0; i < 10; i++) {
      cur = prevOf(rows, cur!);
      if (!cur) break;
      seen.push(cur.id);
    }
    expect(seen).toEqual(expected);
  });

  it('AC-4: all rows at position 999 still form one chain', () => {
    const same = rows.filter((r) => r.position === 999);
    const order = listOrder(same).map((r) => r.id);
    const seen = [order[0]];
    let cur: Row | null = same.find((r) => r.id === order[0])!;
    while ((cur = nextOf(same, cur!))) seen.push(cur.id);
    expect(seen).toEqual(order);
  });
});
