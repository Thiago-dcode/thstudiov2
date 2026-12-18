import fs from 'node:fs';
import path from 'node:path';
import { resolveMonorepoRoot } from '@repo/logging/utils/monorepo-root';
import { buildOpsPaths, opsPaths } from '../paths';

describe('ops paths', () => {
  it('resolves the ops package under the monorepo root', () => {
    const root = resolveMonorepoRoot(__dirname);
    expect(opsPaths.opsPackageRoot).toBe(path.join(root, 'packages', 'ops'));
    expect(fs.existsSync(path.join(opsPaths.opsPackageRoot, 'package.json'))).toBe(true);
  });

  it('resolves the seed source directory and the seeder template to existing paths', () => {
    expect(fs.statSync(opsPaths.sourceSeedsDirectory).isDirectory()).toBe(true);
    expect(fs.existsSync(path.join(opsPaths.sourceSeedsDirectory, 'main.ts'))).toBe(true);
    expect(fs.existsSync(path.join(opsPaths.seedTemplatesDirectory, 'seed_template.ts'))).toBe(true);
  });

  it('keeps the dist seeds directory under the ops package dist/src (built output may not exist)', () => {
    expect(opsPaths.distSeedsDirectory).toBe(path.join(opsPaths.opsPackageRoot, 'dist', 'src', 'seeds'));
  });

  it('derives every path from the given root', () => {
    const fake = path.join(path.sep, 'repo');
    for (const value of Object.values(buildOpsPaths(fake))) {
      expect(value.startsWith(fake)).toBe(true);
    }
  });
});
