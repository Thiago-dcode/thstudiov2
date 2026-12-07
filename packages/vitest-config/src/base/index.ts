import { defineConfig, type ViteUserConfig } from 'vitest/config';
import { workspaceSource } from '../workspace-source/index.js';

export { workspaceSource };

type TestOptions = NonNullable<ViteUserConfig['test']>;

const ignored = ['**/node_modules/**', '**/dist/**', '**/coverage/**', '**/.turbo/**'];

/**
 * Shared Vitest test options for the backend packages (mirrors the old `@repo/jest-config/base`).
 *
 * `globals: true` keeps `describe` / `it` / `expect` / `vi` ambient, so specs need no imports;
 * add `"vitest/globals"` to the package tsconfig `types` for the typings.
 */
export const baseTestOptions = {
  globals: true,
  environment: 'node',
  include: ['**/*.{spec,test}.ts'],
  exclude: ignored,
  clearMocks: true,
  // Worker threads start and import faster than the default child processes (~25% on apps/api);
  // per-file isolation stays on so `vi.mock` never leaks between spec files.
  pool: 'threads',
  testTimeout: 30_000,
  // Jest applied testTimeout to hooks too; Vitest's own hook default is 10 s.
  hookTimeout: 30_000,
  coverage: {
    provider: 'v8',
    reportsDirectory: 'coverage',
    include: ['**/*.ts'],
    exclude: [...ignored, '**/*.d.ts', '**/*.{spec,test}.ts', '**/*.config.*'],
  },
} satisfies TestOptions;

export const baseConfig = defineConfig({ plugins: [workspaceSource()], test: baseTestOptions });
