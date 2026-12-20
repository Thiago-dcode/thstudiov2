import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const PKG = join(__dirname, '..', '..');
const REPO = join(PKG, '..', '..');
const SRC = join(PKG, 'src');

const walk = (dir: string, out: string[] = []): string[] => {
  for (const name of readdirSync(dir)) {
    if (['node_modules', 'dist', '.next', '.turbo'].includes(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
};
const sources = walk(SRC).filter((f) => /\.tsx?$/.test(f) && !f.split(sep).includes('__tests__'));
const rel = (f: string) => relative(PKG, f).split(sep).join('/');
const read = (f: string) => readFileSync(f, 'utf8');
const code = (f: string) => read(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const json = (p: string) => JSON.parse(readFileSync(join(REPO, p), 'utf8'));

describe('@repo/ai final design boundaries', () => {
  it('AC-1: the package exports config and services from dist and has the server-package scripts', () => {
    const pkg = json('packages/ai/package.json');
    expect(pkg.name).toBe('@repo/ai');
    expect(pkg.exports).toEqual({
      './config/*': './dist/src/config/*.js',
      './services/*': './dist/src/services/*/index.js',
    });
    for (const s of ['dev', 'build', 'test']) expect(pkg.scripts).toHaveProperty(s);
    for (const f of ['tsconfig.json', 'tsconfig.build.json', 'vitest.config.mts', 'eslint.config.mjs']) {
      expect(existsSync(join(PKG, f))).toBe(true);
    }
  });

  it('AC-2: the AI code left backend-lib', () => {
    const bl = join(REPO, 'packages/backend-lib/src');
    for (const gone of ['services/ai-service', 'services/ai-moderation-service', 'services/llm-service', 'services/ai-usage.ts', 'config/llm.ts']) {
      expect(existsSync(join(bl, gone)), gone).toBe(false);
    }
  });

  it('AC-2: no spec files sit beside sources', () => {
    const beside = walk(SRC).filter((f) => /\.(test|spec)\.tsx?$/.test(f) && !f.split(sep).includes('__tests__'));
    expect(beside.map(rel)).toEqual([]);
  });

  it('no port, factory, adapter or sink layer exists (superseded design)', () => {
    expect(existsSync(join(SRC, 'services/llm-service'))).toBe(false);
    expect(existsSync(join(SRC, 'config/llm-usage-sink.ts'))).toBe(false);
    expect(existsSync(join(SRC, 'config/media-moderation-sink.ts'))).toBe(false);
    const all = sources.map(read).join('\n');
    expect(all).not.toMatch(/setLlmUsageSink|getLlmUsageSink|LlmClient\b|FactoryLlm/);
  });

  it('AC-3/4: nothing imports the raw openai package, in this package or anywhere in the repo', () => {
    const offenders = [...walk(join(REPO, 'apps')), ...walk(join(REPO, 'packages'))]
      .filter((f) => /\.(ts|tsx|mts|js|mjs)$/.test(f) && !f.endsWith('.d.ts') && !f.includes(`${sep}.next${sep}`))
      .filter((f) => /from\s+['"]openai['"]|require\(['"]openai['"]\)/.test(read(f)))
      .map((f) => relative(REPO, f));
    expect(offenders).toEqual([]);
    for (const p of ['packages/backend-lib/package.json', 'packages/ai/package.json', 'apps/intelligence/package.json', 'apps/api/package.json', 'apps/worker/package.json']) {
      const m = json(p);
      expect({ ...m.dependencies, ...m.devDependencies }).not.toHaveProperty('openai');
    }
  });

  it('the services call the AI SDK directly and never send a temperature', () => {
    for (const f of ['services/ai-seo-service/ai-seo.service.ts', 'services/ai-moderation-service/ai-moderation.service.ts']) {
      const src = code(join(SRC, f));
      expect(src, f).toMatch(/from 'ai'/);
      expect(src, f).toMatch(/generateText\(/);
      expect(src, f).not.toMatch(/temperature/i);
    }
    expect(code(join(SRC, 'services/llm-reply.ts'))).not.toMatch(/temperature/i);
  });

  it('each service owns its constants.ts and moderation does not reach into ai-seo-service', () => {
    expect(existsSync(join(SRC, 'services/ai-seo-service/constants.ts'))).toBe(true);
    expect(existsSync(join(SRC, 'services/ai-moderation-service/constants.ts'))).toBe(true);
    expect(read(join(SRC, 'services/ai-moderation-service/ai-moderation.service.ts'))).not.toMatch(/\.\.\/ai-seo-service/);
    expect(read(join(SRC, 'services/ai-seo-service/ai-seo.service.ts'))).not.toMatch(/ai-moderation-service/);
    expect(read(join(SRC, 'services/ai-seo-service/constants.ts'))).not.toContain('REVIEW_VALIDATION_SYSTEM_PROMPT');
    expect(read(join(SRC, 'services/ai-moderation-service/constants.ts'))).toContain('REVIEW_VALIDATION_SYSTEM_PROMPT');
  });

  it('usage and moderation verdicts go through JobDispatcher, not backend-lib or QueueHelper', () => {
    expect(read(join(SRC, 'services/llm-usage.ts'))).toMatch(/from '@repo\/messaging\/job-dispatcher'/);
    expect(read(join(SRC, 'services/ai-moderation-service/ai-moderation.service.ts'))).toMatch(/JobDispatcher\.createMediaModerationJob/);
    const all = sources.map(read).join('\n');
    expect(all).not.toMatch(/QueueHelper/);
  });

  it('AC-15: never imports @repo/backend-lib (source or manifest)', () => {
    expect(sources.map(read).join('\n')).not.toContain('@repo/backend-lib');
    expect(JSON.stringify(json('packages/ai/package.json'))).not.toContain('@repo/backend-lib');
    expect(JSON.stringify(json('packages/backend-lib/package.json'))).not.toContain('@repo/ai"');
  });

  it('AC-13: no consumer still imports the old backend-lib AI paths', () => {
    const old = /@repo\/backend-lib\/(services\/(ai-service|ai-moderation-service|llm-service|ai-usage)|config\/llm)/;
    const offenders = [...walk(join(REPO, 'apps')), ...walk(join(REPO, 'packages'))]
      .filter((f) => /\.(ts|tsx|mts)$/.test(f) && !f.includes(`${sep}.next${sep}`) && !f.endsWith('ai-boundaries.test.ts') && !f.endsWith('package-graph.test.ts'))
      .filter((f) => old.test(read(f)))
      .map((f) => relative(REPO, f));
    expect(offenders).toEqual([]);
  });

  it('AC-14: intelligence takes its model from @repo/ai and its old config is gone', () => {
    expect(existsSync(join(REPO, 'apps/intelligence/src/lib/config/ai.config.ts'))).toBe(false);
    expect(read(join(REPO, 'apps/intelligence/src/lib/services/translation.service.ts'))).toContain("@repo/ai/config/ai");
  });

  it('AC-16/17: turbo concurrency is 14 and the api/worker Dockerfiles copy the ai package', () => {
    expect(json('turbo.json').concurrency).toBe('14');
    for (const d of ['apps/api/Dockerfile', 'apps/worker/Dockerfile']) {
      const text = readFileSync(join(REPO, d), 'utf8');
      expect(text, d).toContain('packages/ai/package.json');
      expect(text, d).toContain('packages/ai/dist');
    }
  });
});
