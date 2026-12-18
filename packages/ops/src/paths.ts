import path from 'node:path';
import { resolveMonorepoRoot } from '@repo/logging/utils/monorepo-root';

/**
 * opscli's filesystem layout, derived from the monorepo root (not `process.cwd()`).
 *
 * - **Authoring** (`db:make-seeder`) writes TypeScript into `sourceSeedsDirectory`.
 * - **Execution** (`db:seed`, `db:fresh`) loads compiled `.js` from `distSeedsDirectory`, so the
 *   image never needs TypeScript.
 */
export interface OpsPaths {
  /** `<root>/packages/ops`. */
  opsPackageRoot: string;
  /** Where seeders are authored (TypeScript). */
  sourceSeedsDirectory: string;
  /** Where seeders are executed from (compiled JavaScript). */
  distSeedsDirectory: string;
  /** The `.ts` seeder template (source-only, never compiled output). */
  seedTemplatesDirectory: string;
}

export function buildOpsPaths(monorepoRoot: string): OpsPaths {
  const opsPackageRoot = path.join(monorepoRoot, 'packages', 'ops');
  return {
    opsPackageRoot,
    sourceSeedsDirectory: path.join(opsPackageRoot, 'src', 'seeds'),
    distSeedsDirectory: path.join(opsPackageRoot, 'dist', 'src', 'seeds'),
    seedTemplatesDirectory: path.join(opsPackageRoot, 'src', 'lib', 'scripts', 'utils'),
  };
}

export const opsPaths: OpsPaths = buildOpsPaths(resolveMonorepoRoot());

export const { opsPackageRoot, sourceSeedsDirectory, distSeedsDirectory, seedTemplatesDirectory } = opsPaths;
