import path from 'node:path';
import { resolveMonorepoRoot } from '@repo/logging/utils/monorepo-root';

export { resolveMonorepoRoot };

/**
 * The database CLI's filesystem layout (opscli has its own, in `@repo/ops`'s `src/paths.ts`).
 *
 * Everything is derived from the monorepo root (not `process.cwd()`), so the
 * result is identical regardless of which directory a process was launched from.
 *
 * Database CLI roles — never conflate them:
 * - **Authoring** (`make:migration`) writes TypeScript into `source*`
 *   directories; those files are the committed source of truth.
 * - **Execution** (`migrate`, `rollback`) loads plain `.js` from `dist*`
 *   directories. The CLI always runs compiled, so production images
 *   never need tsx/TypeScript.
 */
export interface AppPaths {
  /** Monorepo root (contains `pnpm-workspace.yaml`). */
  monorepoRoot: string;
  /** `<root>/packages/database`. */
  databasePackageRoot: string;
  /** Where migrations are authored (TypeScript). */
  sourceMigrationsDirectory: string;
  /** Where migrations are executed from (compiled JavaScript). */
  distMigrationsDirectory: string;
  /** `.ts` scaffolding templates (source-only, never compiled output). */
  templatesDirectory: string;
}

export function buildPaths(monorepoRoot: string): AppPaths {
  const databasePackageRoot = path.join(monorepoRoot, 'packages', 'database');
  return {
    monorepoRoot,
    databasePackageRoot,
    sourceMigrationsDirectory: path.join(databasePackageRoot, 'src', 'migrations'),
    distMigrationsDirectory: path.join(databasePackageRoot, 'dist', 'src', 'migrations'),
    templatesDirectory: path.join(databasePackageRoot, 'src', 'lib', 'scripts', 'utils'),
  };
}

export const paths: AppPaths = buildPaths(resolveMonorepoRoot());

export const {
  monorepoRoot,
  databasePackageRoot,
  sourceMigrationsDirectory,
  distMigrationsDirectory,
  templatesDirectory,
} = paths;
