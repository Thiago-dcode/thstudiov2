/**
 * AC-14: a forgotten `.run()` is a silent no-op (the builder is not thenable), so this guard
 * scans every `Alter.table(` / `AlterBuilder.table(` chain in migrations, scripts and seeds (the seeds and
 * operational scripts live in `@repo/ops`) and
 * fails when a chain does not end in `.run()`, `.toSQL()` or `.columnExist(...)` (`.createIndex(...)` / `.dropIndex(...)` only straight on `Alter.table(x)`).
 */
import fs from 'node:fs';
import path from 'node:path';

const SRC = path.resolve(__dirname, '../..');
const OPS_SRC = path.resolve(SRC, '../../ops/src');
const SCAN_DIRS = [
  ...['migrations', 'lib/scripts'].map((d) => path.join(SRC, d)),
  ...['lib/scripts', 'seeds'].map((d) => path.join(OPS_SRC, d)),
];

/** Blank out comments while keeping string/template contents and offsets intact. */
const stripComments = (code: string): string => {
  let out = '';
  let i = 0;
  let quote: string | null = null;
  while (i < code.length) {
    const c = code[i];
    const next = code[i + 1];
    if (quote) {
      out += c;
      if (c === '\\') {
        out += next ?? '';
        i += 2;
        continue;
      }
      if (c === quote) quote = null;
      i++;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      quote = c;
      out += c;
      i++;
      continue;
    }
    if (c === '/' && next === '/') {
      while (i < code.length && code[i] !== '\n') {
        out += ' ';
        i++;
      }
      continue;
    }
    if (c === '/' && next === '*') {
      const end = code.indexOf('*/', i + 2);
      const stop = end === -1 ? code.length : end + 2;
      out += code.slice(i, stop).replace(/[^\n]/g, ' ');
      i = stop;
      continue;
    }
    out += c;
    i++;
  }
  return out;
};

export type Chain = { text: string; line: number };

/**
 * From each `Alter.table(`, walk forward tracking ()/[]/{} depth (skipping string contents)
 * until a `;` or `,` at depth 0, or a closer that leaves the enclosing expression.
 */
export const findChains = (source: string): Chain[] => {
  const code = stripComments(source);
  const chains: Chain[] = [];
  const re = /\b(?:Alter|AlterBuilder)\.table\(/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(code))) {
    const start = m.index;
    let depth = 0;
    let quote: string | null = null;
    let i = start;
    for (; i < code.length; i++) {
      const c = code[i];
      if (quote) {
        if (c === '\\') i++;
        else if (c === quote) quote = null;
        continue;
      }
      if (c === '"' || c === "'" || c === '`') {
        quote = c;
        continue;
      }
      if (c === '(' || c === '[' || c === '{') depth++;
      else if (c === ')' || c === ']' || c === '}') {
        if (depth === 0) break;
        depth--;
      } else if ((c === ';' || c === ',') && depth === 0) break;
    }
    chains.push({
      text: code.slice(start, i),
      line: code.slice(0, start).split('\n').length,
    });
  }
  return chains;
};

const TERMINAL = /\.\s*(?:run\s*\(\s*\)|toSQL\s*\(\s*\)|columnExist\s*\([\s\S]*\))\s*$/;

/**
 * `createIndex` / `dropIndex` / `renameCol` run immediately and never flush the queue, so they
 * only count as a terminal when called straight on `Alter.table(x)`: after queued actions they
 * would silently drop those actions.
 */
const IMMEDIATE_ONLY = /^(?:Alter|AlterBuilder)\.table\([^()]*\)\s*\.\s*(?:createIndex|dropIndex|renameCol)\s*\([\s\S]*\)$/;

export const isTerminated = (chain: string) => TERMINAL.test(chain.trim()) || IMMEDIATE_ONLY.test(chain.trim());

/** Chains in `source` that would silently do nothing. */
export const unterminated = (source: string) => findChains(source).filter((c) => !isTerminated(c.text));

const walk = (dir: string): string[] =>
  fs.existsSync(dir)
    ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) return e.name === 'node_modules' ? [] : walk(p);
        return e.name.endsWith('.ts') ? [p] : [];
      })
    : [];

