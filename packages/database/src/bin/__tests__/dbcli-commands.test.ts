// ops-cli plan AC-4 and the dbcli half of AC-9: dbcli keeps only the schema commands, registers
// a hidden stub per moved command (prints the opscli name on stderr, exits 1, no audit line), and
// is the one entrypoint that does not install the critical-alert mail.
//
// The real bin/cli.ts is loaded in-process. Mocked: the log buffer (Redis), the audit wrapper (so
// a stub run can prove it is never audited), process.exit.
const { audit, setService } = vi.hoisted(() => ({
  audit: [] as string[],
  setService: vi.fn(),
}));
vi.mock('@repo/logging/config/logging', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@repo/logging/config/logging')>();
  actual.logBuffer.settle = async () => undefined;
  actual.logBuffer.add = () => undefined;
  return { ...actual, setLogProcessService: setService };
});
vi.mock('../dbcli-audit', () => ({
  audited: (name: string, action: (...a: unknown[]) => unknown) => {
    audit.push(`wrap:${name}`);
    return async (...args: unknown[]) => {
      audit.push(`run:${name}`);
      return action(...args);
    };
  },
}));

import fs from 'node:fs';
import path from 'node:path';
import { Command } from 'commander';
import { MOVED_TO_OPSCLI } from '../../lib/cli/moved-commands';
import { getGenerators } from '../../lib/gen';

const CLI = path.join(__dirname, '..', 'cli.ts');

/** Loads bin/cli.ts fresh with `argv`; returns the program it built and the exit codes it asked for. */
async function loadCli(argv: string[], { parse }: { parse: boolean }) {
  vi.resetModules();
  audit.length = 0;
  const exits: (number | undefined)[] = [];
  const stderr: string[] = [];
  let program: Command | undefined;
  const realParse = Command.prototype.parseAsync;
  const parseSpy = vi.spyOn(Command.prototype, 'parseAsync').mockImplementation(function (this: Command, ...args) {
    program = this;
    return parse ? realParse.apply(this, args as never) : Promise.resolve(this);
  });
  const exitSpy = vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
    exits.push(code);
  }) as never);
  const errSpy = vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => {
    stderr.push(a.map(String).join(' '));
  });
  const savedArgv = process.argv;
  process.argv = ['node', 'cli.js', ...argv];
  try {
    await import('../cli');
    // let parseAsync(...).then(settle).finally(exit) run
    for (let i = 0; i < 20 && exits.length === 0; i++) await new Promise((r) => setTimeout(r, 5));
  } finally {
    process.argv = savedArgv;
    parseSpy.mockRestore();
    exitSpy.mockRestore();
    errSpy.mockRestore();
  }
  return { program: program!, exits, stderr };
}

const isHidden = (c: Command) => Boolean((c as unknown as { _hidden?: boolean })._hidden);

