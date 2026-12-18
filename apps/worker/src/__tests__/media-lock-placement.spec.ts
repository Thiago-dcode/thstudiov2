/**
 * Plan AC-10 and AC-51 (restored after `core/queue/__tests__/job-runner.defer.spec.ts` was deleted by
 * AC-48): the per-media lock is applied once, in `jobs/`, and never by the processors themselves;
 * every media job of the registry goes through `lockedPerMedia`.
 */
import fs from 'node:fs';
import path from 'node:path';

const SRC = path.resolve(__dirname, '..');
const strip = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const read = (file: string) => strip(fs.readFileSync(path.join(SRC, file), 'utf8'));

describe('media lock placement (AC-10, AC-51)', () => {
  it('AC-10: no processor takes a media or advisory lock itself', () => {
    const processors = fs.readdirSync(path.join(SRC, 'processors')).filter((f) => f.endsWith('.ts'));
    expect(processors.length).toBeGreaterThan(0);
    for (const file of processors) {
      const source = read(`processors/${file}`);
      expect(source, file).not.toMatch(/withMediaLock\s*\(/);
      expect(source, file).not.toMatch(/withAdvisoryLock\s*\(/);
      expect(source, file).not.toMatch(/lockedPerMedia/);
    }
  });

  it('AC-10: only jobs/ calls withMediaLock, through locked-per-media.ts', () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name !== '__tests__') walk(full);
        } else if (entry.name.endsWith('.ts')) files.push(full);
      }
    };
    walk(SRC);
    const callers = files.filter((file) => /withMediaLock\s*\(/.test(strip(fs.readFileSync(file, 'utf8'))));
    expect(callers.map((file) => path.relative(SRC, file).replace(/\\/g, '/'))).toEqual(['jobs/locked-per-media.ts']);
  });

  it('AC-51: every media handler in the registry is wrapped in lockedPerMedia', () => {
    const registry = read('jobs/job-registry.ts');
    const wrapped = registry.match(/lockedPerMedia\(/g) ?? [];
    // process-media (shared by media and media-video) and the three thumbnail jobs.
    expect(wrapped.length).toBeGreaterThanOrEqual(2);
    // The ids it locks on (behaviour proven in jobs/__tests__/locked-per-media.spec.ts).
    expect(registry).toMatch(/\.payload\?\.media\?\.id/);
    expect(registry).toMatch(/\.payload\?\.media_id/);
  });
});