describe('AC-14: Alter run-guard', () => {
  describe('scanner fixtures', () => {
    it('AC-14: flags a single-line chain with no .run()', () => {
      const src = `await Alter.table('users').addColumn('x', 'INTEGER');`;
      expect(unterminated(src)).toHaveLength(1);
      expect(unterminated(src)[0].line).toBe(1);
    });

    it('AC-14: flags a multi-line chain with no .run()', () => {
      const src = [
        'const up = async () => {',
        '  await Alter.table(USERS)',
        "    .addColumnIfNotExists('a', 'TIMESTAMP', { nullable: true })",
        "    .dropColumnIfExists('b');",
        '};',
      ].join('\n');
      const bad = unterminated(src);
      expect(bad).toHaveLength(1);
      expect(bad[0].line).toBe(2);
    });

    it('AC-14: flags a chain without .run() inside Promise.all(xs.map(...))', () => {
      const src = `await Promise.all(TABLES.map((t) => Alter.table(t).addColumnIfNotExists(COLUMN, 'INTEGER', {
        default: 999
      })));`;
      expect(unterminated(src)).toHaveLength(1);
    });

    it('AC-14: flags a chain without .run() in a block-bodied map callback', () => {
      const src = `await Promise.all(TABLES.map((t) => { return Alter.table(t).dropColumnIfExists(C); }));`;
      expect(unterminated(src)).toHaveLength(1);
    });

    it('AC-14: flags `.run` without the call parentheses', () => {
      expect(unterminated(`await Alter.table('users').dropColumn('x').run;`)).toHaveLength(1);
    });

    it('AC-14: flags a chain whose .run() is not the last call', () => {
      expect(unterminated(`await Alter.table('users').dropColumn('x').run().dropColumn('y');`)).toHaveLength(1);
    });

    it('AC-14: flags a bare Alter.table(t) with no terminal', () => {
      expect(unterminated(`const b = Alter.table('users');`)).toHaveLength(1);
    });

    it('AC-14: flags AlterBuilder.table(...) chains too', () => {
      expect(unterminated(`await AlterBuilder.table('users').dropColumn('x');`)).toHaveLength(1);
    });

    it('AC-14: flags each missing run independently in one file', () => {
      const src = [
        `await Alter.table('a').dropColumn('x').run();`,
        `await Alter.table('b').dropColumn('x');`,
        `await Alter.table('c').dropColumn('x');`,
      ].join('\n');
      expect(unterminated(src).map((c) => c.line)).toEqual([2, 3]);
    });

    it('AC-14: accepts a multi-line chain that ends in .run() on a later line', () => {
      const src = [
        'await Alter.table(USERS)',
        "  .foreignKeyAdd('benefit_id', BENEFITS, 'id', {",
        "    onDelete: 'SET NULL',",
        '    nullable: true,',
        '  })',
        '  .run();',
      ].join('\n');
      expect(findChains(src)).toHaveLength(1);
      expect(unterminated(src)).toEqual([]);
    });

    it('AC-14: accepts .run() inside Promise.all(xs.map(...))', () => {
      const src = `await Promise.all(TABLES.map((table) => Alter.table(table).addColumnIfNotExists(COLUMN, 'INTEGER', {
        default: 999
      }).run()));`;
      expect(unterminated(src)).toEqual([]);
    });

    it('AC-14: accepts columnExist(...) inside an if condition', () => {
      const src = `if (!(await Alter.table(MEDIA).columnExist('location_id'))) { x(); }`;
      expect(findChains(src)).toHaveLength(1);
      expect(unterminated(src)).toEqual([]);
    });

    it('AC-14: accepts createIndex/dropIndex/renameCol called directly on Alter.table(x)', () => {
      expect(unterminated(`await Alter.table(MEDIA).createIndex('folder_id', { unique: true });`)).toEqual([]);
      expect(unterminated(`await Alter.table('media').dropIndex(['folder_id']);`)).toEqual([]);
      expect(unterminated(`await Alter.table('journals').renameCol('is_internal', 'is_official');`)).toEqual([]);
    });

    it('AC-14: flags createIndex/dropIndex/renameCol after queued actions (they would never run)', () => {
      expect(unterminated(`await Alter.table(USERS).setNotNull('email').createIndex('email');`)).toHaveLength(1);
      expect(unterminated(`await Alter.table(USERS).dropColumn('x').dropIndex('idx_x');`)).toHaveLength(1);
      expect(unterminated(`await Alter.table(USERS).dropColumn('x').renameCol('a', 'b');`)).toHaveLength(1);
    });

    it('AC-14: accepts toSQL()', () => {
      expect(unterminated(`const sql = Alter.table('users').dropColumn('x').toSQL();`)).toEqual([]);
    });

    it('AC-14: commas, semicolons and parens inside string arguments do not end the chain early', () => {
      const src = `await Alter.table(T).addCheckConstraint('c', "a IN (1, 2); -- )").addCheckConstraint('d', \`x, y)\`).run();`;
      expect(findChains(src)).toHaveLength(1);
      expect(unterminated(src)).toEqual([]);
    });

    it('AC-14: ignores chains that only appear in comments', () => {
      const src = [
        "// await Alter.table(USERS).setNotNull('password');",
        "/* Alter.table('users').dropColumn('x') */",
        "/**\n * await Alter.table(t).addColumn('x', 'INTEGER')\n */",
      ].join('\n');
      expect(findChains(src)).toEqual([]);
    });

    it('AC-14: a `//` inside a string is not treated as a comment', () => {
      const src = `await Alter.table('users').addCheckConstraint('c', "url LIKE 'https://%'");`;
      expect(unterminated(src)).toHaveLength(1);
    });
  });

  describe('repository scan', () => {
    const files = SCAN_DIRS.flatMap(walk);

    it('AC-14: the scan sees the migrations, scripts and seeds directories (database and ops)', () => {
      for (const dir of SCAN_DIRS) expect(fs.existsSync(dir)).toBe(true);
      expect(files.some((f) => f.includes(`${path.sep}migrations${path.sep}`))).toBe(true);
    });

    it('AC-14: finds the converted Alter chains (guards against a vacuous pass)', () => {
      const withChains = files.filter((f) => findChains(fs.readFileSync(f, 'utf8')).length > 0);
      // 26 converted migrations + scripts/testDb.ts (columnExist)
      expect(withChains.length).toBeGreaterThanOrEqual(27);
    });

    it('AC-14: every Alter.table( chain ends in .run(), .toSQL() or .columnExist( (or is a bare createIndex/dropIndex)', () => {
      const offenders = files.flatMap((f) =>
        unterminated(fs.readFileSync(f, 'utf8')).map(
          (c) => `${path.relative(SRC, f)}:${c.line}  ${c.text.replace(/\s+/g, ' ').slice(0, 120)}`,
        ),
      );
      expect(offenders).toEqual([]);
    });
  });
});