describe('dbcli commands (AC-4)', () => {
  it('AC-4: the visible commands are exactly test, make:migration, migrate, rollback, migrate:refresh, gen:<each generator> and gen:all', async () => {
    const { program } = await loadCli([], { parse: false });
    const visible = program.commands.filter((c) => !isHidden(c)).map((c) => c.name());
    const expected = [
      'test',
      'make:migration',
      'migrate',
      'rollback',
      'migrate:refresh',
      ...getGenerators().map((g) => `gen:${g.name}`),
      'gen:all',
    ];
    expect(getGenerators().length).toBeGreaterThan(0);
    expect(visible.sort()).toEqual(expected.sort());
  });

  it('AC-4: gen:types keeps the make:types alias, and no other visible command has an alias', async () => {
    const { program } = await loadCli([], { parse: false });
    for (const c of program.commands.filter((x) => !isHidden(x))) {
      expect(c.aliases(), c.name()).toEqual(c.name() === 'gen:types' ? ['make:types'] : []);
    }
  });

  it('AC-4: kept commands keep their options (rollback -s/-a, make:migration --gen-types, gen:all --register)', async () => {
    const { program } = await loadCli([], { parse: false });
    const flags = (n: string) => program.commands.find((c) => c.name() === n)!.options.map((o) => o.flags);
    expect(flags('rollback')).toEqual(['-s, --steps <number>', '-a, --all']);
    expect(flags('make:migration')).toEqual(['--gen-types <entity>']);
    expect(flags('gen:all')).toEqual(expect.arrayContaining(['--register', '--config <file>', '--dry-run', '--check']));
  });

  it('AC-4: one hidden command per MOVED_TO_OPSCLI key, and nothing else hidden', async () => {
    const { program } = await loadCli([], { parse: false });
    const hidden = program.commands.filter(isHidden).map((c) => c.name());
    expect(hidden.sort()).toEqual(Object.keys(MOVED_TO_OPSCLI).sort());
    expect(hidden).toHaveLength(12);
  });

  it('AC-4: `dbcli --help` does not list any moved command', async () => {
    const { program } = await loadCli([], { parse: false });
    const help = program.helpInformation();
    for (const old of Object.keys(MOVED_TO_OPSCLI)) {
      expect(help).not.toMatch(new RegExp(`^\\s{2}${old.replace(/[:.-]/g, '\\$&')}\\b`, 'm'));
    }
    expect(help).toMatch(/^\s{2}migrate\b/m);
  });

  it.each([
    ...Object.keys(MOVED_TO_OPSCLI).map((old) => [old, [] as string[]] as const),
    ['restore', ['latest', '--allow-production']] as const,
    ['seo:requeue-user', ['x', '--x']] as const,
    ['generate-user-thumbnails', ['--user', '1', '--dry-run']] as const,
  ])('AC-4: running the stub `%s` %j prints the moved hint on stderr, exits 1 and is not audited', async (old, args) => {
    const { exits, stderr } = await loadCli([old, ...args], { parse: true });
    expect(exits[0]).toBe(1);
    expect(stderr.join('\n')).toContain(`"${old}" moved to opscli. Run: opscli ${MOVED_TO_OPSCLI[old]}`);
    expect(audit.filter((a) => a.startsWith('run:'))).toEqual([]);
    expect(audit).not.toContain(`wrap:${old}`);
  });
});

describe('dbcli logging entrypoint (AC-9)', () => {
  it("AC-9: loading dbcli calls setLogProcessService('dbcli') once", async () => {
    setService.mockClear();
    await loadCli([], { parse: false });
    expect(setService).toHaveBeenCalledTimes(1);
    expect(setService).toHaveBeenCalledWith('dbcli');
  });

  it('AC-9: bin/cli.ts calls setLogProcessService at top level, never installCriticalAlertMail, and imports no backend-lib/payments/media-compute/messaging', () => {
    const src = fs.readFileSync(CLI, 'utf8');
    expect(src).toMatch(/^setLogProcessService\('dbcli'\);?\s*$/m);
    expect(src).not.toMatch(/installCriticalAlertMail/);
    expect(src).not.toMatch(/['"]@repo\/(backend-lib|payments|media-compute|messaging)(\/[^'"]*)?['"]/);
  });

  it('AC-6: bin/cli.ts keeps no local copy of the prompts or migrateRefreshCore', () => {
    const src = fs.readFileSync(CLI, 'utf8');
    for (const fn of ['confirmAction', 'askPassword', 'promptDestructivePassword', 'promptAppSecret', 'migrateRefreshCore', 'migrateRefresh']) {
      expect(src, fn).not.toMatch(new RegExp(`(async\\s+)?function\\s+${fn}\\b|const\\s+${fn}\\s*=`));
    }
    expect(src).toMatch(/import\s*\{[^}]*\bmigrateRefresh\b[^}]*\}\s*from\s*'\.\.\/lib\/scripts\/migrate-refresh'/);
    expect(src).toMatch(/import\s*\{[^}]*\bpromptDestructivePassword\b[^}]*\}\s*from\s*'\.\.\/lib\/cli\/prompts'/);
  });
});
